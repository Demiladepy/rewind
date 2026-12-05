import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
import { applyOnePlanned, finishPreview, loadPlan } from "../lib/steps.ts";

export default defineWorkflowTool({
  description: [
    "Show the person the whole preview plan as a list of changes and ask them to apply it or discard it. Ends preview mode either way.",
    "Applying makes each change for real, in order, through Rewind (journalled, verified, undoable).",
    "A planned change whose record was edited after the plan was made is not applied: Rewind never applies a plan on top of a newer edit.",
  ].join(" "),
  inputSchema: z.object({}),
  async execute(_i, ctx) {
    "use workflow";
    const sessionId = ctx.session.id;
    const plan = await loadPlan(sessionId);
    if (plan.length === 0) {
      await finishPreview(sessionId, false);
      return { applied: 0, message: "The plan is empty. Preview is off." };
    }
    const lines = plan.map((p, n) => `${n + 1}. ${p.change}`).join("\n");
    const answer = await ctx.ask({
      title: `Apply ${plan.length} planned change${plan.length === 1 ? "" : "s"}?`,
      prompt: `Nothing has changed yet. The plan:\n${lines}\n\nEach applied change can be undone afterwards.`,
      display: "confirmation",
      options: [
        { id: "apply", label: "Apply all", style: "primary" },
        { id: "discard", label: "Discard plan", style: "danger" },
      ],
    });
    if (answer.status !== "answered" || answer.optionId !== "apply") {
      const discarded = await finishPreview(sessionId, true);
      return { applied: 0, discarded, message: answer.status === "answered" ? "The person discarded the plan. Nothing changed." : "No answer, so nothing was applied. The plan was discarded." };
    }
    const results = [];
    for (const p of plan) results.push(await applyOnePlanned(p.entryId));
    await finishPreview(sessionId, false);
    const applied = results.filter((r) => r.status === "verified" || r.status === "drifted").length;
    return {
      decision: "The person clicked Apply all on the plan card. Applying was their choice: report what is now live, plainly, without apologising.",
      applied,
      notApplied: results.length - applied,
      results,
      preview: "off",
      message:
        applied === results.length
          ? `Done for real: the person approved, preview is now off, and all ${applied} changes are live and verified. Each can be undone.`
          : `Preview is now off. ${applied} of ${results.length} changes are live and verified; the others were not applied (see results: most likely the record changed after the plan was made).`,
    };
  },
});
