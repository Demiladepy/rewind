/** Subagent lineage (extension/lib/lineage.ts): one undo across the writes of several agents. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { list, selectForUndo } from "../extension/lib/journal.ts";
import { descendants, recordChild, sessionsOf } from "../extension/lib/lineage.ts";
import { exportSimulator } from "../extension/lib/simulator.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { writeIssueFields } from "../extension/lib/write.ts";
import { callRef, freshDeps, sid } from "./helpers.ts";

after(closeAll);

test("descendants: nested children with their agent path; recording twice is a no-op", async () => {
  const d = await freshDeps();
  await d.db.query("delete from rewind_sessions").catch(() => {});
  await recordChild(d.db, { sessionId: "L-research", parentSessionId: "L-root", agent: "research" });
  await recordChild(d.db, { sessionId: "L-research", parentSessionId: "L-root", agent: "research" });
  await recordChild(d.db, { sessionId: "L-copy", parentSessionId: "L-research", agent: "agent" });
  await recordChild(d.db, { sessionId: "L-writer", parentSessionId: "L-root", agent: "rewind__explainer" });
  const tree = await descendants(d.db, "L-root");
  assert.deepEqual(tree.map((c) => [c.sessionId, c.path.join(">")]).sort(), [["L-copy", "research>agent"], ["L-research", "research"], ["L-writer", "rewind__explainer"]]);
  assert.deepEqual(sessionsOf(tree, "research").map((c) => c.sessionId).sort(), ["L-copy", "L-research"], "the research subagent's own children count as its work");
  assert.deepEqual(sessionsOf(tree, "explainer").map((c) => c.sessionId), ["L-writer"], "a mounted name matches its bare name");
  assert.equal(sessionsOf(tree).length, 3);
  const row = (await d.db.query<{ root_session_id: string }>("select root_session_id from rewind_sessions where session_id = 'L-copy'")).rows[0]!;
  assert.equal(row.root_session_id, "L-root");
});

test("undo one subagent's writes, keep the parent's and the other subagent's", async () => {
  const d = await freshDeps();
  await d.db.query("delete from rewind_sessions").catch(() => {});
  const seed = await exportSimulator(d.db);
  // The conversation, its research subagent, the research subagent's own child, and a second subagent.
  await recordChild(d.db, { sessionId: "S-research", parentSessionId: "S-root", agent: "research" });
  await recordChild(d.db, { sessionId: "S-copy", parentSessionId: "S-research", agent: "agent" });
  await recordChild(d.db, { sessionId: "S-other", parentSessionId: "S-root", agent: "triage" });
  await writeIssueFields(d, callRef("t1", "S-root"), { tool: "rewind__linear_set_priority", issue: "ENG-5", patch: { priority: 1 } });
  await writeIssueFields(d, callRef("r1", "S-research"), { tool: "rewind__linear_set_status", issue: "ENG-1", patch: { stateId: sid("state", "done") } });
  await writeIssueFields(d, callRef("c1", "S-copy"), { tool: "rewind__linear_set_status", issue: "ENG-2", patch: { stateId: sid("state", "done") } });
  await writeIssueFields(d, callRef("o1", "S-other"), { tool: "rewind__linear_set_status", issue: "ENG-3", patch: { stateId: sid("state", "done") } });

  const mine = sessionsOf(await descendants(d.db, "S-root"), "research");
  const entries = await selectForUndo(d.db, { kind: "sessions", sessionIds: mine.map((c) => c.sessionId) });
  assert.deepEqual(entries.map((e) => e.targetLabel ?? e.targetId).sort(), ["ENG-1", "ENG-2"]);
  for (const e of entries) assert.equal((await undoEntry(d, callRef("undo", "S-root"), e.id)).result, "rewound");

  const now = await exportSimulator(d.db);
  const issue = (s: typeof now, id: string) => s.issues.find((i) => i.identifier === id)!;
  for (const id of ["ENG-1", "ENG-2"]) assert.deepEqual(issue(now, id), issue(seed, id), `${id} restored`);
  assert.equal(issue(now, "ENG-3").stateId, sid("state", "done"), "the other subagent's change stays");
  assert.equal(issue(now, "ENG-5").priority, 1, "the parent's own change stays");

  // History for the conversation lists its subagents' changes too.
  const all = await list(d.db, { sessionId: "S-root", alsoSessions: (await descendants(d.db, "S-root")).map((c) => c.sessionId) });
  assert.ok(["S-root", "S-research", "S-copy", "S-other"].every((s) => all.some((e) => e.sessionId === s)));
});
