import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll, migrate } from "../extension/lib/db.ts";
import { byId, insertEntry } from "../extension/lib/journal.ts";
import { adapterKey, applyRecordEntry, createRecord, recordKey, resolveRecord, writeRecord, type RecordAdapter } from "../extension/lib/records.ts";
import { RECORD_SIM_SCHEMA, simulatorRecords } from "../extension/lib/records-sim.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, DB_URL, freshDeps } from "./helpers.ts";

let deps: Deps;
let cal: ReturnType<typeof simulatorRecords>;
let writes = 0;

before(async () => {
  const d = await freshDeps();
  await migrate(d.db, DB_URL + "#records", RECORD_SIM_SCHEMA);
  await d.db.query("truncate rewind_sim_record");
  cal = simulatorRecords(d.db, {
    system: "google_calendar",
    kind: "event",
    noun: "event",
    about: "A calendar event.",
    writable: ["summary", "start", "end", "attendees"],
    deletePatch: { status: "cancelled" },
    label: (f) => `"${f.summary}"`,
    removePatch: { status: "cancelled" },
    createdFields: ["start", "end", "summary"],
    norm: (field, v) => (field === "attendees" && Array.isArray(v) ? [...v].sort() : v),
  });
  // Count external writes, to show retries do not write twice.
  const counted: RecordAdapter = { ...cal, write: async (id, p) => { writes += 1; return cal.write(id, p); } };
  deps = { ...d, records: new Map([[adapterKey("google_calendar", "event"), counted]]) };
});

after(() => closeAll());

const adapter = () => deps.records.get(adapterKey("google_calendar", "event"))!;
const event = async (id: string) => (await cal.read(id))!.fields;

test("records: a field change is journalled, verified and undone", async () => {
  await cal.seed("ev1", { summary: "Standup", start: "2026-12-11T09:00", end: "2026-12-11T09:15", status: "confirmed" });
  const r = await writeRecord(deps, callRef("t-move"), { tool: "calendar_move", adapter: adapter(), id: "ev1", patch: { start: "2026-12-14T09:00", end: "2026-12-14T09:15" } });
  assert.equal(r.status, "verified");
  assert.equal((await event("ev1")).start, "2026-12-14T09:00");
  assert.match(r.summary, /start: 2026-12-11T09:00 → 2026-12-14T09:00/);

  const u = await undoEntry(deps, callRef("t-undo"), r.entryId!);
  assert.equal(u.result, "rewound");
  assert.equal((await event("ev1")).start, "2026-12-11T09:00");
  assert.equal((await byId(deps.db, r.entryId!))!.status, "rewound");
});

test("records: no change is not journalled", async () => {
  await cal.seed("ev2", { summary: "Lunch", start: "12:00", end: "13:00", status: "confirmed" });
  const r = await writeRecord(deps, callRef(), { tool: "calendar_move", adapter: adapter(), id: "ev2", patch: { start: "12:00" } });
  assert.equal(r.status, "no_change");
  assert.equal(r.entryId, null);
});

test("records: undo never overwrites a person's later edit unless they choose to", async () => {
  await cal.seed("ev3", { summary: "1:1 with Sam", start: "15:00", end: "15:30", status: "confirmed" });
  const r = await writeRecord(deps, callRef("t-a"), { tool: "calendar_move", adapter: adapter(), id: "ev3", patch: { start: "16:00" } });
  await cal.personEdit("ev3", { start: "17:00" });

  const safe = await undoEntry(deps, callRef("t-b"), r.entryId!);
  assert.equal(safe.result, "conflict");
  assert.deepEqual(safe.conflict?.map((c) => [c.before, c.agentWrote, c.liveNow]), [["15:00", "16:00", "17:00"]]);
  assert.equal((await event("ev3")).start, "17:00", "the person's edit is untouched");

  const forced = await undoEntry(deps, callRef("t-c"), r.entryId!, "overwrite");
  assert.equal(forced.result, "rewound");
  assert.equal((await event("ev3")).start, "15:00");
});

test("records: deleting is a field, so a deleted event comes back", async () => {
  await cal.seed("ev4", { summary: "Dentist", start: "10:00", end: "11:00", status: "confirmed" });
  const r = await writeRecord(deps, callRef("t-del"), { tool: "calendar_delete", adapter: adapter(), id: "ev4", patch: { status: "cancelled" } });
  assert.equal((await event("ev4")).status, "cancelled");
  const u = await undoEntry(deps, callRef(), r.entryId!);
  assert.equal(u.result, "rewound");
  assert.equal((await event("ev4")).status, "confirmed");
});

test("records: a created record is removed on undo, unless someone worked on it", async () => {
  const c = await createRecord(deps, callRef("t-new"), {
    tool: "calendar_create",
    adapter: adapter(),
    input: { summary: "Focus time", start: "13:00", end: "15:00", status: "confirmed" },
    label: `"Focus time"`,
  });
  assert.equal(c.status, "verified");
  const created = (await byId(deps.db, c.entryId!))!;
  assert.ok(!created.targetId.startsWith("pending:"));

  const u = await undoEntry(deps, callRef(), c.entryId!);
  assert.equal(u.result, "rewound");
  assert.equal((await event(created.targetId)).status, "cancelled");

  const c2 = await createRecord(deps, callRef("t-new2"), {
    tool: "calendar_create",
    adapter: adapter(),
    input: { summary: "Review", start: "09:00", end: "10:00", status: "confirmed" },
    label: `"Review"`,
  });
  const id2 = (await byId(deps.db, c2.entryId!))!.targetId;
  await cal.personEdit(id2, { start: "09:30" });
  const u2 = await undoEntry(deps, callRef(), c2.entryId!);
  assert.equal(u2.result, "conflict");
  assert.equal((await event(id2)).status, "confirmed");
});

test("records: the same create twice in one turn is refused (no duplicate)", async () => {
  const input = { summary: "Gym", start: "18:00", end: "19:00", status: "confirmed" };
  const a = await createRecord(deps, callRef("t-dup"), { tool: "calendar_create", adapter: adapter(), input, label: `"Gym"` });
  const b = await createRecord(deps, callRef("t-dup"), { tool: "calendar_create", adapter: adapter(), input, label: `"Gym"` });
  assert.equal(a.status, "verified");
  assert.equal(b.status, "refused");
});

test("records: a replayed call does not write twice", async () => {
  await cal.seed("ev5", { summary: "Call mum", start: "19:00", end: "19:30", status: "confirmed" });
  const ref = callRef("t-replay");
  const before = writes;
  const a = await writeRecord(deps, ref, { tool: "calendar_move", adapter: adapter(), id: "ev5", patch: { start: "20:00" } });
  const b = await writeRecord(deps, ref, { tool: "calendar_move", adapter: adapter(), id: "ev5", patch: { start: "20:00" } });
  assert.equal(writes - before, 1);
  assert.equal(b.entryId, a.entryId);
});

test("records: after a crash, recovery reads the live record to find out what happened", async () => {
  await cal.seed("ev6", { summary: "Flight", start: "06:00", end: "08:00", status: "confirmed" });
  await cal.seed("ev7", { summary: "Train", start: "07:00", end: "09:00", status: "confirmed" });
  const mk = async (id: string, turn: string) => {
    const ref = callRef(turn);
    return (
      await insertEntry(deps.db, {
        call: ref,
        idempotencyKey: recordKey(ref),
        tool: "calendar_move",
        class: "reversible",
        targetSystem: "google_calendar",
        targetKind: "record",
        targetId: id,
        targetLabel: id,
        fields: ["start"],
        before: { start: id === "ev6" ? "06:00" : "07:00", $kind: "event" },
        intendedAfter: { start: "10:00", $kind: "event" },
        status: "intent",
        owner: "a-process-that-died",
        summary: "",
      })
    ).entry;
  };
  // ev6: the write landed before the crash. ev7: it never did.
  const landed = await mk("ev6", "t-crash1");
  await cal.write("ev6", { start: "10:00" });
  const lost = await mk("ev7", "t-crash2");
  assert.equal((await resolveRecord(deps, landed, "recovery")).outcome, "landed");
  assert.equal((await resolveRecord(deps, lost, "recovery")).outcome, "not_landed");
  assert.equal((await byId(deps.db, landed.id))!.status, "verified");
  assert.equal((await byId(deps.db, lost.id))!.status, "not_applied");
});

test("records: an interrupted create is found by its key, not created again", async () => {
  const ref = callRef("t-crash-create");
  const { entry } = await insertEntry(deps.db, {
    call: ref,
    idempotencyKey: recordKey(ref),
    tool: "calendar_create",
    class: "compensable",
    targetSystem: "google_calendar",
    targetKind: "record_created",
    targetId: `pending:${recordKey(ref)}`,
    fields: [],
    intendedAfter: { summary: "Haircut", start: "11:00", end: "11:30", status: "confirmed", $kind: "event" },
    status: "intent",
    owner: "a-process-that-died",
    summary: "event created",
  });
  const id = await cal.create!({ summary: "Haircut", start: "11:00", end: "11:30", status: "confirmed" }, recordKey(ref));
  const r = await resolveRecord(deps, entry, "recovery");
  assert.equal(r.outcome, "landed");
  assert.equal((await byId(deps.db, entry.id))!.targetId, id);
});

test("records: preview plans a change without making it; applying checks nothing moved since", async () => {
  await cal.seed("ev8", { summary: "Board meeting", start: "14:00", end: "16:00", status: "confirmed" });
  await cal.seed("ev9", { summary: "Offsite", start: "09:00", end: "17:00", status: "confirmed" });
  const p = await writeRecord(deps, callRef("t-plan"), { tool: "calendar_move", adapter: adapter(), id: "ev8", patch: { start: "15:00" }, plan: true });
  const q = await writeRecord(deps, callRef("t-plan"), { tool: "calendar_move", adapter: adapter(), id: "ev9", patch: { start: "10:00" }, plan: true });
  assert.equal(p.status, "planned");
  assert.equal((await event("ev8")).start, "14:00", "nothing changed yet");

  const ok = await applyRecordEntry(deps, (await byId(deps.db, p.entryId!))!, adapter());
  assert.equal(ok.status, "verified");
  assert.equal((await event("ev8")).start, "15:00");

  await cal.personEdit("ev9", { start: "08:30" });
  const stale = await applyRecordEntry(deps, (await byId(deps.db, q.entryId!))!, adapter());
  assert.equal(stale.status, "not_applied");
  assert.equal((await event("ev9")).start, "08:30", "a plan never overwrites an edit made after it");
});
