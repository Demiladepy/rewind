/**
 * The GitHub channel end to end, with no GitHub App: sprint-ops runs here (`eve dev`) with its
 * GitHub channel's REST calls pointed at a stand-in that records every comment and reaction. This
 * script sends what GitHub would send, signed with the webhook secret: issue comments that mention
 * @rewind-agent, one asking for a change and one saying "undo". Rewind's Linear data is the
 * simulator. Checks the replies and the simulator.
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/github-channel-sim.ts [evidence/runs/<dir>]
 *
 * It resets the simulator and empties the journal: give it a database of its own.
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { DB_URL, db, resetSimulator, snapshot, startDev } from "./lib.ts";

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else: this run empties the journal.");
  process.exit(2);
}
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-github-channel`;
mkdirSync(out, { recursive: true });

const SECRET = "github-sim-webhook-secret";
const GH_PORT = 3440;
const OWNER = "demo-org";
const REPO = "sprint-board";
const ISSUE_NO = 7;
const LIN = "ENG-3";

const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};

// ── Stand-in GitHub REST API ────────────────────────────────────────────────────────────────────
type Req = { at: number; method: string; path: string; body: any };
const reqs: Req[] = [];
let nextId = 9000;
async function readBody(req: IncomingMessage) {
  let s = "";
  for await (const c of req) s += c;
  return s;
}
const repository = { id: 4242, name: REPO, full_name: `${OWNER}/${REPO}`, private: false, default_branch: "main", owner: { login: OWNER, id: 1, type: "Organization" }, html_url: `https://github.com/${OWNER}/${REPO}` };
const gh = createServer(async (req, res) => {
  const raw = await readBody(req);
  const path = (req.url ?? "").split("?")[0]!;
  const r: Req = { at: Date.now(), method: req.method ?? "GET", path, body: raw ? JSON.parse(raw) : null };
  reqs.push(r);
  let status = 200;
  let reply: unknown = {};
  if (r.method === "GET" && path === `/repos/${OWNER}/${REPO}`) reply = repository;
  else if (r.method === "POST" && path.endsWith("/reactions")) (status = 201), (reply = { id: nextId++, content: r.body?.content });
  else if (r.method === "POST" && path === `/repos/${OWNER}/${REPO}/issues/${ISSUE_NO}/comments`) (status = 201), (reply = { id: nextId++, body: r.body?.body, html_url: `https://github.com/${OWNER}/${REPO}/issues/${ISSUE_NO}#issuecomment-${nextId}` });
  else if (r.method === "GET") reply = [];
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(reply));
});
const replies = (from: number) => reqs.slice(from).filter((r) => r.method === "POST" && r.path.endsWith(`/issues/${ISSUE_NO}/comments`)).map((r) => String(r.body?.body ?? ""));

let commentId = 100;
async function comment(url: string, body: string, opts: { sign?: boolean } = {}) {
  const id = ++commentId;
  const user = { login: "demo-person", id: 77, type: "User", html_url: "https://github.com/demo-person" };
  const payload = JSON.stringify({
    action: "created",
    issue: { id: 5000 + ISSUE_NO, number: ISSUE_NO, title: "Sprint 14 cleanup", body: `Tracking the cleanup of ${LIN} in Linear.`, state: "open", user, html_url: `https://github.com/${OWNER}/${REPO}/issues/${ISSUE_NO}` },
    comment: { id, body, user, html_url: `https://github.com/${OWNER}/${REPO}/issues/${ISSUE_NO}#issuecomment-${id}`, url: `https://api.github.com/repos/${OWNER}/${REPO}/issues/comments/${id}` },
    repository,
    sender: user,
    installation: { id: 123456 },
  });
  const sig = opts.sign === false ? "sha256=" + "0".repeat(64) : "sha256=" + createHmac("sha256", SECRET).update(payload).digest("hex");
  console.log(`\nperson comments on ${OWNER}/${REPO}#${ISSUE_NO}: "${body}"`);
  return fetch(`${url}/eve/v1/github`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "issue_comment", "x-github-delivery": randomUUID(), "x-hub-signature-256": sig }, body: payload });
}
async function settle(from: number, timeoutMs = 300_000) {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const lastAt = reqs.at(-1)?.at ?? start;
    if (replies(from).length > 0 && Date.now() - lastAt > 8000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out)");
      break;
    }
  }
  for (const r of replies(from)) console.log(`  bot comment: ${r.replace(/\n/g, " ").slice(0, 400)}`);
  return replies(from);
}
const issue = async () => (await snapshot()).live.issues.find((i: any) => i.identifier === LIN) as any;
const commentsOn = async () => (await snapshot()).live.comments.filter((c: any) => c.issue === LIN).length;

// ── Run ─────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => gh.listen(GH_PORT, "127.0.0.1", r));
await resetSimulator();
const before = await issue();
const commentsBefore = await commentsOn();

const server = startDev("sprint-ops", {
  GITHUB_CHANNEL_API_BASE_URL: `http://127.0.0.1:${GH_PORT}`,
  GITHUB_CHANNEL_INSTALLATION_TOKEN: "ghs-sim-installation-token",
  GITHUB_WEBHOOK_SECRET: SECRET,
  GITHUB_APP_SLUG: "rewind-agent",
  REWIND_GITHUB_REPO: "",
  REWIND_GITHUB_TOKEN: "",
  LINEAR_API_KEY: "",
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
}, ["--port", "3441"]);
try {
  const url = await server.ready;
  console.log(`sprint-ops (eve dev) at ${url}; GitHub API stand-in at http://127.0.0.1:${GH_PORT}`);

  const forged = await comment(url, "@rewind-agent set ENG-1 to Urgent", { sign: false });
  check(forged.status >= 400, `a comment with a wrong signature is refused (${forged.status})`);

  let from = reqs.length;
  const quiet = await comment(url, "Looks good to me, merging after lunch.");
  await new Promise((r) => setTimeout(r, 8000));
  check(quiet.ok && replies(from).length === 0, "a comment that does not mention @rewind-agent starts nothing");

  from = reqs.length;
  const r1 = await comment(url, `@rewind-agent set ${LIN} to priority Low in Linear and leave a one-line comment on it saying it moved to next sprint.`);
  check(r1.ok, `the signed comment is accepted (${r1.status})`);
  const a1 = await settle(from);
  check(reqs.slice(from).some((r) => r.path.endsWith("/reactions") && r.body?.content === "eyes"), "the agent reacted 👀 to the comment");
  check(a1.length > 0, "the agent replied on the issue");
  const mid = await issue();
  check(mid.priority === 4, `${LIN} priority is Low after the turn (was ${before.priority}, now ${mid.priority})`);
  check((await commentsOn()) === commentsBefore + 1, `${LIN} got one comment in Linear`);

  from = reqs.length;
  const r2 = await comment(url, "@rewind-agent undo");
  check(r2.ok, `the undo comment is accepted (${r2.status})`);
  const a2 = await settle(from);
  check(a2.length > 0, "the agent replied to the undo on the issue");
  const end = await issue();
  check(end.priority === before.priority, `${LIN} priority is back to ${before.priority} (now ${end.priority})`);
  check((await commentsOn()) === commentsBefore, `the Linear comment is gone (${await commentsOn()} on ${LIN})`);

  const journal = (await list(await db(), { limit: 50 })).reverse().map((e) => ({ id: e.id, sessionId: e.sessionId, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary }));
  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", thread: `${OWNER}/${REPO}#${ISSUE_NO}`, linear: LIN, before: { priority: before.priority, comments: commentsBefore }, after: { priority: end.priority, comments: await commentsOn() }, journal, githubApi: reqs, checks: results }, null, 2) + "\n");
} finally {
  server.stop();
  await server.exited;
  gh.close();
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
