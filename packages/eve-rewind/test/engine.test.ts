import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { closeAll } from "../extension/lib/db.ts";
import { byId, byKey, list, selectForUndo, writesThisTurn } from "../extension/lib/journal.ts";
import { sweep } from "../extension/lib/recover.ts";
import { exportSimulator, humanEdit, humanEditComment } from "../extension/lib/simulator.ts";
import { skipEntry, undoEntry } from "../extension/lib/undo.ts";
import { createComment, createIssue, idempotencyKey, sendEmail, writeIssueFields } from "../extension/lib/write.ts";
import { DB_URL, callRef, freshDeps, sid, spyLinear } from "./helpers.ts";

after(closeAll);

const CHILD = fileURLToPath(new URL("./crash-child.ts", import.meta.url));
function runChild(fault: string, op: string, call: object, arg: object) {
  return spawnSync(process.execPath, [CHILD, DB_URL, op, JSON.stringify(call), JSON.stringify(arg)], {
    env: { ...process.env, REWIND_FAULT: fault },
    encoding: "utf8",
  });
}

async function undoAll(deps: Awaited<ReturnType<typeof freshDeps>>, scope: Parameters<typeof selectForUndo>[1]) {
  const entries = await selectForUndo(deps.db, scope);
  const out = [];
  for (const e of entries) out.push(await undoEntry(deps, callRef("undo-turn"), e.id));
  return out;
}

test("every reversible field restores exactly to the before-state", async () => {
  const deps = await freshDeps();
  const seed = await exportSimulator(deps.db);
  const c = () => callRef("t-all");
  await writeIssueFields(deps, c(), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  await writeIssueFields(deps, c(), { tool: "rewind__linear_set_assignee", issue: "ENG-2", patch: { assigneeId: sid("user", "sam") } });
  await writeIssueFields(deps, c(), { tool: "rewind__linear_set_assignee", issue: "ENG-3", patch: { assigneeId: null } });
  await writeIssueFields(deps, c(), { tool: "rewind__linear_set_labels", issue: "ENG-4", patch: { labelIds: [sid("label", "chore")] } });
  await writeIssueFields(deps, c(), { tool: "rewind__linear_set_priority", issue: "ENG-5", patch: { priority: 1 } });
  assert.notDeepEqual(await exportSimulator(deps.db), seed);
  const outcomes = await undoAll(deps, { kind: "last_turn", sessionId: "session-1" });
  assert.deepEqual(outcomes.map((o) => o.result), ["rewound", "rewound", "rewound", "rewound", "rewound"]);
  assert.deepEqual(await exportSimulator(deps.db), seed);
});

test("the intent row exists before the external call is made", async () => {
  const deps = await freshDeps();
  const call = callRef();
  let seen: string | null = null;
  const { port } = spyLinear(deps.linear, {
    beforeUpdate: async () => {
      seen = (await byKey(deps.db, idempotencyKey(call)))?.status ?? null;
    },
  });
  const r = await writeIssueFields({ ...deps, linear: port }, call, { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  assert.equal(seen, "intent");
  assert.equal(r.status, "verified");
});

test("a no-op write changes nothing and journals nothing", async () => {
  const deps = await freshDeps();
  const r = await writeIssueFields(deps, callRef(), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 2 } });
  assert.equal(r.status, "no_change");
  assert.equal((await list(deps.db)).length, 0);
});

test("drift: the value changes between the write and the read-back; Rewind records what Linear holds", async () => {
  const deps = await freshDeps();
  const seed = await exportSimulator(deps.db);
  // Something else (an automation, a teammate) changes the field right after Rewind's write lands.
  const { port } = spyLinear(deps.linear, { afterUpdate: (id) => humanEdit(deps.db, id, { priority: 2 }, "automation") });
  const r = await writeIssueFields({ ...deps, linear: port }, callRef(), { tool: "rewind__linear_set_priority", issue: "ENG-3", patch: { priority: 1 } });
  assert.equal(r.status, "drifted");
  assert.deepEqual(r.actual, { priority: 2 });
  // Undo restores the before-state, because the live value is what Rewind recorded as actual.
  const [o] = await undoAll(deps, { kind: "last_turn", sessionId: "session-1" });
  assert.equal(o!.result, "rewound");
  assert.deepEqual(await exportSimulator(deps.db), seed);
});

test("Linear rejects two labels from one group; Rewind records the write as never applied", async () => {
  const deps = await freshDeps();
  const seed = await exportSimulator(deps.db);
  const call = callRef();
  await assert.rejects(
    writeIssueFields(deps, call, { tool: "rewind__linear_set_labels", issue: "ENG-1", patch: { labelIds: [sid("label", "bug"), sid("label", "feature")] } }),
    /Only one label in a group/,
  );
  assert.equal((await byKey(deps.db, idempotencyKey(call)))!.status, "not_applied");
  assert.deepEqual(await exportSimulator(deps.db), seed);
});

test("conflict: a human's later edit is never overwritten silently", async () => {
  const deps = await freshDeps();
  const w = await writeIssueFields(deps, callRef(), { tool: "rewind__linear_set_assignee", issue: "ENG-1", patch: { assigneeId: sid("user", "sam") } });
  await humanEdit(deps.db, "ENG-1", { assigneeId: sid("user", "priya") }, "teammate");
  const o = await undoEntry(deps, callRef("undo"), w.entryId!);
  assert.equal(o.result, "conflict");
  assert.deepEqual(o.conflict, [{ field: "assigneeId", label: "assignee", before: "Dana Reyes", agentWrote: "Sam Okoro", liveNow: "Priya Nair" }]);
  assert.equal((await deps.linear.getIssue("ENG-1"))!.assigneeId, sid("user", "priya"));
  assert.equal((await byId(deps.db, w.entryId!))!.status, "rewind_conflict");

  const skipped = await skipEntry(deps, w.entryId!, "kept teammate's edit");
  assert.equal(skipped.result, "skipped");
  assert.equal((await deps.linear.getIssue("ENG-1"))!.assigneeId, sid("user", "priya"));
});

test("conflict: overwrite only when the person chooses it", async () => {
  const deps = await freshDeps();
  const w = await writeIssueFields(deps, callRef(), { tool: "rewind__linear_set_status", issue: "ENG-2", patch: { stateId: sid("state", "done") } });
  await humanEdit(deps.db, "ENG-2", { stateId: sid("state", "review") });
  assert.equal((await undoEntry(deps, callRef("u"), w.entryId!)).result, "conflict");
  const o = await undoEntry(deps, callRef("u"), w.entryId!, "overwrite");
  assert.equal(o.result, "rewound");
  assert.equal((await deps.linear.getIssue("ENG-2"))!.stateId, sid("state", "todo"));
});

test("undo is idempotent: a second run changes nothing", async () => {
  const deps = await freshDeps();
  const w = await writeIssueFields(deps, callRef(), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  const { port, counts } = spyLinear(deps.linear);
  const d2 = { ...deps, linear: port };
  assert.equal((await undoEntry(d2, callRef("u"), w.entryId!)).result, "rewound");
  const snap = await exportSimulator(deps.db);
  assert.equal((await undoEntry(d2, callRef("u"), w.entryId!)).result, "already");
  assert.equal(counts.update, 1);
  assert.deepEqual(await exportSimulator(deps.db), snap);
});

test("two concurrent undos of one entry restore once", async () => {
  const deps = await freshDeps();
  const w = await writeIssueFields(deps, callRef(), { tool: "rewind__linear_set_priority", issue: "ENG-3", patch: { priority: 1 } });
  const { port, counts } = spyLinear(deps.linear);
  const d2 = { ...deps, linear: port };
  const rs = await Promise.all([undoEntry(d2, callRef("u"), w.entryId!), undoEntry(d2, callRef("u"), w.entryId!)]);
  // One restores. The other sees it either still running or already done, depending on timing.
  const [first, second] = rs.map((r) => r.result).sort((a, b) => (a === "rewound" ? -1 : b === "rewound" ? 1 : 0));
  assert.equal(first, "rewound");
  assert.ok(second === "in_progress" || second === "already", `second undo: ${second}`);
  assert.equal(counts.update, 1);
  assert.equal((await deps.linear.getIssue("ENG-3"))!.priority, 3);
  const undoRows = (await list(deps.db)).filter((e) => e.rewindOf === w.entryId);
  assert.equal(undoRows.length, 1);
});

test("stacked writes to one field undo newest first back to the original", async () => {
  const deps = await freshDeps();
  await writeIssueFields(deps, callRef("t"), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "review") } });
  await writeIssueFields(deps, callRef("t"), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  const outcomes = await undoAll(deps, { kind: "last_turn", sessionId: "session-1" });
  assert.deepEqual(outcomes.map((o) => o.result), ["rewound", "rewound"]);
  assert.equal((await deps.linear.getIssue("ENG-1"))!.stateId, sid("state", "inprogress"));
});

test("crash after the write landed: recovery reads Linear and records the truth", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const child = runChild("exit-after-write", "fields", call, { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } });
  assert.equal(child.status, 86, child.stderr);
  const row = (await byKey(deps.db, idempotencyKey(call)))!;
  assert.equal(row.status, "intent");
  assert.equal((await deps.linear.getIssue("ENG-3"))!.stateId, sid("state", "done"));

  const rs = await sweep(deps, { sessionId: "crash-session" });
  assert.equal(rs.length, 1);
  assert.equal(rs[0]!.outcome, "landed");
  assert.equal((await byId(deps.db, row.id))!.status, "verified");

  // And it is still undoable.
  assert.equal((await undoEntry(deps, callRef("u"), row.id)).result, "rewound");
  assert.equal((await deps.linear.getIssue("ENG-3"))!.stateId, sid("state", "inprogress"));
});

test("crash before the write: recovery records that it never landed", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const child = runChild("exit-after-intent", "fields", call, { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } });
  assert.equal(child.status, 86, child.stderr);
  const [r] = await sweep(deps, { sessionId: "crash-session" });
  assert.equal(r!.outcome, "not_landed");
  assert.equal(r!.entry.status, "not_applied");
});

test("a retried call after a crash does not write twice", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const arg = { tool: "rewind__linear_comment", issue: "ENG-5", body: "Flaky since the auth refactor." };
  assert.equal(runChild("exit-after-write", "comment", call, arg).status, 86);
  const { port, counts } = spyLinear(deps.linear);
  const r = await createComment({ ...deps, linear: port }, call, arg); // same call id: a retried step
  assert.equal(counts.createComment, 0);
  assert.equal(r.status, "verified");
  const comments = (await exportSimulator(deps.db)).comments;
  assert.equal(comments.length, 1);
});

test("a replayed field write after a crash reports that it landed, not 'no change'", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const arg = { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } };
  assert.equal(runChild("exit-after-write", "fields", call, arg).status, 86);
  const { port, counts } = spyLinear(deps.linear);
  const r = await writeIssueFields({ ...deps, linear: port }, call, arg); // eve replays the step: same call id
  assert.equal(counts.update, 0);
  assert.equal(r.status, "verified");
  assert.equal(r.undoable, true);
  assert.match(r.note ?? "", /interrupted by a restart/);
});

test("a replayed field write that never landed is written once, on the same journal row", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const arg = { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } };
  assert.equal(runChild("exit-after-intent", "fields", call, arg).status, 86);
  const { port, counts } = spyLinear(deps.linear);
  const r = await writeIssueFields({ ...deps, linear: port }, call, arg);
  assert.equal(counts.update, 1);
  assert.equal(r.status, "verified");
  assert.equal((await deps.linear.getIssue("ENG-3"))!.stateId, sid("state", "done"));
  const rows = await deps.db.query("select count(*)::int as n from rewind_journal");
  assert.equal(rows.rows[0]!.n, 1);
});

test("after a crash, the model's repeated call (new call id) is told it already landed", async () => {
  const deps = await freshDeps();
  const call = callRef("crash-turn", "crash-session");
  const arg = { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } };
  assert.equal(runChild("exit-after-write", "fields", call, arg).status, 86);
  const { port, counts } = spyLinear(deps.linear);
  // eve marks the interrupted call abandoned; the model asks again with a fresh call id.
  const r = await writeIssueFields({ ...deps, linear: port }, callRef("crash-turn", "crash-session"), arg);
  assert.equal(counts.update, 0);
  assert.equal(r.status, "verified");
  assert.equal(r.undoable, true);
  assert.match(r.note ?? "", /Already done/);
});

test("after a crash, a repeated comment (new call id) is not posted twice", async () => {
  const deps = await freshDeps();
  const arg = { tool: "rewind__linear_comment", issue: "ENG-5", body: "Flaky since the auth refactor." };
  assert.equal(runChild("exit-after-write", "comment", callRef("crash-turn", "crash-session"), arg).status, 86);
  const { port, counts } = spyLinear(deps.linear);
  const r = await createComment({ ...deps, linear: port }, callRef("crash-turn", "crash-session"), arg);
  assert.equal(counts.createComment, 0);
  assert.equal(r.status, "verified");
  assert.match(r.note ?? "", /no duplicate/);
  assert.equal((await exportSimulator(deps.db)).comments.length, 1);
});

test("an identical creation in the same turn is refused, not duplicated", async () => {
  const deps = await freshDeps();
  const arg = { tool: "rewind__linear_comment", issue: "ENG-5", body: "Same text" };
  assert.equal((await createComment(deps, callRef("t"), arg)).status, "verified");
  const second = await createComment(deps, callRef("t"), arg); // new call id, same turn: the #5841 repeat
  assert.equal(second.status, "refused");
  assert.equal((await exportSimulator(deps.db)).comments.length, 1);
  // A later turn may legitimately say the same thing again.
  assert.equal((await createComment(deps, callRef("t2"), arg)).status, "verified");
});

test("comments: undo deletes; an edited comment is a conflict", async () => {
  const deps = await freshDeps();
  const a = await createComment(deps, callRef(), { tool: "rewind__linear_comment", issue: "ENG-1", body: "Closing as stale." });
  const b = await createComment(deps, callRef(), { tool: "rewind__linear_comment", issue: "ENG-2", body: "Reassigning." });
  assert.equal((await undoEntry(deps, callRef("u"), a.entryId!)).result, "rewound");
  const bEntry = (await byId(deps.db, b.entryId!))!;
  await humanEditComment(deps.db, String(bEntry.actualAfter!.commentId), "Reassigning. (Sam: actually keep this)");
  assert.equal((await undoEntry(deps, callRef("u"), b.entryId!)).result, "conflict");
  assert.equal((await exportSimulator(deps.db)).comments.length, 1);
});

test("created issues: undo archives (compensable)", async () => {
  const deps = await freshDeps();
  const r = await createIssue(deps, callRef(), { tool: "rewind__linear_create_issue", teamId: sid("team", "ENG"), title: "Follow up on flaky test", priority: 3 });
  assert.equal(r.status, "verified");
  assert.match(r.summary, /^ENG-13 created/);
  assert.equal((await undoEntry(deps, callRef("u"), r.entryId!)).result, "rewound");
  const issues = (await exportSimulator(deps.db)).issues;
  assert.equal(issues.find((i) => i.identifier === "ENG-13")!.archived, true);
});

test("email is irreversible: undo says so and shows exactly what was sent", async () => {
  const deps = await freshDeps();
  const r = await sendEmail(deps, callRef(), { tool: "rewind__send_email", message: { to: ["lead@example.com"], subject: "Sprint summary", text: "Closed 3 issues." } });
  assert.equal(r.status, "verified");
  assert.equal(r.undoable, false);
  const o = await undoEntry(deps, callRef("u"), r.entryId!);
  assert.equal(o.result, "not_undoable");
  assert.match(o.detail!, /lead@example.com/);
  assert.match(o.detail!, /Sprint summary/);
});

test("crash mid-send: the simulator can tell whether the email went", async () => {
  const deps = await freshDeps();
  const call = callRef("t", "mail-session");
  assert.equal(runChild("exit-after-write", "email", call, { tool: "rewind__send_email", message: { to: ["lead@example.com"], subject: "S", text: "T" } }).status, 86);
  const [r] = await sweep(deps, { sessionId: "mail-session" });
  assert.equal(r!.outcome, "landed");
});

test("a real email provider cannot be asked, so recovery says unknown", async () => {
  const deps = await freshDeps();
  const call = callRef("t", "mail-session-2");
  assert.equal(runChild("exit-after-write", "email", call, { tool: "rewind__send_email", message: { to: ["lead@example.com"], subject: "S", text: "T" } }).status, 86);
  const noLookup = { ...deps, email: { kind: "resend" as const, send: deps.email!.send } };
  const [r] = await sweep(noLookup, { sessionId: "mail-session-2" });
  assert.equal(r!.outcome, "unknown");
});

test("scopes: by tool, and since a time", async () => {
  const deps = await freshDeps();
  await writeIssueFields(deps, callRef("t"), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  await writeIssueFields(deps, callRef("t"), { tool: "rewind__linear_set_assignee", issue: "ENG-2", patch: { assigneeId: sid("user", "sam") } });
  const onlyAssign = await selectForUndo(deps.db, { kind: "last_turn", sessionId: "session-1" }, ["rewind__linear_set_assignee"]);
  assert.deepEqual(onlyAssign.map((e) => e.targetLabel), ["ENG-2"]);

  await deps.db.query("update rewind_journal set created_at = now() - interval '2 days'");
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  await writeIssueFields(deps, callRef("t3"), { tool: "rewind__linear_set_priority", issue: "ENG-6", patch: { priority: 1 } });
  const since = await selectForUndo(deps.db, { kind: "since", since: cutoff });
  assert.deepEqual(since.map((e) => e.targetLabel), ["ENG-6"]);
});

test("blast radius counts this turn's reversible and compensable writes only", async () => {
  const deps = await freshDeps();
  await writeIssueFields(deps, callRef("t"), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  await createComment(deps, callRef("t"), { tool: "rewind__linear_comment", issue: "ENG-1", body: "x" });
  await sendEmail(deps, callRef("t"), { tool: "rewind__send_email", message: { to: ["a@example.com"], subject: "s", text: "t" } });
  await writeIssueFields(deps, callRef("other"), { tool: "rewind__linear_set_status", issue: "ENG-2", patch: { stateId: sid("state", "done") } });
  assert.equal(await writesThisTurn(deps.db, "session-1", "t"), 2);
});
