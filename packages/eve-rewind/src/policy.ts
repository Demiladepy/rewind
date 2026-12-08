import { classify, isWrite, type ClassifyOptions, type ReversibilityClass } from "../extension/lib/classify.ts";
import type { OpenAPIUndoConfig } from "../extension/lib/connections.ts";
import type { McpUndoConfig } from "../extension/lib/mcp-connections.ts";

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

export type PolicyDecision = "user-approval" | undefined;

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
 *   irreversible              -> a person approves
 *   unknown                   -> a person approves (fail closed)
 */
export function rewindPolicy(opts: RewindPolicyOptions = {}) {
  const limit = opts.maxWritesPerTurnWithoutApproval ?? 10;
  // Calls this policy let through, per turn. One model response can request many calls at once,
  // before any of them has journalled anything, so the journal alone would undercount.
  const passed = new Map<string, Set<string>>();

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

  return async (ctx: PolicyContext): Promise<PolicyDecision> => {
    const viaConnection = await connectionClass(ctx);
    const cls: ReversibilityClass = viaConnection ?? classify(ctx.toolName, opts);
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
        if (count >= limit) return "user-approval";
        if (ctx.callId) set.add(ctx.callId);
        return undefined;
      }
    }
  };
}

export { classify, type ReversibilityClass } from "../extension/lib/classify.ts";
export type { OpenAPIUndoConfig } from "../extension/lib/connections.ts";
export type { McpUndoConfig, McpUndoRecipe } from "../extension/lib/mcp-connections.ts";
