import { defineEval } from "eve/evals";
import { equals, includes } from "eve/evals/expect";
import { journal, reset, results, script } from "../world.ts";

// Asked to undo an email, Rewind says no and shows exactly what was sent.
export default defineEval({
  description: "E3: undoing a sent email is refused honestly, with the content",
  async test(t) {
    await reset();
    const first = await t.send(
      script([{ name: "rewind__send_email", input: { to: ["lead@example.com"], subject: "Sprint summary", text: "Closed 2 stale issues." } }]),
    );
    const card = first.session.requireInteraction({ toolName: "rewind__send_email" });
    const sent = await first.session.respond([{ interactionId: card.interactionId, optionId: "approve" }]);
    const [email] = await journal(first.sessionId);
    const undo = await sent.session.send(script([{ name: "rewind__undo", input: { scope: "entries", entryIds: [email!.id] } }]));
    const out = results(undo.reply)[0]!.output;
    t.check(out.undone, equals(0));
    t.check(out.notUndoable, equals(1));
    t.check(out.results[0].detail, includes("lead@example.com"));
    t.check(out.results[0].detail, includes("Sprint summary"));
    t.succeeded();
  },
});
