/**
 * Every 15 minutes (the shortest Vercel Hobby allows): send undo notices still queued
 * (extension/lib/notify.ts); the undo tool already tries once right away. Does nothing unless `notify`
 * is configured. A notice whose earlier attempt may have reached Slack is looked up there first,
 * and email uses the outbox key as its idempotency key, so a retry never sends it twice.
 */
import { defineSchedule } from "eve/schedules";
import { dispatch, slackPort } from "../lib/notify.ts";
import { config, deps } from "../lib/runtime.ts";

export default defineSchedule({
  cron: "*/15 * * * *",
  async run() {
    const cfg = config().notify;
    if (!cfg || (!cfg.slack && !cfg.email)) return;
    const d = await deps();
    const r = await dispatch(d.db, { slack: cfg.slack ? slackPort(cfg.slack) : null, email: d.email });
    if (r.sent || r.found || r.released) console.log(`rewind notices: ${r.sent} sent, ${r.found} already delivered, ${r.released} to retry`);
  },
});
