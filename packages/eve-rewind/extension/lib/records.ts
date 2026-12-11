/**
 * The generic write path: Rewind for any system whose changes can be read back as named fields.
 *
 * A Calendar event, a Sheets range, a Gmail thread's labels, a Notion page, a Drive file, a Vercel
 * env var and a GitHub issue are all "records": something with an id and a few fields that a
 * person cares about. An adapter knows how to read and write one kind of record; this module gives
 * every adapter the guarantees the Linear path has:
 *
 *   1. read the before-state,
 *   2. journal an `intent` row BEFORE the external call,
 *   3. make the call,
 *   4. read the live state back and record `verified` or `drifted`;
 *   - undo restores the before-state only if each field still holds what the agent wrote, and
 *     asks a person otherwise (never a silent overwrite);
 *   - a crash between 2 and 4 is resolved by reading the live system, not by guessing.
 *
 * Deletion is a field too (`trashed`, `archived`, `status: "cancelled"`), so "delete" is
 * undoable wherever the system keeps a trash. Creation is compensable: undo removes what was
 * created, unless someone has worked on it since.
 */
import type { ReversibilityClass } from "./classify.ts";
import { fault } from "./fault.ts";
import { inputHash } from "./fields.ts";
import { byKey, insertEntry, sameInputThisTurn, updateEntry } from "./journal.ts";
import type { CallRef, Db, JournalEntry } from "./types.ts";

/** One kind of record in one system, e.g. Google Calendar events. */
export interface RecordAdapter {
  /** Journal `target_system`, e.g. "google_calendar". */
  readonly system: string;
  /** Kind of record, e.g. "event". `${system}/${kind}` is the adapter's key. */
  readonly kind: string;
  /** What a person calls one, e.g. "event". */
  readonly noun: string;
  /** "live" for the real API, "simulator" for the Postgres stand-in. Shown on the timeline. */
  readonly source: "live" | "simulator";
  /** For the model: what this kind of record is and what its fields mean. */
  readonly about: string;
  /** Fields the agent may set with `update`. */
  readonly writable: readonly string[];
  /** The patch that deletes a record (to trash, archive or cancel), so deletion is undoable. */
  readonly deletePatch?: Record<string, unknown>;
  /**
   * The patch that deletes this record, given its live fields, when deletion loses more than the
   * deletePatch's fields (a SQL row: every column), so the journal keeps all of it for undo.
   */
  deletePatchFor?(fields: Record<string, unknown>): Record<string, unknown>;
  /** Find records. `query` is free text; adapters search what makes sense (title, sender...). */
  list(query: string | undefined, limit: number): Promise<{ id: string; label: string; fields: Record<string, unknown> }[]>;
  /** Read a record's fields. `null` when it does not exist (or the caller cannot see it). */
  read(id: string): Promise<{ label: string; fields: Record<string, unknown> } | null>;
  /** Set some fields. Only the keys given change. */
  write(id: string, patch: Record<string, unknown>): Promise<void>;
  /** Create a record; returns its id. `key` is Rewind's idempotency key for this call. */
  create?(input: Record<string, unknown>, key: string): Promise<string>;
  /**
   * Find a record an interrupted `create` may have made, by the idempotency key it was given.
   * Without it, an interrupted creation is reported as unknown rather than guessed.
   */
  findCreated?(key: string): Promise<string | null>;
  /** Undo a creation: delete, trash or archive what was created. */
  remove?(id: string): Promise<void>;
  /** Fields compared to decide whether someone worked on a created record since. */
  readonly createdFields?: readonly string[];
  /**
   * Compare the fields recorded when the record was created (its entry's actualAfter) instead of
   * a fixed list: for connections, where each creation sets different fields.
   */
  readonly createdFieldsFromEntry?: boolean;
  /** Normalise a value for comparison (e.g. sort a set). Default: as is. */
  norm?(field: string, value: unknown): unknown;
  /** Show a value to a person. Default: JSON, shortened. */
  show?(field: string, value: unknown): string;
  /** A field's name for a person. Default: the field name. */
  fieldLabel?(field: string): string;
  /** Said once a write lands, e.g. "Undo puts the event back; attendees were already notified." */
  readonly note?: string;
}

export type RecordRegistry = ReadonlyMap<string, RecordAdapter>;

export const adapterKey = (system: string, kind: string) => `${system}/${kind}`;

/** What the record engine needs. Deps satisfies it; tests can pass less. */
export interface RecordDeps {
  db: Db;
  owner: string;
  records: RecordRegistry;
}

export interface RecordWriteResult {
  ok: boolean;
  entryId: string | null;
  class: ReversibilityClass;
  status: JournalEntry["status"] | "no_change" | "refused";
  changed: boolean;
  summary: string;
  undoable: boolean;
  note?: string;
  actual?: Record<string, unknown> | null;
}

export const recordKey = (c: CallRef) => `${c.sessionId}:${c.turnId}:${c.callId}`;

// ── Values ────────────────────────────────────────────────────────────────────────────────────────

function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as object).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function normField(a: RecordAdapter, field: string, value: unknown): unknown {
  const v = value === undefined ? null : value;
  return a.norm ? a.norm(field, v) : v;
}

export function sameRecordValue(a: RecordAdapter, field: string, x: unknown, y: unknown): boolean {
  return canonical(normField(a, field, x)) === canonical(normField(a, field, y));
}

export function pickFields(a: RecordAdapter, from: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = normField(a, f, from[f]);
  return out;
}

const sameAll = (a: RecordAdapter, fields: readonly string[], x: Record<string, unknown>, y: Record<string, unknown>) =>
  fields.every((f) => sameRecordValue(a, f, x[f], y[f]));

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-08T15:00:00+01:00" as "Tue 8 Dec 15:00", in the time it was written in (no time zone conversion). */
export function showDateTime(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return `${DAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]} ${d} ${MONTHS[mo - 1]} ${m[4]}:${m[5]}`;
}

export function showValue(a: RecordAdapter, field: string, value: unknown): string {
  if (a.show) return a.show(field, value);
  if (value === null || value === undefined || value === "") return "(none)";
  if (typeof value === "string") {
    const when = showDateTime(value);
    if (when) return when;
  }
  if (Array.isArray(value) && value.every((x) => typeof x === "string" || typeof x === "number")) return value.length ? value.join(", ") : "(none)";
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

export function describeRecordChange(a: RecordAdapter, label: string, fields: readonly string[], before: Record<string, unknown>, after: Record<string, unknown>): string {
  const parts = fields.map((f) => `${a.fieldLabel?.(f) ?? f}: ${showValue(a, f, before[f])} → ${showValue(a, f, after[f])}`);
  return `${label} ${parts.join("; ")}`;
}

function adapterFor(deps: RecordDeps, e: Pick<JournalEntry, "targetSystem" | "targetKind" | "fields">, kind?: string): RecordAdapter | null {
  const k = kind ?? recordKindOf(e as JournalEntry);
  return k ? deps.records.get(adapterKey(e.targetSystem, k)) ?? null : null;
}

/** Record entries keep their kind in `note`-free metadata: the before/intended blobs carry `$kind`. */
export function recordKindOf(e: JournalEntry): string | null {
  const k = (e.intendedAfter as Record<string, unknown> | null)?.$kind ?? (e.before as Record<string, unknown> | null)?.$kind;
  return typeof k === "string" ? k : null;
}

const withKind = (kind: string, v: Record<string, unknown>) => ({ ...v, $kind: kind });
const withoutKind = (v: Record<string, unknown> | null): Record<string, unknown> => {
  const { $kind: _k, ...rest } = v ?? {};
  return rest;
};

function result(e: JournalEntry, extra: Partial<RecordWriteResult> = {}): RecordWriteResult {
  const landed = e.status === "verified" || e.status === "drifted";
  return {
    ok: landed,
    entryId: e.id,
    class: e.class,
    status: e.status,
    changed: landed,
    summary: e.summary,
    undoable: e.class !== "irreversible" && landed,
    note: e.note ?? undefined,
    ...extra,
  };
}

// ── Probing (crash recovery and retries) ─────────────────────────────────────────────────────────

export type RecordProbe =
  | { state: "landed"; actual: Record<string, unknown> }
  | { state: "not_landed"; actual: Record<string, unknown> | null }
  | { state: "unknown"; actual: Record<string, unknown> | null; reason: string };

/** Read the live system to find out whether a record entry's write happened. Reads only. */
export async function probeRecord(deps: RecordDeps, e: JournalEntry): Promise<RecordProbe> {
  const a = adapterFor(deps, e);
  if (!a) return { state: "unknown", actual: null, reason: `no adapter is configured for ${e.targetSystem}` };
  const intended = withoutKind(e.intendedAfter);
  if (e.targetKind === "record") {
    const live = await a.read(e.targetId);
    if (!live) return { state: "unknown", actual: null, reason: `the ${a.noun} no longer exists` };
    const actual = pickFields(a, live.fields, e.fields);
    if (sameAll(a, e.fields, actual, intended)) return { state: "landed", actual };
    if (e.before && sameAll(a, e.fields, actual, withoutKind(e.before))) return { state: "not_landed", actual };
    return { state: "unknown", actual, reason: "the live value matches neither the before nor the intended state" };
  }
  if (e.targetKind === "record_created") {
    if (e.rewindOf) {
      // The undo of a creation removed it: landed if it is gone (or reads as removed).
      const live = await a.read(e.targetId);
      return live === null || removedState(a, live.fields) ? { state: "landed", actual: { removed: true } } : { state: "not_landed", actual: { removed: false } };
    }
    let id: string | null = e.targetId && !e.targetId.startsWith("pending:") ? e.targetId : null;
    if (!id && a.findCreated) id = await a.findCreated(e.idempotencyKey);
    if (!id) {
      return a.findCreated
        ? { state: "not_landed", actual: null }
        : { state: "unknown", actual: null, reason: `the ${a.noun} service cannot be asked whether this creation happened` };
    }
    const live = await a.read(id);
    return live ? { state: "landed", actual: { id, ...pickFields(a, live.fields, a.createdFields ?? []) } } : { state: "not_landed", actual: null };
  }
  return { state: "unknown", actual: null, reason: `not a record entry (${e.targetKind})` };
}

/** Fields that mark a record as removed (trash, archive, cancelled), when an adapter uses them. */
function removedState(a: RecordAdapter, fields: Record<string, unknown>): boolean {
  if (a.deletePatch && Object.entries(a.deletePatch).every(([k, v]) => sameRecordValue(a, k, fields[k], v))) return true;
  return fields.exists === false || fields.trashed === true || fields.archived === true || fields.status === "cancelled" || fields.deleted === true;
}

/** Probe an unresolved record entry and record the truth. */
export async function resolveRecord(deps: RecordDeps, e: JournalEntry, by: string): Promise<{ entry: JournalEntry; outcome: "landed" | "not_landed" | "unknown"; reason?: string }> {
  const p = await probeRecord(deps, e);
  const kind = recordKindOf(e) ?? "";
  if (p.state === "landed") {
    const id = typeof p.actual.id === "string" ? p.actual.id : null;
    if (id && e.targetKind === "record_created" && e.targetId !== id) await deps.db.query("update rewind_journal set target_id = $2 where id = $1", [e.id, id]);
    const updated = await updateEntry(
      deps.db,
      e.id,
      {
        status: "verified",
        actualAfter: withKind(kind, p.actual),
        resolvedBy: by,
        note: "A restart cut this off before its outcome was recorded. Rewind read the live system: it had landed, so it was not repeated.",
      },
      ["intent", "unknown"],
    );
    if (updated && e.rewindOf) {
      await updateEntry(deps.db, e.rewindOf, { status: "rewound", resolvedBy: by }, ["verified", "drifted", "rewind_conflict", "unknown", "intent"]);
    }
    return { entry: (updated ?? (await reread(deps, e.id)))!, outcome: "landed" };
  }
  if (p.state === "not_landed") {
    const updated = await updateEntry(
      deps.db,
      e.id,
      { status: "not_applied", actualAfter: p.actual ? withKind(kind, p.actual) : null, resolvedBy: by, note: "A restart cut this off before its outcome was recorded. Rewind read the live system: it had not landed." },
      ["intent", "unknown"],
    );
    return { entry: (updated ?? (await reread(deps, e.id)))!, outcome: "not_landed" };
  }
  const updated = await updateEntry(
    deps.db,
    e.id,
    { status: "unknown", actualAfter: p.actual ? withKind(kind, p.actual) : null, resolvedBy: by, note: `Interrupted, and Rewind cannot tell whether it landed: ${p.reason}.` },
    ["intent", "unknown"],
  );
  return { entry: (updated ?? (await reread(deps, e.id)))!, outcome: "unknown", reason: p.reason };
}

async function reread(deps: RecordDeps, id: string): Promise<JournalEntry | null> {
  const { byId } = await import("./journal.ts");
  return byId(deps.db, id);
}

/** If this exact call already journalled something, finish or report it instead of writing again. */
async function resumeExisting(deps: RecordDeps, e: JournalEntry): Promise<RecordWriteResult | "write"> {
  if (e.status === "not_applied") {
    await updateEntry(deps.db, e.id, { status: "intent", resolvedBy: null, note: null });
    return "write";
  }
  if (e.status === "planned") return "write";
  if (e.status !== "intent" && e.status !== "unknown") {
    const recovered = e.resolvedBy === "recovery" || e.resolvedBy === "retry";
    return result(e, {
      note: recovered
        ? "This call was interrupted by a restart after the write landed. Rewind read the live system, confirmed it, and did not repeat it."
        : "This call already ran; returning its recorded outcome.",
    });
  }
  if (e.status === "intent" && e.owner === deps.owner && Date.now() - Date.parse(e.updatedAt) < 120_000) {
    return { ...result(e), status: "refused", note: "This exact call is already running in this process. Not writing twice." };
  }
  const r = await resolveRecord(deps, e, "retry");
  if (r.outcome === "landed") return result(r.entry, { note: "A retry found the earlier attempt had already landed. Nothing was written twice." });
  if (r.outcome === "unknown") return result(r.entry);
  await updateEntry(deps.db, e.id, { status: "intent", resolvedBy: null, note: null });
  return "write";
}

// ── Writes ───────────────────────────────────────────────────────────────────────────────────────

export interface WriteRecordRequest {
  tool: string;
  adapter: RecordAdapter;
  id: string;
  patch: Record<string, unknown>;
  /** Default "reversible". Use "compensable" when the change leaves traces (e.g. notifications). */
  class?: ReversibilityClass;
  /** Plan only: journal as `planned` without calling the system (preview mode). */
  plan?: boolean;
}

/** Set fields on a record. Reversible by default. */
export async function writeRecord(deps: RecordDeps, call: CallRef, req: WriteRecordRequest): Promise<RecordWriteResult> {
  const a = req.adapter;
  const fields = Object.keys(req.patch);
  if (fields.length === 0) throw new Error("Nothing to change");

  const prior = await byKey(deps.db, recordKey(call));
  if (prior && prior.status !== "not_applied" && prior.status !== "planned") {
    const r = await resumeExisting(deps, prior);
    if (r !== "write") return r;
  }

  const live = await a.read(req.id);
  if (!live) throw new Error(`${a.noun} ${req.id} not found`);
  const before = pickFields(a, live.fields, fields);
  const intended: Record<string, unknown> = {};
  for (const f of fields) intended[f] = normField(a, f, req.patch[f]);
  const summary = describeRecordChange(a, live.label, fields, before, intended);
  if (sameAll(a, fields, before, intended)) {
    return { ok: true, entryId: null, class: req.class ?? "reversible", status: "no_change", changed: false, summary: `${live.label}: already in that state`, undoable: false };
  }

  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: recordKey(call),
    tool: req.tool,
    class: req.class ?? "reversible",
    targetSystem: a.system,
    targetKind: "record",
    targetId: req.id,
    targetLabel: live.label,
    fields,
    before: withKind(a.kind, before),
    intendedAfter: withKind(a.kind, intended),
    status: req.plan ? "planned" : "intent",
    owner: deps.owner,
    summary,
  });
  if (req.plan) {
    return { ok: true, entryId: entry.id, class: entry.class, status: "planned", changed: false, summary, undoable: false, note: "Planned, not applied. Nothing has changed yet: a person reviews the plan first." };
  }
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }
  return applyRecordEntry(deps, entry, a);
}

/** Make the external call for an `intent` (or approved `planned`) record entry, then verify. */
export async function applyRecordEntry(deps: RecordDeps, entry: JournalEntry, a: RecordAdapter): Promise<RecordWriteResult> {
  if (entry.status === "planned") await updateEntry(deps.db, entry.id, { status: "intent", owner: deps.owner });
  const fields = entry.fields;
  const before = withoutKind(entry.before);
  const intended = withoutKind(entry.intendedAfter);
  if (entry.status === "planned") {
    // The plan was made earlier: if the record moved since, do not apply over someone's edit.
    const live = await a.read(entry.targetId);
    const now = live ? pickFields(a, live.fields, fields) : null;
    if (!now || !sameAll(a, fields, now, before)) {
      const u = await updateEntry(deps.db, entry.id, {
        status: "not_applied",
        actualAfter: now ? withKind(a.kind, now) : null,
        note: `Not applied: the ${a.noun} changed after the plan was made, so the plan no longer matches it.`,
      });
      return result(u!, { ok: false });
    }
  }
  fault("after-intent", entry.targetLabel ?? entry.targetId);
  const patch: Record<string, unknown> = {};
  for (const f of fields) patch[f] = intended[f];
  try {
    await a.write(entry.targetId, patch);
  } catch (err) {
    const r = await resolveRecord(deps, { ...entry, status: "intent" }, "write-error");
    if (r.outcome === "landed") return result(r.entry, { note: `${a.system} reported an error, but the change is live. Recorded as landed.` });
    if (r.outcome === "not_landed") await updateEntry(deps.db, entry.id, { status: "not_applied", note: `Failed: ${(err as Error).message}` });
    throw err;
  }
  fault("after-write", entry.targetLabel ?? entry.targetId);
  const live = await a.read(entry.targetId);
  const actual = live ? pickFields(a, live.fields, fields) : null;
  const ok = actual !== null && sameAll(a, fields, actual, intended);
  const updated = await updateEntry(deps.db, entry.id, {
    status: ok ? "verified" : "drifted",
    actualAfter: actual ? withKind(a.kind, actual) : null,
    summary: ok ? entry.summary : describeRecordChange(a, entry.targetLabel ?? entry.targetId, fields, before, actual ?? intended),
    note: ok
      ? a.note ?? null
      : `Drift: ${a.system} holds a different value than Rewind wrote. Undo restores the before-state from what it actually holds.`,
  });
  return result(updated!, ok ? {} : { actual });
}

export interface CreateRecordRequest {
  tool: string;
  adapter: RecordAdapter;
  input: Record<string, unknown>;
  /** Shown to a person, e.g. `event "Dentist" on Fri 3pm`. */
  label: string;
  plan?: boolean;
}

/** Create a record. Compensable: undo removes it, unless someone worked on it since. */
export async function createRecord(deps: RecordDeps, call: CallRef, req: CreateRecordRequest): Promise<RecordWriteResult> {
  const a = req.adapter;
  if (!a.create || !a.remove) throw new Error(`${a.system} ${a.noun}s cannot be created through Rewind`);
  const hash = inputHash(req.tool, req.input);
  const prior = await sameInputThisTurn(deps.db, call, hash);
  if (prior && prior.idempotencyKey !== recordKey(call) && prior.status !== "planned") {
    return {
      ok: false,
      entryId: prior.id,
      class: "compensable",
      status: "refused",
      changed: false,
      summary: prior.summary,
      undoable: false,
      note: `Refused: an identical call already ran in this turn (entry ${prior.id}, status ${prior.status}). Repeating it would create a duplicate. Ask the person before trying again.`,
    };
  }
  const key = recordKey(call);
  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: key,
    tool: req.tool,
    class: "compensable",
    targetSystem: a.system,
    targetKind: "record_created",
    targetId: `pending:${key}`,
    targetLabel: req.label,
    intendedAfter: withKind(a.kind, req.input),
    status: req.plan ? "planned" : "intent",
    inputHash: hash,
    owner: deps.owner,
    summary: `${a.noun} created: ${req.label}`,
  });
  if (req.plan) {
    return { ok: true, entryId: entry.id, class: "compensable", status: "planned", changed: false, summary: entry.summary, undoable: false, note: "Planned, not applied." };
  }
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }
  return applyCreateEntry(deps, entry, a);
}

export async function applyCreateEntry(deps: RecordDeps, entry: JournalEntry, a: RecordAdapter): Promise<RecordWriteResult> {
  if (entry.status === "planned") await updateEntry(deps.db, entry.id, { status: "intent", owner: deps.owner });
  fault("after-intent", entry.targetLabel ?? "create");
  let id: string;
  try {
    id = await a.create!(withoutKind(entry.intendedAfter), entry.idempotencyKey);
  } catch (err) {
    const r = await resolveRecord(deps, { ...entry, status: "intent" }, "write-error");
    if (r.outcome === "landed") return result(r.entry);
    throw err;
  }
  await deps.db.query("update rewind_journal set target_id = $2 where id = $1", [entry.id, id]);
  fault("after-write", entry.targetLabel ?? "create");
  const live = await a.read(id);
  const updated = await updateEntry(deps.db, entry.id, {
    status: live ? "verified" : "unknown",
    actualAfter: live ? withKind(a.kind, { id, ...pickFields(a, live.fields, a.createdFields ?? []) }) : null,
    note: live
      ? a.note ?? `Compensable: undo removes the ${a.noun}; anyone notified has already seen it.`
      : `${a.system} accepted the ${a.noun} but it could not be read back.`,
  });
  return result({ ...updated!, targetId: id });
}

// ── Undo ─────────────────────────────────────────────────────────────────────────────────────────

export interface RecordConflictField {
  field: string;
  label: string;
  before: string;
  agentWrote: string;
  liveNow: string;
}

export interface RecordUndoPlan {
  /** What to do. `conflict`: someone changed it since; `already`: nothing left to restore. */
  kind: "restore" | "remove" | "conflict" | "already" | "failed";
  detail?: string;
  conflict?: RecordConflictField[];
  fields?: string[];
  before?: Record<string, unknown>;
  intended?: Record<string, unknown>;
  summary?: string;
  apply?: () => Promise<void>;
  verify?: () => Promise<{ ok: boolean; actual: Record<string, unknown> | null }>;
}

/**
 * Work out how to undo a record entry, reading the live record first. Pure planning plus reads:
 * the caller journals the undo and runs `apply`.
 */
export async function planRecordUndo(deps: RecordDeps, e: JournalEntry, mode: "safe" | "overwrite"): Promise<RecordUndoPlan> {
  const a = adapterFor(deps, e);
  if (!a) return { kind: "failed", detail: `No adapter is configured for ${e.targetSystem}, so Rewind cannot reach it to undo.` };
  const label = e.targetLabel ?? e.targetId;
  if (e.targetKind === "record") {
    const live = await a.read(e.targetId);
    if (!live) return { kind: "failed", detail: `The ${a.noun} no longer exists.` };
    const before = withoutKind(e.before);
    const wrote = withoutKind(e.actualAfter ?? e.intendedAfter);
    const now = pickFields(a, live.fields, e.fields);
    const conflicts = e.fields.filter((f) => !sameRecordValue(a, f, now[f], before[f]) && !sameRecordValue(a, f, now[f], wrote[f]));
    if (conflicts.length > 0 && mode === "safe") {
      return {
        kind: "conflict",
        detail: "Someone changed this after the agent did. Rewind did not overwrite it.",
        conflict: conflicts.map((f) => ({
          field: f,
          label: a.fieldLabel?.(f) ?? f,
          before: showValue(a, f, before[f]),
          agentWrote: showValue(a, f, wrote[f]),
          liveNow: showValue(a, f, now[f]),
        })),
      };
    }
    const toRestore = e.fields.filter((f) => !sameRecordValue(a, f, now[f], before[f]));
    if (toRestore.length === 0) return { kind: "already", detail: `The ${a.noun} is already back in its before-state.` };
    const patch: Record<string, unknown> = {};
    for (const f of toRestore) patch[f] = before[f];
    return {
      kind: "restore",
      fields: toRestore,
      before: withKind(a.kind, pickFields(a, now, toRestore)),
      intended: withKind(a.kind, pickFields(a, patch, toRestore)),
      summary:
        describeRecordChange(a, label, toRestore, now, { ...now, ...patch }) +
        (mode === "overwrite" && conflicts.length ? " (overwrote a later edit, as the person chose)" : ""),
      apply: () => a.write(e.targetId, patch),
      verify: async () => {
        const after = await a.read(e.targetId);
        const actual = after ? pickFields(a, after.fields, toRestore) : null;
        return { ok: actual !== null && sameAll(a, toRestore, actual, before), actual };
      },
    };
  }
  if (e.targetKind === "record_created") {
    if (!a.remove) return { kind: "failed", detail: `${a.system} ${a.noun}s cannot be removed through Rewind.` };
    const live = e.targetId.startsWith("pending:") ? null : await a.read(e.targetId);
    if (!live || removedState(a, live.fields)) return { kind: "already", detail: `The ${a.noun} is already gone.` };
    const wrote = withoutKind(e.actualAfter);
    const fields = a.createdFieldsFromEntry ? Object.keys(wrote).filter((k) => k !== "id") : a.createdFields ?? [];
    const now = pickFields(a, live.fields, fields);
    const changed = fields.filter((f) => f in wrote && !sameRecordValue(a, f, now[f], wrote[f]));
    if (changed.length > 0 && mode === "safe") {
      return {
        kind: "conflict",
        detail: `Someone worked on this ${a.noun} after the agent created it. Rewind did not remove it.`,
        conflict: changed.map((f) => ({
          field: f,
          label: a.fieldLabel?.(f) ?? f,
          before: "(did not exist)",
          agentWrote: showValue(a, f, wrote[f]),
          liveNow: showValue(a, f, now[f]),
        })),
      };
    }
    return {
      kind: "remove",
      fields: [],
      before: withKind(a.kind, { exists: true }),
      intended: withKind(a.kind, { exists: false }),
      summary: `${label} removed`,
      apply: () => a.remove!(e.targetId),
      verify: async () => {
        const after = await a.read(e.targetId);
        const gone = after === null || removedState(a, after.fields);
        return { ok: gone, actual: { exists: !gone } };
      },
    };
  }
  return { kind: "failed", detail: `Not a record entry (${e.targetKind}).` };
}

/** Find the adapter for an entry, for callers outside this module. */
export function recordAdapterOf(deps: RecordDeps, e: JournalEntry): RecordAdapter | null {
  return adapterFor(deps, e);
}
