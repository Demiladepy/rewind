import { defaultLinearAuth, linearChannel } from "eve/channels/linear";

// Linear Agent Sessions: delegate an issue to the agent (or mention it) in Linear. Its progress,
// questions and approvals appear as native Agent Activities, and every change it makes goes
// through Rewind, so replying "undo" in the session puts it back.
//
// A Linear OAuth app of your own (actor=app, scopes app:assignable and app:mentionable, Agent
// Session webhooks to /eve/v1/linear): LINEAR_AGENT_ACCESS_TOKEN and LINEAR_WEBHOOK_SECRET.
// Without them every webhook is refused. Credentials are read only from these two variables:
// never LINEAR_API_KEY, which is Rewind's own key for Linear's data.
//
// LINEAR_AGENT_API_BASE_URL is for tests only: it points the channel's GraphQL calls at a
// stand-in (scripts/linear-session-sim.ts). Unset in production.
const env = process.env;
const apiBaseUrl = env.LINEAR_AGENT_API_BASE_URL;

function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`linear channel: ${name} is not set`);
  return v;
}

const timeline = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}/eve/v1/rewind` : undefined;

export default linearChannel({
  credentials: {
    accessToken: () => required("LINEAR_AGENT_ACCESS_TOKEN"),
    webhookSecret: () => required("LINEAR_WEBHOOK_SECRET"),
  },
  ...(apiBaseUrl ? { api: { apiBaseUrl } } : {}),
  onAgentSession: async (ctx, event) => {
    if (event.action !== "created" && event.action !== "prompted") return null;
    if (event.action === "created" && timeline) {
      // A link on the session to every change the agent makes, and its undo.
      await ctx.linear.updateSession({ addedExternalUrls: [{ label: "Rewind timeline", url: timeline }] }).catch(() => undefined);
    }
    return {
      auth: defaultLinearAuth(event),
      context: [
        "This Linear issue was delegated to you in a Linear Agent Session. Every change you make goes through Rewind's tools and can be undone.",
        "When you finish, say what you changed, and that the person can reply 'undo' in this session to put it back.",
      ],
    };
  },
});
