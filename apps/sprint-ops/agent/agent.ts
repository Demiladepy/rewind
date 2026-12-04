import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";

export default defineAgent({
  // AI Gateway id for Claude Opus 5.5. Check it against the Gateway's model list on first deploy.
  model: "anthropic/claude-opus-5.5",
  // Claude Opus 5.5's context window per Anthropic's model reference (1M tokens). Set here so the
  // build does not depend on reaching the Gateway's model catalog.
  modelContextWindowTokens: 1_000_000,
  // Rewind's policy: reads and reversible writes run (up to the blast radius), irreversible
  // actions and tools Rewind has no adapter for need a person's approval.
  approval: rewindPolicy(),
});
