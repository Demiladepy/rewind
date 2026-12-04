import { defineTool } from "eve/tools";
import { z } from "zod";
import { catalogOf } from "../lib/describe.ts";
import { callRef, deps, resolveLabels, resolveState, resolveUser } from "../lib/runtime.ts";
import { createIssue } from "../lib/write.ts";

export default defineTool({
  description: "Create a Linear issue. Compensable: undo archives it; it stays in Linear's history.",
  inputSchema: z.object({
    teamKey: z.string().describe("Team key, e.g. ENG"),
    title: z.string().min(1).max(250),
    description: z.string().max(20_000).optional(),
    status: z.string().optional().describe("Status name"),
    assignee: z.string().nullable().optional().describe("Person's name"),
    labels: z.array(z.string()).optional(),
    priority: z.number().int().min(0).max(4).optional(),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const cat = await catalogOf(d);
    const team = cat.teams.find((t) => t.key.toLowerCase() === input.teamKey.toLowerCase());
    if (!team) throw new Error(`No team "${input.teamKey}". Teams: ${cat.teams.map((t) => t.key).join(", ")}`);
    const assigneeId = input.assignee ? resolveUser(cat, input.assignee) : undefined;
    return createIssue(d, callRef(ctx), {
      tool: ctx.toolName,
      teamId: team.id,
      title: input.title,
      description: input.description,
      stateId: input.status ? resolveState(cat, team.id, input.status) : undefined,
      assigneeId: assigneeId ?? undefined,
      labelIds: input.labels ? resolveLabels(cat, team.id, input.labels) : undefined,
      priority: input.priority,
    });
  },
});
