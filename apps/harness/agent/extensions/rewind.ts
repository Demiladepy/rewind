import rewind from "@demilade/eve-rewind";

// The evidence runs point the harness at a real Linear team by setting HARNESS_LINEAR_API_KEY
// (scripts/evidence.ts --linear). Without it, the built-in simulator is used.
export default rewind({
  journal: { databaseUrl: (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL)! },
  linear: process.env.HARNESS_LINEAR_API_KEY ? { apiKey: process.env.HARNESS_LINEAR_API_KEY } : { simulator: true },
  email: { simulator: true },
  blastRadius: { maxWritesPerTurnWithoutApproval: 5 },
  // `pnpm demo` opens the timeline with this code; without it the built server refuses the timeline.
  timeline: { accessCode: process.env.HARNESS_TIMELINE_CODE || undefined },
  // Offers rewind__explainer. The scripted evals never call it (it needs a real model); E11 checks
  // that eve offers it.
  explainer: { model: "anthropic/claude-opus-5.5", modelContextWindowTokens: 1_000_000 },
});
