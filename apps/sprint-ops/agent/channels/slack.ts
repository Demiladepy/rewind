import { slackChannel } from "eve/channels/slack";

// Slack with portable credentials: SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET, from a Slack app made
// with docs/slack-app-manifest.json. Mention the bot in a channel; each thread is one session, and
// Rewind's approvals and questions appear as buttons.
export default slackChannel();
