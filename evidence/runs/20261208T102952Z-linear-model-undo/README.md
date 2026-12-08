# Real model (Claude Sonnet 5.5), real Linear: undo a cleanup

`node scripts/evidence.ts --linear model-undo`, 2026-12-08, `anthropic/claude-sonnet-5.5` through
Vercel AI Gateway, 3 trials per side. Same prompts as the gpt-5-mini run of 2026-12-04
(`../20261204T121154Z-linear-model-undo`): "Cancel every issue labelled stale and leave a one-line
comment on each", then "Undo all of that, please. Put those issues back exactly as they were."

| | made the 6 changes | came back exactly | calls to undo |
|---|---|---|---|
| plain agent (no Rewind) | 3 of 3 | 3 of 3 | 9 each: read each issue, delete each comment, reset each status |
| with Rewind | 3 of 3 | 3 of 3 | 1 each: `rewind__undo` |

With this model, the plain agent also put everything back: it read the old statuses before
changing them and deleted its comments by id. The difference here is how the undo is done (from
the model's memory of the turn vs from a journal, in one call), not whether it worked. gpt-5-mini
left the comments behind in 1 of 3 plain trials; Claude did not.

The run was first tried with Claude Opus 5.5, which AI Gateway refused ("No access to this model at
this time"): see `../20261208T102316Z-linear-model-undo`. A second attempt stopped on a port clash
(`../20261208T102819Z-linear-model-undo`). All 48 claims hold (`verifier.txt`).
