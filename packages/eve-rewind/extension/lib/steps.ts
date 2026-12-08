/**
 * Durable steps for the undo workflow. Workflow bodies replay without process.env or Node APIs,
 * so every journal query, Linear call, and config read happens here, inside "use step".
 */
import { byId, selectForUndo, type Scope } from "./journal.ts";
import { descendants, sessionsOf } from "./lineage.ts";
import { applyPlanned, currentPlan, discardPlan, endPreview, type PlanItem } from "./plan.ts";
import { sweep } from "./recover.ts";
import { config, deps } from "./runtime.ts";
import { skipEntry, undoEntry, type UndoMode, type UndoOutcome } from "./undo.ts";
import type { CallRef } from "./types.ts";

export interface PlannedEntry {
  entryId: string;
  target: string;
  summary: string;
  class: string;
  status: string;
}

export async function planUndo(
  ref: CallRef,
  req: { scope: "last_turn" | "entries" | "since" | "after" | "subagent"; entryIds?: string[]; since?: string; tools?: string[]; allSessions?: boolean; afterEntryId?: string; inclusive?: boolean; agent?: string },
  /** The mount prefix, e.g. "rewind__", taken from the undo tool's own name. */
  prefix: string,
): Promise<PlannedEntry[]> {
  "use step";
  const d = await deps();
  await sweep(d, { sessionId: ref.sessionId });
  let scope: Scope;
  if (req.scope === "entries") {
    if (!req.entryIds?.length) throw new Error("scope 'entries' needs entryIds (from rewind history)");
    scope = { kind: "entries", ids: req.entryIds };
  } else if (req.scope === "after") {
    if (!req.afterEntryId) throw new Error("scope 'after' needs afterEntryId (an entry id from rewind history)");
    scope = { kind: "after", entryId: req.afterEntryId, inclusive: req.inclusive };
  } else if (req.scope === "since") {
    if (!req.since || Number.isNaN(Date.parse(req.since))) throw new Error("scope 'since' needs an ISO 8601 time");
    scope = { kind: "since", since: new Date(req.since).toISOString(), sessionId: req.allSessions ? undefined : ref.sessionId };
  } else if (req.scope === "subagent") {
    const mine = sessionsOf(await descendants(d.db, ref.sessionId), req.agent);
    if (mine.length === 0) return [];
    for (const c of mine) await sweep(d, { sessionId: c.sessionId });
    scope = { kind: "sessions", sessionIds: mine.map((c) => c.sessionId) };
  } else {
    scope = { kind: "last_turn", sessionId: ref.sessionId };
  }
  const tools = req.tools?.map((t) => (t.includes("__") ? t : `${prefix}${t}`));
  const entries = await selectForUndo(d.db, scope, tools);
  return entries.map((e) => ({ entryId: e.id, target: e.targetLabel ?? e.targetId, summary: e.summary, class: e.class, status: e.status }));
}

export async function undoOne(ref: CallRef, entryId: string, mode: UndoMode): Promise<UndoOutcome> {
  "use step";
  return undoEntry(await deps(), ref, entryId, mode);
}

export async function skipOne(entryId: string, reason: string): Promise<UndoOutcome> {
  "use step";
  return skipEntry(await deps(), entryId, reason);
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────

export async function loadPlan(sessionId: string): Promise<PlanItem[]> {
  "use step";
  const d = await deps();
  return currentPlan(d.db, sessionId);
}

export async function applyOnePlanned(entryId: string): Promise<{ entryId: string; target: string; status: string; change: string; note?: string }> {
  "use step";
  const d = await deps();
  const e = await byId(d.db, entryId);
  if (!e) return { entryId, target: entryId, status: "missing", change: "" };
  if (e.status !== "planned") return { entryId, target: e.targetLabel ?? e.targetId, status: e.status, change: e.summary, note: "Already handled." };
  const r = await applyPlanned(d, e);
  return { entryId, target: e.targetLabel ?? e.targetId, status: r.status, change: r.summary, note: r.note };
}

export async function finishPreview(sessionId: string, discardRest: boolean): Promise<number> {
  "use step";
  const d = await deps();
  const n = discardRest ? await discardPlan(d.db, sessionId) : 0;
  await endPreview(d.db, sessionId);
  return n;
}

// ── Notices ──────────────────────────────────────────────────────────────────────────────────────

/** After an undo call: queue one notice per configured destination, keyed by the call. */
export async function queueUndoNotice(ref: CallRef, results: { target: string; result: string; change: string }[]): Promise<number> {
  "use step";
  const cfg = config().notify;
  if (!cfg || (!cfg.slack && !cfg.email)) return 0;
  const { enqueue, undoNotice } = await import("./notify.ts");
  const notice = undoNotice(results, { actor: ref.actor, timelineUrl: cfg.timelineUrl });
  if (!notice) return 0;
  return (await enqueue((await deps()).db, cfg, `undo:${ref.sessionId}:${ref.callId}`, notice)).length;
}

/**
 * Right after queueing: try to send now, so a notice does not wait for the schedule (every 15
 * minutes, Vercel Hobby's shortest). Safe to repeat: rows are leased, and a retry looks for an
 * earlier delivery first. Whatever fails here stays pending for the schedule.
 */
export async function sendNoticesNow(): Promise<void> {
  "use step";
  const cfg = config().notify;
  if (!cfg || (!cfg.slack && !cfg.email)) return;
  try {
    const { dispatch, slackPort } = await import("./notify.ts");
    const d = await deps();
    await dispatch(d.db, { slack: cfg.slack ? slackPort(cfg.slack) : null, email: d.email }, { limit: 5 });
  } catch (err) {
    console.error("[rewind] could not send undo notices now; the schedule will retry", err);
  }
}
