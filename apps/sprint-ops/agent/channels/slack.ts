import { slackChannel } from "eve/channels/slack";

// Slack with portable credentials: SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET, from a Slack app made
// with docs/slack-app-manifest.json. Mention the bot in a channel; each thread is one session, and
// Rewind's approvals and questions appear as buttons.
//
// SLACK_API_BASE_URL is for tests only: it points the Slack Web API at a stand-in server
// (scripts/slack-sim.ts) so the whole Slack flow runs without a workspace. Unset in production.
const apiBaseUrl = process.env.SLACK_API_BASE_URL;

export default slackChannel(apiBaseUrl ? { api: { apiBaseUrl } } : {});
