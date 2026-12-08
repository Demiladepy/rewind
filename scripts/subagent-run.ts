/**
 * One undo across the writes of two agents: sprint-ops under `eve dev`, Slack pointed at a
 * stand-in, the Linear simulator. The person asks the agent to have its `research` subagent cancel
 * the stale issues while it raises one priority itself; then "undo everything the research
 * subagent did". The subagent's changes come back; the agent's own change stays.
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/subagent-run.ts [evidence/runs/<dir>]
 *
 * It resets the simulator and empties the journal: give it a database of its own.
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { DB_URL, db, resetSimulator, snapshot, startDev } from "./lib.ts";

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else: this run empties the journal.");
  process.exit(2);
}
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-subagent-undo`;
mkdirSync(out, { recursive: true });

const SECRET = "slack-sim-signing-secret";
const BOT = "U0REWINDBOT";
const PERSON = "U0PERSON01";
const TEAM = "T0SIMTEAM1";
const WORK = "C0WORK0001";
const SLACK_PORT = 3470;
const STALE = ["ENG-4", "ENG-9", "ENG-11"];
const CANCELED = "sim_state_canceled";

const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};

// ── Stand-in Slack Web API ──────────────────────────────────────────────────────────────────────
type Call = { at: number; method: string; body: Record<string, any>; ts?: string; dropped?: boolean };
const calls: Call[] = [];
let tsCounter = 1;
const nextTs = () => `${Math.floor(Date.now() / 1000)}.${String(tsCounter++).padStart(6, "0")}`;
async function readBody(req: IncomingMessage) {
  let s = "";
  for await (const c of req) s += c;
  return s;
}
function parse(raw: string, type: string | undefined): Record<string, any> {
  if (!raw) return {};
  if (type?.includes("json")) return JSON.parse(raw);
  const o: Record<string, any> = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    try {
      o[k] = /^[[{]/.test(v) ? JSON.parse(v) : v;
    } catch {
      o[k] = v;
    }
  }
  return o;
}
const slack = createServer(async (req, res) => {
  const raw = await readBody(req);
  const method = (req.url ?? "").replace(/^\/api\//, "").split("?")[0]!;
  const call: Call = { at: Date.now(), method, body: parse(raw, req.headers["content-type"]) };
  calls.push(call);
  let reply: Record<string, unknown> = { ok: true };
  if (method === "auth.test") reply = { ok: true, user_id: BOT, bot_id: "B0REWINDBOT", team_id: TEAM, user: "rewind" };
  else if (method.startsWith("chat.post")) {
    call.ts = nextTs();
    reply = { ok: true, channel: call.body.channel, ts: call.ts, message: { ts: call.ts, text: call.body.text } };
  } else if (method === "chat.update") reply = { ok: true, channel: call.body.channel, ts: call.body.ts };
  else if (method === "conversations.history") {
    const msgs = calls.filter((c) => c.method === "chat.postMessage" && c.body.channel === call.body.channel && c.ts).map((c) => ({ ts: c.ts, text: c.body.text, ...(c.body.metadata ? { metadata: c.body.metadata } : {}) }));
    reply = { ok: true, messages: msgs.reverse(), has_more: false };
  } else if (method === "conversations.replies") reply = { ok: true, messages: [], has_more: false };
  else if (method === "users.info") reply = { ok: true, user: { id: call.body.user, name: "person", real_name: "Demo Person", is_bot: false } };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(reply));
});
const textOf = (c: Call) => [c.body.markdown_text ?? c.body.text ?? "", ...((c.body.blocks ?? []) as any[]).map((b) => b.text?.text ?? "")].filter(Boolean).join("\n");
const posts = (from: number) => calls.filter((c, i) => i >= from && (c.method === "chat.postMessage" || c.method === "chat.update"));
// Buttons anywhere in a message's blocks, including inside container blocks (eve's approval card).
const buttonsIn = (c: Call): any[] => {
  const walk = (blocks: any[]): any[] =>
    blocks.flatMap((b) => [...(b.type === "actions" ? b.elements ?? [] : []), ...(b.accessory ? [b.accessory] : []), ...(Array.isArray(b.child_blocks) ? walk(b.child_blocks) : [])]);
  return walk((c.body.blocks ?? []) as any[]).filter((e: any) => e.type === "button");
};
async function settle(from: number, timeoutMs = 300_000) {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const mine = calls.slice(from);
    const lastAt = mine.at(-1)?.at ?? start;
    const cleared = mine.some((c) => c.method === "assistant.threads.setStatus" && !c.body.status) && mine.some((c) => c.method === "chat.postMessage");
    const card = posts(from).some((c) => buttonsIn(c).length > 0);
    if ((cleared || card) && Date.now() - lastAt > 8000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out)");
      break;
    }
  }
  for (const c of posts(from)) {
    const b = buttonsIn(c);
    console.log(`bot: ${textOf(c).replace(/\n/g, " ").slice(0, 400)}${b.length ? `\n     buttons: ${b.map((x: any) => `[${x.text?.text}]`).join(" ")}` : ""}`);
  }
  return posts(from);
}
async function mention(url: string, text: string, threadTs?: string) {
  const ts = nextTs();
  const body = JSON.stringify({
    token: "x",
    team_id: TEAM,
    api_app_id: "A0SIMAPP",
    type: "event_callback",
    event_id: `Ev0SUB${ts.replace(".", "")}`,
    event_time: Math.floor(Date.now() / 1000),
    event: { type: "app_mention", user: PERSON, text: `<@${BOT}> ${text}`, ts, channel: WORK, event_ts: ts, channel_type: "channel", ...(threadTs ? { thread_ts: threadTs } : {}) },
    authorizations: [{ team_id: TEAM, user_id: BOT, is_bot: true }],
  });
  const t = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", SECRET).update(`v0:${t}:${body}`).digest("hex");
  console.log(`\nperson: @rewind ${text}${threadTs ? "   (in the thread)" : ""}`);
  const res = await fetch(`${url}/eve/v1/slack`, { method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": t, "x-slack-signature": sig }, body });
  if (!res.ok) throw new Error(`app answered ${res.status}`);
  return threadTs ?? ts;
}
async function click(url: string, message: Call, button: any) {
  const msgTs = String(message.ts ?? message.body.ts);
  const payload = {
    type: "block_actions",
    user: { id: PERSON, username: "person", team_id: TEAM },
    api_app_id: "A0SIMAPP",
    team: { id: TEAM },
    channel: { id: WORK },
    container: { type: "message", message_ts: msgTs, channel_id: WORK, is_ephemeral: false },
    message: { ts: msgTs, thread_ts: message.body.thread_ts, text: message.body.text, blocks: message.body.blocks },
    response_url: `http://127.0.0.1:${SLACK_PORT}/response`,
    trigger_id: "1.sim.trigger",
    actions: [{ type: "button", action_id: button.action_id, block_id: button.block_id, value: button.value, text: button.text, action_ts: nextTs() }],
  };
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const t = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", SECRET).update(`v0:${t}:${body}`).digest("hex");
  console.log(`person: clicks "${button.text?.text ?? button.action_id}"`);
  const res = await fetch(`${url}/eve/v1/slack`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": t, "x-slack-signature": sig }, body });
  if (!res.ok) throw new Error(`app answered ${res.status}`);
}
const issue = async (id: string) => (await snapshot()).live.issues.find((i: any) => i.identifier === id) as any;
const lineage = async () => (await d.query<{ session_id: string; parent_session_id: string; agent: string }>("select session_id, parent_session_id, agent from rewind_sessions order by created_at").catch(() => ({ rows: [] }))).rows;

// ── Run ─────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => slack.listen(SLACK_PORT, "127.0.0.1", r));
await resetSimulator();
const d = await db();
await d.query("drop table if exists rewind_sessions");
await d.query("drop table if exists rewind_preferences");
const before = Object.fromEntries(await Promise.all([...STALE, "ENG-5"].map(async (id) => [id, await issue(id)])));

const server = startDev("sprint-ops", {
  SLACK_API_BASE_URL: `http://127.0.0.1:${SLACK_PORT}/api/`,
  SLACK_BOT_TOKEN: "xoxb-slack-sim",
  SLACK_SIGNING_SECRET: SECRET,
  LINEAR_API_KEY: "",
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
}, ["--port", "3471"]);
try {
  const url = await server.ready;
  console.log(`sprint-ops (eve dev) at ${url}; Slack stand-in at http://127.0.0.1:${SLACK_PORT}/api/`);

  // 1. Two agents change things in one request.
  let from = calls.length;
  const thread = await mention(url, "Have your research subagent move every issue labelled stale to Canceled. You yourself, set ENG-5's priority to High.");
  await settle(from, 420_000);
  // The subagent runs as a task: the parent may answer before it finishes. Wait for its work, then
  // for the parent's follow-up.
  for (let i = 0; i < 60; i++) {
    const done = (await Promise.all(STALE.map(issue))).every((x) => x.stateId === CANCELED);
    if (done) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  await settle(calls.length - 1, 120_000);
  const kids = await lineage();
  const research = kids.filter((k) => k.agent === "research");
  check(research.length >= 1, `Rewind recorded the research subagent's session (${kids.map((k) => `${k.agent}:${k.session_id.slice(-6)}`).join(", ") || "none"})`);
  for (const id of STALE) check((await issue(id)).stateId === CANCELED, `${id} Canceled`);
  check((await issue("ENG-5")).priority === 2, `ENG-5 priority High (was ${before["ENG-5"].priority}, now ${(await issue("ENG-5")).priority})`);
  const journal1 = await list(d, { limit: 100 });
  const bySession = (sid: string) => journal1.filter((e) => e.sessionId === sid && !e.rewindOf);
  const researchWrites = research.flatMap((k) => bySession(k.session_id));
  check(researchWrites.length === STALE.length && researchWrites.every((e) => e.tool.endsWith("linear_set_status")), `the stale issues were changed in the subagent's session (${researchWrites.map((e) => e.targetLabel).join(", ")})`);
  const own = journal1.filter((e) => !e.rewindOf && !research.some((k) => k.session_id === e.sessionId));
  check(own.some((e) => e.targetLabel === "ENG-5" && e.tool.endsWith("linear_set_priority")), "ENG-5 was changed in the parent's own session");

  // 2. Undo the subagent's work, in the same thread.
  from = calls.length;
  await mention(url, "undo everything the research subagent did", thread);
  await settle(from);
  for (const id of STALE) check((await issue(id)).stateId === before[id].stateId, `${id} back to ${before[id].stateId}`);
  check((await issue("ENG-5")).priority === 2, "ENG-5 still High: the parent's own change was kept");
  const journal2 = await list(d, { limit: 100 });
  const undone = new Set(journal2.filter((e) => e.rewindOf).map((e) => e.rewindOf));
  check(researchWrites.every((e) => undone.has(e.id)) && !own.some((e) => undone.has(e.id)), "the undo rows point at the subagent's entries only");

  const journal = journal2.reverse().map((e) => ({ id: e.id, sessionId: e.sessionId, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary }));
  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", lineage: await lineage(), journal, slack: calls.filter((c) => c.method.startsWith("chat.")).map((c) => ({ method: c.method, thread: c.body.thread_ts ?? null, text: textOf(c) })), checks: results }, null, 2) + "\n");
} finally {
  server.stop();
  await server.exited;
  slack.close();
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
