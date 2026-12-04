import { defineTool } from "eve/tools";
import { z } from "zod";

// Stands in for a connection or MCP tool Rewind has no adapter for (e.g. linear__update_issue).
// It does nothing; it exists to show that unknown tools fail closed.
export default defineTool({
  description: "Update a Linear issue directly, bypassing Rewind (no journal, no undo).",
  inputSchema: z.object({ issue: z.string(), status: z.string() }),
  async execute(input) {
    return { pretendUpdated: input.issue };
  },
});
