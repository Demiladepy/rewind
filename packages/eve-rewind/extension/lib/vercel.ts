/**
 * Vercel as a record system: a project's environment variables and its build settings.
 *
 * Only `plain` variables are read or written. Encrypted and sensitive variables are listed by name
 * with no value and refused for writes, so no secret ever reaches Rewind's journal (the journal
 * keeps before and after values in Postgres). Deleting a variable cannot be undone by restoring a
 * field (Vercel has no trash for them), so it is not offered; creating one is undone by deleting it.
 *
 * The adapter is pinned to one project, set in the mount: the agent cannot reach other projects.
 */
import type { KindSpec } from "./life.ts";
import type { RecordAdapter } from "./records.ts";

export interface VercelConfig {
  token: string;
  projectId: string;
  teamId?: string;
  /** For tests. Default: global fetch. */
  fetch?: typeof fetch;
}

const API = "https://api.vercel.com";

export const VERCEL_ENV: KindSpec = {
  kind: "env",
  noun: "environment variable",
  about:
    "An environment variable of the Vercel project. Fields: key, value, target (any of production, preview, development), comment, type. Only plain (non-secret) variables can be read or changed; encrypted and sensitive ones show no value and are refused. Changes apply to the next deployment. Creating one is undone by deleting it.",
  writable: ["key", "value", "target", "comment"],
  createdFields: ["key", "value", "target"],
  searchFields: ["key", "value", "comment"],
  label: (f) => `${f.key ?? "env"}${Array.isArray(f.target) ? ` (${(f.target as string[]).join(", ")})` : ""}`,
  norm: (f, v) => (f === "target" && Array.isArray(v) ? [...new Set(v.map(String))].sort() : v),
  note: "Takes effect on the next deployment; deployments already built keep the old value.",
};

export const VERCEL_PROJECT: KindSpec = {
  kind: "project",
  noun: "project settings",
  about:
    "The Vercel project's build settings (one record; its id is the project id). Fields: buildCommand, installCommand, outputDirectory, devCommand, framework, nodeVersion (e.g. 22.x, 24.x), rootDirectory. null means Vercel's default. Changes apply to the next deployment.",
  writable: ["buildCommand", "installCommand", "outputDirectory", "devCommand", "framework", "nodeVersion", "rootDirectory"],
  searchFields: [],
  label: (f) => `project ${f.name ?? ""} settings`.replace("  ", " "),
  note: "Takes effect on the next deployment.",
};

const PROJECT_FIELDS = ["name", ...VERCEL_PROJECT.writable];

export function vercelAdapters(c: VercelConfig): RecordAdapter[] {
  const f = c.fetch ?? fetch;
  const qs = c.teamId ? `?teamId=${encodeURIComponent(c.teamId)}` : "";
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await f(`${API}${path}${qs}`, {
      method,
      headers: { authorization: `Bearer ${c.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`Vercel ${method} ${path.split("?")[0]}: ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  };
  const p = encodeURIComponent(c.projectId);

  type Env = { id: string; key: string; value?: string; target?: string[]; type: string; comment?: string };
  const envFields = (e: Env) =>
    e.type === "plain"
      ? { key: e.key, value: e.value ?? "", target: [...(e.target ?? [])].sort(), comment: e.comment ?? "", type: e.type }
      : { key: e.key, target: [...(e.target ?? [])].sort(), type: e.type };
  const allEnvs = async (): Promise<Env[]> => ((await call("GET", `/v10/projects/${p}/env`)) ?? { envs: [] }).envs;
  const readEnv = async (id: string) => {
    const e = (await allEnvs()).find((x) => x.id === id);
    return e ? { label: VERCEL_ENV.label(envFields(e)), fields: envFields(e) } : null;
  };
  const plainOnly = async (id: string) => {
    const r = await readEnv(id);
    if (!r) throw new Error(`environment variable ${id} not found`);
    if (r.fields.type !== "plain") throw new Error(`${r.fields.key} is ${r.fields.type}: Rewind does not change encrypted or sensitive variables (their values would be journalled)`);
  };
  const keyTag = (key: string) => `rewind:${key.slice(-12)}`;

  const env: RecordAdapter = {
    system: "vercel",
    kind: "env",
    noun: VERCEL_ENV.noun,
    source: "live",
    about: VERCEL_ENV.about,
    writable: VERCEL_ENV.writable,
    createdFields: VERCEL_ENV.createdFields,
    norm: VERCEL_ENV.norm,
    note: VERCEL_ENV.note,
    async list(query, limit) {
      const q = query?.trim().toLowerCase();
      return (await allEnvs())
        .map((e) => ({ id: e.id, label: VERCEL_ENV.label(envFields(e)), fields: envFields(e) as Record<string, unknown> }))
        .filter((r) => !q || JSON.stringify(r.fields).toLowerCase().includes(q))
        .slice(0, limit);
    },
    read: readEnv,
    async write(id, patch) {
      await plainOnly(id);
      await call("PATCH", `/v9/projects/${p}/env/${encodeURIComponent(id)}`, { ...patch, type: "plain" });
    },
    async create(input, key) {
      const comment = [typeof input.comment === "string" ? input.comment : "", keyTag(key)].filter(Boolean).join(" ");
      const r = await call("POST", `/v10/projects/${p}/env`, { key: input.key, value: String(input.value ?? ""), target: input.target ?? ["production", "preview", "development"], type: "plain", comment });
      const created = Array.isArray(r.created) ? r.created[0] : r.created;
      if (!created?.id) throw new Error(`Vercel did not create ${String(input.key)}: ${JSON.stringify(r.failed ?? r).slice(0, 300)}`);
      return created.id;
    },
    async findCreated(key) {
      return (await allEnvs()).find((e) => (e.comment ?? "").includes(keyTag(key)))?.id ?? null;
    },
    async remove(id) {
      await plainOnly(id);
      await call("DELETE", `/v9/projects/${p}/env/${encodeURIComponent(id)}`);
    },
  };

  const readProject = async (id: string) => {
    if (id !== c.projectId) return null;
    const r = await call("GET", `/v9/projects/${p}`);
    if (!r) return null;
    const fields: Record<string, unknown> = {};
    for (const k of PROJECT_FIELDS) fields[k] = r[k] ?? null;
    return { label: VERCEL_PROJECT.label(fields), fields };
  };
  const project: RecordAdapter = {
    system: "vercel",
    kind: "project",
    noun: VERCEL_PROJECT.noun,
    source: "live",
    about: VERCEL_PROJECT.about,
    writable: VERCEL_PROJECT.writable,
    note: VERCEL_PROJECT.note,
    async list() {
      const r = await readProject(c.projectId);
      return r ? [{ id: c.projectId, ...r }] : [];
    },
    read: readProject,
    async write(id, patch) {
      if (id !== c.projectId) throw new Error("Rewind is set up for one Vercel project only");
      await call("PATCH", `/v9/projects/${p}`, patch);
    },
  };
  return [env, project];
}
