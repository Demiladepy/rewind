/**
 * Undo for eve's MCP connections: tools of a remote MCP server the agent reaches through
 * `defineMcpClientConnection`.
 *
 * An MCP tool is a name and a JSON input; nothing in the protocol says which tool reads back
 * what another one wrote. So each undoable write gets a short recipe: the tool that reads the same
 * thing, and the arguments that identify it. For GitHub's MCP server:
 *
 *   issue_write { method: "update" }  read with issue_read { method: "get" },  key owner, repo, issue_number
 *
 * With that, the write is journalled as the record engine's other writes are: the policy reads
 * the resource and journals an `intent` just before eve calls the tool; the `call.settled` hook
 * reads it again and records `verified` or `drifted`; undo replays the same tool with the
 * before-values, after the usual conflict check. A recipe of kind "create" is undone with its
 * `remove` call (e.g. close the issue as not planned).
 *
 * Tools without a recipe: a tool the server marks `readOnlyHint` runs as a read (trust the hint as
 * far as you trust the server); every other tool asks a person, as before.
 */
import { normValue } from "./connections.ts";
import { insertEntry, updateEntry } from "./journal.ts";
import { McpHttpClient } from "./mcp-client.ts";
import { adapterKey, describeRecordChange, pickFields, sameRecordValue, type RecordAdapter } from "./records.ts";
import type { CallRef, Db, JournalEntry } from "./types.ts";

export interface McpUndoRecipe {
  /** "update" (reversible, field by field) or "create" (compensable: undone with `remove`). */
  kind: "update" | "create";
  /** Only calls whose input has these values, e.g. `{ method: "update" }`. Sent again on undo. */
  when?: Record<string, unknown>;
  /** The tool that reads the same resource, with fixed arguments, e.g. issue_read `{ method: "get" }`. */
  read: { tool: string; args?: Record<string, unknown> };
  /** Input arguments that identify the resource (passed to the read too). */
  key: string[];
  /** Input arguments that are not fields of the resource. */
  ignore?: string[];
  /** create: where the new resource's last key argument is in the tool's result, e.g. `{ field: "url", pattern: "/issues/(\\d+)$" }`. */
  created?: { field: string; pattern?: string; as?: "number" | "string" };
  /** create: the call that removes what was created, e.g. issue_write `{ method: "update", state: "closed", state_reason: "not_planned" }`. */
  remove?: { tool: string; args?: Record<string, unknown> };
}

export interface McpUndoConfig {
  /** The connection's name (agent/connections/<name>.ts); tools are `<name>__<tool>`. */
  name: string;
  /** The same server URL and headers the connection uses, for Rewind's own reads and restores. */
  url: string;
  headers?: Record<string, string>;
  /** The connection's `toolCall.providedArguments` that are plain values (the policy sees only the model's input). */
  params?: Record<string, string | number>;
  /** Recipes, by the server's tool name. */
  tools: Record<string, McpUndoRecipe[]>;
  fetch?: typeof fetch;
}

export type McpPlan =
  | { kind: "read" }
  | { kind: "update" | "create"; tool: string; recipe: McpUndoRecipe; index: number }
  | { kind: "other"; reason: string };

const clients = new Map<string, McpHttpClient>();
export function mcpClient(c: McpUndoConfig): McpHttpClient {
  let x = clients.get(c.name);
  if (!x) {
    x = new McpHttpClient({ url: c.url, headers: c.headers, fetch: c.fetch });
    clients.set(c.name, x);
  }
  return x;
}

const matches = (when: Record<string, unknown> | undefined, input: Record<string, unknown>) =>
  !when || Object.entries(when).every(([k, v]) => input[k] === v);

/** What Rewind can do with one call to an MCP connection tool. */
export function planMcpCall(configs: readonly McpUndoConfig[] | undefined, toolName: string, input: Record<string, unknown>, annotations?: { readOnlyHint?: boolean } | null): { config: McpUndoConfig; plan: McpPlan } | null {
  for (const c of configs ?? []) {
    if (!toolName.startsWith(`${c.name}__`)) continue;
    const tool = toolName.slice(c.name.length + 2);
    const all = c.tools[tool] ?? [];
    const merged = { ...input, ...c.params };
    const index = all.findIndex((r) => matches(r.when, merged));
    if (index >= 0) {
      const recipe = all[index]!;
      if (recipe.kind === "create" && !recipe.remove) return { config: c, plan: { kind: "other", reason: "the recipe has no way to remove what this creates" } };
      return { config: c, plan: { kind: recipe.kind, tool, recipe, index } };
    }
    if (annotations?.readOnlyHint === true) return { config: c, plan: { kind: "read" } };
    return { config: c, plan: { kind: "other", reason: "no undo recipe for this tool" } };
  }
  return null;
}

const keyOf = (recipe: McpUndoRecipe, input: Record<string, unknown>) => {
  const k: Record<string, unknown> = {};
  for (const name of recipe.key) {
    if (input[name] === undefined || input[name] === null || input[name] === "") throw new Error(`missing ${name}`);
    k[name] = input[name];
  }
  return k;
};
const idOf = (k: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(k).sort(([a], [b]) => a.localeCompare(b))));

async function readResource(c: McpUndoConfig, recipe: McpUndoRecipe, key: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const r = await mcpClient(c).callTool(recipe.read.tool, { ...recipe.read.args, ...key });
  if (r.isError) {
    if (/not found|404/i.test(r.text)) return null;
    throw new Error(`${c.name} ${recipe.read.tool}: ${r.text.slice(0, 200)}`);
  }
  return r.data && typeof r.data === "object" && !Array.isArray(r.data) ? (r.data as Record<string, unknown>) : { value: r.data };
}

const labelOf = (c: McpUndoConfig, key: Record<string, unknown>, data: any) => {
  const t = data && typeof data === "object" ? data.title ?? data.name : undefined;
  const last = Object.values(key).at(-1);
  return typeof t === "string" && t ? `${c.name} "${t}"` : `${c.name} ${last ?? JSON.stringify(key)}`;
};

const kindOf = (tool: string, index: number) => `${tool}#${index}`;

// ── Adapters ────────────────────────────────────────────────────────────────────────────────────

export function mcpAdapters(c: McpUndoConfig): RecordAdapter[] {
  const out: RecordAdapter[] = [];
  for (const [tool, recipes] of Object.entries(c.tools)) {
    recipes.forEach((recipe, index) => {
      const read = async (id: string) => {
        const key = JSON.parse(id) as Record<string, unknown>;
        const data = await readResource(c, recipe, key);
        return data ? { label: labelOf(c, key, data), fields: data } : null;
      };
      const base = {
        system: c.name,
        kind: kindOf(tool, index),
        noun: `${c.name} item`,
        source: "live" as const,
        about: `Changed through the ${c.name} MCP connection (${tool}).`,
        writable: [] as string[],
        norm: (_f: string, v: unknown) => normValue(v),
        list: async () => [],
        read,
      };
      if (recipe.kind === "update") {
        out.push({
          ...base,
          async write(id, patch) {
            const r = await mcpClient(c).callTool(tool, { ...recipe.when, ...JSON.parse(id), ...patch });
            if (r.isError) throw new Error(`${c.name} ${tool}: ${r.text.slice(0, 200)}`);
          },
        });
      } else {
        const removeArgs = recipe.remove?.args ?? {};
        const removed = Object.fromEntries(Object.entries(removeArgs).filter(([k]) => !(recipe.when && k in recipe.when) && k !== "method"));
        out.push({
          ...base,
          deletePatch: Object.keys(removed).length ? removed : undefined,
          createdFieldsFromEntry: true,
          async write() {
            throw new Error("not used");
          },
          ...(recipe.remove
            ? {
                async remove(id: string) {
                  const r = await mcpClient(c).callTool(recipe.remove!.tool, { ...removeArgs, ...JSON.parse(id) });
                  if (r.isError) throw new Error(`${c.name} ${recipe.remove!.tool}: ${r.text.slice(0, 200)}`);
                },
              }
            : {}),
        });
      }
    });
  }
  return out;
}

export function registerMcp(records: Map<string, RecordAdapter>, configs: readonly McpUndoConfig[] | undefined) {
  for (const c of configs ?? []) for (const a of mcpAdapters(c)) records.set(adapterKey(a.system, a.kind), a);
}

// ── Before and after the call ───────────────────────────────────────────────────────────────────

const withKind = (kind: string, v: Record<string, unknown>) => ({ ...v, $kind: kind });
const norm = { norm: (_f: string, v: unknown) => normValue(v) } as RecordAdapter;

export async function beforeMcpCall(db: Db, owner: string, c: McpUndoConfig, plan: McpPlan, call: CallRef, given: Record<string, unknown>): Promise<JournalEntry | null> {
  if (plan.kind !== "update" && plan.kind !== "create") return null;
  const input = { ...given, ...c.params };
  const ignore = new Set([...(plan.recipe.ignore ?? []), ...Object.keys(plan.recipe.when ?? {}), ...plan.recipe.key, ...Object.keys(c.params ?? {})]);
  const kind = kindOf(plan.tool, plan.index);
  const idem = `${call.sessionId}:${call.turnId}:${call.callId}`;
  if (plan.kind === "update") {
    const key = keyOf(plan.recipe, input);
    const fields = Object.keys(input).filter((k) => !ignore.has(k));
    if (fields.length === 0) return null;
    const live = await readResource(c, plan.recipe, key);
    if (!live) throw new Error(`${c.name}: nothing found for ${idOf(key)}`);
    const before = pickFields(norm, live, fields);
    const intended = pickFields(norm, input, fields);
    if (fields.every((f) => sameRecordValue(norm, f, before[f], intended[f]))) return null;
    const label = labelOf(c, key, live);
    const { entry, existed } = await insertEntry(db, {
      call,
      idempotencyKey: idem,
      tool: `${c.name}__${plan.tool}`,
      class: "reversible",
      targetSystem: c.name,
      targetKind: "record",
      targetId: idOf(key),
      targetLabel: label,
      fields,
      before: withKind(kind, before),
      intendedAfter: withKind(kind, intended),
      status: "intent",
      owner,
      summary: describeRecordChange(norm, label, fields, before, intended),
    });
    if (existed && entry.status === "intent") {
      await db.query("update rewind_journal set before = $2, updated_at = now() where id = $1", [entry.id, JSON.stringify(withKind(kind, before))]);
    }
    return entry;
  }
  // create: the key, minus its last argument (the new resource's id), is known now.
  const keyNow = Object.fromEntries(plan.recipe.key.slice(0, -1).map((k) => [k, input[k]]));
  const fields = Object.fromEntries(Object.entries(input).filter(([k]) => !ignore.has(k)));
  const label = labelOf(c, keyNow, fields);
  const { entry } = await insertEntry(db, {
    call,
    idempotencyKey: idem,
    tool: `${c.name}__${plan.tool}`,
    class: "compensable",
    targetSystem: c.name,
    targetKind: "record_created",
    targetId: `pending:${idem}`,
    targetLabel: label,
    intendedAfter: withKind(kind, { ...fields, $key: keyNow }),
    status: "intent",
    owner,
    summary: `${label} created (${plan.tool})`,
  });
  return entry;
}

/**
 * A tool result as eve hands it to hooks: structuredContent, JSON-parsed text, the text itself,
 * or the raw MCP result. Returns the object inside, if any.
 */
function unwrap(output: unknown): Record<string, unknown> | null {
  let v: unknown = output;
  for (let i = 0; i < 4; i++) {
    if (typeof v === "string") {
      try {
        v = JSON.parse(v);
        continue;
      } catch {
        return null;
      }
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    if (o.structuredContent && typeof o.structuredContent === "object") v = o.structuredContent;
    else if (Array.isArray(o.content)) v = (o.content as { type?: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    else if ("output" in o && Object.keys(o).length <= 3) v = o.output;
    else return o;
  }
  return null;
}

/** A field by dotted path, else the first field of that name at any depth (results get wrapped). */
function find(v: unknown, field: string): unknown {
  let at: unknown = v;
  for (const part of field.split(".")) at = at && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
  if (at !== undefined) return at;
  const name = field.split(".").at(-1)!;
  const queue: unknown[] = [v];
  while (queue.length) {
    const x = queue.shift();
    if (!x || typeof x !== "object") continue;
    if (!Array.isArray(x) && name in (x as object)) return (x as Record<string, unknown>)[name];
    queue.push(...Object.values(x as object));
  }
  return undefined;
}

export async function afterMcpCall(db: Db, c: McpUndoConfig, plan: McpPlan, sessionId: string, callId: string, output: unknown, failed: boolean): Promise<boolean> {
  if (plan.kind !== "update" && plan.kind !== "create") return false;
  const res = await db.query<{ id: string; status: string; target_id: string; fields: string[]; intended_after: any }>(
    "select id, status, target_id, fields, intended_after from rewind_journal where session_id = $1 and call_id = $2 and rewind_of is null order by seq desc limit 1",
    [sessionId, callId],
  );
  const e = res.rows[0];
  if (!e) return false;
  if (!["intent", "not_applied", "unknown"].includes(e.status)) return true;
  if (failed || output === null || output === undefined) {
    await updateEntry(db, e.id, { status: "not_applied", note: "The tool call did not complete; nothing changed." });
    return true;
  }
  const kind = kindOf(plan.tool, plan.index);
  if (plan.kind === "update") {
    const live = await readResource(c, plan.recipe, JSON.parse(e.target_id));
    const actual = live ? pickFields(norm, live, e.fields) : null;
    const intended = e.intended_after ?? {};
    const landed = actual !== null && e.fields.every((f) => sameRecordValue(norm, f, actual[f], intended[f]));
    await updateEntry(db, e.id, {
      status: landed ? "verified" : "drifted",
      actualAfter: actual ? withKind(kind, actual) : null,
      note: landed ? null : `Drift: ${c.name} holds a different value than the call sent. Undo restores the before-state from what it actually holds.`,
    });
    return true;
  }
  const spec = plan.recipe.created;
  const last = plan.recipe.key.at(-1)!;
  const result = unwrap(output);
  const raw = spec ? find(result, spec.field) : undefined;
  let value: unknown = raw;
  if (spec?.pattern && typeof raw === "string") value = raw.match(new RegExp(spec.pattern))?.[1];
  if (value !== undefined && spec?.as === "number") value = Number(value);
  if (value === undefined || value === null || Number.isNaN(value)) {
    await updateEntry(db, e.id, { status: "unknown", note: `Created, but Rewind could not find the new item's ${last} in the result (${JSON.stringify(output).slice(0, 160)}).` });
    return true;
  }
  const key = { ...(e.intended_after?.$key ?? {}), [last]: value };
  await db.query("update rewind_journal set target_id = $2 where id = $1", [e.id, idOf(key)]);
  const live = await readResource(c, plan.recipe, key);
  await updateEntry(db, e.id, {
    status: live ? "verified" : "unknown",
    actualAfter: withKind(kind, { id: idOf(key), ...pickFields(norm, live ?? {}, Object.keys(e.intended_after ?? {}).filter((k) => !k.startsWith("$"))) }),
    note: plan.recipe.remove ? `Compensable: undo calls ${plan.recipe.remove.tool} to remove it.` : "Created; Rewind has no way to remove it.",
  });
  return true;
}
