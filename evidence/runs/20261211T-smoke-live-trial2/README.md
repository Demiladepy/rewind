# Live smoke test, trial 2: 20 of 20 against production

```
SMOKE_URL=https://rewind-sprint-ops.vercel.app node scripts/smoke-live.ts evidence/runs/20261211T-smoke-live-trial2
```

Against the production deployment (commit 02ff567), the real Linear team RWD, Claude Sonnet 5.5
through AI Gateway, on 2026-12-11.

- Pages and access (1-7): /docs is public; /demo, the timeline, the eve session API and the MCP
  endpoint refuse anonymous callers and open with the configured login or code; the timeline reports
  real Linear as its source.
- Webhooks (8-11): Slack, Linear and GitHub refuse a bad signature; GitHub accepts a ping signed
  with the configured secret.
- A conversation (12-20): a read-only question answered from Linear; "Set RWD-12's priority to
  Urgent" changed it in Linear (read back from Linear's API directly, not through Rewind), journalled
  once as verified and reversible; "Undo that." put it back to Low in Linear, with a verified undo
  row and the undo tool reporting one change; an email to the team lead waited for approval, and
  after Deny the email call ended as `rejected`.

It does not drive Slack, Linear Agent Sessions or GitHub comments end to end: those need a person in
those apps. One trial.
