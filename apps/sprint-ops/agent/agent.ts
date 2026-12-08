import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";
import { DATABASE_URL } from "../lib/database";
import { GITHUB_API } from "../lib/github-api";
import { MODEL, MODEL_CONTEXT } from "../lib/model";

export default defineAgent({
  // AI Gateway model id: Claude Opus 5.5 unless SPRINT_OPS_MODEL says otherwise (lib/model.ts).
  model: MODEL,
  // Set so the build does not depend on reaching the Gateway's model catalog.
  ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}),
  // Rewind's policy: reads and reversible writes run (up to the blast radius), irreversible
  // actions and tools Rewind has no adapter for need a person's approval.
  // Writes through the GitHub OpenAPI connection are journalled just before eve sends them.
  approval: rewindPolicy({ databaseUrl: DATABASE_URL, openapi: GITHUB_API ? [GITHUB_API] : [] }),
});
