/** Shared logic for the generic record tools (tools/records.ts). Kept out of the tool module so tests can call it. */
import { LIFE_SIM, PAGE, type KindSpec } from "./life.ts";
import { sqlAbout, tableKind } from "./sql-rows.ts";
import { GITHUB_FILE, GITHUB_ISSUE } from "./github.ts";
import { GOOGLE_KINDS } from "./google.ts";
import { VERCEL_ENV, VERCEL_PROJECT } from "./vercel.ts";
import { PREVIEW_REFUSAL, inPreview } from "./plan.ts";
import { adapterKey, createRecord, writeRecord, type RecordAdapter, type RecordWriteResult } from "./records.ts";
import type { RewindConfig } from "./deps.ts";
import { sweep } from "./recover.ts";
import type { CallRef, Deps } from "./types.ts";

export interface RecordType {
  type: string;
  noun: string;
  about: string;
  writable: readonly string[];
  canCreate: boolean;
  canDelete: boolean;
}

/** The record types a config makes available. Config only: no database, so it is cheap to call per model call. */
export function recordTypes(config: RewindConfig): RecordType[] {
  const out: RecordType[] = [];
  const add = (system: string, s: KindSpec) =>
    out.push({ type: adapterKey(system, s.kind), noun: s.noun, about: s.about, writable: s.writable, canCreate: !!s.createdFields, canDelete: !!s.deletePatch });
  if (config.life?.simulator) for (const { system, spec } of LIFE_SIM) add(system, spec);
  if (config.vercel) for (const spec of [VERCEL_ENV, VERCEL_PROJECT]) add("vercel", spec);
  if (config.github) for (const spec of [GITHUB_ISSUE, GITHUB_FILE]) add("github", spec);
  if (config.google) for (const k of GOOGLE_KINDS) if (!k.needs || config.google[k.needs]) add(k.system, k.spec);
  if (config.notion) add("notion", { ...PAGE, about: PAGE.about.replace("A note or database page.", "A page in the Notion database.") });
  for (const t of config.sql?.tables ?? []) {
    out.push({ type: adapterKey("postgres", tableKind(t)), noun: `${t.name} row`, about: sqlAbout(t), writable: t.writable, canCreate: true, canDelete: true });
  }
  return out;
}

export function typeGuide(types: RecordType[]): string {
  return types.map((t) => `- ${t.type}: ${t.about}`).join("\n");
}

function adapter(d: Deps, type: string): RecordAdapter {
  const a = d.records.get(type);
  if (!a) throw new Error(`Unknown record type "${type}". Known: ${[...d.records.keys()].join(", ")}`);
  return a;
}

export async function findRecords(d: Deps, type: string, query: string | undefined, limit: number) {
  const a = adapter(d, type);
  const rows = await a.list(query, limit);
  return {
    type,
    source: a.source,
    records: rows.map((r) => ({ id: r.id, label: r.label, fields: r.fields })),
    ...(rows.length === 0 && query?.trim()
      ? { note: `Nothing matched "${query}". Search matches words in the text (titles, senders, names), not dates or ranges. Try fewer or other words, or call again without a query to list every ${a.noun}.` }
      : {}),
  };
}

export async function getRecord(d: Deps, type: string, id: string) {
  const a = adapter(d, type);
  const r = await a.read(id);
  if (!r) throw new Error(`${a.noun} ${id} not found`);
  return { type, id, label: r.label, fields: r.fields, source: a.source };
}

export async function updateRecord(d: Deps, call: CallRef, tool: string, type: string, id: string, fields: Record<string, unknown>): Promise<RecordWriteResult> {
  const a = adapter(d, type);
  const bad = Object.keys(fields).filter((f) => !a.writable.includes(f));
  if (bad.length) throw new Error(`Cannot set ${bad.join(", ")} on a ${a.noun}. Writable: ${a.writable.join(", ")}`);
  await sweep(d, { sessionId: call.sessionId });
  const plan = await inPreview(d.db, call.sessionId);
  return withPlanReminder(await writeRecord(d, call, { tool, adapter: a, id, patch: fields, plan }));
}

export async function deleteRecord(d: Deps, call: CallRef, tool: string, type: string, id: string): Promise<RecordWriteResult> {
  const a = adapter(d, type);
  if (!a.deletePatch) throw new Error(`${a.noun}s cannot be deleted through Rewind (there is no trash to restore from).`);
  await sweep(d, { sessionId: call.sessionId });
  const plan = await inPreview(d.db, call.sessionId);
  let patch = a.deletePatch;
  if (a.deletePatchFor) {
    const live = await a.read(id);
    if (!live) throw new Error(`${a.noun} ${id} not found`);
    patch = a.deletePatchFor(live.fields);
  }
  return withPlanReminder(await writeRecord(d, call, { tool, adapter: a, id, patch, plan }));
}

export async function createRecordOf(d: Deps, call: CallRef, tool: string, type: string, fields: Record<string, unknown>): Promise<RecordWriteResult> {
  const a = adapter(d, type);
  if (!a.create) throw new Error(`${a.noun}s cannot be created through Rewind.`);
  const allowed = a.createdFields ?? a.writable;
  const bad = Object.keys(fields).filter((f) => !allowed.includes(f));
  if (bad.length) throw new Error(`Unknown field(s) for a new ${a.noun}: ${bad.join(", ")}. Allowed: ${allowed.join(", ")}`);
  await sweep(d, { sessionId: call.sessionId });
  const plan = await inPreview(d.db, call.sessionId);
  const spec = specOf(a);
  const input = { ...(spec?.createDefaults ?? {}), ...fields };
  const label = spec ? spec.label(input) : a.noun;
  return withPlanReminder(await createRecord(d, call, { tool, adapter: a, input, label, plan }));
}

function specOf(a: RecordAdapter): KindSpec | undefined {
  if (a.system === "vercel") return [VERCEL_ENV, VERCEL_PROJECT].find((s) => s.kind === a.kind);
  if (a.system === "notion") return PAGE;
  const g = GOOGLE_KINDS.find((k) => k.system === a.system && k.spec.kind === a.kind);
  if (g) return g.spec;
  if (a.system === "github") return [GITHUB_ISSUE, GITHUB_FILE].find((s) => s.kind === a.kind);
  return LIFE_SIM.find((x) => x.system === a.system && x.spec.kind === a.kind)?.spec;
}

const PLAN_REMINDER =
  "Planned, not made: nothing has changed. When every change the person asked for is planned, call preview_apply: it shows them the plan with Apply and Discard buttons. Do not ask them to type 'apply'.";

function withPlanReminder(r: RecordWriteResult): RecordWriteResult {
  return r.status === "planned" ? { ...r, note: PLAN_REMINDER } : r;
}

export { PREVIEW_REFUSAL };
