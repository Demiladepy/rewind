import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeAll } from "../extension/lib/db.ts";
import { explainFacts } from "../extension/lib/explain.ts";
import { humanEdit } from "../extension/lib/simulator.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { createComment, writeIssueFields } from "../extension/lib/write.ts";
import { callRef, freshDeps } from "./helpers.ts";

after(() => closeAll());

test("explainer facts: each change re-checked live; a later edit by someone else is named with both values", async () => {
  const deps = await freshDeps();
  const a = await writeIssueFields(deps, callRef("t", "s"), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 1 } });
  const b = await writeIssueFields(deps, callRef("t", "s"), { tool: "rewind__linear_set_priority", issue: "ENG-2", patch: { priority: 1 } });
  const c = await createComment(deps, callRef("t", "s"), { tool: "rewind__linear_comment", issue: "ENG-3", body: "On it." });
  const d = await writeIssueFields(deps, callRef("t", "s"), { tool: "rewind__linear_set_priority", issue: "ENG-4", patch: { priority: 1 } });
  await humanEdit(deps.db, "ENG-2", { priority: 4 }, "teammate");
  await undoEntry(deps, callRef("t2", "s"), d.entryId!, "safe");

  const f = await explainFacts(deps, { entryIds: [a.entryId!, b.entryId!, c.entryId!, d.entryId!] });
  assert.deepEqual(
    f.changes.map((x) => [x.target, x.live.now]),
    [
      ["ENG-1", "as-the-agent-left-it"],
      ["ENG-2", "changed-since"],
      ["ENG-3", "as-the-agent-left-it"],
      ["ENG-4", "not-checked"],
    ],
  );
  const changed = f.changes[1]!.live;
  assert.ok(changed.now === "changed-since");
  assert.deepEqual(changed.fields, [{ field: "priority", agentWrote: "Urgent", now: "Low" }]);
  assert.deepEqual(f.totals, { changes: 4, undoable: 3, changedSinceByOthers: 1, irreversible: 0, alreadyUndone: 1, outcomeUnknown: 0 });

  // By time: the undo row is not listed as a change of its own.
  const bySince = await explainFacts(deps, { since: "2000-01-01T00:00:00Z" });
  assert.equal(bySince.changes.length, 4);
});
