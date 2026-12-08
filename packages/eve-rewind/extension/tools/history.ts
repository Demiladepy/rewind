import { defineTool } from "eve/tools";
import { z } from "zod";
import { entryView } from "../lib/describe.ts";
import { list, listCalls } from "../lib/journal.ts";
import { descendants } from "../lib/lineage.ts";
import { sweep } from "../lib/recover.ts";
import { callRef, deps } from "../lib/runtime.ts";

export default defineTool({
  description:
    "What the agent and its subagents changed, from Rewind's journal (a subagent's changes carry bySubagent): each change, whether it can be undone, and its status (verified, drifted, rewound, unknown...). Also lists calls to tools Rewind cannot undo. Read-only.",
  inputSchema: z.object({
    scope: z.enum(["session", "all"]).default("session").describe("This conversation, or every session"),
    since: z.string().optional().describe("ISO 8601 time; only changes at or after it"),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  async execute(input, ctx) {
    const d = await deps();
    const ref = callRef(ctx);
    await sweep(d, { sessionId: ref.sessionId });
    const sessionId = input.scope === "session" ? ref.sessionId : undefined;
    // This conversation includes what its subagents changed, each labelled with its agent.
    const children = await descendants(d.db, ref.sessionId);
    const agentOf = new Map(children.map((c) => [c.sessionId, c.path.join(" > ")]));
    const entries = await list(d.db, { sessionId, alsoSessions: children.map((c) => c.sessionId), since: input.since, limit: input.limit });
    const calls = (await listCalls(d.db, { sessionId, limit: input.limit })).filter(
      (c) => c.class === "unknown" || (c.class === "irreversible" && !c.tool.endsWith("send_email")),
    );
    return {
      now: new Date().toISOString(),
      entries: entries.map((e) => (agentOf.has(e.sessionId) ? { ...entryView(e), bySubagent: agentOf.get(e.sessionId) } : entryView(e))),
      notUndoable: calls.map((c) => ({ tool: c.tool, at: c.createdAt, outcome: c.outcome, clearedBy: c.clearedBy })),
    };
  },
});
