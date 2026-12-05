/**
 * A Postgres-backed stand-in for any record system: tests, and a demo with no accounts. Each
 * adapter here behaves like a real one for Rewind's purposes: it can be read, written, created
 * and removed, and a "person" can edit a record directly (to show the conflict rule).
 */
import { randomUUID } from "node:crypto";
import type { RecordAdapter } from "./records.ts";
import type { Db } from "./types.ts";

export const RECORD_SIM_SCHEMA = `
create table if not exists rewind_sim_record (
  system      text not null,
  kind        text not null,
  id          text not null,
  label       text not null,
  fields      jsonb not null,
  created_key text,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  primary key (system, kind, id)
);
`;

export interface SimRecordOptions {
  system: string;
  kind: string;
  noun: string;
  about: string;
  writable: readonly string[];
  deletePatch?: Record<string, unknown>;
  /** Fields searched by `list` (case-insensitive). Default: the label. */
  searchFields?: readonly string[];
  /** Builds the label shown to a person from a record's fields. */
  label: (fields: Record<string, unknown>) => string;
  /** How to "remove" a created record: the field patch that marks it removed. Default: delete. */
  removePatch?: Record<string, unknown>;
  createdFields?: readonly string[];
  norm?: RecordAdapter["norm"];
  show?: RecordAdapter["show"];
  fieldLabel?: RecordAdapter["fieldLabel"];
  note?: string;
}

export function simulatorRecords(db: Db, o: SimRecordOptions): RecordAdapter & { seed(id: string, fields: Record<string, unknown>): Promise<void>; personEdit(id: string, patch: Record<string, unknown>): Promise<void> } {
  const read = async (id: string) => {
    const r = await db.query<{ label: string; fields: Record<string, unknown> }>(
      "select label, fields from rewind_sim_record where system = $1 and kind = $2 and id = $3",
      [o.system, o.kind, id],
    );
    return r.rows[0] ? { label: r.rows[0].label, fields: r.rows[0].fields } : null;
  };
  const patchRow = async (id: string, patch: Record<string, unknown>, by: string) => {
    const cur = await read(id);
    if (!cur) throw new Error(`${o.noun} ${id} not found`);
    const fields = { ...cur.fields, ...patch };
    await db.query(
      "update rewind_sim_record set fields = $4, label = $5, updated_by = $6, updated_at = now() where system = $1 and kind = $2 and id = $3",
      [o.system, o.kind, id, JSON.stringify(fields), o.label(fields), by],
    );
  };
  return {
    system: o.system,
    kind: o.kind,
    noun: o.noun,
    source: "simulator",
    about: o.about,
    writable: o.writable,
    deletePatch: o.deletePatch,
    createdFields: o.createdFields,
    norm: o.norm,
    show: o.show,
    fieldLabel: o.fieldLabel,
    note: o.note,
    read,
    async list(query, limit) {
      const rows = await listSimRecords(db, o.system, o.kind);
      const q = query?.trim().toLowerCase();
      const hit = (r: { label: string; fields: Record<string, unknown> }) =>
        !q ||
        r.label.toLowerCase().includes(q) ||
        (o.searchFields ?? []).some((f) => JSON.stringify(r.fields[f] ?? "").toLowerCase().includes(q));
      return rows.filter(hit).slice(0, limit);
    },
    write: (id, patch) => patchRow(id, patch, "agent"),
    async create(input, key) {
      const id = randomUUID();
      await db.query(
        "insert into rewind_sim_record (system, kind, id, label, fields, created_key, updated_by) values ($1,$2,$3,$4,$5,$6,'agent')",
        [o.system, o.kind, id, o.label(input), JSON.stringify(input), key],
      );
      return id;
    },
    async findCreated(key) {
      const r = await db.query<{ id: string }>("select id from rewind_sim_record where system = $1 and kind = $2 and created_key = $3", [o.system, o.kind, key]);
      return r.rows[0]?.id ?? null;
    },
    async remove(id) {
      if (o.removePatch) await patchRow(id, o.removePatch, "agent");
      else await db.query("delete from rewind_sim_record where system = $1 and kind = $2 and id = $3", [o.system, o.kind, id]);
    },
    async seed(id, fields) {
      await db.query(
        `insert into rewind_sim_record (system, kind, id, label, fields, updated_by) values ($1,$2,$3,$4,$5,'seed')
         on conflict (system, kind, id) do update set label = excluded.label, fields = excluded.fields, updated_by = 'seed', created_key = null`,
        [o.system, o.kind, id, o.label(fields), JSON.stringify(fields)],
      );
    },
    personEdit: (id, patch) => patchRow(id, patch, "person"),
  };
}

/** List a simulator system's records, for search tools and the demo. */
export async function listSimRecords(db: Db, system: string, kind: string): Promise<{ id: string; label: string; fields: Record<string, unknown> }[]> {
  const r = await db.query<{ id: string; label: string; fields: Record<string, unknown> }>(
    "select id, label, fields from rewind_sim_record where system = $1 and kind = $2 order by id",
    [system, kind],
  );
  return r.rows;
}
