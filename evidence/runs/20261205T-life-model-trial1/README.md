# Everyday records, real model, trial 1 (2026-12-05)

`node scripts/life-run.ts` against apps/sprint-ops with `life: { simulator: true }`, model
`openai/gpt-5-mini` through AI Gateway (free tier, 4 requests a minute), local Postgres.
Raw console output, unedited. Not part of `pnpm reverify`: the checks are the PASS/FAIL lines,
made by the script against the stand-in's rows.

Result: 13 passed, 0 failed. Observed and since changed in the tool texts (commit after this run):
the model archived newsletters by removing UNREAD as well as INBOX, and its reply after Apply
said "applied in preview mode", which is wrong: the changes were live.
