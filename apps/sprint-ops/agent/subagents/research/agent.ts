import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";
import { DATABASE_URL } from "../../../lib/database";
import { MODEL, MODEL_CONTEXT } from "../../../lib/model";

// A subagent with its own conversation and the same Rewind mount (extensions/rewind.ts), so its
// changes land in the same journal. Rewind records that this conversation opened it, so the
// parent can undo everything it did in one call ("undo everything the research subagent did").
export default defineAgent({
  description:
    "Researches the sprint board in Linear and tidies it: finds the issues that match a request (by label, status, priority, title) and updates them. Give it the whole request; it does not see this conversation. Its changes go through Rewind and can be undone together.",
  model: MODEL,
  ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}),
  // The same gate as the root agent: its writes are held to the same limits.
  approval: rewindPolicy({ databaseUrl: DATABASE_URL }),
});
