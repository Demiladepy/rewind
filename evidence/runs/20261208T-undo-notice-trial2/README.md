# Undo notices, trial 2: sent right after the undo, retried by the schedule (11 of 11)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/notify-run.ts evidence/runs/20261208T-undo-notice-trial2
```

Why a second trial: the first design sent notices only from an every-minute schedule, and Vercel
refused to deploy it (`schedules_jitter_exceeds_cadence`: Vercel's 15-minute schedule jitter is
longer than a one-minute cadence; on Hobby a schedule runs at most every 15 minutes). The
deployments of 0b9793b, ce51912 and e33d843 failed for this reason. Now the undo tool tries to send
at once, and the schedule runs every 15 minutes to retry what is left.

Same setup as [trial 1](../20261208T-undo-notice-trial1/README.md). "Undo that" put ENG-3 back,
queued two notices and sent them at once: the email went out; the stand-in Slack accepted the
notice and dropped the answer, so the Slack row went back to pending. One run of the schedule
found the earlier Slack message in the channel's history and marked the row sent without posting
again. Another run sent nothing. One Slack notice, one email. The checks changed from trial 1 to
match the new order (11 here, 12 there). One trial.
