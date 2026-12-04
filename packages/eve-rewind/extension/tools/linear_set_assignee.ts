import { defineTool } from "eve/tools";
import { z } from "zod";
import { catalogOf } from "../lib/describe.ts";
import { callRef, deps, resolveUser } from "../lib/runtime.ts";
import { writeIssueFields } from "../lib/write.ts";

export default defineTool({
  description: "Assign an issue to a person, or unassign it with null. Reversible.",
  inputSchema: z.object({
    issue: z.string().describe("Identifier like ENG-12"),
    assignee: z.string().nullable().describe("Person's name, or null to unassign"),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const patch = { assigneeId: resolveUser(await catalogOf(d), input.assignee) };
    return writeIssueFields(d, callRef(ctx), { tool: ctx.toolName, issue: input.issue, patch });
  },
});
