import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { connect, migrate } from "./db.ts";
import { resendEmail } from "./email.ts";
import { realLinear } from "./linear.ts";
import { SIM_SCHEMA, simulatorEmail, simulatorLinear } from "./simulator.ts";
import type { Deps } from "./types.ts";

export interface RewindConfig {
  journal: { databaseUrl: string };
  linear: { apiKey: string } | { simulator: true };
  email?: { resend: { apiKey: string; from: string } } | { simulator: true };
  blastRadius?: { maxWritesPerTurnWithoutApproval?: number };
  timeline?: { accessCode?: string };
  explainer?: { model: string; modelContextWindowTokens?: number };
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
      return { db, linear, email, owner: OWNER, records: new Map() };
    })();
    d.catch(() => cache.delete(key));
    cache.set(key, d);
  }
  return d;
}
