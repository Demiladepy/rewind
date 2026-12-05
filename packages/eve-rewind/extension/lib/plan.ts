/**
 * Preview mode: "show me what you would do before you do it".
 *
 * While a session is in preview, record writes are journalled as `planned` and nothing external
 * changes. The person sees the whole plan as a list of diffs, then applies it or throws it away.
 * Applying re-reads each record first: a plan never lands on top of an edit made after it was
 * drawn up (that entry is reported `not_applied` instead).
 *
 * Writes Rewind cannot plan (Linear, email) are refused while preview is on, so a preview never
 * changes anything behind the person's back.
 */
import { plannedInSession, updateEntry } from "./journal.ts";
import { applyCreateEntry, applyRecordEntry, recordAdapterOf, type RecordDeps, type RecordWriteResult } from "./records.ts";
import type { Db, JournalEntry } from "./types.ts";

export async function inPreview(db: Db, sessionId: string): Promise<boolean> {
  const r = await db.query("select 1 from rewind_plan_mode where session_id = $1", [sessionId]);
  return (r.rowCount ?? r.rows.length) > 0;
}

export async function startPreview(db: Db, sessionId: string): Promise<void> {
  await db.query("insert into rewind_plan_mode (session_id) values ($1) on conflict do nothing", [sessionId]);
}

export async function endPreview(db: Db, sessionId: string): Promise<void> {
  await db.query("delete from rewind_plan_mode where session_id = $1", [sessionId]);
}

export const PREVIEW_REFUSAL =
  "Refused: preview mode is on, and this kind of change cannot be planned (it would happen right away). Finish the preview first (apply or discard it), or ask the person.";

export interface PlanItem {
  entryId: string;
  target: string;
  system: string;
  change: string;
}

export function planItems(entries: JournalEntry[]): PlanItem[] {
  return entries.map((e) => ({ entryId: e.id, target: e.targetLabel ?? e.targetId, system: e.targetSystem, change: e.summary }));
}

export async function currentPlan(db: Db, sessionId: string): Promise<PlanItem[]> {
  return planItems(await plannedInSession(db, sessionId));
}

/** Apply one planned entry. Entries are applied one at a time so a person can watch the plan land. */
export async function applyPlanned(deps: RecordDeps, entry: JournalEntry): Promise<RecordWriteResult> {
  const a = recordAdapterOf(deps, entry);
  if (!a) {
    const u = await updateEntry(deps.db, entry.id, { status: "not_applied", note: `Not applied: ${entry.targetSystem} is no longer configured.` }, ["planned"]);
    return { ok: false, entryId: entry.id, class: entry.class, status: u?.status ?? "not_applied", changed: false, summary: entry.summary, undoable: false, note: u?.note ?? undefined };
  }
  return entry.targetKind === "record_created" ? applyCreateEntry(deps, entry, a) : applyRecordEntry(deps, entry, a);
}

/** Throw the plan away. Nothing external was changed, so there is nothing to undo. */
export async function discardPlan(db: Db, sessionId: string, ids?: readonly string[]): Promise<number> {
  const r = await db.query(
    `update rewind_journal set status = 'not_applied', note = 'Discarded from a preview: never applied.', updated_at = now()
     where session_id = $1 and status = 'planned' and ($2::uuid[] is null or id = any($2::uuid[]))`,
    [sessionId, ids ?? null],
  );
  return r.rowCount ?? 0;
}
