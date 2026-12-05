/**
 * Live: Rewind's record engine against a real Notion database. Opt-in: set NOTION_TOKEN and
 * NOTION_DATABASE_ID (a database shared with the integration, with Title, Status, Tags and Due).
 * Run with NODE_USE_ENV_PROXY=1 behind a proxy. Pages it creates are archived at the end.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId } from "../extension/lib/journal.ts";
import { createRecordOf, deleteRecord, findRecords, getRecord, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { notionAdapters } from "../extension/lib/notion.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, freshDeps } from "./helpers.ts";

const token = process.env.NOTION_TOKEN;
const databaseId = process.env.NOTION_DATABASE_ID;
const skip = !token || !databaseId ? "set NOTION_TOKEN and NOTION_DATABASE_ID" : false;
const run = new Date().toISOString().slice(0, 16);
const notion = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`https://api.notion.com/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 300)}`);
  return JSON.parse(t);
};

let d: Deps;
const made: string[] = [];
before(async () => {
  if (skip) return;
  const base = await freshDeps();
  d = { ...base, records: new Map(notionAdapters({ token: token!, databaseId: databaseId! }).map((a) => [adapterKey(a.system, a.kind), a])) };
});
after(async () => {
  if (!skip) for (const id of made) await notion("PATCH", `/pages/${id}`, { archived: true }).catch(() => {});
  await closeAll();
});

test("notion: a page is created, edited, archived; each step undone", { skip }, async () => {
  const c = await createRecordOf(d, callRef(`n-${run}-1`), "rewind__create_record", "notion/page", { title: `Rewind test: call the plumber ${run}`, status: "Todo", tags: ["home"], due: "2026-12-09" });
  assert.equal(c.status, "verified", c.note);
  const id = (await byId(d.db, c.entryId!))!.targetId;
  made.push(id);
  assert.ok((await findRecords(d, "notion/page", `plumber ${run}`, 10)).records.some((r) => r.id === id));

  const edit = await updateRecord(d, callRef(`n-${run}-2`), "rewind__update_record", "notion/page", id, { status: "Done", tags: ["home", "rewind"], due: "2026-12-12" });
  assert.equal(edit.status, "verified", edit.note);
  const del = await deleteRecord(d, callRef(`n-${run}-3`), "rewind__delete_record", "notion/page", id);
  assert.equal(del.status, "verified", del.note);
  assert.equal((await notion("GET", `/pages/${id}`)).archived, true);

  for (const e of [del, edit]) assert.equal((await undoEntry(d, callRef(`n-${run}-4`), e.entryId!)).result, "rewound");
  const back = (await getRecord(d, "notion/page", id)).fields;
  assert.deepEqual([back.status, back.tags, back.due, back.archived], ["Todo", ["home"], "2026-12-09", false]);

  assert.equal((await undoEntry(d, callRef(`n-${run}-5`), c.entryId!)).result, "rewound");
  assert.equal((await notion("GET", `/pages/${id}`)).archived, true);
});

test("notion: undo keeps a teammate's later edit to the page", { skip }, async () => {
  const c = await createRecordOf(d, callRef(`n-${run}-6`), "rewind__create_record", "notion/page", { title: `Rewind test: book flights ${run}`, status: "Todo" });
  const id = (await byId(d.db, c.entryId!))!.targetId;
  made.push(id);
  const w = await updateRecord(d, callRef(`n-${run}-7`), "rewind__update_record", "notion/page", id, { status: "In progress" });
  await notion("PATCH", `/pages/${id}`, { properties: { Status: { select: { name: "Done" } } } });
  assert.equal((await undoEntry(d, callRef(`n-${run}-8`), w.entryId!)).result, "conflict");
  assert.equal((await getRecord(d, "notion/page", id)).fields.status, "Done");
});
