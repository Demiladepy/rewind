# The daily undo window, end to end (7 of 7)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/window-run.ts evidence/runs/20261208T-undo-window-trial1
```

`apps/sprint-ops` under `eve dev`, Linear simulator, Slack channel pointed at a stand-in Slack Web
API (no workspace). Claude Sonnet 5.5 through AI Gateway.

1. Three changes are made through Rewind's engine directly (no model), standing in for an earlier
   conversation: ENG-1 and ENG-2 priority High → Urgent, a comment on ENG-4.
2. The `undo-window` schedule (`apps/sprint-ops/agent/schedules/undo-window.ts`) is fired through
   eve's dev route (`POST /eve/v1/dev/schedules/undo-window`), as its daily cron would fire it. It
   reads the journal and hands the digest to a new Slack session, which posts it:

   ```
   Undo window: 3 changes by the agent in the last 24 h, 3 still undoable.
   1. ENG-1 priority: High → Urgent  [4e475ef2-…]
   2. ENG-2 priority: High → Urgent  [c679c3cf-…]
   3. ENG-4 comment added: "Bumping this: blocking the release."  [26cd9d26-…]
   ```
3. A person replies in the digest's thread: "@rewind undo 2". The agent: "I undid change 2. ENG-2
   priority is back to High … ENG-1 (Urgent) and the ENG-4 comment are unchanged."

Checks (in `run.json`, with the journal and every Slack post): the schedule fired one session; the
digest went to the configured channel with 3 changes and each entry id; the bot answered in the
thread; ENG-2 is back to High; ENG-1 and the ENG-4 comment are untouched. One trial, one model: it
shows the flow works, not how often a model maps "undo 2" correctly. On Vercel the schedule runs
from Vercel Schedules; that was not checked here.
