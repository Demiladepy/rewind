/** Direct access to the journal and the simulated workspace, for setting up and grading evals. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { connect, migrate } from "../../../packages/eve-rewind/extension/lib/db.ts";
import { SIM_SCHEMA, exportSimulator, humanEdit, loadFixture, type SprintFixture } from "../../../packages/eve-rewind/extension/lib/simulator.ts";
import { list } from "../../../packages/eve-rewind/extension/lib/journal.ts";
import type { IssueFields } from "../../../packages/eve-rewind/extension/lib/types.ts";

const URL_ = (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL)!;
const fixture: SprintFixture = JSON.parse(readFileSync(resolve(process.cwd(), "../../fixtures/sprint.json"), "utf8"));

async function db() {
  const d = await connect(URL_);
  await migrate(d, URL_ + "#sim", SIM_SCHEMA);
  return d;
}

export async function reset() {
  const d = await db();
  await d.query("truncate rewind_journal, rewind_calls");
  await loadFixture(d, fixture);
}

export async function state() {
  return exportSimulator(await db());
}

export async function journal(sessionId?: string) {
  return list(await db(), { sessionId, limit: 500 });
}

export async function edit(issue: string, patch: Partial<IssueFields>) {
  await humanEdit(await db(), issue, patch, "teammate");
}

export const sid = (kind: string, key: string) => `sim_${kind}_${key}`;

export function script(...steps: { name: string; input?: unknown }[][]) {
  return `SCRIPT ${JSON.stringify({ steps })}`;
}

/** The tool results the scripted model echoed back in its reply. */
export function results(reply: string | undefined): { name: string; isError: boolean; output: any }[] {
  const line = (reply ?? "").split("\n")[0] ?? "";
  if (!line.startsWith("RESULTS ")) throw new Error(`No RESULTS in reply: ${reply}`);
  return JSON.parse(line.slice(8));
}
