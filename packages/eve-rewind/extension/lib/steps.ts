/**
 * Durable steps for the undo workflow. Workflow bodies replay without process.env or Node APIs,
 * so every journal query, Linear call, and config read happens here, inside "use step".
 */
import { selectForUndo, type Scope } from "./journal.ts";
import { sweep } from "./recover.ts";
import { deps } from "./runtime.ts";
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
  req: { scope: "last_turn" | "entries" | "since"; entryIds?: string[]; since?: string; tools?: string[]; allSessions?: boolean },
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
  } else if (req.scope === "since") {
    if (!req.since || Number.isNaN(Date.parse(req.since))) throw new Error("scope 'since' needs an ISO 8601 time");
    scope = { kind: "since", since: new Date(req.since).toISOString(), sessionId: req.allSessions ? undefined : ref.sessionId };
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
