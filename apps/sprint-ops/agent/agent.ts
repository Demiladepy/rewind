import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";
import { DATABASE_URL } from "../lib/database";
import { GITHUB_API } from "../lib/github-api";
import { GITHUB_MCP } from "../lib/github-mcp";
import { MODEL, MODEL_CONTEXT } from "../lib/model";

export default defineAgent({
  // AI Gateway model id: Claude Opus 5.5 unless SPRINT_OPS_MODEL says otherwise (lib/model.ts).
  model: MODEL,
  // Set so the build does not depend on reaching the Gateway's model catalog.
  ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}),
  // Rewind's policy: reads and reversible writes run (up to the blast radius), irreversible
  // actions and tools Rewind has no adapter for need a person's approval.
  // Writes through the GitHub OpenAPI and MCP connections are journalled just before eve sends them.
  approval: rewindPolicy({
    databaseUrl: DATABASE_URL,
    openapi: GITHUB_API ? [GITHUB_API] : [],
    mcp: GITHUB_MCP ? [GITHUB_MCP] : [],
    // REWIND_REVIEW=jev: Jev reviews undoable writes past the per-turn limit and writes that can
    // notify people (comments, new issues); irreversible and unknown calls still go to a person.
    review: process.env.REWIND_REVIEW === "jev",
    // Handing work to the research subagent changes nothing by itself; its own writes go through
    // the same policy in its own agent.ts.
    extra: { research: "read", partner: "read" },
  }),
});
