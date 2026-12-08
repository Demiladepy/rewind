/**
 * Linear Agent Sessions end to end, with no Linear app: sprint-ops runs here (`eve dev`) with its
 * Linear channel's GraphQL calls pointed at a stand-in that records every Agent Activity. This
 * script sends what Linear would send, signed with the webhook secret: an issue delegated to the
 * agent (`created`), then the person's reply "undo" (`prompted`). Rewind's Linear data is the
 * simulator. Checks the activities and the simulator.
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/linear-session-sim.ts [evidence/runs/<dir>]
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
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-linear-session`;
mkdirSync(out, { recursive: true });

const SECRET = "linear-sim-webhook-secret";
const LINEAR_PORT = 3430;
const SESSION = randomUUID();
const ISSUE = "ENG-3";

const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};

// ── Stand-in Linear GraphQL API: records Agent Activities and session updates ──────────────────
type Op = { at: number; name: string; variables: any };
const ops: Op[] = [];
async function readBody(req: IncomingMessage) {
  let s = "";
  for await (const c of req) s += c;
  return s;
}
const linear = createServer(async (req, res) => {
  const body = JSON.parse((await readBody(req)) || "{}");
  const name = String(body.query ?? "").match(/(?:mutation|query)\s+(\w+)/)?.[1] ?? "?";
  ops.push({ at: Date.now(), name, variables: body.variables });
  let data: Record<string, unknown> = {};
  if (name === "AgentActivityCreate") data = { agentActivityCreate: { success: true, agentActivity: { id: randomUUID() } } };
  else if (name === "AgentSessionUpdate") data = { agentSessionUpdate: { success: true } };
  else if (name === "AgentSessionActivities") data = { agentSession: { activities: { nodes: [] } } };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ data }));
});
const activities = (from: number) =>
  ops.slice(from).filter((o) => o.name === "AgentActivityCreate").map((o) => ({ type: o.variables.input.content?.type, body: o.variables.input.content?.body ?? o.variables.input.content?.action ?? "", ephemeral: !!o.variables.input.ephemeral, content: o.variables.input.content }));

async function webhook(url: string, payload: Record<string, unknown>) {
  const body = JSON.stringify({ ...payload, webhookTimestamp: Date.now() });
  const res = await fetch(`${url}/eve/v1/linear`, {
    method: "POST",
    headers: { "content-type": "application/json", "linear-event": "AgentSessionEvent", "linear-delivery": randomUUID(), "linear-signature": createHmac("sha256", SECRET).update(body).digest("hex") },
    body,
  });
  return res;
}
async function settle(from: number, timeoutMs = 300_000) {
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const a = activities(from);
    const lastAt = ops.at(-1)?.at ?? start;
    if (a.some((x) => x.type === "response" || x.type === "error" || x.type === "elicitation") && Date.now() - lastAt > 6000) break;
    if (Date.now() - start > timeoutMs) {
      console.log("      (timed out)");
      break;
    }
  }
  for (const x of activities(from)) console.log(`  linear ${x.type}${x.ephemeral ? " (ephemeral)" : ""}: ${String(x.body || JSON.stringify(x.content)).replace(/\n/g, " ").slice(0, 300)}`);
  return activities(from);
}
const issue = async () => (await snapshot()).live.issues.find((i: any) => i.identifier === ISSUE) as any;
const commentsOn = async () => (await snapshot()).live.comments.filter((c: any) => c.issue === ISSUE).length;

// ── Run ─────────────────────────────────────────────────────────────────────────────────────────
await new Promise<void>((r) => linear.listen(LINEAR_PORT, "127.0.0.1", r));
await resetSimulator();
const before = await issue();
const commentsBefore = await commentsOn();

const server = startDev("sprint-ops", {
  LINEAR_AGENT_API_BASE_URL: `http://127.0.0.1:${LINEAR_PORT}/graphql`,
  LINEAR_AGENT_ACCESS_TOKEN: "lin-agent-sim-token",
  LINEAR_WEBHOOK_SECRET: SECRET,
  LINEAR_API_KEY: "",
  VERCEL_PROJECT_PRODUCTION_URL: "rewind.example",
  NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost`,
}, ["--port", "3431"]);
try {
  const url = await server.ready;
  console.log(`sprint-ops (eve dev) at ${url}; Linear API stand-in at http://127.0.0.1:${LINEAR_PORT}/graphql`);

  // A forged webhook is refused.
  const forged = await fetch(`${url}/eve/v1/linear`, { method: "POST", headers: { "content-type": "application/json", "linear-signature": "0".repeat(64) }, body: JSON.stringify({ type: "AgentSessionEvent", action: "created", webhookTimestamp: Date.now(), agentSession: { id: randomUUID() } }) });
  check(forged.status >= 400, `a webhook with a wrong signature is refused (${forged.status})`);

  const agentSession = { id: SESSION, issueId: before.id, url: `https://linear.app/sim/issue/${ISSUE}#agent-session`, issue: { id: before.id, identifier: ISSUE, title: before.title, url: `https://linear.app/sim/issue/${ISSUE}` }, status: "pending" };
  const ask = `Set ${ISSUE} to priority Low and leave a one-line comment on it saying it was deprioritised for this sprint.`;
  console.log(`\nperson delegates ${ISSUE} to the agent: "${ask}"`);
  let from = ops.length;
  const r1 = await webhook(url, { type: "AgentSessionEvent", action: "created", agentSession, promptContext: `<issue identifier="${ISSUE}"><title>${before.title}</title></issue>\n\n${ask}`, organizationId: "org-sim", appUserId: "app-user-sim" });
  check(r1.ok, `the signed created webhook is accepted (${r1.status})`);
  const a1 = await settle(from);
  const linked = ops.slice(from).find((o) => o.name === "AgentSessionUpdate");
  check(!!linked && JSON.stringify(linked.variables).includes("rewind.example/eve/v1/rewind"), "the session got a link to the Rewind timeline");
  check(a1.some((x) => x.type === "action"), "tool calls appeared as native action activities");
  check(a1.some((x) => x.type === "response"), "the agent answered with a response activity");
  const mid = await issue();
  check(mid.priority === 4, `${ISSUE} priority is Low after the turn (was ${before.priority}, now ${mid.priority})`);
  check((await commentsOn()) === commentsBefore + 1, `${ISSUE} got one comment`);

  console.log(`\nperson replies in the session: "undo"`);
  from = ops.length;
  const r2 = await webhook(url, { type: "AgentSessionEvent", action: "prompted", agentSession, agentActivity: { id: randomUUID(), content: { type: "prompt", body: "undo" } }, organizationId: "org-sim" });
  check(r2.ok, `the signed prompted webhook is accepted (${r2.status})`);
  const a2 = await settle(from);
  check(a2.some((x) => x.type === "action" && /undo/i.test(JSON.stringify(x.content))), "the undo appeared as an action activity in the session");
  check(a2.some((x) => x.type === "response"), "the agent answered the undo with a response activity");
  const end = await issue();
  check(end.priority === before.priority, `${ISSUE} priority is back to ${before.priority} (now ${end.priority})`);
  check((await commentsOn()) === commentsBefore, `the comment is gone (${await commentsOn()} on ${ISSUE})`);

  const journal = (await list(await db(), { limit: 50 })).reverse().map((e) => ({ id: e.id, sessionId: e.sessionId, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary }));
  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", issue: ISSUE, before: { priority: before.priority, comments: commentsBefore }, after: { priority: end.priority, comments: await commentsOn() }, journal, linearApi: ops, checks: results }, null, 2) + "\n");
} finally {
  server.stop();
  await server.exited;
  linear.close();
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
