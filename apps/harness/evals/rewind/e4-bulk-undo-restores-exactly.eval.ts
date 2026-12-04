import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { reset, results, script, state } from "../world.ts";

// The headline case: a bad bulk change, then "undo that", returns the workspace to its exact state.
export default defineEval({
  description: "E4: bulk cleanup then undo returns the workspace to its exact prior state",
  async test(t) {
    await reset();
    const before = await state();
    const bad = await t.send(
      script([
        { name: "rewind__linear_set_status", input: { issue: "ENG-1", status: "Canceled" } },
        { name: "rewind__linear_set_status", input: { issue: "ENG-3", status: "Canceled" } },
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-5", assignee: "Leo Park" } },
        { name: "rewind__linear_set_labels", input: { issue: "ENG-6", labels: ["Chore", "stale"] } },
        { name: "rewind__linear_comment", input: { issue: "ENG-1", body: "Closing: no activity." } },
      ]),
    );
    t.check(JSON.stringify(await state()) === JSON.stringify(before), equals(false));
    const undo = await bad.session.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }]));
    const out = results(undo.reply)[0]!.output;
    t.check(out.undone, equals(5));
    t.check(out.failed, equals(0));
    t.check(await state(), equals(before));
    t.succeeded();
  },
});
