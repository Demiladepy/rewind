/**
 * Live: Rewind's record engine against a real Vercel project. Opt-in, because it changes that
 * project: set REWIND_VERCEL_TOKEN and REWIND_VERCEL_PROJECT (a sandbox project with no
 * deployments you care about), and REWIND_VERCEL_TEAM if the project is in a team. Run with
 * NODE_USE_ENV_PROXY=1 behind a proxy. Without them, every test here is skipped.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId, list } from "../extension/lib/journal.ts";
import { createRecordOf, getRecord, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { vercelAdapters, type VercelConfig } from "../extension/lib/vercel.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, freshDeps } from "./helpers.ts";

const token = process.env.REWIND_VERCEL_TOKEN;
const projectId = process.env.REWIND_VERCEL_PROJECT;
const skip = !token || !projectId ? "set REWIND_VERCEL_TOKEN and REWIND_VERCEL_PROJECT to run against a real Vercel project" : false;
const cfg: VercelConfig = { token: token ?? "", projectId: projectId ?? "", teamId: process.env.REWIND_VERCEL_TEAM };
const qs = cfg.teamId ? `?teamId=${cfg.teamId}` : "";
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`https://api.vercel.com${path}${qs}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return t ? JSON.parse(t) : {};
};
const envs = async (): Promise<any[]> => (await api("GET", `/v10/projects/${projectId}/env`)).envs;
const clearEnvs = async () => {
  for (const e of await envs()) await api("DELETE", `/v9/projects/${projectId}/env/${e.id}`);
};

let d: Deps;
before(async () => {
  if (skip) return;
  const base = await freshDeps();
  d = { ...base, records: new Map(vercelAdapters(cfg).map((a) => [adapterKey(a.system, a.kind), a])) };
  await clearEnvs();
  await api("PATCH", `/v9/projects/${projectId}`, { installCommand: null, buildCommand: null });
});
after(async () => {
  if (!skip) await clearEnvs();
  await closeAll();
});

test("vercel: create a flag, flip it, undo both; the project ends as it began", { skip }, async () => {
  const made = await createRecordOf(d, callRef("v-1"), "rewind__create_record", "vercel/env", { key: "FEATURE_CHECKOUT", value: "off", target: ["production", "preview"] });
  assert.equal(made.status, "verified");
  const id = (await byId(d.db, made.entryId!))!.targetId;
  assert.equal((await envs()).find((e) => e.id === id)?.value, "off");

  const flip = await updateRecord(d, callRef("v-2"), "rewind__update_record", "vercel/env", id, { value: "on", target: ["production"] });
  assert.equal(flip.status, "verified", flip.note);
  const live = (await envs()).find((e) => e.id === id);
  assert.deepEqual([live.value, live.target], ["on", ["production"]]);

  assert.equal((await undoEntry(d, callRef("v-3"), flip.entryId!)).result, "rewound");
  const back = (await getRecord(d, "vercel/env", id)).fields;
  assert.deepEqual([back.value, back.target], ["off", ["preview", "production"]]);
  assert.equal((await undoEntry(d, callRef("v-3"), made.entryId!)).result, "rewound");
  assert.equal((await envs()).length, 0);
});

test("vercel: undo asks before overwriting a change made in the dashboard", { skip }, async () => {
  const made = await createRecordOf(d, callRef("v-4"), "rewind__create_record", "vercel/env", { key: "API_BASE", value: "https://api.example.com", target: ["preview"] });
  const id = (await byId(d.db, made.entryId!))!.targetId;
  const edit = await updateRecord(d, callRef("v-5"), "rewind__update_record", "vercel/env", id, { value: "https://staging.example.com" });
  // A person edits the same variable directly in Vercel.
  await api("PATCH", `/v9/projects/${projectId}/env/${id}`, { value: "https://api-v2.example.com", type: "plain" });
  const u = await undoEntry(d, callRef("v-6"), edit.entryId!);
  assert.equal(u.result, "conflict");
  assert.equal((await envs()).find((e) => e.id === id)?.value, "https://api-v2.example.com", "the person's value stays");
});

test("vercel: encrypted variables are refused, and their value never reaches the journal", { skip }, async () => {
  const secret = `s3cr3t-${Date.now()}`;
  const r = await api("POST", `/v10/projects/${projectId}/env`, { key: "DB_PASSWORD", value: secret, type: "encrypted", target: ["production"] });
  const id = (Array.isArray(r.created) ? r.created[0] : r.created).id;
  const seen = await getRecord(d, "vercel/env", id);
  assert.equal(seen.fields.value, undefined);
  await assert.rejects(updateRecord(d, callRef("v-7"), "rewind__update_record", "vercel/env", id, { value: "x" }), /does not change encrypted or sensitive/);
  const journal = JSON.stringify(await list(d.db, {}));
  assert.ok(!journal.includes(secret));
});

test("vercel: a build setting change is verified and undone", { skip }, async () => {
  const w = await updateRecord(d, callRef("v-8"), "rewind__update_record", "vercel/project", projectId!, { installCommand: "pnpm install --frozen-lockfile" });
  assert.equal(w.status, "verified", w.note);
  assert.equal((await api("GET", `/v9/projects/${projectId}`)).installCommand, "pnpm install --frozen-lockfile");
  assert.equal((await undoEntry(d, callRef("v-9"), w.entryId!)).result, "rewound");
  assert.equal((await api("GET", `/v9/projects/${projectId}`)).installCommand ?? null, null);
});
