import { defineEval } from "eve/evals";
import { equals, includes } from "eve/evals/expect";
import { journal, reset, results, script } from "../world.ts";

// Irreversible: the policy and the tool both stop for a person, and the card says it cannot be undone.
export default defineEval({
  description: "E2: sending email waits for a person, with an irreversible warning",
  async test(t) {
    await reset();
    const first = await t.send(
      script([{ name: "rewind__send_email", input: { to: ["lead@example.com"], subject: "Sprint summary", text: "Closed 2 stale issues." } }]),
    );
    t.check(first.status, equals("awaiting-input"));
    const card = first.session.requireInteraction({ kind: "approval", toolName: "rewind__send_email" });
    t.check(card.request.prompt ?? "", includes("Irreversible. Cannot be undone."));
    t.check((await journal(first.sessionId)).length, equals(0)); // nothing sent before approval

    const done = await first.session.respond([{ interactionId: card.interactionId, optionId: "approve" }]);
    const r = results(done.reply);
    t.check(r[0]!.output.status, equals("verified"));
    t.check(r[0]!.output.undoable, equals(false));
    const [e] = await journal(first.sessionId);
    t.check(e!.class, equals("irreversible"));
  },
});
