import { randomUUID } from "node:crypto";
import type { ReversibilityClass } from "./classify.ts";
import type { CallRef, Db, EntryStatus, JournalEntry, TargetKind } from "./types.ts";
import { entryAttrs, traceEvent } from "./trace.ts";

const COLUMNS = `id, seq, created_at, updated_at, session_id, turn_id, call_id, idempotency_key, actor, tool,
  class, target_system, target_kind, target_id, target_label, fields, before, intended_after,
  actual_after, status, rewind_of, input_hash, owner, resolved_by, summary, note`;

type Row = Record<string, unknown>;

function toEntry(r: Row): JournalEntry {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  return {
    id: String(r.id),
    seq: Number(r.seq),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    sessionId: String(r.session_id),
    turnId: String(r.turn_id),
    callId: String(r.call_id),
    idempotencyKey: String(r.idempotency_key),
    actor: (r.actor as string) ?? null,
    tool: String(r.tool),
    class: r.class as ReversibilityClass,
    targetSystem: r.target_system as JournalEntry["targetSystem"],
    targetKind: r.target_kind as TargetKind,
    targetId: String(r.target_id),
    targetLabel: (r.target_label as string) ?? null,
    fields: (r.fields as string[]) ?? [],
    before: (r.before as Record<string, unknown>) ?? null,
    intendedAfter: (r.intended_after as Record<string, unknown>) ?? null,
    actualAfter: (r.actual_after as Record<string, unknown>) ?? null,
    status: r.status as EntryStatus,
    rewindOf: (r.rewind_of as string) ?? null,
    inputHash: (r.input_hash as string) ?? null,
    owner: (r.owner as string) ?? null,
    resolvedBy: (r.resolved_by as string) ?? null,
    summary: String(r.summary ?? ""),
    note: (r.note as string) ?? null,
  };
}

export interface NewEntry {
  call: CallRef;
  idempotencyKey: string;
  tool: string;
  class: ReversibilityClass;
  targetSystem: JournalEntry["targetSystem"];
  targetKind: TargetKind;
  targetId: string;
  targetLabel?: string | null;
  fields?: string[];
  before?: Record<string, unknown> | null;
  intendedAfter?: Record<string, unknown> | null;
  status: EntryStatus;
  rewindOf?: string | null;
  inputHash?: string | null;
  owner: string;
  summary: string;
  note?: string | null;
}

/**
 * Insert a row. Returns the existing row instead when the idempotency key is already taken,
 * so a retried call finds the intent its earlier attempt wrote.
 */
export async function insertEntry(db: Db, e: NewEntry): Promise<{ entry: JournalEntry; existed: boolean }> {
  const id = randomUUID();
  const res = await db.query<Row>(
    `insert into rewind_journal (id, session_id, turn_id, call_id, idempotency_key, actor, tool, class,
       target_system, target_kind, target_id, target_label, fields, before, intended_after, status,
       rewind_of, input_hash, owner, summary, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
     on conflict (idempotency_key) do nothing
     returning ${COLUMNS}`,
    [
      id, e.call.sessionId, e.call.turnId, e.call.callId, e.idempotencyKey, e.call.actor, e.tool, e.class,
      e.targetSystem, e.targetKind, e.targetId, e.targetLabel ?? null, e.fields ?? [],
      json(e.before), json(e.intendedAfter), e.status, e.rewindOf ?? null, e.inputHash ?? null,
      e.owner, e.summary, e.note ?? null,
    ],
  );
  if (res.rows[0]) {
    const entry = toEntry(res.rows[0]);
    await traceEvent(`rewind.journal ${entry.status}`, entryAttrs(entry));
    return { entry, existed: false };
  }
  const existing = await byKey(db, e.idempotencyKey);
  if (!existing) throw new Error(`Journal insert for ${e.idempotencyKey} neither inserted nor found`);
  return { entry: existing, existed: true };
}

export interface EntryUpdate {
  status?: EntryStatus;
  actualAfter?: Record<string, unknown> | null;
  intendedAfter?: Record<string, unknown> | null;
  resolvedBy?: string | null;
  note?: string | null;
  summary?: string;
  owner?: string | null;
}

/**
 * Update a row. `onlyFrom` makes the update conditional on the current status, so two processes
 * resolving the same row cannot both win.
 */
export async function updateEntry(
  db: Db,
  id: string,
  u: EntryUpdate,
  onlyFrom?: EntryStatus[],
): Promise<JournalEntry | null> {
  const sets: string[] = ["updated_at = now()"];
  const params: unknown[] = [id];
  const add = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if (u.status !== undefined) add("status", u.status);
  if (u.actualAfter !== undefined) add("actual_after", json(u.actualAfter));
  if (u.intendedAfter !== undefined) add("intended_after", json(u.intendedAfter));
  if (u.resolvedBy !== undefined) add("resolved_by", u.resolvedBy);
  if (u.note !== undefined) add("note", u.note);
  if (u.summary !== undefined) add("summary", u.summary);
  if (u.owner !== undefined) add("owner", u.owner);
  let where = "id = $1";
  if (onlyFrom) {
    params.push(onlyFrom);
    where += ` and status = any($${params.length}::text[])`;
  }
  const res = await db.query<Row>(`update rewind_journal set ${sets.join(", ")} where ${where} returning ${COLUMNS}`, params);
  if (!res.rows[0]) return null;
  const entry = toEntry(res.rows[0]);
  if (u.status !== undefined) await traceEvent(`rewind.journal ${entry.status}`, entryAttrs(entry));
  return entry;
}

export async function byId(db: Db, id: string): Promise<JournalEntry | null> {
  const res = await db.query<Row>(`select ${COLUMNS} from rewind_journal where id = $1`, [id]);
  return res.rows[0] ? toEntry(res.rows[0]) : null;
}

export async function byKey(db: Db, key: string): Promise<JournalEntry | null> {
  const res = await db.query<Row>(`select ${COLUMNS} from rewind_journal where idempotency_key = $1`, [key]);
  return res.rows[0] ? toEntry(res.rows[0]) : null;
}

/** The undo row written for an entry, if any. */
export async function undoRowFor(db: Db, entryId: string): Promise<JournalEntry | null> {
  const res = await db.query<Row>(
    `select ${COLUMNS} from rewind_journal where rewind_of = $1 order by seq desc limit 1`,
    [entryId],
  );
  return res.rows[0] ? toEntry(res.rows[0]) : null;
}

/** External writes counted toward the blast radius: reversible and compensable, not undo rows. */
export async function writesThisTurn(db: Db, sessionId: string, turnId: string): Promise<number> {
  const res = await db.query<{ n: string }>(
    `select count(*)::text as n from rewind_journal
      where session_id = $1 and turn_id = $2 and rewind_of is null
        and class in ('reversible', 'compensable') and status <> 'planned'`,
    [sessionId, turnId],
  );
  return Number(res.rows[0]?.n ?? 0);
}

/** A creation with the same input already journalled in this turn (guards against repeats). */
export async function sameInputThisTurn(db: Db, call: CallRef, hash: string): Promise<JournalEntry | null> {
  const res = await db.query<Row>(
    `select ${COLUMNS} from rewind_journal
      where session_id = $1 and turn_id = $2 and input_hash = $3 and call_id <> $4
        and status in ('intent', 'verified', 'drifted', 'unknown')
      order by seq desc limit 1`,
    [call.sessionId, call.turnId, hash, call.callId],
  );
  return res.rows[0] ? toEntry(res.rows[0]) : null;
}

/**
 * The latest write in this session to a target that recovery settled as landed and that is not
 * undone: used to tell a repeated call "that already happened" instead of "no change".
 */
export async function recoveredWriteTo(db: Db, sessionId: string, targetId: string): Promise<JournalEntry | null> {
  const res = await db.query<Row>(
    `select ${COLUMNS} from rewind_journal
      where session_id = $1 and target_id = $2 and rewind_of is null
        and resolved_by in ('recovery', 'retry') and status in ('verified', 'drifted')
      order by seq desc limit 1`,
    [sessionId, targetId],
  );
  return res.rows[0] ? toEntry(res.rows[0]) : null;
}

export type Scope =
  | { kind: "last_turn"; sessionId: string }
  | { kind: "turn"; sessionId: string; turnId: string }
  | { kind: "entries"; ids: string[] }
  | { kind: "since"; since: string; sessionId?: string }
  /** Everything in the entry's session journalled after it ("undo everything after step 3"). */
  | { kind: "after"; entryId: string; inclusive?: boolean }
  /** Everything journalled in these sessions (a subagent's, from lineage.ts). */
  | { kind: "sessions"; sessionIds: string[] };

const UNDOABLE = ["verified", "drifted", "unknown", "intent", "rewind_conflict"];

/**
 * Entries an undo of this scope would act on, newest first. Undo rows themselves are excluded.
 * `tools` narrows to some tools ("undo the reassignments, keep the status changes").
 */
export async function selectForUndo(db: Db, scope: Scope, tools?: string[]): Promise<JournalEntry[]> {
  const params: unknown[] = [UNDOABLE];
  const where = ["rewind_of is null", "status = any($1::text[])"];
  if (scope.kind === "last_turn") {
    params.push(scope.sessionId);
    where.push(`session_id = $${params.length}`);
    where.push(`turn_id = (select turn_id from rewind_journal
       where session_id = $${params.length} and rewind_of is null and status = any($1::text[])
       order by seq desc limit 1)`);
  } else if (scope.kind === "turn") {
    params.push(scope.sessionId, scope.turnId);
    where.push(`session_id = $${params.length - 1}`, `turn_id = $${params.length}`);
  } else if (scope.kind === "entries") {
    params.push(scope.ids);
    where.push(`id = any($${params.length}::uuid[])`);
  } else if (scope.kind === "sessions") {
    params.push(scope.sessionIds);
    where.push(`session_id = any($${params.length}::text[])`);
  } else if (scope.kind === "after") {
    params.push(scope.entryId);
    const n = params.length;
    where.push(`session_id = (select session_id from rewind_journal where id = $${n}::uuid)`);
    where.push(`seq ${scope.inclusive ? ">=" : ">"} (select seq from rewind_journal where id = $${n}::uuid)`);
  } else {
    params.push(scope.since);
    where.push(`created_at >= $${params.length}::timestamptz`);
    if (scope.sessionId) {
      params.push(scope.sessionId);
      where.push(`session_id = $${params.length}`);
    }
  }
  if (tools && tools.length > 0) {
    params.push(tools);
    where.push(`tool = any($${params.length}::text[])`);
  }
  const res = await db.query<Row>(
    `select ${COLUMNS} from rewind_journal where ${where.join(" and ")} order by seq desc`,
    params,
  );
  return res.rows.map(toEntry);
}

/** A session's planned (preview) entries, in the order they were planned. */
export async function plannedInSession(db: Db, sessionId: string): Promise<JournalEntry[]> {
  const res = await db.query<Row>(`select ${COLUMNS} from rewind_journal where session_id = $1 and status = 'planned' order by seq asc`, [sessionId]);
  return res.rows.map(toEntry);
}

export interface ListOptions {
  sessionId?: string;
  /** With sessionId: also these sessions (the conversation's subagents). */
  alsoSessions?: string[];
  since?: string;
  limit?: number;
}

/** Newest first. Includes undo rows, so the timeline can show what undid what. */
export async function list(db: Db, o: ListOptions = {}): Promise<JournalEntry[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (o.sessionId) {
    params.push([o.sessionId, ...(o.alsoSessions ?? [])]);
    where.push(`session_id = any($${params.length}::text[])`);
  }
  if (o.since) {
    params.push(o.since);
    where.push(`created_at >= $${params.length}::timestamptz`);
  }
  params.push(Math.min(Math.max(o.limit ?? 200, 1), 1000));
  const res = await db.query<Row>(
    `select ${COLUMNS} from rewind_journal ${where.length ? `where ${where.join(" and ")}` : ""}
      order by seq desc limit $${params.length}`,
    params,
  );
  return res.rows.map(toEntry);
}

/** Intent rows that no live process is finishing: another owner's, or older than `staleMs`. */
export async function staleIntents(db: Db, owner: string, staleMs: number, sessionId?: string): Promise<JournalEntry[]> {
  const params: unknown[] = [owner, `${Math.max(0, Math.floor(staleMs))} milliseconds`];
  let where = `status = 'intent' and (owner is distinct from $1 or created_at < now() - $2::interval)`;
  if (sessionId) {
    params.push(sessionId);
    where += ` and session_id = $${params.length}`;
  }
  const res = await db.query<Row>(`select ${COLUMNS} from rewind_journal where ${where} order by seq asc`, params);
  return res.rows.map(toEntry);
}

/** Record one settled tool call (audit hook). Idempotent per call. */
export async function recordCall(
  db: Db,
  c: { sessionId: string; callId: string; turnId: string | null; tool: string; class: string; outcome: string | null; clearedBy: string | null; input: unknown },
): Promise<void> {
  await db.query(
    `insert into rewind_calls (session_id, call_id, turn_id, tool, class, outcome, cleared_by, input)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (session_id, call_id) do update set outcome = excluded.outcome, cleared_by = excluded.cleared_by`,
    [c.sessionId, c.callId, c.turnId, c.tool, c.class, c.outcome, c.clearedBy, json(c.input)],
  );
}

export async function listCalls(db: Db, o: { sessionId?: string; limit?: number } = {}) {
  const params: unknown[] = [];
  let where = "";
  if (o.sessionId) {
    params.push(o.sessionId);
    where = `where session_id = $1`;
  }
  params.push(Math.min(o.limit ?? 200, 1000));
  const res = await db.query<Row>(
    `select session_id, call_id, turn_id, created_at, tool, class, outcome, cleared_by
       from rewind_calls ${where} order by created_at desc limit $${params.length}`,
    params,
  );
  return res.rows.map((r) => ({
    sessionId: String(r.session_id),
    callId: String(r.call_id),
    turnId: (r.turn_id as string) ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    tool: String(r.tool),
    class: String(r.class),
    outcome: (r.outcome as string) ?? null,
    clearedBy: (r.cleared_by as string) ?? null,
  }));
}

function json(v: unknown): string | null {
  return v === undefined || v === null ? null : JSON.stringify(v);
}
