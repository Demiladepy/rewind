import { defaultGitHubAuth, githubChannel } from "eve/channels/github";

// GitHub: write "@rewind-agent …" in an issue or pull request comment, and the agent answers in
// that thread. Every change it makes goes through Rewind, so "@rewind-agent undo" in the same
// thread puts it back.
//
// A GitHub App of your own: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY (PEM), GITHUB_WEBHOOK_SECRET,
// webhook URL https://<deployment>/eve/v1/github, events "Issue comment" and "Pull request review
// comment". GITHUB_APP_SLUG names the bot (default rewind-agent). Without them every webhook is
// refused. This is separate from REWIND_GITHUB_TOKEN, Rewind's own key for the scratch repository.
//
// For tests only: GITHUB_CHANNEL_API_BASE_URL points the channel's REST calls at a stand-in, and
// GITHUB_CHANNEL_INSTALLATION_TOKEN replaces the App key (scripts/github-channel-sim.ts).
const env = process.env;

function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`github channel: ${name} is not set`);
  return v;
}

const botName = env.GITHUB_APP_SLUG || "rewind-agent";
const testToken = env.GITHUB_CHANNEL_INSTALLATION_TOKEN;
const apiBaseUrl = env.GITHUB_CHANNEL_API_BASE_URL;
// Only the scratch repository Rewind is set up for, when one is configured.
const onlyRepo = env.REWIND_GITHUB_REPO?.toLowerCase();

export default githubChannel({
  botName,
  credentials: testToken
    ? { installationToken: () => testToken, webhookSecret: () => required("GITHUB_WEBHOOK_SECRET"), appSlug: () => botName }
    : {
        appId: () => required("GITHUB_APP_ID"),
        privateKey: () => required("GITHUB_APP_PRIVATE_KEY").replace(/\\n/g, "\n"),
        webhookSecret: () => required("GITHUB_WEBHOOK_SECRET"),
        appSlug: () => botName,
      },
  ...(apiBaseUrl ? { api: { apiBaseUrl } } : {}),
  onComment: (ctx, comment) => {
    // Replacing onComment replaces eve's invocation-token gate, so check for it here.
    if (!new RegExp(`(^|\\s)@${botName}\\b`, "i").test(comment.body)) return null;
    if (onlyRepo && ctx.repository.fullName.toLowerCase() !== onlyRepo) return null;
    return {
      auth: defaultGitHubAuth(ctx),
      context: [
        "You were asked from a GitHub comment. Every change you make goes through Rewind's tools and can be undone; GitHub has no buttons, so approvals are asked as a comment and answered with a reply.",
        "When you change something, say what changed and that the person can comment '@" + botName + " undo' in this thread to put it back.",
      ],
    };
  },
});
