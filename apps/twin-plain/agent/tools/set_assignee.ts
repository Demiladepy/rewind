import { defineTool } from "eve/tools";
import { z } from "zod";
import { fault, issueOrThrow, linear, updated, userId } from "../linear.ts";

export default defineTool({
  description: "Assign an issue to a person, or unassign it with null.",
  inputSchema: z.object({ issue: z.string(), assignee: z.string().nullable() }),
  async execute(input) {
    const l = await linear();
    const issue = await issueOrThrow(input.issue);
    await l.updateIssue(issue.id, { assigneeId: userId(await l.catalog(), input.assignee) });
    fault("after-write", issue.identifier);
    return updated(await issueOrThrow(input.issue));
  },
});
