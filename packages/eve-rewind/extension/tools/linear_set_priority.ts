import { defineTool } from "eve/tools";
import { z } from "zod";
import { callRef, deps } from "../lib/runtime.ts";
import { writeIssueFields } from "../lib/write.ts";

export default defineTool({
  description: "Set an issue's priority: 0 none, 1 urgent, 2 high, 3 medium, 4 low. Reversible.",
  inputSchema: z.object({
    issue: z.string().describe("Identifier like ENG-12"),
    priority: z.number().int().min(0).max(4),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const patch = { priority: input.priority };
    return writeIssueFields(d, callRef(ctx), { tool: ctx.toolName, issue: input.issue, patch });
  },
});
