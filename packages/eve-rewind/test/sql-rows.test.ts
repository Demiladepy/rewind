import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId } from "../extension/lib/journal.ts";
import { endPreview, startPreview } from "../extension/lib/plan.ts";
import { createRecordOf, deleteRecord, findRecords, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { sqlRowAdapters, type SqlTable } from "../extension/lib/sql-rows.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, DB_URL, freshDeps } from "./helpers.ts";

const ORDERS: SqlTable = {
  name: "shop_orders",
  key: "id",
  writable: ["customer", "status", "quantity", "note"],
  labelColumn: "customer",
  about: "A customer order.",
};

let d: Deps;
const row = async (id: number) => (await d.db.query<Record<string, unknown>>("select * from shop_orders where id = $1", [id])).rows[0] ?? null;

before(async () => {
  const base = await freshDeps();
  await base.db.query(`drop table if exists shop_orders;
    create table shop_orders (id serial primary key, customer text not null, status text not null default 'new', quantity int not null default 1, note text)`);
  await base.db.query(`insert into shop_orders (customer, status, quantity, note) values
    ('Ada', 'paid', 2, null), ('Tobi', 'new', 1, 'gift wrap'), ('Chi', 'shipped', 5, null)`);
  d = { ...base, records: new Map(sqlRowAdapters({ databaseUrl: DB_URL, tables: [ORDERS] }, base.db).map((a) => [adapterKey(a.system, a.kind), a])) };
});
after(() => closeAll());

const T = "postgres/shop_orders";

test("sql rows: an update is journalled with only the columns it touched, and undone", async () => {
  const r = await updateRecord(d, callRef("s-1"), "rewind__update_record", T, "2", { status: "cancelled", note: "customer asked" });
  assert.equal(r.status, "verified");
  assert.equal((await row(2))!.status, "cancelled");
  assert.equal((await undoEntry(d, callRef(), r.entryId!)).result, "rewound");
  assert.deepEqual([(await row(2))!.status, (await row(2))!.note], ["new", "gift wrap"]);
});

test("sql rows: a deleted row comes back whole, with the same key", async () => {
  const r = await deleteRecord(d, callRef("s-2"), "rewind__delete_record", T, "3");
  assert.equal(r.status, "verified");
  assert.equal(await row(3), null);
  assert.equal((await undoEntry(d, callRef(), r.entryId!)).result, "rewound");
  assert.deepEqual(await row(3), { id: 3, customer: "Chi", status: "shipped", quantity: 5, note: null });
});

test("sql rows: an inserted row is removed on undo; a person's later edit blocks it", async () => {
  const c = await createRecordOf(d, callRef("s-3"), "rewind__create_record", T, { customer: "Zainab", quantity: 3 });
  assert.equal(c.status, "verified");
  const id = Number((await byId(d.db, c.entryId!))!.targetId);
  assert.equal((await row(id))!.customer, "Zainab");
  assert.equal((await undoEntry(d, callRef(), c.entryId!)).result, "rewound");
  assert.equal(await row(id), null);

  const c2 = await createRecordOf(d, callRef("s-4"), "rewind__create_record", T, { customer: "Femi", quantity: 1 });
  const id2 = Number((await byId(d.db, c2.entryId!))!.targetId);
  await d.db.query("update shop_orders set quantity = 4 where id = $1", [id2]);
  assert.equal((await undoEntry(d, callRef(), c2.entryId!)).result, "conflict");
  assert.equal((await row(id2))!.quantity, 4);
});

test("sql rows: only listed columns are writable; names never come from the model", async () => {
  await assert.rejects(updateRecord(d, callRef(), "t", T, "1", { id: 99 }), /Cannot set id/);
  await assert.rejects(updateRecord(d, callRef(), "t", T, "1", { 'status" = 1; drop table shop_orders; --': "x" }), /Cannot set/);
  assert.throws(() => sqlRowAdapters({ databaseUrl: DB_URL, tables: [{ ...ORDERS, writable: ["a; drop"] }] }, d.db), /Not a plain SQL identifier/);
  // Search text is a bound parameter.
  assert.equal((await findRecords(d, T, "' or 1=1 --", 50)).records.length, 0);
  assert.equal((await findRecords(d, T, "ada", 50)).records.length, 1);
});

test("sql rows: in preview, a bulk change is planned and nothing is written", async () => {
  const s = "session-sql-preview";
  await startPreview(d.db, s);
  const r = await updateRecord(d, callRef("s-5", s), "rewind__update_record", T, "1", { status: "refunded" });
  assert.equal(r.status, "planned");
  assert.equal((await row(1))!.status, "paid");
  await endPreview(d.db, s);
});
