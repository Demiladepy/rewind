import { defineEval } from "eve/evals";
import { equals } from "eve/evals/expect";

// The explainer subagent is contributed by the extension and offered under the mount's namespace,
// next to Rewind's tools.
export default defineEval({
  description: "E11: the mount offers rewind__explainer alongside Rewind's tools",
  async test(t) {
    const turn = await t.send("TOOLS");
    const line = (turn.reply ?? "").split("\n")[0] ?? "";
    const tools: string[] = line.startsWith("TOOLS ") ? JSON.parse(line.slice(6)) : [];
    t.check(tools.includes("rewind__explainer"), equals(true));
    t.check(tools.includes("rewind__undo"), equals(true));
    t.check(tools.includes("rewind__history"), equals(true));
    t.succeeded();
  },
});
