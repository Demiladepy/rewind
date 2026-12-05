/**
 * Everyday records: calendar events, inbox threads, email drafts, spreadsheet ranges, files and
 * notes. Each kind is defined once here (fields, what can be written, what "delete" means), and
 * both the Postgres stand-in and the real adapters (Google, Notion) use the same field names, so
 * the agent sees the same shape whichever is configured.
 */
import type { RecordAdapter } from "./records.ts";
import { simulatorRecords, type SimRecordOptions } from "./records-sim.ts";
import type { Db } from "./types.ts";

export interface KindSpec {
  kind: string;
  noun: string;
  about: string;
  writable: readonly string[];
  deletePatch?: Record<string, unknown>;
  createdFields?: readonly string[];
  /** Fields a new record starts with, e.g. a new event is confirmed. */
  createDefaults?: Record<string, unknown>;
  searchFields?: readonly string[];
  label: (f: Record<string, unknown>) => string;
  norm?: RecordAdapter["norm"];
  show?: RecordAdapter["show"];
  note?: string;
}

const sortedSet = (field: string, sets: readonly string[]) => (f: string, v: unknown) =>
  sets.includes(f) && Array.isArray(v) ? [...new Set(v.map(String))].sort() : f === field ? v : v;

export const EVENT: KindSpec = {
  kind: "event",
  noun: "event",
  about:
    "A calendar event. Fields: summary, start and end (ISO 8601 date-times with offset), location, description, attendees (email addresses), status (confirmed or cancelled). Deleting cancels it; undo restores it.",
  writable: ["summary", "start", "end", "location", "description", "attendees"],
  deletePatch: { status: "cancelled" },
  createdFields: ["summary", "start", "end", "location", "attendees"],
  createDefaults: { status: "confirmed", attendees: [] },
  searchFields: ["summary", "location", "description", "start"],
  label: (f) => `"${f.summary ?? "(no title)"}"${f.start ? ` (${String(f.start).slice(0, 16).replace("T", " ")})` : ""}`,
  norm: sortedSet("attendees", ["attendees"]),
  note: "Reversible. Attendees are not notified by Rewind's changes or its undo.",
};

export const THREAD: KindSpec = {
  kind: "thread",
  noun: "email thread",
  about:
    "An email thread. Fields: subject, from, snippet, date, labels (e.g. INBOX, UNREAD, STARRED, or your own label names), trashed. To archive, send the current labels without INBOX (keep the others, e.g. UNREAD); to mark read, send them without UNREAD. Deleting moves it to trash; undo brings it back. Read-only: subject, from, snippet, date.",
  writable: ["labels", "trashed"],
  deletePatch: { trashed: true },
  searchFields: ["subject", "from", "snippet", "labels"],
  label: (f) => `"${f.subject ?? "(no subject)"}" from ${f.from ?? "?"}`,
  norm: sortedSet("labels", ["labels"]),
};

export const DRAFT: KindSpec = {
  kind: "draft",
  noun: "email draft",
  about:
    "An email draft (not sent). Fields: to (addresses), subject, body. Creating one sends nothing; undo deletes it. Sending is a separate, irreversible action.",
  writable: ["to", "subject", "body"],
  createdFields: ["to", "subject", "body"],
  searchFields: ["subject", "to"],
  label: (f) => `draft "${f.subject ?? ""}" to ${Array.isArray(f.to) ? f.to.join(", ") : f.to ?? "?"}`,
};

export const RANGE: KindSpec = {
  kind: "range",
  noun: "spreadsheet range",
  about:
    "Cells in a spreadsheet, addressed as 'Sheet!A1:C5'. Field: values (rows of cell values, as shown). Writing replaces those cells; undo puts the old values back cell for cell. To read a range, get it by its address.",
  writable: ["values"],
  searchFields: [],
  label: (f) => String(f.range ?? "range"),
};

export const FILE: KindSpec = {
  kind: "file",
  noun: "file",
  about:
    "A file in cloud storage. Fields: name, folder (folder name), starred, trashed, type. Moving = change folder; deleting moves it to trash; undo restores name, folder and trash state.",
  writable: ["name", "folder", "starred"],
  deletePatch: { trashed: true },
  searchFields: ["name", "folder", "type"],
  label: (f) => `"${f.name ?? "file"}"`,
};

export const PAGE: KindSpec = {
  kind: "page",
  noun: "note",
  about:
    "A note or database page. Fields: title, status, tags (list), due (date), archived. Deleting archives it; undo brings it back. Creating a page is undone by archiving it.",
  writable: ["title", "status", "tags", "due"],
  deletePatch: { archived: true },
  createdFields: ["title", "status", "tags", "due"],
  createDefaults: { archived: false, tags: [] },
  searchFields: ["title", "status", "tags"],
  label: (f) => `"${f.title ?? "Untitled"}"`,
  norm: sortedSet("tags", ["tags"]),
};

/** The everyday systems as the stand-in names them. Real adapters use their own system names. */
export const LIFE_SIM: readonly { system: string; spec: KindSpec }[] = [
  { system: "calendar", spec: EVENT },
  { system: "mail", spec: THREAD },
  { system: "mail", spec: DRAFT },
  { system: "sheets", spec: RANGE },
  { system: "files", spec: FILE },
  { system: "notes", spec: PAGE },
];

export function simAdapter(db: Db, system: string, spec: KindSpec) {
  const o: SimRecordOptions = {
    system,
    kind: spec.kind,
    noun: spec.noun,
    about: spec.about,
    writable: spec.writable,
    deletePatch: spec.deletePatch,
    searchFields: spec.searchFields,
    label: spec.label,
    // A created record is removed by the same patch that deletes one; drafts are simply deleted.
    removePatch: spec.deletePatch,
    createdFields: spec.createdFields,
    norm: spec.norm,
    show: spec.show,
    note: spec.note,
  };
  return simulatorRecords(db, o);
}

/** Everyday records seeded from a fixture: `{ [system]: { [kind]: { [id]: fields } } }`. */
export type LifeFixture = Record<string, Record<string, Record<string, Record<string, unknown>>>>;

export async function seedLife(db: Db, fixture: LifeFixture): Promise<void> {
  await db.query("delete from rewind_sim_record where system = any($1::text[])", [[...new Set(LIFE_SIM.map((x) => x.system))]]);
  for (const { system, spec } of LIFE_SIM) {
    const rows = fixture[system]?.[spec.kind] ?? {};
    const a = simAdapter(db, system, spec);
    for (const [id, fields] of Object.entries(rows)) await a.seed(id, spec.kind === "range" ? { range: id, ...fields } : fields);
  }
}

/** Seed the stand-in with the demo data once, when it holds no everyday records yet. */
export async function seedLifeIfEmpty(db: Db, fixture: LifeFixture): Promise<boolean> {
  const r = await db.query("select 1 from rewind_sim_record where system = any($1::text[]) limit 1", [[...new Set(LIFE_SIM.map((x) => x.system))]]);
  if (r.rows.length > 0) return false;
  await seedLife(db, fixture);
  return true;
}
