/**
 * Records every settled call to a tool that can change the world, including tools Rewind has no
 * adapter for. Rewind's own writes are journalled in full by the tools; this adds the calls Rewind
 * cannot undo (connection and MCP tools, email), so the timeline shows them honestly.
 */
import { call } from "eve/events";
import { defineHook } from "eve/hooks";
import { BUILTIN_TOOLS, REWIND_TOOLS, type ReversibilityClass } from "../lib/classify.ts";
import { afterConnectionCall, connectionFor } from "../lib/connections.ts";
import { recordCall } from "../lib/journal.ts";
import { afterMcpCall, planMcpCall } from "../lib/mcp-connections.ts";
import { deps } from "../lib/runtime.ts";

function classOf(name: string): ReversibilityClass {
  const sep = name.lastIndexOf("__");
  const suffix = sep >= 0 ? name.slice(sep + 2) : name;
  if (sep >= 0 && REWIND_TOOLS[suffix]) return REWIND_TOOLS[suffix]!;
  // Rewind's own undo-preferences memory slot: its tools only change Rewind's rules table.
  if (name.startsWith("undo-preferences__")) return "read";
  return BUILTIN_TOOLS[name] ?? (name.startsWith("eve__") ? "read" : "unknown");
}

export default defineHook({
  events: {
    async "call.settled"(event, ctx) {
      const c = call(ctx.view, event.data.callId);
      if (!c || c.kind !== "tool") return;
      // A write through an OpenAPI connection Rewind journals: record its outcome on the entry
      // the policy wrote just before the call (connections.ts).
      try {
        const d = await deps();
        const hit = await connectionFor(d.openapi, c.name);
        if (hit?.plan.kind === "read") return;
        if (hit && (await afterConnectionCall(d.db, hit.ix, hit.plan, ctx.session.id, c.callId, c.output ?? null))) return;
        const input = c.input && typeof c.input === "object" ? (c.input as Record<string, unknown>) : {};
        const mcp = planMcpCall(d.mcp, c.name, input);
        const failed = c.outcome !== undefined && c.outcome !== "completed";
        if (mcp && mcp.plan.kind !== "read" && mcp.plan.kind !== "other" && process.env.REWIND_DEBUG) console.log("[rewind] mcp call settled", c.name, c.outcome, JSON.stringify(c.output).slice(0, 300));
        if (mcp && (await afterMcpCall(d.db, mcp.config, mcp.plan, ctx.session.id, c.callId, c.output ?? null, failed))) return;
      } catch (err) {
        console.error("[rewind] could not record a connection call's outcome", err);
      }
      const cls = classOf(c.name);
      if (cls === "read" || cls === "sandbox" || cls === "restore") return;
      const cleared = c.clearedBy as { policy?: string; interactionId?: string } | undefined;
      try {
        const d = await deps();
        await recordCall(d.db, {
          sessionId: ctx.session.id,
          callId: c.callId,
          turnId: c.turnId ?? null,
          tool: c.name,
          class: cls,
          outcome: c.outcome ?? c.state,
          clearedBy: cleared?.interactionId ? "person" : cleared?.policy ? "policy" : null,
          input: c.input ?? null,
        });
      } catch (err) {
        // Auditing must never break a turn. The journal itself is written by the tools.
        console.error("[rewind] audit hook could not record a call", err);
      }
    },
  },
});
