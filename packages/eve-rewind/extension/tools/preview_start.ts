import { defineTool } from "eve/tools";
import { z } from "zod";
import { currentPlan, startPreview } from "../lib/plan.ts";
import { callRef, deps } from "../lib/runtime.ts";

export default defineTool({
  description: [
    "Turn on preview mode for this conversation: from now on, changes to records are planned, not made.",
    "Use it when the person asks to see what you would do first ('show me before you do it', 'dry run', 'plan it out').",
    "Then make the changes as usual; each returns status 'planned'. When done, call preview_apply so the person can review the whole plan and apply or discard it.",
    "Changes that cannot be planned (Linear, email) are refused while preview is on.",
  ].join(" "),
  inputSchema: z.object({}),
  async execute(_i, ctx) {
    const d = await deps();
    const ref = callRef(ctx);
    await startPreview(d.db, ref.sessionId);
    const pending = await currentPlan(d.db, ref.sessionId);
    return { preview: "on", alreadyPlanned: pending.length, message: "Preview is on. Nothing will change until the person applies the plan." };
  },
});
