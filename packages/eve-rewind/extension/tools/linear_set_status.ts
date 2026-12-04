import { defineTool } from "eve/tools";
import { z } from "zod";
import { catalogOf } from "../lib/describe.ts";
import { callRef, deps, resolveState } from "../lib/runtime.ts";
import { writeIssueFields } from "../lib/write.ts";

export default defineTool({
  description: "Set an issue's status (e.g. Done, In Progress). Reversible: Rewind journals the before-state and can restore it.",
  inputSchema: z.object({
    issue: z.string().describe("Identifier like ENG-12"),
    status: z.string().describe("Status name, e.g. Done"),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const issue = await d.linear.getIssue(input.issue);
    if (!issue) throw new Error(`Issue ${input.issue} not found`);
    const patch = { stateId: resolveState(await catalogOf(d), issue.teamId, input.status) };
    return writeIssueFields(d, callRef(ctx), { tool: ctx.toolName, issue: input.issue, patch });
  },
});
