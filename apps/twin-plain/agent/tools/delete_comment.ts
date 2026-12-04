import { defineTool } from "eve/tools";
import { z } from "zod";
import { linear } from "../linear.ts";

export default defineTool({
  description: "Delete a comment by id.",
  inputSchema: z.object({ id: z.string() }),
  async execute(input) {
    await (await linear()).deleteComment(input.id);
    return { success: true };
  },
});
