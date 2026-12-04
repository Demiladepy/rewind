import type { Db } from "./types.ts";

/**
 * Journal schema. `seq` gives a total order that timestamps cannot (two writes in one
 * millisecond); undo walks entries newest-first by `seq`.
 */
export const SCHEMA = `
create table if not exists rewind_journal (
  id               uuid primary key,
  seq              bigserial unique,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  session_id       text not null,
  turn_id          text not null,
  call_id          text not null,
  idempotency_key  text unique not null,
  actor            text,
  tool             text not null,
  class            text not null,
  target_system    text not null,
  target_kind      text not null,
  target_id        text not null,
  target_label     text,
  fields           text[] not null default '{}',
  before           jsonb,
  intended_after   jsonb,
  actual_after     jsonb,
  status           text not null,
  rewind_of        uuid references rewind_journal(id),
  input_hash       text,
  owner            text,
  resolved_by      text,
  summary          text not null default '',
  note             text
);
create index if not exists rewind_journal_session_idx on rewind_journal (session_id, seq desc);
create index if not exists rewind_journal_turn_idx on rewind_journal (session_id, turn_id);
create index if not exists rewind_journal_created_idx on rewind_journal (created_at desc);
create index if not exists rewind_journal_status_idx on rewind_journal (status) where status in ('intent', 'unknown');

create table if not exists rewind_calls (
  session_id   text not null,
  call_id      text not null,
  turn_id      text,
  created_at   timestamptz not null default now(),
  tool         text not null,
  class        text not null,
  outcome      text,
  cleared_by   text,
  input        jsonb,
  primary key (session_id, call_id)
);
`;

const pools = new Map<string, Promise<Db>>();
const migrated = new Map<string, Promise<void>>();

/** One pooled connection per database URL per process. Imports `pg` lazily to keep bundles small. */
export function connect(url: string): Promise<Db> {
  let p = pools.get(url);
  if (!p) {
    p = (async () => {
      const { default: pg } = await import("pg");
      const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000 });
      pool.on("error", () => {
        // An idle client died (e.g. serverless Postgres scaled to zero). The pool replaces it.
      });
      type Q = { query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }> };
      const wrap = (q: Q): Db => ({
        async query(text, params) {
          const res = await q.query(text, params as unknown[]);
          return { rows: res.rows as never[], rowCount: res.rowCount ?? 0 };
        },
        async transaction(fn) {
          const client = await pool.connect();
          try {
            await client.query("begin");
            const out = await fn(wrapClient(client));
            await client.query("commit");
            return out;
          } catch (err) {
            await client.query("rollback").catch(() => {});
            throw err;
          } finally {
            client.release();
          }
        },
      });
      const wrapClient = (c: Q): Db => ({
        ...wrap(c),
        transaction: (fn) => fn(wrapClient(c)), // already inside one
      });
      return Object.assign(wrap(pool), { end: () => pool.end() });
    })();
    pools.set(url, p);
  }
  return p;
}

/** Create Rewind's tables once per process. Safe to run concurrently from several processes. */
export function migrate(db: Db, key = "default", extra = ""): Promise<void> {
  let m = migrated.get(key);
  if (!m) {
    m = (async () => {
      // The transaction-scoped lock serialises concurrent first runs across processes.
      await db.transaction(async (tx) => {
        await tx.query("select pg_advisory_xact_lock(727001)");
        await tx.query(SCHEMA + extra);
      });
    })();
    m.catch(() => migrated.delete(key));
    migrated.set(key, m);
  }
  return m;
}

/** Close every pool. For scripts and tests. */
export async function closeAll(): Promise<void> {
  const all = [...pools.values()];
  pools.clear();
  migrated.clear();
  for (const p of all) await ((await p) as Db & { end(): Promise<void> }).end();
}
