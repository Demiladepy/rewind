/**
 * The undo window: what the agent changed recently that can still be undone, for a daily digest,
 * and expiry for previews nobody applied.
 *
 * Read-only except `expirePreviews`, which only touches Rewind's own tables: a preview never
 * changed anything external, so expiring one is the same as discarding it.
 */
import type { Db, JournalEntry } from "./types.ts";
import { list } from "./journal.ts";

export interface WindowItem {
  id: string;
  n: number;
  sessionId: string;
  createdAt: string;
  tool: string;
  class: JournalEntry["class"];
  target: string;
  summary: string;
  /** Still undoable now: landed, not already undone, and not irreversible. */
  undoable: boolean;
}

export interface UndoWindow {
  since: string;
  until: string;
  items: WindowItem[];
  undoable: number;
  irreversible: number;
  alreadyUndone: number;
}

const LANDED = new Set(["verified", "drifted"]);

/** Changes made in the last `hours` (default 24), oldest first, numbered for "undo 2". */
export async function undoWindow(db: Db, o: { hours?: number; now?: Date; limit?: number } = {}): Promise<UndoWindow> {
  const now = o.now ?? new Date();
  const since = new Date(now.getTime() - (o.hours ?? 24) * 3600_000);
  const rows = (await list(db, { since: since.toISOString(), limit: o.limit ?? 1000 })).filter((e) => !e.rewindOf && new Date(e.createdAt) <= now);
  const changes = rows.filter((e) => LANDED.has(e.status) || e.status === "rewound").reverse();
  const items = changes
    .filter((e) => LANDED.has(e.status))
    .map((e, i) => ({
      id: e.id,
      n: i + 1,
      sessionId: e.sessionId,
      createdAt: e.createdAt,
      tool: e.tool,
      class: e.class,
      target: e.targetLabel ?? e.targetId,
      summary: e.summary,
      undoable: e.class !== "irreversible",
    }));
  return {
    since: since.toISOString(),
    until: now.toISOString(),
    items,
    undoable: items.filter((i) => i.undoable).length,
    irreversible: items.filter((i) => !i.undoable).length,
    alreadyUndone: changes.filter((e) => e.status === "rewound").length,
  };
}

/** A short plain-text digest, or null when there is nothing to report. */
export function digestText(w: UndoWindow, o: { timelineUrl?: string; hours?: number } = {}): string | null {
  if (w.items.length === 0) return null;
  const hours = o.hours ?? Math.round((Date.parse(w.until) - Date.parse(w.since)) / 3600_000);
  const lines = [
    `Undo window: ${w.items.length} change${w.items.length === 1 ? "" : "s"} by the agent in the last ${hours} h, ${w.undoable} still undoable.`,
    "",
    ...w.items.map((i) => `${i.n}. ${i.summary}${i.undoable ? "" : " (cannot be undone)"}  [${i.id}]`),
  ];
  if (w.alreadyUndone) lines.push("", `${w.alreadyUndone} other change${w.alreadyUndone === 1 ? " was" : "s were"} already undone.`);
  lines.push("", `Reply "undo 2" or "undo 1, 3" to put changes back${o.timelineUrl ? `, or open the timeline: ${o.timelineUrl}` : ""}.`);
  return lines.join("\n");
}

/**
 * Discard previews started more than `hours` ago (default 24) and never applied. Returns how many
 * sessions and planned changes were expired.
 */
export async function expirePreviews(db: Db, o: { hours?: number } = {}): Promise<{ sessions: number; discarded: number }> {
  const hours = o.hours ?? 24;
  const stale = await db.query<{ session_id: string }>(
    "delete from rewind_plan_mode where started_at < now() - $1::interval returning session_id",
    [`${hours} hours`],
  );
  let discarded = 0;
  for (const { session_id } of stale.rows) {
    const r = await db.query(
      `update rewind_journal set status = 'not_applied', note = $2, updated_at = now()
        where session_id = $1 and status = 'planned'`,
      [session_id, `Discarded: the preview expired after ${hours} h without being applied. Nothing was changed.`],
    );
    discarded += r.rowCount ?? 0;
  }
  return { sessions: stale.rowCount ?? 0, discarded };
}
