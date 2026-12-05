/**
 * The Slack flow end to end, with no Slack workspace: sprint-ops runs here (`eve start`) with its
 * Slack channel pointed at a stand-in Slack Web API (SLACK_API_BASE_URL) that records every call.
 * This script sends the app what Slack would send, signed with the signing secret: mentions in a
 * channel, a follow-up in the thread, and a click on the approval button. It prints what the bot
 * posted and checks the Linear simulator and the email outbox.
 *
 *   pnpm build   # with SPRINT_OPS_MODEL set, as for the free tier
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=openai/gpt-5-mini SPRINT_OPS_MODEL_RPM=4 \
 *     REWIND_DATABASE_URL=postgres://... node scripts/slack-sim.ts
 *
 * It resets the Linear simulator and the journal in that database. The model is real, so replies
 * differ from run to run.
 */
import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { db, resetSimulator, snapshot, startBuilt } from "./lib.ts";

const SECRET = "slack-sim-signing-secret";
const BOT = "U0REWINDBOT";
const PERSON = "U0PERSON01";
const TEAM = "T0SIMTEAM1";
const CHANNEL = "C0SIMCHAN1";
const SLACK_PORT = 3410;
const APP_PORT = 3411;
const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"];

let passed = 0;
let failed = 0;
const check = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (cond) passed++;
  else failed++;
};

// ── Stand-in Slack Web API ───────────────────────────────────────────────────────────────────────
type Call = { at: number; method: string; body: Record<string, any>; ts?: string };
const calls: Call[] = [];
let tsCounter = 1;
const nextTs = () => `${Math.floor(Date.now() / 1000)}.${String(tsCounter++).padStart(6, "0")}`;

async function readBody(req: IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of req) s += c;
  return s;
}

function parse(raw: string, type: string | undefined): Record<string, any> {
  if (!raw) return {};
  if (type?.includes("json")) return JSON.parse(raw);
  const out: Record<string, any> = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    try {
      out[k] = /^[[{]/.test(v) ? JSON.parse(v) : v;
    } catch {
      out[k] = v;
    }
  }
  return out;
}

const slack = createServer(async (req, res) => {
  const raw = await readBody(req);
  const method = (req.url ?? "").replace(/^\/api\//, "").split("?")[0]!;
  const body = parse(raw, req.headers["content-type"]);
  const call: Call = { at: Date.now(), method, body };
  calls.push(call);
  let reply: Record<string, unknown> = { ok: true };
  if (method === "auth.test") reply = { ok: true, user_id: BOT, bot_id: "B0REWINDBOT", team_id: TEAM, user: "rewind" };
  else if (method.startsWith("chat.post")) {
    call.ts = nextTs();
    reply = { ok: true, channel: body.channel, ts: call.ts, message: { ts: call.ts, text: body.text } };
  }
  else if (method === "chat.update") reply = { ok: true, channel: body.channel, ts: body.ts };
  else if (method === "conversations.replies" || method === "conversations.history") reply = { ok: true, messages: [], has_more: false };
  else if (method === "users.info") reply = { ok: true, user: { id: body.user, name: "person", real_name: "Demo Person", is_bot: false } };
  else if (method === "files.getUploadURLExternal") reply = { ok: true, upload_url: `http://127.0.0.1:${SLACK_PORT}/upload`, file_id: "F0SIM" };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(reply));
});

// ── What Slack sends the app ─────────────────────────────────────────────────────────────────────
function sign(body: string) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", SECRET).update(`v0:${ts}:${body}`).digest("hex");
  return { "x-slack-request-timestamp": ts, "x-slack-signature": sig };
}

async function sendToApp(body: string, contentType: string) {
  const res = await fetch(`http://127.0.0.1:${APP_PORT}/eve/v1/slack`, {
    method: "POST",
    headers: { "content-type": contentType, ...sign(body) },
    body,
  });
  if (!res.ok) throw new Error(`app answered ${res.status}: ${await res.text()}`);
}

let eventN = 0;
async function mention(text: string, threadTs?: string) {
  const ts = nextTs();
  const event = {
    type: "app_mention",
    user: PERSON,
    text: `<@${BOT}> ${text}`,
    ts,
    channel: CHANNEL,
    event_ts: ts,
    channel_type: "channel",
    ...(threadTs ? { thread_ts: threadTs } : {}),
  };
  const body = JSON.stringify({
    token: "x",
    team_id: TEAM,
    api_app_id: "A0SIMAPP",
    type: "event_callback",
    event_id: `Ev0SIM${++eventN}`,
    event_time: Math.floor(Date.now() / 1000),
    event,
    authorizations: [{ team_id: TEAM, user_id: BOT, is_bot: true }],
  });
  console.log(`\nperson: @rewind ${text}${threadTs ? "   (in the thread)" : ""}`);
  await sendToApp(body, "application/json");
  return threadTs ?? ts;
}

async function click(message: Call, button: { action_id: string; value?: string; block_id?: string; text?: { text: string } }) {
  const msgTs = String(callTs(message));
  const payload = {
    type: "block_actions",
    user: { id: PERSON, username: "person", team_id: TEAM },
    api_app_id: "A0SIMAPP",
    team: { id: TEAM },
    channel: { id: CHANNEL },
    container: { type: "message", message_ts: msgTs, channel_id: CHANNEL, is_ephemeral: false },
    message: { ts: msgTs, thread_ts: message.body.thread_ts, text: message.body.text, blocks: message.body.blocks },
    response_url: `http://127.0.0.1:${SLACK_PORT}/response`,
    trigger_id: "1.sim.trigger",
    actions: [{ type: "button", action_id: button.action_id, block_id: button.block_id, value: button.value, text: button.text, action_ts: nextTs() }],
  };
  console.log(`person: clicks "${button.text?.text ?? button.action_id}"`);
  await sendToApp(new URLSearchParams({ payload: JSON.stringify(payload) }).toString(), "application/x-www-form-urlencoded");
}

// The ts a message has in Slack: the one the stand-in gave it, or, for an edit, the edited message's.
const callTs = (c: Call) => c.ts ?? c.body.ts;

// ── Reading what the bot did ─────────────────────────────────────────────────────────────────────
const posts = (from: number) => calls.filter((c, i) => i >= from && (c.method === "chat.postMessage" || c.method === "chat.update" || c.method === "chat.postEphemeral"));
// Buttons anywhere in a message's blocks, including inside container blocks (eve's approval card).
const buttonsIn = (c: Call): any[] => {
  const walk = (blocks: any[]): any[] =>
    blocks.flatMap((b) => [
      ...(b.type === "actions" ? b.elements ?? [] : []),
      ...(b.accessory ? [b.accessory] : []),
      ...(Array.isArray(b.child_blocks) ? walk(b.child_blocks) : []),
    ]);
  return walk((c.body.blocks ?? []) as any[]).filter((e: any) => e.type === "button");
};
const textOf = (c: Call) => {
  const parts = [c.body.markdown_text ?? c.body.text ?? ""];
  for (const b of (c.body.blocks ?? []) as any[]) {
    if (b.text?.text) parts.push(b.text.text);
    if (b.title?.text) parts.push(b.title.text);
    for (const e of b.elements ?? []) if (e.text && typeof e.text === "string") parts.push(e.text);
  }
  return parts.filter(Boolean).join(" | ").replace(/\s+/g, " ");
};

/** Wait until the bot has gone quiet: the turn ended (status cleared) or a card with buttons is up. */
async function settle(from: number, timeoutMs = 300_000): Promise<Call[]> {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const mine = calls.slice(from);
    const lastAt = mine.at(-1)?.at ?? start;
    const cleared = mine.some((c) => c.method === "assistant.threads.setStatus" && !c.body.status) && mine.some((c) => c.method === "chat.postMessage");
    const card = posts(from).some((c) => buttonsIn(c).length > 0);
    if ((cleared || card) && Date.now() - lastAt > 8000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out waiting for the bot)");
      break;
    }
  }
  const out = posts(from);
  for (const c of out) {
    const b = buttonsIn(c);
    console.log(`bot ${c.method === "chat.update" ? "(edit)" : "     "}: ${textOf(c).slice(0, 400)}${b.length ? `\n        buttons: ${b.map((x: any) => `[${x.text?.text}]`).join(" ")}` : ""}`);
  }
  return out;
}

async function issue(identifier: string) {
  const s = await snapshot();
  return s.live.issues.find((i: any) => i.identifier === identifier) as any;
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => slack.listen(SLACK_PORT, "127.0.0.1", r));

await resetSimulator();
const server = startBuilt("sprint-ops", {
  SLACK_API_BASE_URL: `http://127.0.0.1:${SLACK_PORT}/api/`,
  SLACK_BOT_TOKEN: "xoxb-slack-sim",
  SLACK_SIGNING_SECRET: SECRET,
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
}, APP_PORT);
try {
  await server.ready;
  console.log(`sprint-ops at http://127.0.0.1:${APP_PORT}; Slack API stand-in at http://127.0.0.1:${SLACK_PORT}/api/`);

  // 1. A change, from a mention in a channel.
  const before = (await issue("ENG-3")).priority;
  const target = before === 4 ? 3 : 4;
  let from = calls.length;
  const thread = await mention(`set the priority of ENG-3 to ${PRIORITY[target]}`);
  const r1 = await settle(from);
  check(r1.some((c) => c.method === "chat.postMessage" && c.body.thread_ts === thread), "the bot replied in the mention's thread");
  check((await issue("ENG-3")).priority === target, `ENG-3 priority ${PRIORITY[before]} → ${PRIORITY[target]} in Linear (simulator)`);

  // 2. Undo, as a follow-up in the same thread (same session).
  from = calls.length;
  await mention("undo that", thread);
  await settle(from);
  check((await issue("ENG-3")).priority === before, `undo: ENG-3 is back to ${PRIORITY[before]}`);

  // 3. An irreversible action: the approval appears as buttons in Slack.
  from = calls.length;
  const t3 = await mention("email lead@example.com a one-line summary of the sprint");
  let r3 = await settle(from);
  let card = r3.find((c) => buttonsIn(c).length > 0);
  if (!card) {
    // The model may draft the email and ask first, in words; answer it the way a person would.
    from = calls.length;
    await mention("send it as drafted", t3);
    r3 = await settle(from);
    card = r3.find((c) => buttonsIn(c).length > 0);
  }
  check(!!card, "the email approval was posted with buttons");
  if (card) {
    const yes = buttonsIn(card).find((b: any) => /approve|yes|allow|send/i.test(b.text?.text ?? "")) ?? buttonsIn(card)[0];
    from = calls.length;
    await click(card, yes);
    await settle(from);
  }
  const sent = await (await db()).query<{ n: number }>("select count(*)::int n from rewind_sim_email");
  check((sent.rows[0]?.n ?? 0) === 1, `after the click, the email was sent once (outbox: ${sent.rows[0]?.n ?? 0})`);
  check(calls.some((c) => c.method === "chat.postMessage" && c.body.thread_ts === t3), "the email thread got the bot's reply");

  if (process.env.SLACK_SIM_DUMP) (await import("node:fs")).writeFileSync(process.env.SLACK_SIM_DUMP, JSON.stringify(calls, null, 1));
  const used = [...new Set(calls.map((c) => c.method))].sort();
  console.log(`\nSlack API methods the bot used: ${used.join(", ")}`);
} finally {
  server.stop();
  slack.close();
  await closeAll();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
