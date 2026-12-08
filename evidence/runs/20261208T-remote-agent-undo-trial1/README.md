# One undo across two deployments: a remote agent's changes undone (12 of 12)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/remote-agent-run.ts evidence/runs/20261208T-remote-agent-undo-trial1
```

Two `apps/sprint-ops` servers on one machine, one Rewind database, the Linear simulator:

- the partner, under `eve dev` (eve accepts loopback callbacks only when the remote side is a dev
  server);
- the parent, the built app under `eve start`, with `REWIND_PARTNER_AGENT_URL` set, which offers the
  `partner` remote agent (`apps/sprint-ops/agent/subagents/partner.ts`, `defineRemoteAgent`).

The person talks to the parent over eve's HTTP channel. Claude Sonnet 5.5 through AI Gateway on
both.

1. "Have the partner agent move every issue labelled stale to Canceled. You yourself, set ENG-5's
   priority to High." eve opened a session on the partner deployment (`child.opened` on the parent's
   stream names it); Rewind's hook on the parent recorded it. The partner's own Rewind journalled
   ENG-4, ENG-9 and ENG-11 under that same session id, in the shared database.
2. "Undo everything the partner agent did": scope `subagent`, agent `partner`. The three issues went
   back to Backlog, ENG-5 stayed High, and the undo rows point at the partner's entries only.

This works because both deployments journal into one database. Two deployments with separate
databases would each keep their own journal, and the parent could not undo the remote's changes.
Not tried on Vercel: there the remote needs `EVE_CALLBACK_TRUSTED_ORIGINS` and the parent needs to
trust it (see eve's remote agents guide). One trial.
