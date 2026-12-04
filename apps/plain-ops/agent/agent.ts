import { defineAgent } from "eve";

// The control for the real-model runs: the same model as apps/sprint-ops, its instructions minus
// the Rewind parts, the same read tools (same output), and plain write tools. No Rewind, no policy.
export default defineAgent({
  model: "anthropic/claude-opus-5.5",
  modelContextWindowTokens: 1_000_000,
});
