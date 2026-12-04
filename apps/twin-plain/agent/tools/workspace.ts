import { defineTool } from "eve/tools";
import { z } from "zod";
import { linear } from "../linear.ts";

// Same description and output as Rewind's linear_workspace.
export default defineTool({
  description:
    "List the Linear workspace's teams, statuses, people, and labels. Read-only. Labels in the same group are exclusive: Linear rejects an update that sets two labels from one group.",
  inputSchema: z.object({}),
  async execute() {
    const l = await linear();
    return { source: l.kind, ...(await l.catalog()) };
  },
});
