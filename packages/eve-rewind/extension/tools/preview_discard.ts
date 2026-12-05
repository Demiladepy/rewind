import { defineTool } from "eve/tools";
import { z } from "zod";
import { currentPlan, discardPlan, endPreview } from "../lib/plan.ts";
import { callRef, deps } from "../lib/runtime.ts";

export default defineTool({
  description:
    "Throw away planned changes without applying them: all of them (preview turns off), or some entryIds (preview stays on while anything is still planned; then call preview_apply for the rest). Nothing external changes.",
  inputSchema: z.object({ entryIds: z.array(z.string().uuid()).optional(), keepPreview: z.boolean().optional() }),
  async execute(i, ctx) {
    const d = await deps();
    const ref = callRef(ctx);
    const discarded = await discardPlan(d.db, ref.sessionId, i.entryIds);
    const left = await currentPlan(d.db, ref.sessionId);
    const keep = i.keepPreview ?? left.length > 0;
    if (!keep) await endPreview(d.db, ref.sessionId);
    return {
      discarded,
      preview: keep ? "on" : "off",
      stillPlanned: left,
      ...(left.length ? { message: "Some changes are still planned. Call preview_apply so the person can apply or discard them." } : {}),
    };
  },
});
