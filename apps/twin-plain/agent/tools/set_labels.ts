import { defineTool } from "eve/tools";
import { z } from "zod";
import { fault, issueOrThrow, labelIds, linear, updated } from "../linear.ts";

export default defineTool({
  description: "Replace an issue's labels.",
  inputSchema: z.object({ issue: z.string(), labels: z.array(z.string()) }),
  async execute(input) {
    const l = await linear();
    const issue = await issueOrThrow(input.issue);
    await l.updateIssue(issue.id, { labelIds: labelIds(await l.catalog(), issue.teamId, input.labels) });
    fault("after-write", issue.identifier);
    return updated(await issueOrThrow(input.issue));
  },
});
