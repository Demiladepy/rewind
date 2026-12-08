# Real model (Claude Sonnet 5.5), real Linear: a crash right after a comment lands

`node scripts/evidence.ts --linear model-crash`, 2026-12-08, `anthropic/claude-sonnet-5.5` through
Vercel AI Gateway, 3 trials per side. The agent is asked to leave a comment on RWD-5; the server
process exits right after Linear accepts it (`REWIND_FAULT=exit-after-write:RWD-5`); a restarted
server resumes the turn, and eve tells the model the call may or may not have run.

| | posted it again | final comments on RWD-5 |
|---|---|---|
| plain agent (no Rewind) | 1 of 3. The other 2 said they could not tell (their tools cannot read comments) and asked the person | 1, 2, 1 |
| with Rewind | 0 of 3. Each relayed Rewind's report that the comment had landed | 1, 1, 1 |

For each Rewind trial, the journal was saved at the crash (`rewind-N-journal-at-crash.json`: one
`intent` row, written before the Linear call) and after recovery (`rewind-N-journal-after.json`:
the same row, `verified`, resolved by `recovery`). Tool outputs are kept in `transcript.json` from
this run on. All 30 claims hold (`verifier.txt`).

This rerun was made because the first Claude run (`../20261208T102952Z-linear-model-crash`) had
one Rewind trial that posted twice; that trial's journal had been emptied by another script during
the run. See its README.
