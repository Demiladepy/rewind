import { classify, isWrite, type ClassifyOptions, type ReversibilityClass } from "../extension/lib/classify.ts";
import type { OpenAPIUndoConfig } from "../extension/lib/connections.ts";
import type { McpUndoConfig } from "../extension/lib/mcp-connections.ts";
import type { ReviewOptions, ReviewRecord } from "../extension/lib/review.ts";

/** The subset of eve's ApprovalContext this policy reads (see eve/tools/approval). */
export interface PolicyContext {
  toolName: string;
  callId?: string;
  session: { id: string; turn: { id: string }; auth?: { current?: { principalId?: string } | null } };
  toolInput?: unknown;
  /** An MCP connection tool's annotations, as the server declares them. */
  toolAnnotations?: { readOnlyHint?: boolean } | null;
  abortSignal?: AbortSignal;
}

export type PolicyDecision = "user-approval" | { type: "denied"; reason: string } | undefined;

export interface RewindPolicyOptions extends ClassifyOptions {
  /** Reversible/compensable writes allowed per turn before a person must approve. Default 10. */
  maxWritesPerTurnWithoutApproval?: number;
  /** Journal database. Defaults to process.env.REWIND_DATABASE_URL, then DATABASE_URL (as Neon sets it). */
  databaseUrl?: string;
  /** Override how journalled writes are counted (tests). */
  writesThisTurn?: (session: PolicyContext["session"], signal?: AbortSignal) => Promise<number>;
  /** Sandbox-only tools (bash, write_file, ...) pass by default. "gate" asks a person instead. */
  sandbox?: "pass" | "gate";
  /**
   * eve OpenAPI connections Rewind journals: the same list as the extension's `openapi` config.
   * Just before a write through one, the policy reads the resource and journals the before-state,
   * so the write can be undone. Reads pass; writes Rewind cannot pair with a read ask a person.
   */
  openapi?: OpenAPIUndoConfig[];
  /** eve MCP connections Rewind journals: the same list as the extension's `mcp` config. */
  mcp?: McpUndoConfig[];
  /**
   * Let a decision model (eve's `decide`; TypeSafe AI's Jev by default) review writes Rewind can
   * undo: past the per-turn limit, a "clear" verdict lets a reversible write run instead of asking
   * a person; a compensable write (it can notify people) is reviewed even under the limit, and
   * "caution" asks a person. Irreversible and unknown calls are never reviewed. `true` for the
   * defaults. See extension/lib/review.ts.
   */
  review?: ReviewOptions | boolean;
  /**
   * Enforce the caller's undo preferences (src/preferences.ts) on every write: a never-touch rule
   * denies the call with its reason, an ask-first rule asks a person. On by default when a journal
   * database is set; `false` turns it off. `slot` is the memory slot's name, so its own tools pass
   * (default "undo-preferences"; `forget` keeps its own approval).
   */
  preferences?: { slot?: string } | false;
}

const MAX_TRACKED_TURNS = 500;
/** Owner of intent rows the policy writes. Not this process's engine: recovery may probe them. */
const POLICY_OWNER = "policy";

/**
 * Agent-level approval policy: `approval: rewindPolicy()` in defineAgent.
 *
 * eve keeps the stricter of this and each tool's own `approval`, so this can add a gate but never
 * remove one. It returns `undefined` (no extra gate) or `"user-approval"`, never "approved".
 *
 *   read, sandbox, restore    -> no extra gate
 *   reversible / compensable  -> no extra gate until the per-turn blast radius is reached
 *                                (with `review`: a decision model may clear undoable writes past
 *                                it, and reviews compensable ones before they run)
 *   irreversible              -> a person approves
 *   unknown                   -> a person approves (fail closed)
 */
export function rewindPolicy(opts: RewindPolicyOptions = {}) {
  const limit = opts.maxWritesPerTurnWithoutApproval ?? 10;
  // Calls this policy let through, per turn. One model response can request many calls at once,
  // before any of them has journalled anything, so the journal alone would undercount.
  const passed = new Map<string, Set<string>>();
  const reviewOpts: ReviewOptions | null = opts.review === true ? {} : opts.review || null;
  const hardLimit = reviewOpts?.hardLimit ?? Math.max(limit * 3, limit + 5);
  // One verdict per call: eve rechecks an approved call, and the reviewer is not asked twice.
  const verdicts = new Map<string, ReviewRecord>();

  async function reviewed(ctx: PolicyContext, cls: "reversible" | "compensable", count: number, reason: "over-limit" | "compensable"): Promise<ReviewRecord> {
    const key = `${ctx.session.id}:${ctx.callId ?? ""}`;
    const known = ctx.callId ? verdicts.get(key) : undefined;
    if (known) return known;
    const { review, reviewState, recordReview } = await import("../extension/lib/review.ts");
    const { traced } = await import("../extension/lib/trace.ts");
    const r = await traced(
      "rewind.review",
      { "rewind.tool": ctx.toolName, "rewind.class": cls, "rewind.review.reason": reason, ...(ctx.callId ? { "gen_ai.tool.call.id": ctx.callId } : {}) },
      () => review(reviewOpts!, reviewState(ctx.toolName, ctx.toolInput, cls, count, limit, reason), ctx.abortSignal),
      (v) => ({ "rewind.review.verdict": v.verdict, ...(v.pClear !== null ? { "rewind.review.p_clear": v.pClear } : {}), "rewind.review.model": v.model }),
    );
    if (ctx.callId) {
      verdicts.set(key, r);
      if (verdicts.size > MAX_TRACKED_TURNS * 10) verdicts.delete(verdicts.keys().next().value!);
      const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
      if (url) {
        try {
          const { connect } = await import("../extension/lib/db.ts");
          await recordReview(await connect(url), { ...r, sessionId: ctx.session.id, callId: ctx.callId, turnId: ctx.session.turn.id, tool: ctx.toolName, class: cls });
        } catch (err) {
          console.error("[rewind] could not store a review verdict", err);
        }
      }
    }
    return r;
  }

  async function journalled(session: PolicyContext["session"], signal?: AbortSignal): Promise<number> {
    if (opts.writesThisTurn) return opts.writesThisTurn(session, signal);
    const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
    if (!url) return 0;
    const [{ connect }, { writesThisTurn }] = await Promise.all([
      import("../extension/lib/db.ts"),
      import("../extension/lib/journal.ts"),
    ]);
    try {
      return await writesThisTurn(await connect(url), session.id, session.turn.id);
    } catch (err) {
      if ((err as { code?: string }).code === "42P01") return 0; // journal not created yet: no writes
      throw err;
    }
  }

  async function mcpClass(ctx: PolicyContext): Promise<ReversibilityClass | null> {
    if (!opts.mcp?.some((c) => ctx.toolName.startsWith(`${c.name}__`))) return null;
    const { planMcpCall, beforeMcpCall } = await import("../extension/lib/mcp-connections.ts");
    const input = ctx.toolInput && typeof ctx.toolInput === "object" ? (ctx.toolInput as Record<string, unknown>) : {};
    const hit = planMcpCall(opts.mcp, ctx.toolName, input, ctx.toolAnnotations);
    if (!hit) return "unknown";
    if (hit.plan.kind === "read") return "read";
    if (hit.plan.kind === "other") return "irreversible";
    const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
    if (!url || !ctx.callId) return "unknown";
    try {
      const { connect } = await import("../extension/lib/db.ts");
      const call = { sessionId: ctx.session.id, turnId: ctx.session.turn.id, callId: ctx.callId, actor: ctx.session.auth?.current?.principalId ?? null };
      const entry = await beforeMcpCall(await connect(url), POLICY_OWNER, hit.config, hit.plan, call, input);
      if (!entry) return "read";
    } catch (err) {
      console.error(`[rewind] could not journal ${ctx.toolName} before it ran`, err);
      return "unknown";
    }
    return hit.plan.kind === "update" ? "reversible" : "compensable";
  }

  async function connectionClass(ctx: PolicyContext): Promise<ReversibilityClass | null> {
    const viaMcp = await mcpClass(ctx);
    if (viaMcp) return viaMcp;
    if (!opts.openapi?.some((c) => ctx.toolName.startsWith(`${c.name}__`))) return null;
    const { connectionFor, beforeConnectionCall } = await import("../extension/lib/connections.ts");
    let hit: Awaited<ReturnType<typeof connectionFor>>;
    try {
      hit = await connectionFor(opts.openapi, ctx.toolName);
    } catch {
      return "unknown"; // the spec cannot be read: fail closed
    }
    if (!hit) return "unknown";
    if (hit.plan.kind === "read") return "read";
    if (hit.plan.kind === "other") return "irreversible";
    const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
    if (!url || !ctx.callId) return "unknown";
    try {
      const { connect } = await import("../extension/lib/db.ts");
      const call = {
        sessionId: ctx.session.id,
        turnId: ctx.session.turn.id,
        callId: ctx.callId,
        actor: ctx.session.auth?.current?.principalId ?? null,
      };
      const input = ctx.toolInput && typeof ctx.toolInput === "object" ? (ctx.toolInput as Record<string, unknown>) : {};
      const entry = await beforeConnectionCall(await connect(url), POLICY_OWNER, hit.ix, hit.plan, call, input);
      if (!entry) return "read"; // the write would change nothing
    } catch (err) {
      // No before-state, no undo: a person decides whether the write may go ahead anyway.
      console.error(`[rewind] could not journal ${ctx.toolName} before it ran`, err);
      return "unknown";
    }
    return hit.plan.kind === "update" ? "reversible" : "compensable";
  }

  const prefSlot = opts.preferences === false ? null : (opts.preferences?.slot ?? "undo-preferences");

  /** The caller's rules that this call falls under, or null when none apply. */
  async function preferenceDecision(ctx: PolicyContext): Promise<PolicyDecision | null> {
    const principal = ctx.session.auth?.current?.principalId;
    const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
    if (!prefSlot || !principal || !url) return null;
    const [{ connect }, { listPreferences, rulesFor }] = await Promise.all([
      import("../extension/lib/db.ts"),
      import("../extension/lib/preferences.ts"),
    ]);
    const prefs = await listPreferences(await connect(url), { principal });
    if (prefs.length === 0) return null;
    const { deny, ask } = rulesFor(prefs, ctx.toolName, ctx.toolInput);
    if (deny.length) {
      const p = deny[0]!;
      return {
        type: "denied",
        reason: `Refused by Rewind: this person asked never to touch "${p.match}" (undo preference ${p.id}${p.note ? `: ${p.note}` : ""}). Do not retry it another way; tell them, and they can remove the preference if they mean to.`,
      };
    }
    return ask.length ? "user-approval" : null;
  }

  return async (ctx: PolicyContext): Promise<PolicyDecision> => {
    if (prefSlot && ctx.toolName.startsWith(`${prefSlot}__`)) return undefined; // `forget` asks through its own approval
    const viaConnection = await connectionClass(ctx);
    const cls: ReversibilityClass = viaConnection ?? classify(ctx.toolName, opts);
    if (cls !== "read" && cls !== "sandbox" && cls !== "restore") {
      // Undo is not held to the rules: putting back the agent's own change is what the person wants.
      let pref: PolicyDecision | null;
      try {
        pref = await preferenceDecision(ctx);
      } catch (err) {
        if ((err as { code?: string }).code !== "42P01") return "user-approval"; // cannot read the rules: fail closed
        pref = null;
      }
      if (pref) return pref;
    }
    switch (cls) {
      case "read":
      case "restore":
        return undefined;
      case "sandbox":
        return opts.sandbox === "gate" ? "user-approval" : undefined;
      case "unknown":
      case "irreversible":
        return "user-approval";
      case "reversible":
      case "compensable": {
        if (!isWrite(cls)) return undefined;
        const turnKey = `${ctx.session.id}:${ctx.session.turn.id}`;
        let set = passed.get(turnKey);
        if (!set) {
          set = new Set();
          passed.set(turnKey, set);
          if (passed.size > MAX_TRACKED_TURNS) passed.delete(passed.keys().next().value!);
        }
        if (ctx.callId && set.has(ctx.callId)) return undefined; // eve rechecks an approved call
        let count: number;
        try {
          // A connection write journalled its own intent just above: do not count it against itself.
          const own = viaConnection === "reversible" || viaConnection === "compensable" ? 1 : 0;
          count = Math.max((await journalled(ctx.session, ctx.abortSignal)) - own, set.size);
        } catch {
          return "user-approval"; // cannot count writes: fail closed
        }
        if (count >= limit) {
          // Past the limit: a person decides, unless a reviewer may clear writes Rewind can undo.
          if (!reviewOpts || reviewOpts.overLimit === false || count >= hardLimit) return "user-approval";
          if ((await reviewed(ctx, cls, count, "over-limit")).verdict !== "clear") return "user-approval";
        } else if (cls === "compensable" && reviewOpts && reviewOpts.compensable !== false) {
          if ((await reviewed(ctx, cls, count, "compensable")).verdict !== "clear") return "user-approval";
        }
        if (ctx.callId) set.add(ctx.callId);
        return undefined;
      }
    }
  };
}

export { classify, type ReversibilityClass } from "../extension/lib/classify.ts";
export type { OpenAPIUndoConfig } from "../extension/lib/connections.ts";
export type { McpUndoConfig, McpUndoRecipe } from "../extension/lib/mcp-connections.ts";
export type { ReviewOptions, ReviewState, ReviewVerdict } from "../extension/lib/review.ts";
