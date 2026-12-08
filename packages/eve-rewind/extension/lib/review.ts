/**
 * Optional risk review of a write by a decision model (eve's `decide`, by default TypeSafe AI's
 * Jev through Vercel AI Gateway), used by rewindPolicy when `review` is set.
 *
 * The fixed classes still decide what a reviewer may touch:
 *
 *   irreversible, unknown   never reviewed: a person approves, whatever a model would say
 *   reversible over limit   reviewed: "clear" lets it run, since Rewind can put it back exactly
 *   compensable             reviewed even under the limit: it can notify people, so "caution"
 *                           asks a person first
 *   anything over hardLimit a person approves, whatever the reviewer says
 *
 * A failed or slow review counts as "caution". The reviewer sees the tool name, its input
 * (shortened), Rewind's class and what undo would do, and the turn's write count; never
 * credentials. Each verdict is stored in rewind_reviews so the timeline can show it.
 */
import type { Db } from "./types.ts";

export type ReviewVerdict = "clear" | "caution";

export interface ReviewOptions {
  /** A decision model id (AI Gateway) or an AI SDK decision model. Default "typesafe-ai/jev". */
  model?: unknown;
  /** Review reversible writes past the per-turn limit, instead of always asking a person. Default true. */
  overLimit?: boolean;
  /** Review compensable writes (they can notify people) even under the limit. Default true. */
  compensable?: boolean;
  /** Writes per turn past which a person approves whatever the reviewer says. Default 3× the limit (at least the limit + 5). */
  hardLimit?: number;
  /** Seconds to wait for a verdict before treating it as "caution". Default 10. */
  timeoutSeconds?: number;
  /** Replace the decision call (tests). */
  decide?: (state: ReviewState, signal?: AbortSignal) => Promise<{ verdict: ReviewVerdict; pClear?: number; model?: string }>;
}

export interface ReviewState {
  tool: string;
  input: unknown;
  rewindClass: "reversible" | "compensable";
  undo: string;
  writesThisTurn: number;
  limit: number;
  reason: "over-limit" | "compensable";
}

export interface ReviewRecord {
  verdict: ReviewVerdict;
  pClear: number | null;
  model: string;
  reason: ReviewState["reason"];
  error?: string;
}

export { SCHEMA_REVIEWS as REVIEW_SCHEMA } from "./db.ts";
import { SCHEMA_REVIEWS as REVIEW_SCHEMA } from "./db.ts";

const UNDO: Record<ReviewState["rewindClass"], string> = {
  reversible: "Rewind journals the old values first and can restore them exactly; undo stops if a person edits the same fields after.",
  compensable: "Rewind can remove what this creates on undo, but people may already have been notified and some traces stay.",
};

/** Keep the reviewer's input small: long strings shortened, deep objects cut. */
export function shorten(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return v.length > 400 ? `${v.slice(0, 400)}… (${v.length} chars)` : v;
  if (Array.isArray(v)) return depth > 3 ? `[${v.length} items]` : [...v.slice(0, 20).map((x) => shorten(x, depth + 1)), ...(v.length > 20 ? [`… ${v.length - 20} more`] : [])];
  if (v && typeof v === "object") {
    if (depth > 3) return "{…}";
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 30).map(([k, x]) => [k, shorten(x, depth + 1)]));
  }
  return v;
}

export function reviewState(tool: string, input: unknown, cls: ReviewState["rewindClass"], writes: number, limit: number, reason: ReviewState["reason"]): ReviewState {
  return { tool, input: shorten(input), rewindClass: cls, undo: UNDO[cls], writesThisTurn: writes, limit, reason };
}

const INSTRUCTIONS: Record<ReviewState["reason"], string> = {
  "over-limit":
    "Rewind journals every change and can restore this one exactly (see undo). The turn's write count (writesThisTurn, limit) is a fixed setting, not a sign of a problem: judge this call on its own. Clear: a narrow, ordinary change to one or a few items. Caution: a broad change to many items at once, a change that wipes or overwrites a lot of content, one that affects other people (attendees, shared documents), or one that looks out of place for the tool.",
  compensable:
    "An agent wants to make this call. It creates something or posts something that other people may see or be notified about; Rewind can remove it on undo, but not the notification. Decide whether it is routine and safe to run without asking, or whether a person should look first.",
};

async function jev(model: unknown, state: ReviewState, signal?: AbortSignal) {
  const { decide } = await import("eve/ai");
  const r = await decide({
    ...(model ? { model: model as never } : {}),
    state: state as never,
    questions: {
      risk: {
        type: "choice",
        instructions: INSTRUCTIONS[state.reason],
        criteria: {
          clear: "Routine, consistent with ordinary use of this tool, and safe to run now; Rewind can undo it.",
          caution: "A person should approve this call before it runs.",
        },
      },
    },
    signal,
  } as never);
  const a = (r as unknown as { answers: { risk: { choice: ReviewVerdict; probabilities?: Record<string, number> } } }).answers.risk;
  return { verdict: a.choice, pClear: a.probabilities?.clear, model: typeof model === "string" ? model : "typesafe-ai/jev" };
}

/** Ask the reviewer. Never throws: an error, a refusal or a timeout is "caution". */
export async function review(opts: ReviewOptions, state: ReviewState, signal?: AbortSignal): Promise<ReviewRecord> {
  const modelName = typeof opts.model === "string" ? opts.model : opts.model ? "custom decision model" : "typesafe-ai/jev";
  const ms = (opts.timeoutSeconds ?? 10) * 1000;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await (opts.decide ? opts.decide(state, ctrl.signal) : jev(opts.model, state, ctrl.signal));
    const verdict: ReviewVerdict = r.verdict === "clear" ? "clear" : "caution";
    return { verdict, pClear: typeof r.pClear === "number" ? r.pClear : null, model: r.model ?? modelName, reason: state.reason };
  } catch (err) {
    const error = ctrl.signal.aborted && !signal?.aborted ? `no verdict within ${ms / 1000}s` : String((err as Error)?.message ?? err).slice(0, 300);
    return { verdict: "caution", pClear: null, model: modelName, reason: state.reason, error };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const created = new WeakSet<object>();

export async function recordReview(
  db: Db,
  r: ReviewRecord & { sessionId: string; callId: string; turnId: string; tool: string; class: string },
): Promise<void> {
  // The policy may run before the extension has migrated this database: create the table once.
  if (!created.has(db)) {
    await db.query(REVIEW_SCHEMA);
    created.add(db);
  }
  await db.query(
    `insert into rewind_reviews (session_id, call_id, turn_id, tool, class, reason, verdict, p_clear, model, error)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (session_id, call_id) do nothing`,
    [r.sessionId, r.callId, r.turnId, r.tool, r.class, r.reason, r.verdict, r.pClear, r.model, r.error ?? null],
  );
}

export interface StoredReview extends ReviewRecord {
  sessionId: string;
  callId: string;
  turnId: string | null;
  tool: string;
  createdAt: string;
}

export async function listReviews(db: Db, o: { sessionId?: string; limit?: number } = {}): Promise<StoredReview[]> {
  const params: unknown[] = [];
  let where = "";
  if (o.sessionId) {
    params.push(o.sessionId);
    where = "where session_id = $1";
  }
  params.push(Math.min(o.limit ?? 300, 1000));
  try {
    const res = await db.query<Record<string, unknown>>(
      `select session_id, call_id, turn_id, created_at, tool, reason, verdict, p_clear, model, error
         from rewind_reviews ${where} order by created_at desc limit $${params.length}`,
      params,
    );
    return res.rows.map((r) => ({
      sessionId: String(r.session_id),
      callId: String(r.call_id),
      turnId: (r.turn_id as string) ?? null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      tool: String(r.tool),
      reason: r.reason as ReviewState["reason"],
      verdict: r.verdict as ReviewVerdict,
      pClear: r.p_clear === null || r.p_clear === undefined ? null : Number(r.p_clear),
      model: String(r.model),
      ...(r.error ? { error: String(r.error) } : {}),
    }));
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") return []; // no reviews yet
    throw err;
  }
}
