import { classify, isWrite, type ClassifyOptions, type ReversibilityClass } from "../extension/lib/classify.ts";

/** The subset of eve's ApprovalContext this policy reads (see eve/tools/approval). */
export interface PolicyContext {
  toolName: string;
  callId?: string;
  session: { id: string; turn: { id: string } };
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
}

const MAX_TRACKED_TURNS = 500;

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

  return async (ctx: PolicyContext): Promise<PolicyDecision> => {
    const cls: ReversibilityClass = classify(ctx.toolName, opts);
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
          count = Math.max(await journalled(ctx.session, ctx.abortSignal), set.size);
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
