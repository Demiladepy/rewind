import rewind from "@demilade/eve-rewind";
import { DATABASE_URL } from "../../lib/database";
import { MODEL_CONTEXT, MODEL_ID } from "../../lib/model";

const env = process.env;

export default rewind({
  journal: { databaseUrl: DATABASE_URL! },
  // Real Linear when a key is set. Without one, a Postgres simulator seeded from
  // fixtures/sprint.json, so the agent runs locally with no Linear account. The timeline shows
  // which source is live.
  linear: env.LINEAR_API_KEY ? { apiKey: env.LINEAR_API_KEY } : { simulator: true },
  // Email is irreversible: the policy always asks a person before a send.
  email: env.RESEND_API_KEY && env.EMAIL_FROM ? { resend: { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM } } : { simulator: true },
  // Everyday records on the Postgres stand-in: a calendar, an inbox, a budget sheet, files and
  // notes. Adds rewind__find_records / get_record / update_record / create_record / delete_record.
  life: { simulator: true },
  blastRadius: { maxWritesPerTurnWithoutApproval: 10 }, // a config choice, not a measured value
  timeline: { accessCode: env.REWIND_TIMELINE_CODE || undefined },
  // Adds rewind__explainer: a read-only subagent that summarises the agent's changes for a person.
  explainer: { model: MODEL_ID, ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}) },
});
