import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll, migrate } from "../extension/lib/db.ts";
import { byId, selectForUndo } from "../extension/lib/journal.ts";
import { LIFE_DEMO } from "../extension/lib/life-demo.ts";
import { LIFE_SIM, seedLife, simAdapter, type LifeFixture } from "../extension/lib/life.ts";
import { applyPlanned, currentPlan, discardPlan, endPreview, inPreview, startPreview } from "../extension/lib/plan.ts";
import { createRecordOf, deleteRecord, findRecords, getRecord, recordTypes, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { RECORD_SIM_SCHEMA } from "../extension/lib/records-sim.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { writeIssueFields } from "../extension/lib/write.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, DB_URL, freshDeps } from "./helpers.ts";

const life: LifeFixture = LIFE_DEMO;
let d: Deps;

before(async () => {
  const base = await freshDeps();
  await migrate(base.db, DB_URL + "#records", RECORD_SIM_SCHEMA);
  await base.db.query("truncate rewind_plan_mode");
  await seedLife(base.db, life);
  d = { ...base, records: new Map(LIFE_SIM.map(({ system, spec }) => [adapterKey(system, spec.kind), simAdapter(base.db, system, spec)])) };
});
after(() => closeAll());

const field = async (type: string, id: string, f: string) => (await getRecord(d, type, id)).fields[f];

test("life: the config lists every everyday record type, without touching a database", () => {
  const types = recordTypes({ journal: { databaseUrl: "x" }, linear: { simulator: true }, life: { simulator: true } }).map((t) => t.type);
  assert.deepEqual(types, ["calendar/event", "mail/thread", "mail/draft", "sheets/range", "files/file", "notes/page"]);
  assert.deepEqual(recordTypes({ journal: { databaseUrl: "x" }, linear: { simulator: true } }), []);
});

test("life: find by text, then archive newsletters and undo it", async () => {
  const found = await findRecords(d, "mail/thread", "example.com", 50);
  assert.equal(found.records.length, 6);
  const news = (await findRecords(d, "mail/thread", "news", 10)).records;
  assert.deepEqual(news.map((r) => r.id), ["th-newsletter1"]);

  const r = await updateRecord(d, callRef("t-arch"), "rewind__update_record", "mail/thread", "th-newsletter1", { labels: ["UNREAD"] });
  assert.equal(r.status, "verified");
  assert.deepEqual(await field("mail/thread", "th-newsletter1", "labels"), ["UNREAD"]);
  assert.equal((await undoEntry(d, callRef(), r.entryId!)).result, "rewound");
  assert.deepEqual(await field("mail/thread", "th-newsletter1", "labels"), ["INBOX", "UNREAD"]);
});

test("life: label order does not count as a change", async () => {
  const r = await updateRecord(d, callRef(), "rewind__update_record", "mail/thread", "th-ada", { labels: ["IMPORTANT", "UNREAD", "INBOX"] });
  assert.equal(r.status, "no_change");
});

test("life: read-only fields and unknown types are refused before anything is journalled", async () => {
  await assert.rejects(updateRecord(d, callRef(), "t", "mail/thread", "th-ada", { subject: "hacked" }), /Cannot set subject/);
  await assert.rejects(updateRecord(d, callRef(), "t", "crm/deal", "x", { a: 1 }), /Unknown record type/);
  await assert.rejects(deleteRecord(d, callRef(), "t", "mail/draft", "x"), /cannot be deleted/);
});

test("life: delete cancels an event, undo brings it back", async () => {
  const r = await deleteRecord(d, callRef("t-del"), "rewind__delete_record", "calendar/event", "ev-gym");
  assert.equal(await field("calendar/event", "ev-gym", "status"), "cancelled");
  assert.equal((await undoEntry(d, callRef(), r.entryId!)).result, "rewound");
  assert.equal(await field("calendar/event", "ev-gym", "status"), "confirmed");
});

test("life: a spreadsheet edit is undone cell for cell", async () => {
  const before = await field("sheets/range", "Budget!A1:C6", "values");
  const values = structuredClone(before) as unknown[][];
  values[3][2] = 40000;
  const r = await updateRecord(d, callRef("t-sheet"), "rewind__update_record", "sheets/range", "Budget!A1:C6", { values });
  assert.equal(r.status, "verified");
  assert.equal(((await field("sheets/range", "Budget!A1:C6", "values")) as unknown[][])[3][2], 40000);
  await undoEntry(d, callRef(), r.entryId!);
  assert.deepEqual(await field("sheets/range", "Budget!A1:C6", "values"), before);
});

test("life: creating a note starts it unarchived; undo archives it", async () => {
  const r = await createRecordOf(d, callRef("t-note"), "rewind__create_record", "notes/page", { title: "Call the plumber", status: "Todo" });
  assert.equal(r.status, "verified");
  const id = (await byId(d.db, r.entryId!))!.targetId;
  assert.equal(await field("notes/page", id, "archived"), false);
  assert.equal((await undoEntry(d, callRef(), r.entryId!)).result, "rewound");
  assert.equal(await field("notes/page", id, "archived"), true);
});

test("preview: changes are planned, nothing moves until applied", async () => {
  const s = "session-preview";
  await startPreview(d.db, s);
  assert.equal(await inPreview(d.db, s), true);
  const move = await updateRecord(d, callRef("t-p1", s), "rewind__update_record", "calendar/event", "ev-1on1", { start: "2026-12-09T11:00:00+01:00", end: "2026-12-09T11:30:00+01:00" });
  const trash = await deleteRecord(d, callRef("t-p1", s), "rewind__delete_record", "files/file", "f-old");
  const draft = await createRecordOf(d, callRef("t-p1", s), "rewind__create_record", "mail/draft", { to: ["ada@example.com"], subject: "Re: Can we move our 1:1?", body: "Wednesday 11:00 works." });
  assert.deepEqual([move.status, trash.status, draft.status], ["planned", "planned", "planned"]);
  assert.equal(await field("calendar/event", "ev-1on1", "start"), "2026-12-08T11:00:00+01:00", "not moved yet");
  assert.equal(await field("files/file", "f-old", "trashed"), false, "not trashed yet");
  assert.equal((await findRecords(d, "mail/draft", undefined, 10)).records.length, 0, "no draft yet");

  const plan = await currentPlan(d.db, s);
  assert.equal(plan.length, 3);
  assert.match(plan[0].change, /1:1 with Ada/);

  // Linear cannot be planned, so it is refused rather than done for real.
  const lin = await writeIssueFields(d, callRef("t-p1", s), { tool: "rewind__linear_set_priority", issue: "RWD-2", patch: { priority: 1 } });
  assert.equal(lin.status, "refused");
  assert.match(lin.note!, /preview mode is on/);

  // A planned change is not undoable (nothing happened) and not counted as a write this turn.
  assert.equal((await selectForUndo(d.db, { kind: "last_turn", sessionId: s })).length, 0);

  for (const p of plan) {
    const r = await applyPlanned(d, (await byId(d.db, p.entryId))!);
    assert.equal(r.status, "verified", p.change);
  }
  await endPreview(d.db, s);
  assert.equal(await field("calendar/event", "ev-1on1", "start"), "2026-12-09T11:00:00+01:00");
  assert.equal(await field("files/file", "f-old", "trashed"), true);
  assert.equal((await findRecords(d, "mail/draft", undefined, 10)).records.length, 1);

  // Once applied, the whole plan undoes like any turn.
  const undo = await selectForUndo(d.db, { kind: "last_turn", sessionId: s });
  assert.equal(undo.length, 3);
  for (const e of undo) assert.equal((await undoEntry(d, callRef("t-p2", s), e.id)).result, "rewound");
  assert.equal(await field("calendar/event", "ev-1on1", "start"), "2026-12-08T11:00:00+01:00");
  assert.equal(await field("files/file", "f-old", "trashed"), false);
  assert.equal((await findRecords(d, "mail/draft", undefined, 10)).records.length, 0);
});

test("preview: a plan is not applied over an edit made after it; discard changes nothing", async () => {
  const s = "session-preview-2";
  await startPreview(d.db, s);
  const a = await updateRecord(d, callRef("t-q", s), "rewind__update_record", "notes/page", "n-groceries", { status: "Done" });
  const b = await updateRecord(d, callRef("t-q", s), "rewind__update_record", "notes/page", "n-gifts", { due: "2026-12-15" });
  await simAdapter(d.db, "notes", LIFE_SIM.find((x) => x.spec.kind === "page")!.spec).personEdit("n-groceries", { status: "Skipped" });
  const r = await applyPlanned(d, (await byId(d.db, a.entryId!))!);
  assert.equal(r.status, "not_applied");
  assert.equal(await field("notes/page", "n-groceries", "status"), "Skipped");
  assert.equal(await discardPlan(d.db, s), 1);
  assert.equal((await byId(d.db, b.entryId!))!.status, "not_applied");
  assert.equal(await field("notes/page", "n-gifts", "due"), "2026-12-20");
  await endPreview(d.db, s);
});

test("undo after step N: everything after one entry in the conversation, newest first", async () => {
  const s = "session-after";
  const step1 = await updateRecord(d, callRef("t-a1", s), "rewind__update_record", "files/file", "f-receipt", { name: "Rent receipt Dec 2026.pdf" });
  const step2 = await updateRecord(d, callRef("t-a1", s), "rewind__update_record", "files/file", "f-receipt", { folder: "Receipts" });
  const step3 = await updateRecord(d, callRef("t-a2", s), "rewind__update_record", "files/file", "f-cv", { folder: "Documents" });
  const step4 = await deleteRecord(d, callRef("t-a3", s), "rewind__delete_record", "calendar/event", "ev-dinner");
  // Another conversation's change is never included.
  const other = await updateRecord(d, callRef("t-x", "someone-else"), "rewind__update_record", "files/file", "f-script", { starred: false });

  const after2 = await selectForUndo(d.db, { kind: "after", entryId: step2.entryId! });
  assert.deepEqual(after2.map((e) => e.id), [step4.entryId, step3.entryId]);
  const incl = await selectForUndo(d.db, { kind: "after", entryId: step2.entryId!, inclusive: true });
  assert.deepEqual(incl.map((e) => e.id), [step4.entryId, step3.entryId, step2.entryId]);
  assert.ok(!incl.some((e) => e.id === other.entryId || e.id === step1.entryId));

  for (const e of after2) await undoEntry(d, callRef("t-a4", s), e.id);
  assert.equal(await field("files/file", "f-cv", "folder"), "Downloads");
  assert.equal(await field("calendar/event", "ev-dinner", "status"), "confirmed");
  assert.equal(await field("files/file", "f-receipt", "folder"), "Receipts", "step 2 kept");
  assert.equal(await field("files/file", "f-receipt", "name"), "Rent receipt Dec 2026.pdf", "step 1 kept");
});

test("life: search is word by word, ranked; no match says how to search", async () => {
  const r = await findRecords(d, "mail/thread", "AI agents newsletter", 10);
  assert.equal(r.records[0]?.id, "th-newsletter1");
  const deals = await findRecords(d, "mail/thread", "deals newsletter", 10);
  assert.deepEqual(deals.records.map((x) => x.id), ["th-newsletter2"]);
  const week = await findRecords(d, "calendar/event", "2026-12-07..2026-12-11", 50);
  assert.ok(week.records.length >= 5, "a date range as text still finds the week's events");
  const none = await findRecords(d, "notes/page", "zzzz", 10);
  assert.equal(none.records.length, 0);
  assert.match(String((none as { note?: string }).note), /without a query/);
});

test("preview: planned results tell the model to call preview_apply", async () => {
  const s = "session-preview-3";
  await startPreview(d.db, s);
  const r = await updateRecord(d, callRef("t-r", s), "rewind__update_record", "notes/page", "n-gifts", { status: "Done" });
  assert.match(r.note!, /call preview_apply/);
  await discardPlan(d.db, s);
  await endPreview(d.db, s);
});

test("google: sheet ranges compare without trailing blanks and write padded, so undo clears cells", async () => {
  const { padValues, rangeSize, trimValues } = await import("../extension/lib/google.ts");
  assert.deepEqual(rangeSize("Budget!A1:C6"), { rows: 6, cols: 3 });
  assert.deepEqual(trimValues([["a", "", ""], ["", ""], []]), [["a"]]);
  assert.deepEqual(padValues([["a"]], "S!B2:C3"), [["a", ""], ["", ""]]);
});
