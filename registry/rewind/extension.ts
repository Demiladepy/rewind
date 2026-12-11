import rewind from "@demilade/eve-rewind";

// Rewind: every write the agent makes is journalled before it happens and can be undone.
// Docs: https://rewind-sprint-ops.vercel.app/docs
//
// Also set the approval policy in agent/agent.ts:
//   import { rewindPolicy } from "@demilade/eve-rewind/policy";
//   export default defineAgent({ model: "...", approval: rewindPolicy() });
//
// Without LINEAR_API_KEY, Rewind runs against a built-in Linear simulator, so you can try it with
// no Linear account. The journal needs Postgres (REWIND_DATABASE_URL, or DATABASE_URL as Neon sets it).
export default rewind({
  journal: { databaseUrl: (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL)! },
  linear: process.env.LINEAR_API_KEY ? { apiKey: process.env.LINEAR_API_KEY } : { simulator: true },
  // Email cannot be undone: the policy always asks a person first.
  email: process.env.RESEND_API_KEY && process.env.EMAIL_FROM
    ? { resend: { apiKey: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM } }
    : { simulator: true },
  blastRadius: { maxWritesPerTurnWithoutApproval: 10 },
  // Required to open the timeline (/eve/v1/rewind) in production.
  timeline: { accessCode: process.env.REWIND_TIMELINE_CODE || undefined },
});
