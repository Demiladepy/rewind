import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
import { planUndo, queueUndoNotice, sendNoticesNow, skipOne, undoOne } from "../lib/steps.ts";
import type { UndoOutcome } from "../lib/undo.ts";

export default defineWorkflowTool({
  description: [
    "Undo changes the agent made, newest first, using Rewind's journal.",
    "Scopes: last_turn (default; 'undo that'), entries (specific entryIds from rewind history), since (an ISO time; 'everything since Tuesday 3pm'), after (every change in this conversation after one entry: 'undo everything after step 3'; set inclusive to undo that entry too).",
    "subagent: everything a subagent this conversation delegated to changed, including its own subagents ('undo everything the research subagent did'); name it in agent, or leave agent out for every subagent.",
    "Optionally limit to some tools, e.g. ['linear_set_assignee'] to undo reassignments but keep status changes.",
    "Before restoring, Rewind checks each field still holds what the agent wrote. If a person changed it since, Rewind asks them whether to keep their edit or overwrite it. It never overwrites silently.",
    "Irreversible actions such as sent email are reported as not undoable.",
  ].join(" "),
  inputSchema: z.object({
    scope: z.enum(["last_turn", "entries", "since", "after", "subagent"]).default("last_turn"),
    agent: z.string().optional().describe("For 'subagent': the subagent's name, e.g. research"),
    afterEntryId: z.string().uuid().optional().describe("For 'after': the entry id from rewind history"),
    inclusive: z.boolean().optional().describe("For 'after': also undo that entry"),
    entryIds: z.array(z.string().uuid()).optional(),
    since: z.string().optional().describe("ISO 8601 time, for scope 'since'"),
    tools: z.array(z.string()).optional().describe("Only undo these tools, e.g. linear_set_assignee"),
    allSessions: z.boolean().optional().describe("For 'since': include changes from every conversation"),
  }),
  async execute(input, ctx) {
    "use workflow";
    const ref = {
      sessionId: ctx.session.id,
      turnId: ctx.session.turn?.id ?? "no-turn",
      callId: ctx.callId,
      actor: ctx.session.auth?.current?.principalId ?? null,
    };
    const sep = ctx.toolName.lastIndexOf("__");
    const plan = await planUndo(ref, input, sep >= 0 ? ctx.toolName.slice(0, sep + 2) : "");
    if (plan.length === 0) {
      return { undone: 0, results: [], message: "Nothing to undo in that scope." };
    }

    const results: UndoOutcome[] = [];
    let stopped = false;
    for (const item of plan) {
      if (stopped) {
        results.push({ entryId: item.entryId, target: item.target, result: "skipped", summary: item.summary, detail: "Not attempted: the person stopped the undo." });
        continue;
      }
      const first = await undoOne(ref, item.entryId, "safe");
      if (first.result !== "conflict") {
        results.push(first);
        continue;
      }
      const diff = (first.conflict ?? [])
        .map((c) => `• ${c.label}: before ${c.before} · agent set ${c.agentWrote} · now ${c.liveNow}`)
        .join("\n");
      const answer = await ctx.ask({
        title: `Conflict on ${first.target}`,
        prompt: `${first.target} was changed by someone after the agent's edit.\n${diff}\n\nKeep their edit, or overwrite it with the original?`,
        display: "confirmation",
        options: [
          { id: "keep", label: "Keep their edit", style: "primary" },
          { id: "overwrite", label: "Overwrite with original", style: "danger" },
          { id: "stop", label: "Stop undoing" },
        ],
      });
      if (answer.status !== "answered") {
        results.push({ ...first, detail: "Left as is: no answer about the conflict." });
      } else if (answer.optionId === "overwrite") {
        results.push(await undoOne(ref, item.entryId, "overwrite"));
      } else if (answer.optionId === "stop") {
        results.push({ ...first, result: "skipped", detail: "Left as is: the person stopped the undo here." });
        stopped = true;
      } else {
        results.push(await skipOne(item.entryId, "Kept the later edit, as the person chose."));
      }
    }

    const lines = results.map((r) => ({ target: r.target, result: r.result, change: r.summary }));
    const notified = await queueUndoNotice(ref, lines);
    if (notified) await sendNoticesNow();

    const count = (r: UndoOutcome["result"]) => results.filter((x) => x.result === r).length;
    return {
      undone: count("rewound"),
      alreadyUndone: count("already"),
      inProgressElsewhere: count("in_progress"),
      keptLaterEdits: results.filter((x) => x.result === "skipped" || x.result === "conflict").length,
      notUndoable: count("not_undoable"),
      neverLanded: count("nothing"),
      failed: count("failed"),
      results: results.map((r) => ({ target: r.target, result: r.result, change: r.summary, detail: r.detail })),
      ...(notified ? { notified: "A notice of this undo was sent, or will be retried, once to the configured Slack channel and/or email." } : {}),
    };
  },
});
