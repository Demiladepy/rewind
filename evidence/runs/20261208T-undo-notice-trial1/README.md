# Undo notices, sent once when an answer is lost (12 of 12)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/notify-run.ts evidence/runs/20261208T-undo-notice-trial1
```

`apps/sprint-ops` under `eve dev`, Linear simulator, email simulator, Slack pointed at a stand-in
Slack Web API (no workspace). Claude Sonnet 5.5 through AI Gateway. Notices configured with
`REWIND_NOTIFY_SLACK_CHANNEL=C0OPSNOTE1` and `REWIND_NOTIFY_EMAIL=lead@example.com`.

1. In Slack: "@rewind set the priority of ENG-3 to Low", then "undo that" in the thread. ENG-3 goes
   Medium → Low → Medium. The undo queues two rows in `rewind_outbox` (one Slack, one email), keyed
   by the undo call; nothing is sent from inside the turn.
2. The extension's `rewind__send-notices` schedule is fired through eve's dev route, as its
   every-minute cron would. The stand-in Slack accepts the notice and then drops the connection
   without answering, so the sender cannot know whether it was posted. The Slack row goes back to
   pending; the email is sent.
3. The schedule runs again. Before posting, it reads the channel's history and finds the earlier
   message by the key in its metadata, and marks the row sent with that message's ts. No second post.
4. A third run sends nothing.

The notice:

```
Rewind undid 1 change by the agent, asked by slack:T0SIMTEAM1:U0PERSON01:
• ENG-3 priority: Medium → Low
```

Checks (in `run.json`, with the journal, the outbox rows, the email and every Slack call): one
Slack notice in the channel, one email, both rows `sent`, history read before the retry. One trial.
The email side ran against the simulator, where the outbox key is the lookup key; with Resend the
same key is sent as the idempotency key, which was not exercised here. The lost answer is simulated
by the stand-in, not by real Slack.
