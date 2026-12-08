# Undo preferences, trial 2: 14 of 14, but the gate's denial not exercised

Same command and setup as [trial 1](../20261208T-undo-preferences-trial1/README.md), after the
matcher fix. All 14 checks passed: both rules saved and recalled in a new session, ENG-2 moved and
ENG-1 not, the priority change waited for approval (Deny left ENG-3 at Medium), removing the ENG-1
rule waited for approval, and ENG-1 could then move.

Two limits found when reading the audit table (`rewind_calls`) afterwards:
- In "move ENG-1 and ENG-2 to In Review" the model never called a tool for ENG-1: it kept to the
  recalled rule. So this trial shows recall, not the policy's denial. Trial 3 adds a step that
  needs the policy.
- This time the model saved the ask-first rule as `priority`, not the tool's name as in trial 1,
  so the fix is covered by the unit test, not by this run.
