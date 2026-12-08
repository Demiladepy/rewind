# Real model (Claude Sonnet 5.5), real Linear: crash, first run (one Rewind trial contaminated)

`node scripts/evidence.ts --linear model-crash`, 2026-12-08, `anthropic/claude-sonnet-5.5`, 3 trials
per side. All 30 claims hold, and they record what happened:

| | posted it again | final comments on RWD-5 |
|---|---|---|
| plain agent | 2 of 3 | 2, 2, 1 |
| with Rewind | 1 of 3 (trial 2) | 1, 2, 1 |

**Rewind trial 2 is not a valid trial.** It crashed at 10:36:48.8 UTC and recovered until
10:37:01. At the same time, in the same container, `scripts/trace-run.ts`
(`../20261208T-trace-trial2`) was started against the same journal database (`rewind_dev`), and its
simulator reset ran `truncate rewind_journal`. The comment's intent row was deleted before the
restarted server could check it, so Rewind had nothing to recover from. The model looked at the
history, found nothing, and posted again, saying "The journal had no entry for it". That was true:
the journal had been emptied under it. The journal of this trial was not saved (only the last
trial's `journal.json` was), so this explanation rests on the timing of the files and the
truncate in the trace script.

What changed after it: `scripts/trace-run.ts` refuses to run without a database of its own, and
`model-crash` now saves each Rewind trial's journal at the crash and after recovery. The scenario
was rerun with nothing else running: `../20261208T104023Z-linear-model-crash` (Rewind 0 of 3
posted again).

Kept unchanged, with this note.
