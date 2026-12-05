import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { connect, migrate } from "./db.ts";
import { resendEmail } from "./email.ts";
import { realLinear } from "./linear.ts";
import { LIFE_SIM, seedLifeIfEmpty, simAdapter } from "./life.ts";
import { LIFE_DEMO } from "./life-demo.ts";
import { adapterKey, type RecordAdapter } from "./records.ts";
import { RECORD_SIM_SCHEMA } from "./records-sim.ts";
import { SIM_SCHEMA, simulatorEmail, simulatorLinear } from "./simulator.ts";
import type { Deps } from "./types.ts";

export interface RewindConfig {
  journal: { databaseUrl: string };
  linear: { apiKey: string } | { simulator: true };
  email?: { resend: { apiKey: string; from: string } } | { simulator: true };
  blastRadius?: { maxWritesPerTurnWithoutApproval?: number };
  timeline?: { accessCode?: string };
  explainer?: { model: string; modelContextWindowTokens?: number };
  /** Everyday records (calendar, mail, sheets, files, notes). `{ simulator: true }` for the stand-in. */
  life?: { simulator: true };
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
      return { db, linear, email, owner: OWNER, records };
    })();
    d.catch(() => cache.delete(key));
    cache.set(key, d);
  }
  return d;
}
