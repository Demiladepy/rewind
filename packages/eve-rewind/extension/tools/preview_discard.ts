import { defineTool } from "eve/tools";
import { z } from "zod";
import { discardPlan, endPreview } from "../lib/plan.ts";
import { callRef, deps } from "../lib/runtime.ts";

export default defineTool({
  description: "Throw away the current preview plan (all of it, or some entryIds) without applying anything, and turn preview off unless keepPreview is set. Nothing external changes.",
  inputSchema: z.object({ entryIds: z.array(z.string().uuid()).optional(), keepPreview: z.boolean().optional() }),
  async execute(i, ctx) {
    const d = await deps();
    const ref = callRef(ctx);
    const discarded = await discardPlan(d.db, ref.sessionId, i.entryIds);
    if (!i.keepPreview) await endPreview(d.db, ref.sessionId);
    return { discarded, preview: i.keepPreview ? "on" : "off" };
  },
});
