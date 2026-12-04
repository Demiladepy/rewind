import { defineTool } from "eve/tools";
import { z } from "zod";
import { catalogOf } from "../lib/describe.ts";
import { deps } from "../lib/runtime.ts";

export default defineTool({
  description:
    "List the Linear workspace's teams, statuses, people, and labels. Read-only. Labels in the same group are exclusive: Linear rejects an update that sets two labels from one group.",
  inputSchema: z.object({}),
  async execute() {
    const d = await deps();
    const cat = await catalogOf(d);
    return { source: d.linear.kind, ...cat };
  },
});
