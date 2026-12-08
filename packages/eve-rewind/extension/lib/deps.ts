import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { connect, migrate } from "./db.ts";
import { resendEmail } from "./email.ts";
import { realLinear } from "./linear.ts";
import { LIFE_SIM, seedLifeIfEmpty, simAdapter } from "./life.ts";
import { LIFE_DEMO } from "./life-demo.ts";
import { adapterKey, type RecordAdapter } from "./records.ts";
import { RECORD_SIM_SCHEMA } from "./records-sim.ts";
import { sqlRowAdapters, type SqlTable } from "./sql-rows.ts";
import { githubAdapters } from "./github.ts";
import { googleAdapters } from "./google.ts";
import { notionAdapters } from "./notion.ts";
import { vercelAdapters } from "./vercel.ts";
import { registerOpenAPI, type OpenAPIUndoConfig } from "./connections.ts";
import { registerMcp, type McpUndoConfig } from "./mcp-connections.ts";
import { SIM_SCHEMA, simulatorEmail, simulatorLinear } from "./simulator.ts";
import type { Deps } from "./types.ts";

export interface RewindConfig {
  journal: { databaseUrl: string };
  linear: { apiKey: string } | { simulator: true };
  email?: { resend: { apiKey: string; from: string } } | { simulator: true };
  previews?: { expireAfterHours?: number };
  notify?: import("./notify.ts").NotifyConfig & { timelineUrl?: string };
  blastRadius?: { maxWritesPerTurnWithoutApproval?: number };
  timeline?: { accessCode?: string };
  explainer?: { model: string; modelContextWindowTokens?: number };
  /** Everyday records (calendar, mail, sheets, files, notes). `{ simulator: true }` for the stand-in. */
  life?: { simulator: true };
  /** One Vercel project whose plain env vars and build settings the agent may change. */
  vercel?: { token: string; projectId: string; teamId?: string };
  /** One GitHub repository whose issues and text files the agent may change. */
  github?: { token: string; owner: string; repo: string; branch?: string };
  /** A Google account (OAuth refresh token): Calendar, Gmail, Drive, and one spreadsheet. */
  google?: { clientId: string; clientSecret: string; refreshToken: string; calendarId?: string; spreadsheetId?: string };
  /** One Notion database whose pages the agent may change. */
  notion?: { token: string; databaseId: string };
  /** Rows of the app's own Postgres tables (Neon or any Postgres) the agent may change. */
  sql?: { databaseUrl?: string; tables: SqlTable[] };
  /** eve OpenAPI connections whose writes Rewind journals and can undo. */
  openapi?: OpenAPIUndoConfig[];
  /** eve MCP connections whose writes Rewind journals, with a recipe per undoable tool. */
  mcp?: McpUndoConfig[];
}

/** Identifies this process. Intent rows written by any other owner are stale on sight. */
export const OWNER = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

const cache = new Map<string, Promise<Deps>>();

export function depsFor(config: RewindConfig): Promise<Deps> {
  const key = JSON.stringify(config);
  let d = cache.get(key);
  if (!d) {
    d = (async () => {
      const db = await connect(config.journal.databaseUrl);
      const simulated = "simulator" in config.linear || (config.email !== undefined && "simulator" in config.email);
      await migrate(db, config.journal.databaseUrl + (simulated ? "#sim" : ""), simulated ? SIM_SCHEMA : "");
      const linear = "simulator" in config.linear ? simulatorLinear(db) : await realLinear(config.linear.apiKey);
      const email = !config.email
        ? null
        : "simulator" in config.email
          ? simulatorEmail(db)
          : resendEmail(config.email.resend.apiKey, config.email.resend.from);
      const records = new Map<string, RecordAdapter>();
      if (config.life?.simulator) {
        await migrate(db, config.journal.databaseUrl + "#records", RECORD_SIM_SCHEMA);
        await seedLifeIfEmpty(db, LIFE_DEMO);
        for (const { system, spec } of LIFE_SIM) records.set(adapterKey(system, spec.kind), simAdapter(db, system, spec));
      }
      if (config.vercel) for (const a of vercelAdapters(config.vercel)) records.set(adapterKey(a.system, a.kind), a);
      if (config.github) for (const a of githubAdapters(config.github)) records.set(adapterKey(a.system, a.kind), a);
      if (config.google) for (const a of googleAdapters(config.google)) records.set(adapterKey(a.system, a.kind), a);
      if (config.notion) for (const a of notionAdapters(config.notion)) records.set(adapterKey(a.system, a.kind), a);
      if (config.sql) {
        const url = config.sql.databaseUrl ?? config.journal.databaseUrl;
        for (const a of sqlRowAdapters({ databaseUrl: url, tables: config.sql.tables }, url === config.journal.databaseUrl ? db : undefined)) records.set(adapterKey(a.system, a.kind), a);
      }
      if (config.openapi?.length) {
        try {
          await registerOpenAPI(records, config.openapi);
        } catch (err) {
          // A spec that cannot be read must not take the rest of Rewind down; those calls stay
          // gated by the policy and are listed as not undoable.
          console.error("[rewind] could not load an OpenAPI connection spec", err);
        }
      }
      registerMcp(records, config.mcp);
      return { db, linear, email, owner: OWNER, records, openapi: config.openapi ?? [], mcp: config.mcp ?? [] };
    })();
    d.catch(() => cache.delete(key));
    cache.set(key, d);
  }
  return d;
}
