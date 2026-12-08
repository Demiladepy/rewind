# Linear Agent Sessions, end to end against a stand-in Linear API (12 of 12)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/linear-session-sim.ts evidence/runs/20261208T-linear-session-trial1
```

`apps/sprint-ops` under `eve dev` with its Linear channel (`agent/channels/linear.ts`,
`linearChannel` from `eve/channels/linear`). The channel's GraphQL calls go to a stand-in that
records every Agent Activity; the webhooks are what Linear sends, signed with the webhook secret.
Rewind's Linear data is the simulator. Claude Sonnet 5.5 through AI Gateway.

1. A webhook with a wrong signature: refused (401).
2. ENG-3 is delegated to the agent (`created`): "Set ENG-3 to priority Low and leave a one-line
   comment…". The session gets a "Rewind timeline" link; the agent's steps appear as native
   activities (`thought`, then `action`: Linear get issue, Linear set priority, Linear comment) and
   it answers with a `response`: "I made two changes to ENG-3, and Rewind verified both … Reply
   'undo' in this session to reverse both changes."
3. The person replies "undo" (`prompted`). Activities: `action` Undo, then a `response`: "I undid
   both changes on ENG-3: Priority Low → Medium … I deleted the comment." The simulator shows ENG-3
   back at Medium with no comment.

`run.json` has every GraphQL call the channel made, the journal and the checks. Not tested: a real
Linear OAuth app and workspace (Linear's UI creates the app; see the README's setup steps). One
trial, one model.
