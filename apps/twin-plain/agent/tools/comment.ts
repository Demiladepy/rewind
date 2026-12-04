import { randomUUID } from "node:crypto";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { fault, issueOrThrow, linear } from "../linear.ts";

export default defineTool({
  description: "Post a comment on an issue.",
  inputSchema: z.object({ issue: z.string(), body: z.string() }),
  async execute(input) {
    const issue = await issueOrThrow(input.issue);
    const id = randomUUID();
    await (await linear()).createComment({ id, issueId: issue.id, body: input.body });
    fault("after-write", issue.identifier);
    return { success: true, comment: { id } };
  },
});
