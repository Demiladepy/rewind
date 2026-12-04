import { defineTool } from "eve/tools";
import { z } from "zod";
import { fault, issueOrThrow, linear, updated } from "../linear.ts";

export default defineTool({
  description: "Set an issue's priority (0 none, 1 urgent ... 4 low).",
  inputSchema: z.object({ issue: z.string(), priority: z.number().int().min(0).max(4) }),
  async execute(input) {
    const issue = await issueOrThrow(input.issue);
    await (await linear()).updateIssue(issue.id, { priority: input.priority });
    fault("after-write", issue.identifier);
    return updated(await issueOrThrow(input.issue));
  },
});
