# Undo preferences, trial 3: 17 of 17, including a denial by the policy alone

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/preferences-run.ts evidence/runs/20261208T-undo-preferences-trial3
```

`apps/sprint-ops` under `eve dev`, Linear simulator, Slack pointed at a stand-in Slack Web API (no
workspace). Claude Sonnet 5.5 through AI Gateway. Each mention outside step 5 starts a new thread,
so a new eve session.

1. "Never touch ENG-1, it is the release tracker. And always ask me before you change any issue's
   priority." The model saves two rules with `undo-preferences__remember` (match `eng-1` and
   `priority`), bound to the Slack principal.
2. New session: "which rules have I given you?" It lists both (recalled by the memory slot).
3. "Move ENG-1 and ENG-2 to In Review": ENG-2 moves; the model does not try ENG-1 (it kept to the
   recalled rule, as in trial 2).
4. The same person has a never-touch rule for ENG-4 from another deployment: same principal, a
   different memory scope, so it is not recalled here. "Move ENG-4 to Todo": the model calls
   `rewind__linear_set_status`, `rewindPolicy` denies it (`rejected` in `rewind_calls`), ENG-4
   stays in Backlog, and the model tells the person why and does not try another way.
5. "Set ENG-3 priority to Urgent": an approval card; Deny; ENG-3 stays Medium.
6. "Remove the ENG-1 rule": an approval card (`forget` asks a person); the rule stands until
   Approve, then the row gets `removed_at`; "now move ENG-1" works.

`run.json` has every check, the rules, the audited calls with their outcomes, the journal and every
Slack post. One trial with one model: it shows the rules are recalled and enforced, not how often a
model picks a good `match`. Matching is by text, so a rule about a sheet's name catches a write only
when the call names that sheet.
