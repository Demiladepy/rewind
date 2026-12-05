/**
 * Rows of an app's own Postgres tables (Neon or any Postgres) as records: the agent can change,
 * add and delete rows in the tables the mount lists, and every change is journalled and undoable
 * like any other record.
 *
 * Only listed tables and columns are reachable; table and column names come from the mount, never
 * from the model, and values are always bound parameters. A deleted row is kept in the journal
 * (its before-state) and undo inserts it again with the same key.
 */
import { connect } from "./db.ts";
import type { RecordAdapter } from "./records.ts";
import type { Db } from "./types.ts";

export interface SqlTable {
  /** Table name, optionally schema-qualified: `orders` or `shop.orders`. */
  name: string;
  /** Primary key column (one column). */
  key: string;
  /** Columns the agent may set. */
  writable: string[];
  /** Columns searched by free text. Default: the writable columns. */
  search?: string[];
  /** Column shown as the row's name. Default: the key. */
  labelColumn?: string;
  /** What a row is, for the model, e.g. "A customer order". */
  about?: string;
}

export interface SqlRowsConfig {
  databaseUrl: string;
  tables: SqlTable[];
}

const IDENT = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i;
const q = (ident: string) => {
  if (!IDENT.test(ident)) throw new Error(`Not a plain SQL identifier: ${ident}`);
  return ident
    .split(".")
    .map((p) => `"${p}"`)
    .join(".");
};

export const tableKind = (t: SqlTable) => t.name.replace(/\./g, "_");

export function sqlAbout(t: SqlTable): string {
  return `${t.about ?? `A row of ${t.name}.`} Key: ${t.key}. Writable columns: ${t.writable.join(", ")}. Delete removes the row; undo puts it back with the same ${t.key}.`;
}

export function sqlRowAdapters(c: SqlRowsConfig, db?: Db): RecordAdapter[] {
  let pool: Promise<Db> | null = db ? Promise.resolve(db) : null;
  const conn = () => (pool ??= connect(c.databaseUrl));
  return c.tables.map((t) => {
    const T = q(t.name);
    const K = q(t.key);
    for (const col of [...t.writable, ...(t.search ?? []), ...(t.labelColumn ? [t.labelColumn] : [])]) q(col);
    const label = (row: Record<string, unknown>) => `${t.name} ${String(row[t.labelColumn ?? t.key] ?? row[t.key])}`;
    const shape = (row: Record<string, unknown>) => {
      const f: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) f[k] = v instanceof Date ? v.toISOString() : typeof v === "bigint" ? String(v) : v;
      return f;
    };
    const writableCols = (patch: Record<string, unknown>) => {
      const cols = Object.keys(patch).filter((k) => k !== "exists");
      for (const col of cols) if (!t.writable.includes(col)) throw new Error(`${col} is not a writable column of ${t.name}`);
      return cols;
    };
    const adapter: RecordAdapter = {
      system: "postgres",
      kind: tableKind(t),
      noun: `${t.name} row`,
      source: "live",
      about: sqlAbout(t),
      writable: t.writable,
      // Deletion is a field, `exists: false`: writing it removes the row. Undo writes the
      // before-state back, `exists: true` plus the row's columns, which inserts it again.
      deletePatch: { exists: false },
      deletePatchFor: (fields) => {
        const p: Record<string, unknown> = {};
        for (const k of Object.keys(fields)) if (k !== "exists") p[k] = null;
        return { ...p, exists: false };
      },
      createdFields: t.writable,
      async list(query, limit) {
        const search = t.search ?? t.writable;
        const text = query?.trim();
        const where = text ? `where ${search.map((col) => `${q(col)}::text ilike $1`).join(" or ")}` : "";
        const n = Math.min(Math.max(1, Math.floor(limit)), 200);
        const r = await (await conn()).query<Record<string, unknown>>(`select * from ${T} ${where} order by ${K} limit ${n}`, text ? [`%${text}%`] : []);
        return r.rows.map((row) => ({ id: String(row[t.key]), label: label(row), fields: { ...shape(row), exists: true } }));
      },
      async read(id) {
        const r = await (await conn()).query<Record<string, unknown>>(`select * from ${T} where ${K}::text = $1`, [id]);
        // A missing row reads as `exists: false`, so a deletion can be verified and undone.
        return r.rows[0] ? { label: label(r.rows[0]), fields: { ...shape(r.rows[0]), exists: true } } : { label: `${t.name} ${id}`, fields: { exists: false } };
      },
      async write(id, patch) {
        const d = await conn();
        if (patch.exists === false) {
          await d.query(`delete from ${T} where ${K}::text = $1`, [id]);
          return;
        }
        if (patch.exists === true) {
          const cols = Object.keys(patch).filter((k) => k !== "exists" && k !== t.key);
          for (const col of cols) q(col);
          const all = [t.key, ...cols];
          await d.query(
            `insert into ${T} (${all.map(q).join(", ")}) values (${all.map((_, i) => `$${i + 1}`).join(", ")})`,
            [patch[t.key] ?? id, ...cols.map((col) => patch[col])],
          );
          return;
        }
        const cols = writableCols(patch);
        if (!cols.length) return;
        await d.query(`update ${T} set ${cols.map((col, i) => `${q(col)} = $${i + 2}`).join(", ")} where ${K}::text = $1`, [id, ...cols.map((col) => patch[col])]);
      },
      async create(input) {
        const cols = writableCols(input);
        const r = await (await conn()).query<Record<string, unknown>>(
          `insert into ${T} (${cols.map(q).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning ${K}`,
          cols.map((col) => input[col]),
        );
        return String(r.rows[0]![t.key]);
      },
      async remove(id) {
        await (await conn()).query(`delete from ${T} where ${K}::text = $1`, [id]);
      },
    };
    return adapter;
  });
}
