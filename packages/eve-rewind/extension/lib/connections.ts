/**
 * Undo for eve's OpenAPI connections: any REST API an agent reaches through
 * `defineOpenAPIConnection` gets Rewind's guarantees, with no adapter written for it.
 *
 * Rewind reads the spec the connection uses and pairs each write with the read of the same
 * resource:
 *
 *   PATCH/PUT /items/{id}   with   GET /items/{id}        → reversible (field by field)
 *   POST /items             with   GET /items/{x}, and DELETE /items/{x} or a configured
 *                                  "remove" patch (e.g. close an issue)  → compensable
 *   GET/HEAD                                             → read
 *   anything else (DELETE, actions, POSTs with no item)   → irreversible: a person approves
 *
 * eve runs the HTTP call itself. Rewind's agent-level approval policy runs just before it (it sees
 * the tool name and input): for a write it reads the resource and journals an `intent` with the
 * before-state. Rewind's `call.settled` hook then reads the resource again and records `verified`
 * or `drifted`. Undo, conflict checks, crash recovery and the timeline are the record engine's
 * (records.ts): each write operation is a RecordAdapter whose `write` replays the same operation
 * with the before-values.
 *
 * Values are compared after a light normalisation, so that what a GET returns matches what a
 * PATCH takes: an object becomes its `login`, `name`, `number` or `id` (GitHub labels and
 * assignees), and a list of plain values is compared as a set.
 *
 * Pure: plain fetch and SQL, no eve imports, so the policy can use it.
 */
import { insertEntry, updateEntry } from "./journal.ts";
import { adapterKey, describeRecordChange, pickFields, sameRecordValue, type RecordAdapter } from "./records.ts";
import type { CallRef, Db, JournalEntry } from "./types.ts";

export interface OpenAPIUndoConfig {
  /** The connection's name: its file name under agent/connections/ (tools are `<name>__<op>`). */
  name: string;
  /** The same spec the connection uses: a URL, or the OpenAPI object. */
  spec: string | Record<string, unknown>;
  /** As the connection's `baseUrl`. Default: the spec's first server. */
  baseUrl?: string;
  /** Headers for Rewind's own reads and restores, e.g. the same Authorization the connection sends. */
  headers?: Record<string, string>;
  /**
   * Undo of a creation when the API has no DELETE for the item: a patch sent to the item with
   * its PATCH operation, keyed by the create operation's name, e.g.
   * `{ "issues_create": { state: "closed", state_reason: "not_planned" } }`.
   */
  removeCreated?: Record<string, Record<string, unknown>>;
  /**
   * The connection's `toolCall.providedArguments` that are plain values (e.g. a fixed owner and
   * repo). eve adds them to each request but the policy sees only the model's input, so Rewind
   * needs them to find the resource.
   */
  params?: Record<string, string | number>;
  fetch?: typeof fetch;
}

type Method = "get" | "put" | "patch" | "post" | "delete" | "head";

interface Op {
  /** eve's operation name: the sanitised operationId, or `<method>_<path>`. */
  name: string;
  tool: string;
  method: Method;
  path: string;
}

export type ConnectionPlan =
  | { kind: "read"; op: Op }
  | { kind: "update"; op: Op }
  | { kind: "create"; op: Op; item: string }
  | { kind: "other"; op: Op; reason: string };

export interface OpenAPIIndex {
  config: OpenAPIUndoConfig;
  base: string;
  ops: Map<string, Op>;
  byPath: Map<string, Partial<Record<Method, Op>>>;
}

// ── eve's naming (runtime/connections/openapi-operations) ───────────────────────────────────────

const sanitize = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^[_-]+|[_-]+$/g, "").slice(0, 64);

function operationName(op: { operationId?: unknown }, method: string, path: string): string {
  if (typeof op.operationId === "string" && op.operationId.length > 0) {
    const s = sanitize(op.operationId);
    if (s.length > 0) return s;
  }
  return sanitize(`${method}_${path.replace(/[{}]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`);
}

// ── Spec ────────────────────────────────────────────────────────────────────────────────────────

const indexes = new Map<string, Promise<OpenAPIIndex>>();

/** Build (once per connection) the operation index from the spec. */
export function openapiIndex(config: OpenAPIUndoConfig): Promise<OpenAPIIndex> {
  let p = indexes.get(config.name);
  if (!p) {
    p = build(config);
    indexes.set(config.name, p);
    p.catch(() => indexes.delete(config.name));
  }
  return p;
}

async function build(config: OpenAPIUndoConfig): Promise<OpenAPIIndex> {
  const spec: any =
    typeof config.spec === "string" ? await (config.fetch ?? fetch)(config.spec).then((r) => {
      if (!r.ok) throw new Error(`OpenAPI spec ${config.spec}: HTTP ${r.status}`);
      return r.json();
    }) : config.spec;
  const server = spec.servers?.[0]?.url ?? (spec.host ? `${spec.schemes?.[0] ?? "https"}://${spec.host}${spec.basePath ?? ""}` : undefined);
  const base = (config.baseUrl ?? server ?? "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error(`OpenAPI connection ${config.name}: no absolute base URL (set baseUrl)`);
  const ops = new Map<string, Op>();
  const byPath = new Map<string, Partial<Record<Method, Op>>>();
  const used = new Set<string>();
  for (const [path, item] of Object.entries<any>(spec.paths ?? {})) {
    for (const method of ["get", "put", "post", "delete", "patch", "head"] as Method[]) {
      const def = item?.[method];
      if (!def) continue;
      let name = operationName(def, method, path);
      for (let n = 2; used.has(name); n++) name = `${operationName(def, method, path)}_${n}`;
      used.add(name);
      const op: Op = { name, tool: `${config.name}__${name}`, method, path };
      ops.set(op.tool, op);
      byPath.set(path, { ...byPath.get(path), [method]: op });
    }
  }
  return { config, base, ops, byPath };
}

/** What Rewind can do with one operation. */
export function planOperation(ix: OpenAPIIndex, tool: string): ConnectionPlan | null {
  const op = ix.ops.get(tool);
  if (!op) return null;
  if (op.method === "get" || op.method === "head") return { kind: "read", op };
  const same = ix.byPath.get(op.path) ?? {};
  if ((op.method === "patch" || op.method === "put") && same.get) return { kind: "update", op };
  if (op.method === "post") {
    for (const [path, ops] of ix.byPath) {
      if (!path.startsWith(`${op.path}/{`) || path.slice(op.path.length + 1).includes("/") || !ops.get) continue;
      if (ops.delete || (ix.config.removeCreated?.[op.name] && ops.patch)) return { kind: "create", op, item: path };
    }
    return { kind: "other", op, reason: "Rewind found no way to remove what this call creates" };
  }
  return { kind: "other", op, reason: op.method === "delete" ? "a deletion cannot be restored through this API" : "no read of the same resource" };
}

/** Which configured connection a tool belongs to. */
export async function connectionFor(configs: readonly OpenAPIUndoConfig[] | undefined, tool: string): Promise<{ ix: OpenAPIIndex; plan: ConnectionPlan } | null> {
  for (const c of configs ?? []) {
    if (!tool.startsWith(`${c.name}__`)) continue;
    const ix = await openapiIndex(c);
    const plan = planOperation(ix, tool);
    if (plan) return { ix, plan };
  }
  return null;
}

// ── HTTP ────────────────────────────────────────────────────────────────────────────────────────

function fillPath(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{([^}]+)\}/g, (_, k: string) => {
    const v = values[k];
    if (v === undefined || v === null || v === "") throw new Error(`missing path parameter ${k}`);
    const s = String(v);
    if (s === "." || s === "..") throw new Error(`invalid path parameter ${k}`);
    return encodeURIComponent(s);
  });
}

async function http(ix: OpenAPIIndex, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await (ix.config.fetch ?? fetch)(`${ix.base}${path}`, {
    method: method.toUpperCase(),
    headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...ix.config.headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: res.status, body: parsed };
}

const ok = (s: number) => s >= 200 && s < 300;

// ── Values ──────────────────────────────────────────────────────────────────────────────────────

function one(v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const k of ["login", "name", "number", "id"]) if (o[k] !== undefined && o[k] !== null) return o[k];
  }
  return v;
}

export function normValue(v: unknown): unknown {
  if (Array.isArray(v)) {
    const xs = v.map(one);
    return xs.every((x) => x === null || typeof x !== "object") ? [...xs].sort((a, b) => String(a).localeCompare(String(b))) : xs;
  }
  return one(v);
}

function labelOf(cfg: OpenAPIUndoConfig, path: string, body: any): string {
  const t = body && typeof body === "object" ? body.title ?? body.name ?? body.key : undefined;
  return typeof t === "string" && t ? `${cfg.name} "${t}"` : `${cfg.name} ${path}`;
}

// ── Adapters (for undo, conflicts and recovery) ─────────────────────────────────────────────────

/** One RecordAdapter per write operation Rewind can undo. Record ids are resource paths. */
export async function openapiAdapters(config: OpenAPIUndoConfig): Promise<RecordAdapter[]> {
  const ix = await openapiIndex(config);
  const out: RecordAdapter[] = [];
  const read = async (id: string) => {
    const r = await http(ix, "get", id);
    if (r.status === 404 || r.status === 410) return null;
    if (!ok(r.status)) throw new Error(`${config.name} GET ${id}: HTTP ${r.status}`);
    const fields = r.body && typeof r.body === "object" && !Array.isArray(r.body) ? (r.body as Record<string, unknown>) : { value: r.body };
    return { label: labelOf(config, id, fields), fields };
  };
  for (const op of ix.ops.values()) {
    const plan = planOperation(ix, op.tool);
    if (!plan || (plan.kind !== "update" && plan.kind !== "create")) continue;
    const base = {
      system: config.name,
      kind: op.name,
      noun: `${config.name} resource`,
      source: "live" as const,
      about: `Changed through the ${config.name} connection (${op.method.toUpperCase()} ${op.path}).`,
      writable: [] as string[],
      norm: (_f: string, v: unknown) => normValue(v),
      list: async () => [],
      read,
      note: undefined,
    };
    if (plan.kind === "update") {
      out.push({
        ...base,
        async write(id, patch) {
          const r = await http(ix, op.method, id, patch);
          if (!ok(r.status)) throw new Error(`${config.name} ${op.method.toUpperCase()} ${id}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
        },
      });
    } else {
      const itemOps = ix.byPath.get(plan.item)!;
      const removePatch = config.removeCreated?.[op.name];
      out.push({
        ...base,
        about: `Created through the ${config.name} connection (POST ${op.path}).`,
        deletePatch: itemOps.delete ? undefined : removePatch,
        createdFieldsFromEntry: true,
        async write() {
          throw new Error("not used");
        },
        async remove(id) {
          const r = itemOps.delete ? await http(ix, "delete", id) : await http(ix, "patch", id, removePatch);
          if (!ok(r.status) && r.status !== 404) throw new Error(`${config.name} removing ${id}: HTTP ${r.status}`);
        },
      });
    }
  }
  return out;
}

export async function registerOpenAPI(records: Map<string, RecordAdapter>, configs: readonly OpenAPIUndoConfig[] | undefined) {
  for (const c of configs ?? []) for (const a of await openapiAdapters(c)) records.set(adapterKey(a.system, a.kind), a);
}

// ── Before and after the call ───────────────────────────────────────────────────────────────────

const withKind = (kind: string, v: Record<string, unknown>) => ({ ...v, $kind: kind });
const key = (c: CallRef) => `${c.sessionId}:${c.turnId}:${c.callId}`;

/**
 * Just before eve runs a connection write: read the resource and journal an `intent`. Returns
 * null when there is nothing to journal (a read, or a write that changes nothing). Throws when
 * the resource cannot be read: the policy then asks a person instead of letting an unjournalled
 * write through.
 */
export async function beforeConnectionCall(
  db: Db,
  owner: string,
  ix: OpenAPIIndex,
  plan: ConnectionPlan,
  call: CallRef,
  given: Record<string, unknown>,
): Promise<JournalEntry | null> {
  const input = { ...given, ...ix.config.params };
  const body = input.body;
  if (plan.kind === "update") {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("the request has no JSON object body");
    const fields = Object.keys(body);
    if (fields.length === 0) return null;
    const path = fillPath(plan.op.path, input);
    const r = await http(ix, "get", path);
    if (!ok(r.status)) throw new Error(`reading ${path} first: HTTP ${r.status}`);
    const a = { norm: (_f: string, v: unknown) => normValue(v) } as RecordAdapter;
    const before = pickFields(a, r.body ?? {}, fields);
    const intended = pickFields(a, body as Record<string, unknown>, fields);
    if (fields.every((f) => sameRecordValue(a, f, before[f], intended[f]))) return null;
    const label = labelOf(ix.config, path, r.body);
    const { entry, existed } = await insertEntry(db, {
      call,
      idempotencyKey: key(call),
      tool: plan.op.tool,
      class: "reversible",
      targetSystem: ix.config.name,
      targetKind: "record",
      targetId: path,
      targetLabel: label,
      fields,
      before: withKind(plan.op.name, before),
      intendedAfter: withKind(plan.op.name, intended),
      status: "intent",
      owner,
      summary: describeRecordChange(a, label, fields, before, intended),
    });
    // eve asks the policy again after a person approves: keep the freshest before-state.
    if (existed && entry.status === "intent") {
      await db.query("update rewind_journal set before = $2, updated_at = now() where id = $1", [entry.id, JSON.stringify(withKind(plan.op.name, before))]);
    }
    return entry;
  }
  if (plan.kind === "create") {
    const given = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const label = labelOf(ix.config, plan.op.path, given);
    const { entry } = await insertEntry(db, {
      call,
      idempotencyKey: key(call),
      tool: plan.op.tool,
      class: "compensable",
      targetSystem: ix.config.name,
      targetKind: "record_created",
      targetId: `pending:${key(call)}`,
      targetLabel: label,
      intendedAfter: withKind(plan.op.name, { ...given, $params: Object.fromEntries(Object.entries(input).filter(([k]) => k !== "body")) }),
      status: "intent",
      owner,
      summary: `${label} created (POST ${plan.op.path})`,
    });
    return entry;
  }
  return null;
}

/** The created item's path, from the call's path parameters and the response body. */
function createdPath(item: string, params: Record<string, unknown>, response: any): string {
  const values: Record<string, unknown> = { ...params };
  const last = item.match(/\{([^}]+)\}$/)?.[1];
  if (last) {
    const tries = [last, last.replace(/^.*_/, ""), "number", "id"];
    const v = tries.map((t) => response?.[t]).find((x) => x !== undefined && x !== null);
    if (v !== undefined) values[last] = v;
  }
  return fillPath(item, values);
}

/**
 * After eve settles a connection call: find its journal entry and record what happened, from the
 * response and a fresh read of the resource. Returns false when the call has no entry.
 */
export async function afterConnectionCall(
  db: Db,
  ix: OpenAPIIndex,
  plan: ConnectionPlan,
  sessionId: string,
  callId: string,
  output: unknown,
): Promise<boolean> {
  const res = await db.query<{ id: string; status: string; target_kind: string; fields: string[]; intended_after: any }>(
    "select id, status, target_kind, fields, intended_after from rewind_journal where session_id = $1 and call_id = $2 and rewind_of is null order by seq desc limit 1",
    [sessionId, callId],
  );
  const e = res.rows[0];
  if (!e) return false;
  if (!["intent", "not_applied", "unknown"].includes(e.status)) return true;
  const o = output as { status?: number; body?: unknown } | null;
  const status = typeof o?.status === "number" ? o.status : null;
  if (status === null || !ok(status)) {
    await updateEntry(db, e.id, { status: "not_applied", note: status === null ? "The call did not run (refused or failed before a response)." : `The API answered HTTP ${status}; nothing changed.` });
    return true;
  }
  const a = { norm: (_f: string, v: unknown) => normValue(v) } as RecordAdapter;
  if (plan.kind === "update") {
    const path = (await db.query<{ target_id: string }>("select target_id from rewind_journal where id = $1", [e.id])).rows[0]!.target_id;
    const r = await http(ix, "get", path);
    const actual = ok(r.status) ? pickFields(a, r.body ?? {}, e.fields) : null;
    const intended = e.intended_after ?? {};
    const landed = actual !== null && e.fields.every((f) => sameRecordValue(a, f, actual[f], intended[f]));
    await updateEntry(db, e.id, {
      status: landed ? "verified" : "drifted",
      actualAfter: actual ? withKind(plan.op.name, actual) : null,
      note: landed ? null : `Drift: ${ix.config.name} holds a different value than the call sent. Undo restores the before-state from what it actually holds.`,
    });
    return true;
  }
  if (plan.kind === "create") {
    const params = (e.intended_after?.$params ?? {}) as Record<string, unknown>;
    let path: string;
    try {
      path = createdPath(plan.item, params, o?.body);
    } catch (err) {
      await updateEntry(db, e.id, { status: "unknown", note: `Created, but Rewind could not tell what: ${(err as Error).message}` });
      return true;
    }
    await db.query("update rewind_journal set target_id = $2 where id = $1", [e.id, path]);
    const r = await http(ix, "get", path);
    const body = (ok(r.status) ? r.body : o?.body) as Record<string, unknown> | null;
    // What the agent set, as the API holds it now: undo removes the item only while these are
    // unchanged (a person editing them means someone works on it).
    const set = Object.keys(e.intended_after ?? {}).filter((k) => !k.startsWith("$"));
    await updateEntry(db, e.id, {
      status: ok(r.status) ? "verified" : "unknown",
      actualAfter: withKind(plan.op.name, { id: path, ...pickFields(a, body ?? {}, set) }),
      note: `Compensable: undo removes it (${ix.byPath.get(plan.item)?.delete ? "DELETE" : "the configured remove patch"}).`,
    });
    return true;
  }
  return true;
}
