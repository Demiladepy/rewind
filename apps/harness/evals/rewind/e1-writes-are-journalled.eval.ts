import { defineEval } from "eve/evals";
import { equals, satisfies } from "eve/evals/expect";
import { journal, reset, results, script, sid, state } from "../world.ts";

// Reversible writes run without a prompt, and every one is journalled with before and after state.
export default defineEval({
  description: "E1: reversible writes run freely and are journalled before-and-after",
  async test(t) {
    await reset();
    const turn = await t.send(
      script([
        { name: "rewind__linear_set_status", input: { issue: "ENG-4", status: "Canceled" } },
        { name: "rewind__linear_set_status", input: { issue: "ENG-9", status: "Canceled" } },
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-2", assignee: "Sam Okoro" } },
      ]),
    );
    t.succeeded();
    t.calledTool("rewind__linear_set_status", { count: 2 });
    const r = results(turn.reply);
    t.check(r.map((x) => x.output.status), equals(["verified", "verified", "verified"]));
    const entries = await journal(turn.sessionId);
    t.check(entries.length, equals(3));
    t.check(entries.every((e) => e.before && e.actualAfter && e.class === "reversible"), equals(true));
    const s = await state();
    t.check(s.issues.find((i) => i.identifier === "ENG-2")!.assigneeId, equals(sid("user", "sam")));
    t.check(s, satisfies((x: typeof s) => x.issues.filter((i) => i.stateId === sid("state", "canceled")).length === 2, "two issues canceled"));
  },
});
