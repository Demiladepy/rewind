# One undo across two agents: a subagent's changes undone, the parent's kept (12 of 12)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/subagent-run.ts evidence/runs/20261208T-subagent-undo-trial1
```

`apps/sprint-ops` under `eve dev`, Linear simulator, Slack pointed at a stand-in Slack Web API (no
workspace). Claude Sonnet 5.5 through AI Gateway, for the agent and its `research` subagent
(`apps/sprint-ops/agent/subagents/research/`, which mounts the same Rewind in its own
`extensions/`).

1. "Have your research subagent move every issue labelled stale to Canceled. You yourself, set
   ENG-5's priority to High." eve ran the subagent as a task in its own session; Rewind's
   `child.opened` hook recorded that session under the conversation, as `research`. The subagent
   cancelled ENG-4, ENG-9 and ENG-11 (journalled in its session); the agent raised ENG-5 (journalled
   in its own).
2. In the same thread: "undo everything the research subagent did". The agent called `rewind__undo`
   with scope `subagent`. ENG-4, ENG-9 and ENG-11 went back to Backlog; ENG-5 stayed High. The undo
   rows point at the subagent's three entries only.

`run.json` has the checks, the lineage rows, the journal and every Slack post. One trial. The
script waits on the board for the subagent's task; its second wait timed out quietly after the
parent's follow-up was already posted, which changed no result.
