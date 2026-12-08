/**
 * Undo for eve MCP connections (mcp-connections.ts), against a real MCP server on localhost
 * (Streamable HTTP, with sessions). The test plays eve's part: it asks Rewind's policy, calls the
 * tool on the server as the connection would, then hands the result to the hook's handler.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { McpHttpClient } from "../extension/lib/mcp-client.ts";
import { afterMcpCall, planMcpCall, registerMcp, type McpUndoConfig } from "../extension/lib/mcp-connections.ts";
import type { RecordAdapter } from "../extension/lib/records.ts";
import type { Deps } from "../extension/lib/types.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { rewindPolicy } from "../src/policy.ts";
import { DB_URL, callRef, freshDeps } from "./helpers.ts";

// ── A task tracker as an MCP server ─────────────────────────────────────────────────────────────

type Task = { number: number; title: string; status: string; labels: { name: string }[]; updated_at: string };
const tasks = new Map<number, Task>();
let next = 1;
const sessions = new Set<string>();
const now = () => new Date().toISOString();

const TOOLS = [
  { name: "task_read", annotations: { readOnlyHint: true }, inputSchema: { type: "object" } },
  { name: "task_write", annotations: { readOnlyHint: false }, inputSchema: { type: "object" } },
  { name: "task_delete", annotations: { destructiveHint: true }, inputSchema: { type: "object" } },
];

function callTool(name: string, a: any): { isError?: boolean; text: string } {
  const t = a.number !== undefined ? tasks.get(a.number) : undefined;
  if (a.project !== "ops") return { isError: true, text: "unknown project" };
  if (name === "task_read") return t ? { text: JSON.stringify(t) } : { isError: true, text: "task not found" };
  if (name === "task_write" && a.method === "create") {
    const made: Task = { number: next++, title: a.title, status: a.status ?? "todo", labels: (a.labels ?? []).map((n: string) => ({ name: n })), updated_at: now() };
    tasks.set(made.number, made);
    // Wrapped, as GitHub's MCP server answers through eve: { issue: { url } }.
    return { text: JSON.stringify({ task: { url: `https://tracker.example/ops/tasks/${made.number}` } }) };
  }
  if (name === "task_write" && a.method === "update") {
    if (!t) return { isError: true, text: "task not found" };
    if (a.status === "bogus") return { isError: true, text: "invalid status" };
    if (a.title !== undefined) t.title = a.title;
    if (a.status !== undefined) t.status = a.status;
    if (a.labels !== undefined) t.labels = a.labels.map((n: string) => ({ name: n }));
    t.updated_at = now();
    return { text: JSON.stringify(t) };
  }
  if (name === "task_delete") return t ? (tasks.delete(a.number), { text: "deleted" }) : { isError: true, text: "task not found" };
  return { isError: true, text: "unknown tool" };
}

const server: Server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.headers.authorization !== "Bearer mcp-token") return reply(401, null);
    const msg = JSON.parse(raw);
    if (msg.method === "initialize") {
      const id = randomUUID();
      sessions.add(id);
      res.setHeader("mcp-session-id", id);
      return reply(200, { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tracker", version: "1" } } });
    }
    if (!sessions.has(String(req.headers["mcp-session-id"]))) return reply(404, null);
    if (msg.method === "notifications/initialized") return reply(202, null);
    if (msg.method === "tools/list") return reply(200, { jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
    if (msg.method === "tools/call") {
      const r = callTool(msg.params.name, msg.params.arguments ?? {});
      // As an SSE stream, the way hosted servers often answer.
      res.writeHead(200, { "content-type": "text/event-stream" });
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: r.text }], isError: !!r.isError } })}\n\n`);
    }
    reply(400, null);
  });
  function reply(status: number, body: unknown) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === null ? "" : JSON.stringify(body));
  }
});

let cfg: McpUndoConfig;
let d: Deps;
let client: McpHttpClient;

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  cfg = {
    name: "tracker",
    url,
    headers: { authorization: "Bearer mcp-token" },
    params: { project: "ops" },
    tools: {
      task_write: [
        { kind: "update", when: { method: "update" }, read: { tool: "task_read" }, key: ["project", "number"] },
        {
          kind: "create",
          when: { method: "create" },
          read: { tool: "task_read" },
          key: ["project", "number"],
          created: { field: "url", pattern: "/tasks/(\\d+)$", as: "number" },
          remove: { tool: "task_write", args: { method: "update", status: "cancelled" } },
        },
      ],
    },
  };
  client = new McpHttpClient({ url, headers: cfg.headers });
  const fresh = await freshDeps();
  const records = new Map<string, RecordAdapter>();
  registerMcp(records, [cfg]);
  d = { ...fresh, records, mcp: [cfg] };
});
after(async () => {
  server.close();
  await closeAll();
});

/** One connection tool call as eve makes it, with Rewind's policy before and hook after. */
async function run(tool: string, input: Record<string, unknown>) {
  const ref = callRef("turn-m", "session-m");
  const annotations = TOOLS.find((t) => `tracker__${t.name}` === tool)?.annotations;
  const decision = await rewindPolicy({ databaseUrl: DB_URL, mcp: [cfg], maxWritesPerTurnWithoutApproval: 50 })({
    toolName: tool,
    toolInput: input,
    toolAnnotations: annotations,
    callId: ref.callId,
    session: { id: ref.sessionId, turn: { id: ref.turnId } },
  });
  let output: unknown = null;
  let failed = true;
  if (decision === undefined) {
    const r = await client.callTool(tool.slice("tracker__".length), { ...input, project: "ops" });
    output = r.data;
    failed = r.isError;
  }
  const hit = planMcpCall([cfg], tool, input);
  if (hit) await afterMcpCall(d.db, hit.config, hit.plan, ref.sessionId, ref.callId, output, failed);
  const entry = (await d.db.query("select id, status, summary, target_id from rewind_journal where call_id = $1", [ref.callId])).rows[0] as
    | { id: string; status: string; summary: string; target_id: string }
    | undefined;
  return { decision, entry };
}

const seed = (title: string) => {
  const t: Task = { number: next++, title, status: "todo", labels: [{ name: "ops" }], updated_at: now() };
  tasks.set(t.number, t);
  return t.number;
};

test("mcp connections: read-only tools pass, unknown writes ask a person", async () => {
  const n = seed("Rotate keys");
  assert.equal((await run("tracker__task_read", { number: n })).decision, undefined);
  assert.equal((await run("tracker__task_delete", { number: n })).decision, "user-approval");
  assert.ok(tasks.has(n));
});

test("mcp connections: an update is journalled, verified, and undone field by field", async () => {
  const n = seed("Renew domain");
  const w = await run("tracker__task_write", { method: "update", number: n, status: "done", labels: ["ops", "billing"] });
  assert.equal(w.decision, undefined);
  assert.equal(w.entry?.status, "verified", w.entry?.summary);
  assert.match(w.entry!.summary, /status: todo → done/);
  const u = await undoEntry(d, callRef("turn-mu", "session-m"), w.entry!.id);
  assert.equal(u.result, "rewound", u.detail);
  assert.deepEqual([tasks.get(n)!.status, tasks.get(n)!.labels.map((l) => l.name)], ["todo", ["ops"]]);
});

test("mcp connections: undo keeps a later edit, and a failed call is not applied", async () => {
  const n = seed("Book venue");
  const w = await run("tracker__task_write", { method: "update", number: n, status: "doing" });
  tasks.get(n)!.status = "blocked"; // a person, in the tracker
  assert.equal((await undoEntry(d, callRef("turn-mu2", "session-m"), w.entry!.id)).result, "conflict");
  assert.equal(tasks.get(n)!.status, "blocked");

  const bad = await run("tracker__task_write", { method: "update", number: n, status: "bogus" });
  assert.equal(bad.entry?.status, "not_applied");
});

test("mcp connections: a create is compensable; undo runs the recipe's remove", async () => {
  const c = await run("tracker__task_write", { method: "create", title: "Order cables" });
  assert.equal(c.decision, undefined);
  assert.equal(c.entry?.status, "verified", c.entry?.summary);
  const number = JSON.parse(c.entry!.target_id).number as number;
  assert.equal(tasks.get(number)!.title, "Order cables");
  const u = await undoEntry(d, callRef("turn-mu3", "session-m"), c.entry!.id);
  assert.equal(u.result, "rewound", u.detail);
  assert.equal(tasks.get(number)!.status, "cancelled");
});

test("mcp connections: the client starts a new session when the server drops one", async () => {
  sessions.clear();
  const r = await client.callTool("task_read", { project: "ops", number: seed("After restart") });
  assert.equal(r.isError, false);
});

test("mcp connections: a created item a person has since edited is kept", async () => {
  const c = await run("tracker__task_write", { method: "create", title: "Print badges" });
  const number = JSON.parse(c.entry!.target_id).number as number;
  tasks.get(number)!.title = "Print badges (200)";
  assert.equal((await undoEntry(d, callRef("turn-mu4", "session-m"), c.entry!.id)).result, "conflict");
  assert.equal(tasks.get(number)!.status, "todo");
});
