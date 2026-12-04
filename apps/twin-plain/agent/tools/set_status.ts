import { defineTool } from "eve/tools";
import { z } from "zod";
import { fault, issueOrThrow, linear, stateId, updated } from "../linear.ts";

export default defineTool({
  description: "Set an issue's workflow status.",
  inputSchema: z.object({ issue: z.string(), status: z.string() }),
  async execute(input) {
    const l = await linear();
    const issue = await issueOrThrow(input.issue);
    await l.updateIssue(issue.id, { stateId: stateId(await l.catalog(), issue.teamId, input.status) });
    fault("after-write", issue.identifier);
    return updated(await issueOrThrow(input.issue));
  },
});
