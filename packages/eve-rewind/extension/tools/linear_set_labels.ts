import { defineTool } from "eve/tools";
import { z } from "zod";
import { catalogOf } from "../lib/describe.ts";
import { callRef, deps, resolveLabels } from "../lib/runtime.ts";
import { writeIssueFields } from "../lib/write.ts";

export default defineTool({
  description: "Replace an issue's full label set. Reversible. Labels in one group are exclusive: Linear rejects two from the same group. If Linear ends up holding a different set than requested, Rewind reports drift.",
  inputSchema: z.object({
    issue: z.string().describe("Identifier like ENG-12"),
    labels: z.array(z.string()).describe("The complete label set, by name"),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const issue = await d.linear.getIssue(input.issue);
    if (!issue) throw new Error(`Issue ${input.issue} not found`);
    const patch = { labelIds: resolveLabels(await catalogOf(d), issue.teamId, input.labels) };
    return writeIssueFields(d, callRef(ctx), { tool: ctx.toolName, issue: input.issue, patch });
  },
});
