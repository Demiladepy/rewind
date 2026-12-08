/**
 * The daily undo window: once a day, the changes the agent made in the last 24 hours that can
 * still be undone, posted to one Slack channel. A reply in the thread ("undo 2") undoes that change
 * through Rewind, with the usual conflict check.
 *
 * Off unless REWIND_DIGEST_SLACK_CHANNEL is set (a channel id the bot is in). Nothing is posted on
 * a day without changes.
 */
import { digestText, undoWindow, connect } from "@demilade/eve-rewind/window";
import { defineSchedule } from "eve/schedules";
import slack from "../channels/slack";

export default defineSchedule({
  cron: "43 16 * * *",
  timezone: "UTC",
  async run({ to, waitUntil, appAuth }) {
    const channelId = process.env.REWIND_DIGEST_SLACK_CHANNEL;
    const url = process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL;
    if (!channelId || !url) return;
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const text = digestText(await undoWindow(await connect(url), { hours: 24 }), {
      timelineUrl: host ? `https://${host}/eve/v1/rewind` : undefined,
    });
    if (!text) return;
    waitUntil(
      to(slack, { channelId }).send(
        [
          "Post this daily undo-window digest exactly as written, without tool calls:",
          "",
          text,
          "",
          "Later in this thread, when someone asks to undo numbered items, call rewind__undo with scope 'entries' and the entry ids shown in brackets for those numbers. Never undo anything unless asked.",
        ].join("\n"),
        { auth: appAuth },
      ),
    );
  },
});
