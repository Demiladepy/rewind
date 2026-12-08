# Stopped: Claude Opus 5.5 not available to this Gateway account (2026-12-08)

`node scripts/evidence.ts --linear model-undo model-crash` with `anthropic/claude-opus-5.5`
(the agent's default model) through Vercel AI Gateway, on the real Linear demo team.

Without Rewind, trial 1 ran to the end (the `plain-1-*.json` snapshots). In the Rewind trial 1 the agent's model
call failed: AI Gateway answered `429 No access to this model at this time.` after three
attempts, and the run stopped there (`rewind-1-before.json`, `rewind-1-after.json` only). A
single test call to the same model a few minutes earlier had succeeded; calls in the following
minutes were refused the same way, while Claude Sonnet 5.5 and Claude Haiku 5.5 answered.

This folder has no claims.json, so `pnpm reverify` skips it. It is kept because every attempt is.
The runs that followed use Claude Sonnet 5.5.
