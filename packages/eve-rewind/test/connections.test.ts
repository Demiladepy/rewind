/**
 * Undo for eve OpenAPI connections (connections.ts), against a real HTTP server on localhost that
 * publishes an OpenAPI spec. The test plays eve's part: it asks Rewind's policy, makes the HTTP
 * call the connection tool would make, then hands the result to the hook's handler.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { afterConnectionCall, connectionFor, registerOpenAPI, type OpenAPIUndoConfig } from "../extension/lib/connections.ts";
import { closeAll } from "../extension/lib/db.ts";
import type { RecordAdapter } from "../extension/lib/records.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import type { Deps } from "../extension/lib/types.ts";
import { rewindPolicy } from "../src/policy.ts";
import { DB_URL, callRef, freshDeps } from "./helpers.ts";

// ── A small CRM with an OpenAPI spec ────────────────────────────────────────────────────────────

type Contact = { id: number; name: string; stage: string; tags: string[]; owner: { login: string } | null; updated_at: string };
const contacts = new Map<number, Contact>();
let nextId = 1;
const requests: string[] = [];
const now = () => new Date().toISOString();

const server: Server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== "Bearer crm-token") return send(401, { error: "unauthorized" });
    const body = raw ? JSON.parse(raw) : undefined;
    const m = req.url!.match(/^\/contacts(?:\/(\d+))?(\/archive)?$/);
    if (!m) return send(404, {});
    const id = m[1] ? Number(m[1]) : null;
    const c = id ? contacts.get(id) : undefined;
    if (id && !c) return send(404, { error: "not found" });
    if (m[2]) return c ? (contacts.delete(id!), send(200, { archived: true })) : send(404, {});
    if (!id && req.method === "POST") {
      const made: Contact = { id: nextId++, name: body.name, stage: body.stage ?? "lead", tags: body.tags ?? [], owner: null, updated_at: now() };
      contacts.set(made.id, made);
      return send(201, made);
    }
    if (c && req.method === "GET") return send(200, c);
    if (c && req.method === "PATCH" && body.stage === "bogus") return send(422, { error: "unknown stage" });
    if (c && req.method === "PATCH") {
      const { owner, ...rest } = body;
      Object.assign(c, rest, owner !== undefined ? { owner: owner ? { login: owner } : null } : {}, { updated_at: now() });
      return send(200, c);
    }
    if (c && req.method === "DELETE") return contacts.delete(id!), send(204, null);
    send(405, {});
  });
  function send(status: number, b: unknown) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(b === null ? "" : JSON.stringify(b));
  }
});

const spec = (base: string) => ({
  openapi: "3.0.3",
  info: { title: "CRM", version: "1" },
  servers: [{ url: base }],
  paths: {
    "/contacts": { post: { operationId: "contacts.create", requestBody: {}, responses: { "201": { description: "" } } } },
    "/contacts/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      get: { operationId: "contacts.get", responses: { "200": { description: "" } } },
      patch: { operationId: "contacts.update", responses: { "200": { description: "" } } },
      delete: { operationId: "contacts.delete", responses: { "204": { description: "" } } },
    },
    "/contacts/{id}/archive": { post: { operationId: "contacts.archive", responses: { "200": { description: "" } } } },
  },
});

let cfg: OpenAPIUndoConfig;
let d: Deps;
let base = "";

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cfg = { name: "crm", spec: spec(base), headers: { authorization: "Bearer crm-token" } };
  const fresh = await freshDeps();
  const records = new Map<string, RecordAdapter>();
  await registerOpenAPI(records, [cfg]);
  d = { ...fresh, records, openapi: [cfg] };
});
after(async () => {
  server.close();
  await closeAll();
});

/** What eve does for one connection tool call, with Rewind's policy and hook around it. */
async function run(tool: string, input: Record<string, unknown>, opts: { approve?: boolean } = {}) {
  const ref = callRef("turn-c", "session-c");
  const policy = rewindPolicy({ databaseUrl: DB_URL, openapi: [cfg], maxWritesPerTurnWithoutApproval: 50 });
  const decision = await policy({ toolName: tool, toolInput: input, callId: ref.callId, session: { id: ref.sessionId, turn: { id: ref.turnId } } });
  let output: { status: number; body: unknown } | null = null;
  if (decision === undefined || opts.approve) {
    const { plan, ix } = (await connectionFor([cfg], tool))!;
    const { body, ...params } = input;
    const path = plan.op.path.replace(/\{(\w+)\}/g, (_, k) => String(params[k]));
    const r = await fetch(`${ix.base}${path}`, {
      method: plan.op.method.toUpperCase(),
      headers: { authorization: "Bearer crm-token", "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const t = await r.text();
    output = { status: r.status, body: t ? JSON.parse(t) : null };
  }
  const hit = (await connectionFor([cfg], tool))!;
  if (hit.plan.kind === "update" || hit.plan.kind === "create") await afterConnectionCall(d.db, hit.ix, hit.plan, ref.sessionId, ref.callId, output);
  const entry = (await d.db.query("select id, status, summary, target_id from rewind_journal where call_id = $1", [ref.callId])).rows[0] as
    | { id: string; status: string; summary: string; target_id: string }
    | undefined;
  return { decision, output, entry };
}

const seed = (c: Omit<Contact, "id" | "updated_at">) => {
  const made = { ...c, id: nextId++, updated_at: now() };
  contacts.set(made.id, made);
  return made.id;
};

test("connections: eve's operation names, and what Rewind can do with each", async () => {
  const kinds = await Promise.all(
    ["crm__contacts_get", "crm__contacts_update", "crm__contacts_create", "crm__contacts_delete", "crm__contacts_archive"].map(async (t) => (await connectionFor([cfg], t))?.plan.kind),
  );
  assert.deepEqual(kinds, ["read", "update", "create", "other", "other"]);
});

test("connections: a PATCH is journalled before it runs, verified after, and undone field by field", async () => {
  const id = seed({ name: "Ada Obi", stage: "lead", tags: ["b2b", "lagos"], owner: { login: "tolu" } });
  const read = await run("crm__contacts_get", { id });
  assert.equal(read.decision, undefined);
  assert.equal(read.entry, undefined, "a read journals nothing");

  const w = await run("crm__contacts_update", { id, body: { stage: "customer", tags: ["lagos", "b2b", "vip"], owner: "kemi" } });
  assert.equal(w.decision, undefined, "a reversible write runs without a person");
  assert.equal(w.entry?.status, "verified", w.entry?.summary);
  assert.match(w.entry!.summary, /stage: lead → customer/);
  assert.equal(contacts.get(id)!.stage, "customer");

  const u = await undoEntry(d, callRef("turn-u", "session-c"), w.entry!.id);
  assert.equal(u.result, "rewound", u.detail);
  const back = contacts.get(id)!;
  assert.deepEqual([back.stage, back.tags.slice().sort(), back.owner?.login], ["lead", ["b2b", "lagos"], "tolu"]);
});

test("connections: undo keeps a person's later edit instead of overwriting it", async () => {
  const id = seed({ name: "Bayo", stage: "lead", tags: [], owner: null });
  const w = await run("crm__contacts_update", { id, body: { stage: "qualified" } });
  assert.equal(w.entry?.status, "verified");
  contacts.get(id)!.stage = "lost"; // a teammate, in the CRM's own UI
  const u = await undoEntry(d, callRef("turn-u2", "session-c"), w.entry!.id);
  assert.equal(u.result, "conflict");
  assert.equal(contacts.get(id)!.stage, "lost");
});

test("connections: a POST is compensable; undo deletes what it created", async () => {
  const before = contacts.size;
  const c = await run("crm__contacts_create", { body: { name: "Chidi", stage: "lead" } });
  assert.equal(c.decision, undefined);
  assert.equal(c.entry?.status, "verified", c.entry?.summary);
  assert.match(c.entry!.target_id, /^\/contacts\/\d+$/);
  assert.equal(contacts.size, before + 1);
  const u = await undoEntry(d, callRef("turn-u3", "session-c"), c.entry!.id);
  assert.equal(u.result, "rewound", u.detail);
  assert.equal(contacts.size, before);
});

test("connections: writes Rewind cannot undo ask a person; a write the API rejects is recorded as not applied", async () => {
  const id = seed({ name: "Dayo", stage: "lead", tags: [], owner: null });
  const del = await run("crm__contacts_delete", { id });
  assert.equal(del.decision, "user-approval", "a delete with no way back needs a person");
  assert.ok(contacts.has(id), "nothing ran while waiting");
  const arch = await run("crm__contacts_archive", { id });
  assert.equal(arch.decision, "user-approval");

  const missing = await run("crm__contacts_update", { id: 999999, body: { stage: "x" } });
  assert.equal(missing.decision, "user-approval", "the resource cannot be read first, so a person decides");

  // A PATCH the API rejects: journalled before, then marked not applied from the response.
  const bad = await run("crm__contacts_update", { id, body: { stage: "bogus" } });
  assert.equal(bad.output?.status, 422);
  assert.equal(bad.entry?.status, "not_applied");
  assert.equal(contacts.get(id)!.stage, "lead");
});

test("connections: a write that changes nothing is not journalled", async () => {
  const id = seed({ name: "Efe", stage: "lead", tags: [], owner: null });
  const w = await run("crm__contacts_update", { id, body: { stage: "lead" } });
  assert.equal(w.decision, undefined);
  assert.equal(w.entry, undefined);
});

test("connections: undoing a creation after the agent's own edit was undone is not a conflict; a person's edit is", async () => {
  const c = await run("crm__contacts_create", { body: { name: "Funmi", stage: "lead" } });
  const id = Number(c.entry!.target_id.split("/").pop());
  const w = await run("crm__contacts_update", { id, body: { stage: "qualified", name: "Funmi A." } });
  assert.equal((await undoEntry(d, callRef("turn-u4", "session-c"), w.entry!.id)).result, "rewound");
  assert.equal((await undoEntry(d, callRef("turn-u5", "session-c"), c.entry!.id)).result, "rewound", "only Rewind touched it since");
  assert.ok(!contacts.has(id));

  const c2 = await run("crm__contacts_create", { body: { name: "Gbenga", stage: "lead" } });
  const id2 = Number(c2.entry!.target_id.split("/").pop());
  contacts.get(id2)!.stage = "customer"; // a person works on it
  assert.equal((await undoEntry(d, callRef("turn-u6", "session-c"), c2.entry!.id)).result, "conflict");
  assert.ok(contacts.has(id2));
});
