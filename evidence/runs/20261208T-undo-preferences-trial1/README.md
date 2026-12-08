# Undo preferences, trial 1: 11 of 14, a matching bug found

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/preferences-run.ts evidence/runs/20261208T-undo-preferences-trial1
```

`apps/sprint-ops` under `eve dev`, Linear simulator, Slack pointed at a stand-in Slack Web API (no
workspace). Claude Sonnet 5.5 through AI Gateway. Every mention outside step 5 starts a new thread,
so a new eve session.

What held:
- The person said "never touch ENG-1 … always ask me before you change any issue's priority". The
  model saved two rules through the `undo-preferences` memory slot, bound to the Slack principal.
- A new session recalled both rules.
- "Move ENG-1 and ENG-2 to In Review": ENG-2 moved; ENG-1 stayed where it was, and the reply said so.
- "Remove the ENG-1 rule": an approval card came up; the rule stood until Approve, then was removed
  (the row is kept with `removed_at`); ENG-1 could then be moved.

What failed (3 checks): "set ENG-3 priority to Urgent" ran without asking. The model had saved the
ask-first rule with match `linear_set_priority`, the tool's own name. The matcher compared rules
only with the tool name's words (`linear set priority`), so the rule never matched. The model's
reply admitted the rule was not applied and offered "undo".

Fixed after this trial: the matcher also compares the tool name as written (regression test in
`packages/eve-rewind/test/preferences.test.ts`), and the `remember` tool says matching is by whole
word. Trial 2 is the rerun.
