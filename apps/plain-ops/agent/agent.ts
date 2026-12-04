import { defineAgent } from "eve";
import { MODEL, MODEL_CONTEXT } from "../../sprint-ops/lib/model";

// The control for the real-model runs: the same model as apps/sprint-ops, its instructions minus
// the Rewind parts, the same read tools (same output), and plain write tools. No Rewind, no policy.
export default defineAgent({
  model: MODEL,
  ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}),
});
