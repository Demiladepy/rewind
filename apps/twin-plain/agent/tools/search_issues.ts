import { defineTool } from "eve/tools";
import { z } from "zod";
import { issueView } from "../../../../packages/eve-rewind/extension/lib/describe.ts";
import { linear, userId } from "../linear.ts";

// Same description, input and output as Rewind's linear_search_issues.
export default defineTool({
  description: "Search Linear issues. Read-only. Filter by team key, status type, assignee name, label, or title text.",
  inputSchema: z.object({
    teamKey: z.string().optional().describe("Team key, e.g. ENG"),
    statusType: z
      .enum(["backlog", "unstarted", "started", "completed", "canceled", "triage"])
      .optional()
      .describe("Linear status type, not the status name"),
    assignee: z.string().nullable().optional().describe("Person's name, or null for unassigned"),
    text: z.string().optional().describe("Matches title or identifier"),
    label: z.string().optional().describe("Label name, e.g. stale: only issues with this label"),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  async execute(input) {
    const l = await linear();
    const assigneeId = input.assignee === undefined ? undefined : userId(await l.catalog(), input.assignee);
    const issues = await l.searchIssues({ teamKey: input.teamKey, stateType: input.statusType, assigneeId, text: input.text, label: input.label, limit: input.limit });
    return { count: issues.length, issues: issues.map(issueView) };
  },
});
