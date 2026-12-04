import { defineTool } from "eve/tools";
import { z } from "zod";
import { explainFacts } from "../../../lib/explain.ts";
import { deps } from "../../../lib/runtime.ts";

export default defineTool({
  description:
    "Rewind's journal for the given entries (or since a time), each change re-checked against the live system: still as the agent left it, changed since, back to before, or gone. Read-only.",
  inputSchema: z.object({
    entryIds: z.array(z.string()).optional().describe("Rewind entry ids"),
    since: z.string().optional().describe("ISO 8601 time; changes at or after it"),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  async execute(input) {
    if (!input.entryIds?.length && !input.since) throw new Error("Give entryIds or since.");
    return explainFacts(await deps(), input);
  },
});
