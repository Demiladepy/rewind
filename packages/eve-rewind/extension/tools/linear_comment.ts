import { defineTool } from "eve/tools";
import { z } from "zod";
import { callRef, deps } from "../lib/runtime.ts";
import { createComment } from "../lib/write.ts";

export default defineTool({
  description:
    "Comment on a Linear issue. Compensable: undo deletes the comment, but people notified have already seen it.",
  inputSchema: z.object({
    issue: z.string().describe("Identifier like ENG-12"),
    body: z.string().min(1).max(10_000).describe("Markdown comment text"),
  }),
  async execute(input, ctx) {
    return createComment(await deps(), callRef(ctx), { tool: ctx.toolName, issue: input.issue, body: input.body });
  },
});
