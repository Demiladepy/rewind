import { defineExtension } from "eve/extension";
import { z } from "zod";

export default defineExtension({
  config: z.object({
    /** Postgres for the journal. The intent row must be durable before any external write. */
    journal: z.object({ databaseUrl: z.string().min(1) }),
    /** A Linear API key, or `{ simulator: true }` for a Postgres-backed stand-in (tests, demos). */
    linear: z.union([z.object({ apiKey: z.string().min(1) }), z.object({ simulator: z.literal(true) })]),
    /** Optional. Email is irreversible: the policy always asks a person before a send. */
    email: z
      .union([
        z.object({ resend: z.object({ apiKey: z.string().min(1), from: z.string().min(3) }) }),
        z.object({ simulator: z.literal(true) }),
      ])
      .optional(),
    /** Reversible writes per turn before a person must approve. A config choice, not a measured value. */
    blastRadius: z
      .object({ maxWritesPerTurnWithoutApproval: z.number().int().positive().default(10) })
      .default({ maxWritesPerTurnWithoutApproval: 10 }),
    /**
     * Optional. After each undo, a notice to a Slack channel and/or email addresses, sent once
     * from a durable outbox: tried right after the undo, then by a schedule every 15 minutes. Email goes through the `email` adapter.
     */
    notify: z
      .object({
        slack: z.object({ channelId: z.string().min(1), botToken: z.string().min(1), apiBaseUrl: z.string().optional() }).optional(),
        email: z.object({ to: z.array(z.string().min(3)).min(1) }).optional(),
        timelineUrl: z.string().optional(),
      })
      .optional(),
    /** Previews not applied within this many hours are discarded by an hourly schedule. */
    previews: z.object({ expireAfterHours: z.number().positive().default(24) }).optional(),
    /** The /eve/v1/rewind timeline. Set an access code before exposing it publicly. */
    timeline: z.object({ accessCode: z.string().min(4).optional() }).default({}),
    /**
     * Optional. Adds the `explainer` subagent, which turns a slice of the journal into a short
     * summary for a person. Give it a model id (it needs its own: a subagent inherits nothing).
     * Set modelContextWindowTokens when the build cannot read the AI Gateway model catalog: eve
     * resolves the subagent before every model call of the host agent, and an unresolvable model
     * fails the host's turn, not only the explainer's.
     */
    /**
     * Optional. Everyday records the agent can change through Rewind: calendar events, email
     * threads and drafts, spreadsheet ranges, files and notes. `{ simulator: true }` keeps them in
     * Postgres (demos, tests); real accounts are added as adapters.
     */
    life: z.object({ simulator: z.literal(true) }).optional(),
    /**
     * Optional. One Vercel project the agent may change: its plain environment variables and its
     * build settings. Use a token scoped to that project's team; keep it out of the repository.
     */
    vercel: z.object({ token: z.string().min(1), projectId: z.string().min(1), teamId: z.string().optional() }).optional(),
    /**
     * Optional. Rows of your own Postgres tables (Neon or any Postgres) the agent may change,
     * add and delete, each undoable. Only the listed tables and columns are reachable. Defaults to
     * the journal's database.
     */
    /**
     * Optional. One GitHub repository the agent may change: its issues and the text files on one
     * branch (each change a commit; undo commits the old text back). Use a token limited to it.
     */
    github: z.object({ token: z.string().min(1), owner: z.string().min(1), repo: z.string().min(1), branch: z.string().optional() }).optional(),
    /**
     * Optional. A Google account, through an OAuth client and a refresh token: Calendar events,
     * Gmail threads and drafts, Drive files, and one spreadsheet's cells. Use a demo account.
     */
    google: z
      .object({
        clientId: z.string().min(1),
        clientSecret: z.string().min(1),
        refreshToken: z.string().min(1),
        calendarId: z.string().optional(),
        spreadsheetId: z.string().optional(),
      })
      .optional(),
    /** Optional. One Notion database (shared with the integration) whose pages the agent may change. */
    notion: z.object({ token: z.string().min(1), databaseId: z.string().min(1) }).optional(),
    sql: z
      .object({
        databaseUrl: z.string().min(1).optional(),
        tables: z
          .array(
            z.object({
              name: z.string().min(1),
              key: z.string().min(1),
              writable: z.array(z.string().min(1)).min(1),
              search: z.array(z.string().min(1)).optional(),
              labelColumn: z.string().optional(),
              about: z.string().optional(),
            }),
          )
          .min(1),
      })
      .optional(),
    /**
     * Optional. eve OpenAPI connections (agent/connections/<name>.ts) whose writes Rewind
     * journals and can undo: give the same name, spec and base URL as the connection, and headers
     * for Rewind's own reads and restores. Writes Rewind cannot pair with a read stay gated.
     */
    openapi: z
      .array(
        z.object({
          name: z.string().min(1),
          spec: z.union([z.string().url(), z.record(z.string(), z.any())]),
          baseUrl: z.string().url().optional(),
          headers: z.record(z.string(), z.string()).optional(),
          removeCreated: z.record(z.string(), z.record(z.string(), z.any())).optional(),
          params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
        }),
      )
      .optional(),
    /**
     * Optional. eve MCP connections whose writes Rewind journals and can undo: the connection's
     * name, the same server URL and headers, and a recipe per undoable tool (the tool that reads
     * the same thing back, and the arguments that identify it). Other tools of the connection run
     * as reads when the server marks them read-only, and ask a person otherwise.
     */
    mcp: z
      .array(
        z.object({
          name: z.string().min(1),
          url: z.string().url(),
          headers: z.record(z.string(), z.string()).optional(),
          params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
          tools: z.record(
            z.string(),
            z.array(
              z.object({
                kind: z.enum(["update", "create"]),
                when: z.record(z.string(), z.any()).optional(),
                read: z.object({ tool: z.string(), args: z.record(z.string(), z.any()).optional() }),
                key: z.array(z.string()).min(1),
                ignore: z.array(z.string()).optional(),
                created: z.object({ field: z.string(), pattern: z.string().optional(), as: z.enum(["number", "string"]).optional() }).optional(),
                remove: z.object({ tool: z.string(), args: z.record(z.string(), z.any()).optional() }).optional(),
              }),
            ),
          ),
        }),
      )
      .optional(),
    explainer: z.object({ model: z.string().min(1), modelContextWindowTokens: z.number().int().positive().optional() }).optional(),
  }),
});
