import { defineEval } from "eve/evals";
import { equals, includes } from "eve/evals/expect";
import { edit, reset, results, script, sid, state } from "../world.ts";

// A teammate edits an issue after the agent. Undo asks; the person keeps the teammate's edit.
export default defineEval({
  description: "E5: undo asks about a later human edit and preserves it",
  async test(t) {
    await reset();
    const bad = await t.send(
      script([
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-1", assignee: "Sam Okoro" } },
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-2", assignee: "Sam Okoro" } },
      ]),
    );
    await edit("ENG-1", { assigneeId: sid("user", "priya") }); // the teammate's edit

    const asking = await bad.session.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }]));
    t.check(asking.status, equals("awaiting-input"));
    const q = asking.session.requireInteraction({ kind: "question" });
    t.check(q.request.prompt ?? "", includes("Priya Nair"));
    const done = await asking.session.respond([{ interactionId: q.interactionId, optionId: "keep" }]);
    const out = results(done.reply)[0]!.output;
    t.check(out.undone, equals(1));
    t.check(out.keptLaterEdits, equals(1));
    const s = await state();
    t.check(s.issues.find((i) => i.identifier === "ENG-1")!.assigneeId, equals(sid("user", "priya")));
    t.check(s.issues.find((i) => i.identifier === "ENG-2")!.assigneeId, equals(sid("user", "dana")));
    t.succeeded();
  },
});
