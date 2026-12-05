import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect, migrate } from "../extension/lib/db.ts";
import { OWNER } from "../extension/lib/deps.ts";
import { SIM_SCHEMA, loadFixture, simulatorEmail, simulatorLinear, type SprintFixture } from "../extension/lib/simulator.ts";
import type { CallRef, Deps, LinearPort } from "../extension/lib/types.ts";

export const DB_URL = process.env.REWIND_TEST_DATABASE_URL ?? "postgres://rewind@127.0.0.1:54329/rewind_test";

export const fixture: SprintFixture = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/sprint.json", import.meta.url)), "utf8"),
);

export async function freshDeps(): Promise<Deps> {
  const db = await connect(DB_URL);
  await migrate(db, DB_URL + "#sim", SIM_SCHEMA);
  await db.query("truncate rewind_journal, rewind_calls");
  await loadFixture(db, fixture);
  return { db, linear: simulatorLinear(db), email: simulatorEmail(db), owner: OWNER , records: new Map()};
}

let n = 0;
export function callRef(turnId = "turn-1", sessionId = "session-1"): CallRef {
  n += 1;
  return { sessionId, turnId, callId: `call-${n}`, actor: "test" };
}

/** Wrap a Linear port to observe or interfere with calls. */
export function spyLinear(
  inner: LinearPort,
  hooks: { beforeUpdate?: (id: string) => Promise<void> | void; afterUpdate?: (id: string) => Promise<void> | void } = {},
) {
  const counts = { update: 0, createComment: 0, createIssue: 0, deleteComment: 0, archive: 0 };
  const port: LinearPort = {
    ...inner,
    async updateIssue(id, patch) {
      counts.update += 1;
      await hooks.beforeUpdate?.(id);
      await inner.updateIssue(id, patch);
      await hooks.afterUpdate?.(id);
    },
    async createComment(i) {
      counts.createComment += 1;
      return inner.createComment(i);
    },
    async createIssue(i) {
      counts.createIssue += 1;
      return inner.createIssue(i);
    },
    async deleteComment(id) {
      counts.deleteComment += 1;
      return inner.deleteComment(id);
    },
    async archiveIssue(id) {
      counts.archive += 1;
      return inner.archiveIssue(id);
    },
  };
  return { port, counts };
}

export const sid = (kind: string, key: string) => `sim_${kind}_${key}`;
