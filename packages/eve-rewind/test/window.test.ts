/** The undo window (extension/lib/window.ts): the daily digest's content and preview expiry. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId } from "../extension/lib/journal.ts";
import { inPreview, startPreview } from "../extension/lib/plan.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { digestText, expirePreviews, undoWindow } from "../extension/lib/window.ts";
import { createComment, sendEmail, writeIssueFields } from "../extension/lib/write.ts";
import { callRef, freshDeps } from "./helpers.ts";

after(closeAll);

test("undo window: landed changes, numbered oldest first; undone ones and undo rows left out", async () => {
  const d = await freshDeps();
  const a = await writeIssueFields(d, callRef("t1", "s-a"), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 1 } });
  const b = await createComment(d, callRef("t1", "s-a"), { tool: "rewind__linear_comment", issue: "ENG-2", body: "Looking into it." });
  const c = await sendEmail(d, callRef("t2", "s-b"), { tool: "rewind__send_email", message: { to: ["lead@example.com"], subject: "Summary", text: "Done." } });
  const x = await writeIssueFields(d, callRef("t2", "s-b"), { tool: "rewind__linear_set_priority", issue: "ENG-3", patch: { priority: 1 } });
  assert.equal((await undoEntry(d, callRef("t3", "s-b"), x.entryId!)).result, "rewound");

  const w = await undoWindow(d.db, { hours: 24 });
  assert.deepEqual(w.items.map((i) => i.id), [a.entryId, b.entryId, c.entryId]);
  assert.deepEqual(w.items.map((i) => i.n), [1, 2, 3]);
  assert.deepEqual(w.items.map((i) => i.undoable), [true, true, false]);
  assert.equal(w.undoable, 2);
  assert.equal(w.irreversible, 1);
  assert.equal(w.alreadyUndone, 1);
  assert.deepEqual([...new Set(w.items.map((i) => i.sessionId))], ["s-a", "s-b"], "across conversations");

  const text = digestText(w, { timelineUrl: "https://example.com/eve/v1/rewind" })!;
  assert.match(text, /^Undo window: 3 changes by the agent in the last 24 h, 2 still undoable\./);
  assert.ok(text.includes(`1. ${(await byId(d.db, a.entryId!))!.summary}  [${a.entryId}]`));
  assert.match(text, /3\. .*\(cannot be undone\)/);
  assert.match(text, /1 other change was already undone/);
  assert.match(text, /https:\/\/example\.com\/eve\/v1\/rewind/);
});

test("undo window: nothing to report gives no digest; older changes fall outside", async () => {
  const d = await freshDeps();
  assert.equal(digestText(await undoWindow(d.db)), null);
  await writeIssueFields(d, callRef("t1", "s-old"), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 1 } });
  await d.db.query("update rewind_journal set created_at = now() - interval '30 hours'");
  assert.equal((await undoWindow(d.db, { hours: 24 })).items.length, 0);
  assert.equal((await undoWindow(d.db, { hours: 48 })).items.length, 1);
});

test("expirePreviews: only previews older than the limit, their planned changes discarded", async () => {
  const d = await freshDeps();
  await d.db.query("delete from rewind_plan_mode");
  const r = await writeIssueFields(d, callRef("t1", "s-stale"), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 1 } });
  // A planned row, as a preview leaves one (record changes are planned; Linear's are refused).
  await d.db.query("update rewind_journal set status = 'planned' where id = $1", [r.entryId]);
  await startPreview(d.db, "s-stale");
  await startPreview(d.db, "s-fresh");
  await d.db.query("update rewind_plan_mode set started_at = now() - interval '25 hours' where session_id = 's-stale'");

  assert.deepEqual(await expirePreviews(d.db, { hours: 24 }), { sessions: 1, discarded: 1 });
  assert.equal(await inPreview(d.db, "s-stale"), false);
  assert.equal(await inPreview(d.db, "s-fresh"), true);
  const e = (await byId(d.db, r.entryId!))!;
  assert.equal(e.status, "not_applied");
  assert.match(e.note!, /preview expired after 24 h/);
  assert.deepEqual(await expirePreviews(d.db, { hours: 24 }), { sessions: 0, discarded: 0 });
});
