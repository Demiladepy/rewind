import type rewind from "@demilade/eve-rewind";
import { DATABASE_URL } from "./database";
import { GITHUB_API } from "./github-api";
import { GITHUB_MCP } from "./github-mcp";
import { MODEL_CONTEXT, MODEL_ID } from "./model";

const env = process.env;

/** Rewind's mount configuration, shared by the root agent and its subagents' mounts. */
export const REWIND_CONFIG = {
  journal: { databaseUrl: DATABASE_URL! },
  // Real Linear when a key is set. Without one, a Postgres simulator seeded from
  // fixtures/sprint.json, so the agent runs locally with no Linear account. The timeline shows
  // which source is live.
  linear: env.LINEAR_API_KEY ? { apiKey: env.LINEAR_API_KEY } : { simulator: true },
  // Email is irreversible: the policy always asks a person before a send.
  email: env.RESEND_API_KEY && env.EMAIL_FROM ? { resend: { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM } } : { simulator: true },
  // Everyday records on the Postgres stand-in: a calendar, an inbox, a budget sheet, files and
  // notes. Adds rewind__find_records / get_record / update_record / create_record / delete_record.
  life: { simulator: true },
  // One scratch GitHub repository (issues and text files), when a token limited to it is set.
  ...(env.REWIND_GITHUB_TOKEN && env.REWIND_GITHUB_REPO
    ? { github: { token: env.REWIND_GITHUB_TOKEN, owner: env.REWIND_GITHUB_REPO.split("/")[0]!, repo: env.REWIND_GITHUB_REPO.split("/")[1]!, branch: "main" } }
    : {}),
  // One Notion database shared with the integration, when its token is set.
  ...(env.REWIND_NOTION_TOKEN && env.REWIND_NOTION_DATABASE ? { notion: { token: env.REWIND_NOTION_TOKEN, databaseId: env.REWIND_NOTION_DATABASE } } : {}),
  // The GitHub OpenAPI connection (agent/connections/github-api.ts): same spec, so Rewind can
  // verify and undo its writes.
  ...(GITHUB_API ? { openapi: [GITHUB_API] } : {}),
  // GitHub's MCP server (agent/connections/github-mcp.ts), with the recipe for its issue tools.
  ...(GITHUB_MCP ? { mcp: [GITHUB_MCP] } : {}),
  // After each undo, one notice to a Slack channel and/or email addresses, sent from an outbox.
  ...(env.REWIND_NOTIFY_SLACK_CHANNEL || env.REWIND_NOTIFY_EMAIL
    ? {
        notify: {
          ...(env.REWIND_NOTIFY_SLACK_CHANNEL && env.SLACK_BOT_TOKEN
            ? { slack: { channelId: env.REWIND_NOTIFY_SLACK_CHANNEL, botToken: env.SLACK_BOT_TOKEN, ...(env.SLACK_API_BASE_URL ? { apiBaseUrl: env.SLACK_API_BASE_URL } : {}) } }
            : {}),
          ...(env.REWIND_NOTIFY_EMAIL ? { email: { to: env.REWIND_NOTIFY_EMAIL.split(",").map((x) => x.trim()) } } : {}),
          ...(env.VERCEL_PROJECT_PRODUCTION_URL ? { timelineUrl: `https://${env.VERCEL_PROJECT_PRODUCTION_URL}/eve/v1/rewind` } : {}),
        },
      }
    : {}),
  blastRadius: { maxWritesPerTurnWithoutApproval: 10 }, // a config choice, not a measured value
  timeline: { accessCode: env.REWIND_TIMELINE_CODE || undefined },
  // Adds rewind__explainer: a read-only subagent that summarises the agent's changes for a person.
  explainer: { model: MODEL_ID, ...(MODEL_CONTEXT ? { modelContextWindowTokens: MODEL_CONTEXT } : {}) },
} satisfies Parameters<typeof rewind>[0];
