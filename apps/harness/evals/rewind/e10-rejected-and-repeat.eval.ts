import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { journal, reset, results, script } from "../world.ts";

// Rejected: Linear refuses two labels from one exclusive group (checked against the live API).
// The tool surfaces Linear's error and the journal records the write as never applied.
// Repeat: an identical comment requested twice in one turn is refused, not duplicated.
export default defineEval({
  description: "E10: a write Linear rejects is reported and journalled as not applied; an identical creation in one turn is refused",
  async test(t) {
    await reset();
    const turn = await t.send(
      script(
        [{ name: "rewind__linear_set_labels", input: { issue: "ENG-1", labels: ["Defect", "Enhancement"] } }],
        [{ name: "rewind__linear_comment", input: { issue: "ENG-2", body: "Moving to next sprint." } }],
        [{ name: "rewind__linear_comment", input: { issue: "ENG-2", body: "Moving to next sprint." } }],
      ),
    );
    const r = results(turn.reply);
    t.check(r.map((x) => x.isError), equals([true, false, false]));
    t.check(JSON.stringify(r[0]?.output).includes("Only one label in a group"), equals(true));
    t.check(r.slice(1).map((x) => x.output.status), equals(["verified", "refused"]));
    const labels = (await journal()).filter((e) => e.tool === "rewind__linear_set_labels").map((e) => e.status);
    t.check(labels, equals(["not_applied"]));
    t.succeeded();
  },
});
