import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";
import { reset, results, script } from "../world.ts";

// A tool Rewind has no adapter for cannot run without a person, even though it declares no approval.
export default defineEval({
  description: "E8: a tool without a Rewind adapter is gated (fail closed)",
  async test(t) {
    await reset();
    const turn = await t.send(script([{ name: "raw_update_issue", input: { issue: "ENG-1", status: "Done" } }]));
    t.check(turn.status, equals("awaiting-input"));
    const card = turn.session.requireInteraction({ kind: "approval", toolName: "raw_update_issue" });
    const denied = await turn.session.respond([{ interactionId: card.interactionId, optionId: "deny" }]);
    // Denied: the call never ran, so the model received an error, not the tool's output.
    const [r] = results(denied.reply);
    t.check(r!.isError, equals(true));
    t.check(JSON.stringify(r!.output).includes("pretendUpdated"), equals(false));
  },
});
