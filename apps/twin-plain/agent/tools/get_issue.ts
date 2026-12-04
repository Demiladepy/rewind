import { defineTool } from "eve/tools";
import { z } from "zod";
import { issueView } from "../../../../packages/eve-rewind/extension/lib/describe.ts";
import { issueOrThrow } from "../linear.ts";

// Same description and output as Rewind's linear_get_issue, so the twin's reads are identical.
export default defineTool({
  description: "Read one Linear issue by identifier (e.g. ENG-12) or id. Read-only.",
  inputSchema: z.object({ issue: z.string().describe("Identifier like ENG-12, or the issue id") }),
  async execute({ issue }) {
    return issueView(await issueOrThrow(issue));
  },
});
