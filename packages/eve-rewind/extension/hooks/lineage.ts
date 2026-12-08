/** Records each child session this session opens (a subagent's), so undo can act per agent. */
import { defineHook } from "eve/hooks";
import { recordChild } from "../lib/lineage.ts";
import { deps } from "../lib/runtime.ts";

export default defineHook({
  events: {
    async "child.opened"(event, ctx) {
      try {
        const d = await deps();
        await recordChild(d.db, {
          sessionId: event.data.sessionId,
          parentSessionId: ctx.session.id,
          parentTurnId: event.scope?.turnId ?? null,
          agent: event.data.name,
        });
      } catch (err) {
        console.error("[rewind] could not record a child session", err);
      }
    },
  },
});
