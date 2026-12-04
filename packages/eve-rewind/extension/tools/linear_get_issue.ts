import { defineTool } from "eve/tools";
import { z } from "zod";
import { issueView } from "../lib/describe.ts";
import { deps } from "../lib/runtime.ts";

export default defineTool({
  description: "Read one Linear issue by identifier (e.g. ENG-12) or id. Read-only.",
  inputSchema: z.object({ issue: z.string().describe("Identifier like ENG-12, or the issue id") }),
  async execute({ issue }) {
    const d = await deps();
    const found = await d.linear.getIssue(issue);
    if (!found) throw new Error(`Issue ${issue} not found`);
    return issueView(found);
  },
});
