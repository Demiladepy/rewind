/**
 * The daily undo window, end to end with no Slack workspace: sprint-ops runs under `eve dev` with
 * its Slack channel pointed at a stand-in Slack Web API. Three changes are made first through
 * Rewind's engine, standing in for an earlier conversation. Then the `undo-window` schedule is
 * fired through eve's dev route, as its cron would, and a person answers the digest in its thread
 * with "undo 2". Checks the post and the Linear simulator.
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/window-run.ts [evidence/runs/<dir>]
 *
 * It resets the simulator and empties the journal: give it a database of its own. The model is
 * real, so its replies differ from run to run.
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { OWNER } from "../packages/eve-rewind/extension/lib/deps.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { simulatorEmail, simulatorLinear } from "../packages/eve-rewind/extension/lib/simulator.ts";
import { createComment, writeIssueFields } from "../packages/eve-rewind/extension/lib/write.ts";
import { DB_URL, db, resetSimulator, snapshot, startDev } from "./lib.ts";

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else (e.g. .../rewind_window): this run empties the journal.");
  process.exit(2);
}

const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-undo-window`;
mkdirSync(out, { recursive: true });

const SECRET = "slack-sim-signing-secret";
const BOT = "U0REWINDBOT";
const PERSON = "U0PERSON01";
const TEAM = "T0SIMTEAM1";
const CHANNEL = "C0DIGEST01";
const SLACK_PORT = 3420;

const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};

// ── Stand-in Slack Web API (as in scripts/slack-sim.ts) ─────────────────────────────────────────
type Call = { at: number; method: string; body: Record<string, any>; ts?: string };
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
  else if (method === "conversations.replies" || method === "conversations.history") reply = { ok: true, messages: [], has_more: false };
  else if (method === "users.info") reply = { ok: true, user: { id: call.body.user, name: "person", real_name: "Demo Person", is_bot: false } };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(reply));
});
const textOf = (c: Call) => {
  const parts = [c.body.markdown_text ?? c.body.text ?? ""];
  for (const b of (c.body.blocks ?? []) as any[]) if (b.text?.text) parts.push(b.text.text);
  return parts.filter(Boolean).join("\n");
};
const posts = (from: number) => calls.filter((c, i) => i >= from && (c.method === "chat.postMessage" || c.method === "chat.update"));
async function settle(from: number, timeoutMs = 300_000) {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const mine = calls.slice(from);
    const lastAt = mine.at(-1)?.at ?? start;
    if (mine.some((c) => c.method === "chat.postMessage") && Date.now() - lastAt > 10_000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out waiting for the bot)");
      break;
    }
  }
  for (const c of posts(from)) console.log(`bot: ${textOf(c).replace(/\n/g, "\n     ").slice(0, 1500)}`);
  return posts(from);
}
async function mention(text: string, threadTs: string, url: string) {
  const ts = nextTs();
  const body = JSON.stringify({
    token: "x",
    team_id: TEAM,
    api_app_id: "A0SIMAPP",
    type: "event_callback",
    event_id: `Ev0WIN${ts.replace(".", "")}`,
    event_time: Math.floor(Date.now() / 1000),
    event: { type: "app_mention", user: PERSON, text: `<@${BOT}> ${text}`, ts, channel: CHANNEL, event_ts: ts, channel_type: "channel", thread_ts: threadTs },
    authorizations: [{ team_id: TEAM, user_id: BOT, is_bot: true }],
  });
  const t = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", SECRET).update(`v0:${t}:${body}`).digest("hex");
  console.log(`\nperson (in the digest's thread): @rewind ${text}`);
  const res = await fetch(`${url}/eve/v1/slack`, { method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": t, "x-slack-signature": sig }, body });
  if (!res.ok) throw new Error(`app answered ${res.status}: ${await res.text()}`);
}
const priority = async (id: string) => (await snapshot()).live.issues.find((i: any) => i.identifier === id)?.priority;
const comments = async (id: string) => (await snapshot()).live.comments.filter((c: any) => c.issue === id).length;

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => slack.listen(SLACK_PORT, "127.0.0.1", r));
await resetSimulator();

// An earlier conversation's changes, made through Rewind's engine (no model): what the digest reports.
const d = await db();
const deps = { db: d, linear: simulatorLinear(d), email: simulatorEmail(d), owner: OWNER, records: new Map() };
const ref = (n: number) => ({ sessionId: "earlier-conversation", turnId: "turn-1", callId: `seed-${n}`, actor: "seed" });
const before = { "ENG-1": await priority("ENG-1"), "ENG-2": await priority("ENG-2") };
await writeIssueFields(deps as never, ref(1), { tool: "rewind__linear_set_priority", issue: "ENG-1", patch: { priority: 1 } });
await writeIssueFields(deps as never, ref(2), { tool: "rewind__linear_set_priority", issue: "ENG-2", patch: { priority: 1 } });
await createComment(deps as never, ref(3), { tool: "rewind__linear_comment", issue: "ENG-4", body: "Bumping this: blocking the release." });
const seeded = (await list(d, { limit: 10 })).reverse();
console.log(`seeded ${seeded.length} changes: ${seeded.map((e) => e.summary).join(" · ")}`);

const env: Record<string, string> = {
  SLACK_API_BASE_URL: `http://127.0.0.1:${SLACK_PORT}/api/`,
  SLACK_BOT_TOKEN: "xoxb-slack-sim",
  SLACK_SIGNING_SECRET: SECRET,
  REWIND_DIGEST_SLACK_CHANNEL: CHANNEL,
  LINEAR_API_KEY: "",
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
};
const server = startDev("sprint-ops", env, ["--port", "3421"]);
try {
  const url = await server.ready;
  console.log(`sprint-ops (eve dev) at ${url}`);

  let from = calls.length;
  const fired = await fetch(`${url}/eve/v1/dev/schedules/undo-window`, { method: "POST" });
  const firedBody = await fired.json();
  console.log(`fired undo-window: ${JSON.stringify(firedBody)}`);
  check(fired.ok && (firedBody.sessionIds ?? []).length === 1, "the schedule fired and started one session");
  const r1 = await settle(from);
  const digest = r1.find((c) => c.method === "chat.postMessage" && c.body.channel === CHANNEL && /Undo window: 3 changes/.test(textOf(c)));
  check(!!digest, "the digest was posted to the configured channel, with 3 changes");
  check(!!digest && seeded.every((e) => textOf(digest).includes(e.id)), "the digest lists each change with its entry id");

  if (digest) {
    const thread = digest.body.thread_ts ?? digest.ts!;
    from = calls.length;
    await mention("undo 2", thread, url);
    const r2 = await settle(from);
    check(r2.some((c) => c.method === "chat.postMessage" && (c.body.thread_ts ?? c.ts) === thread), "the bot answered in the digest's thread");
  }
  const after = { "ENG-1": await priority("ENG-1"), "ENG-2": await priority("ENG-2"), "ENG-4 comments": await comments("ENG-4") };
  check(after["ENG-2"] === before["ENG-2"], `item 2 undone: ENG-2 priority back to ${before["ENG-2"]} (now ${after["ENG-2"]})`);
  check(after["ENG-1"] === 1, `item 1 left alone: ENG-1 priority still 1 (now ${after["ENG-1"]})`);
  check(after["ENG-4 comments"] === 1, `item 3 left alone: ENG-4 still has its comment (${after["ENG-4 comments"]})`);
  const journal = (await list(d, { limit: 50 })).reverse().map((e) => ({ id: e.id, sessionId: e.sessionId, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary }));
  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", before, after, journal, slack: calls.filter((c) => c.method.startsWith("chat.")).map((c) => ({ method: c.method, channel: c.body.channel, thread_ts: c.body.thread_ts ?? null, ts: c.ts ?? null, text: textOf(c) })), checks: results }, null, 2) + "\n");
} finally {
  server.stop();
  await server.exited;
  slack.close();
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
