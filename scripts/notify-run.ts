/**
 * Undo notices end to end, with no Slack workspace: sprint-ops runs under `eve dev` with Slack
 * pointed at a stand-in, the Linear simulator, and the email simulator. A person asks for a change
 * in Slack, then "undo that". The notice schedule (`rewind__send-notices`) is fired through eve's
 * dev route, as its cron would. The stand-in accepts the first notice but drops the connection
 * before answering, as a lost response would; the next run must find that message, not post again.
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/notify-run.ts [evidence/runs/<dir>]
 *
 * It resets the simulator and empties the journal: give it a database of its own.
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { listOutbox, MARKER } from "../packages/eve-rewind/extension/lib/notify.ts";
import { DB_URL, db, resetSimulator, snapshot, startDev } from "./lib.ts";

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else: this run empties the journal.");
  process.exit(2);
}
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-undo-notice`;
mkdirSync(out, { recursive: true });

const SECRET = "slack-sim-signing-secret";
const BOT = "U0REWINDBOT";
const PERSON = "U0PERSON01";
const TEAM = "T0SIMTEAM1";
const WORK = "C0WORK0001"; // where the person talks to the agent
const OPS = "C0OPSNOTE1"; // where undo notices go
const SLACK_PORT = 3450;
const LIN = "ENG-3";

const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};

// ── Stand-in Slack Web API ──────────────────────────────────────────────────────────────────────
type Call = { at: number; method: string; body: Record<string, any>; ts?: string; dropped?: boolean };
const calls: Call[] = [];
let tsCounter = 1;
let dropNextNotice = true;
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
    if (call.body.metadata?.event_type === MARKER && dropNextNotice) {
      // Slack has the message; the answer never arrives.
      dropNextNotice = false;
      call.dropped = true;
      req.socket.destroy();
      return;
    }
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
const posts = (from: number) => calls.filter((c, i) => i >= from && c.method === "chat.postMessage");
async function settle(from: number, timeoutMs = 300_000) {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const mine = calls.slice(from);
    const lastAt = mine.at(-1)?.at ?? start;
    const cleared = mine.some((c) => c.method === "assistant.threads.setStatus" && !c.body.status) && mine.some((c) => c.method === "chat.postMessage");
    if (cleared && Date.now() - lastAt > 8000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out)");
      break;
    }
  }
  for (const c of posts(from)) console.log(`bot (${c.body.channel}): ${textOf(c).replace(/\n/g, " ").slice(0, 300)}`);
}
async function mention(url: string, text: string, threadTs?: string) {
  const ts = nextTs();
  const body = JSON.stringify({
    token: "x",
    team_id: TEAM,
    api_app_id: "A0SIMAPP",
    type: "event_callback",
    event_id: `Ev0NOT${ts.replace(".", "")}`,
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
async function fire(url: string) {
  const r = await fetch(`${url}/eve/v1/dev/schedules/${encodeURIComponent("rewind__send-notices")}`, { method: "POST" });
  const j = await r.json();
  await new Promise((res) => setTimeout(res, 6000));
  return { ok: r.ok, body: j };
}
const notices = () => calls.filter((c) => c.method === "chat.postMessage" && c.body.metadata?.event_type === MARKER);
const priority = async () => ((await snapshot()).live.issues.find((i: any) => i.identifier === LIN) as any).priority;

// ── Run ─────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => slack.listen(SLACK_PORT, "127.0.0.1", r));
await resetSimulator();
const d = await db();
await d.query("delete from rewind_sim_email");
await d.query("drop table if exists rewind_outbox");
const before = await priority();

const server = startDev("sprint-ops", {
  SLACK_API_BASE_URL: `http://127.0.0.1:${SLACK_PORT}/api/`,
  SLACK_BOT_TOKEN: "xoxb-slack-sim",
  SLACK_SIGNING_SECRET: SECRET,
  REWIND_NOTIFY_SLACK_CHANNEL: OPS,
  REWIND_NOTIFY_EMAIL: "lead@example.com",
  LINEAR_API_KEY: "",
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
}, ["--port", "3451"]);
try {
  const url = await server.ready;
  console.log(`sprint-ops (eve dev) at ${url}; Slack stand-in at http://127.0.0.1:${SLACK_PORT}/api/`);

  let from = calls.length;
  const thread = await mention(url, `set the priority of ${LIN} to Low`);
  await settle(from);
  check((await priority()) === 4, `${LIN} is Low after the request`);
  from = calls.length;
  await mention(url, "undo that", thread);
  await settle(from);
  check((await priority()) === before, `${LIN} is back to ${before} after "undo that"`);
  const queued = await listOutbox(d);
  check(queued.length === 2 && queued.every((r) => r.status === "pending"), `the undo queued 2 notices (Slack, email): ${queued.map((r) => r.key.split(":").pop()).join(", ")}`);
  check(notices().length === 0, "nothing was sent before the schedule ran");

  const f1 = await fire(url);
  console.log(`fired rewind__send-notices: ${JSON.stringify(f1.body)}`);
  const after1 = await listOutbox(d);
  check(notices().length === 1 && notices()[0]!.dropped === true, "first run: Slack got the notice, but its answer was lost");
  check(after1.find((r) => r.provider === "slack")?.status === "pending", "first run: the Slack row went back to pending (outcome unknown)");
  check(after1.find((r) => r.provider === "email")?.status === "sent", "first run: the email was sent");

  await d.query("update rewind_outbox set retry_at = now() - interval '1 second' where status = 'pending'");
  const f2 = await fire(url);
  console.log(`fired rewind__send-notices again: ${JSON.stringify(f2.body)}`);
  const after2 = await listOutbox(d);
  check(after2.every((r) => r.status === "sent"), "second run: both rows are sent");
  check(notices().length === 1, `second run: the earlier Slack message was found, not posted again (${notices().length} notice in ${OPS})`);
  check(calls.some((c) => c.method === "conversations.history" && c.body.channel === OPS), "second run: it looked in the channel's history first");
  await fire(url);
  const emails = (await d.query<{ subject: string; body: string }>("select subject, body from rewind_sim_email")).rows;
  check(emails.length === 1 && /Rewind undid 1 change/.test(emails[0]!.subject), `one email: "${emails[0]?.subject}"`);
  check(notices().length === 1 && emails.length === 1, "a third run sends nothing more");
  console.log(`\nnotice text:\n${textOf(notices()[0]!)}`);

  const journal = (await list(d, { limit: 50 })).reverse().map((e) => ({ id: e.id, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary }));
  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", journal, outbox: after2, emails, slack: calls.filter((c) => c.method.startsWith("chat.") || c.method === "conversations.history").map((c) => ({ method: c.method, channel: c.body.channel, ts: c.ts ?? null, dropped: !!c.dropped, metadata: c.body.metadata ?? null, text: textOf(c) })), checks: results }, null, 2) + "\n");
} finally {
  server.stop();
  await server.exited;
  slack.close();
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
