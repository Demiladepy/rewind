import { defineExtension } from "eve/extension";
import { z } from "zod";

export default defineExtension({
  config: z.object({
    /** Postgres for the journal. The intent row must be durable before any external write. */
    journal: z.object({ databaseUrl: z.string().min(1) }),
    /** A Linear API key, or `{ simulator: true }` for a Postgres-backed stand-in (tests, demos). */
    linear: z.union([z.object({ apiKey: z.string().min(1) }), z.object({ simulator: z.literal(true) })]),
    /** Optional. Email is irreversible: the policy always asks a person before a send. */
    email: z
      .union([
        z.object({ resend: z.object({ apiKey: z.string().min(1), from: z.string().min(3) }) }),
        z.object({ simulator: z.literal(true) }),
      ])
      .optional(),
    /** Reversible writes per turn before a person must approve. A config choice, not a measured value. */
    blastRadius: z
      .object({ maxWritesPerTurnWithoutApproval: z.number().int().positive().default(10) })
      .default({ maxWritesPerTurnWithoutApproval: 10 }),
    /** The /eve/v1/rewind timeline. Set an access code before exposing it publicly. */
    timeline: z.object({ accessCode: z.string().min(4).optional() }).default({}),
    /**
     * Optional. Adds the `explainer` subagent, which turns a slice of the journal into a short
     * summary for a person. Give it a model id (it needs its own: a subagent inherits nothing).
     * Set modelContextWindowTokens when the build cannot read the AI Gateway model catalog: eve
     * resolves the subagent before every model call of the host agent, and an unresolvable model
     * fails the host's turn, not only the explainer's.
     */
    /**
     * Optional. Everyday records the agent can change through Rewind: calendar events, email
     * threads and drafts, spreadsheet ranges, files and notes. `{ simulator: true }` keeps them in
     * Postgres (demos, tests); real accounts are added as adapters.
     */
    life: z.object({ simulator: z.literal(true) }).optional(),
    explainer: z.object({ model: z.string().min(1), modelContextWindowTokens: z.number().int().positive().optional() }).optional(),
  }),
});
