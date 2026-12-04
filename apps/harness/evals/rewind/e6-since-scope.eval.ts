import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { reset, results, script, sid, state } from "../world.ts";

// "Rewind everything since <time>": only later entries are undone, newest first.
export default defineEval({
  description: "E6: undo since a time undoes only later changes",
  async test(t) {
    await reset();
    const early = await t.send(script([{ name: "rewind__linear_set_priority", input: { issue: "ENG-7", priority: 1 } }]));
    await new Promise((r) => setTimeout(r, 50));
    const cutoff = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 50));
    await early.session.send(
      // Two steps, so the second write stacks on the first (Todo -> In Progress -> Done).
      script(
        [{ name: "rewind__linear_set_status", input: { issue: "ENG-8", status: "In Progress" } }],
        [{ name: "rewind__linear_set_status", input: { issue: "ENG-8", status: "Done" } }],
      ),
    );
    const undo = await early.session.send(script([{ name: "rewind__undo", input: { scope: "since", since: cutoff } }]));
    const out = results(undo.reply)[0]!.output;
    t.check(out.undone, equals(2));
    const s = await state();
    t.check(s.issues.find((i) => i.identifier === "ENG-8")!.stateId, equals(sid("state", "todo")));
    t.check(s.issues.find((i) => i.identifier === "ENG-7")!.priority, equals(1)); // before the cutoff: kept
    t.succeeded();
  },
});
