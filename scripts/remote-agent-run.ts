/**
 * One undo across two deployments. Two sprint-ops servers share one Rewind database and the Linear
 * simulator: the "partner" runs under `eve dev` (a remote eve agent; loopback callbacks need a dev
 * server on the remote side) and the parent runs the built app (`eve start`) with
 * REWIND_PARTNER_AGENT_URL pointing at it, which offers the `partner` remote agent. Over the eve
 * HTTP channel the person asks the parent to have the partner cancel the stale issues while it
 * raises one priority itself, then "undo everything the partner agent did".
 *
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 \
 *     REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_window node scripts/remote-agent-run.ts [evidence/runs/<dir>]
 *
 * Build apps/sprint-ops first. It resets the simulator and empties the journal: give it a database
 * of its own.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { Conversation, DB_URL, db, resetSimulator, snapshot, startBuilt, startDev, useAuthorization } from "./lib.ts";

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else: this run empties the journal.");
  process.exit(2);
}
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-remote-agent-undo`;
mkdirSync(out, { recursive: true });

const STALE = ["ENG-4", "ENG-9", "ENG-11"];
const CANCELED = "sim_state_canceled";
const results: { says: string; pass: boolean }[] = [];
const check = (pass: boolean, says: string) => {
  console.log(`${pass ? "PASS" : "FAIL"}  ${says}`);
  results.push({ says, pass });
};
const issue = async (id: string) => (await snapshot()).live.issues.find((i: any) => i.identifier === id) as any;

await resetSimulator();
const d = await db();
await d.query("drop table if exists rewind_sessions");
await d.query("drop table if exists rewind_preferences");
const before = Object.fromEntries(await Promise.all([...STALE, "ENG-5"].map(async (id) => [id, await issue(id)])));

const quiet = { LINEAR_API_KEY: "", SLACK_BOT_TOKEN: "", NO_PROXY: `${process.env.NO_PROXY ?? ""},127.0.0.1,localhost` };
const partner = startDev("sprint-ops", { ...quiet, REWIND_PARTNER_AGENT_URL: "" }, ["--port", "3481"]);
const login = { SPRINT_OPS_USER: "remote-run", SPRINT_OPS_PASSWORD: `pw-${Date.now()}` };
let parent: ReturnType<typeof startBuilt> | null = null;
const transcript: { who: string; text: string }[] = [];
try {
  const partnerUrl = await partner.ready;
  parent = startBuilt("sprint-ops", { ...quiet, ...login, REWIND_PARTNER_AGENT_URL: partnerUrl }, 3482);
  const parentUrl = await parent.ready;
  useAuthorization(`Basic ${Buffer.from(`${login.SPRINT_OPS_USER}:${login.SPRINT_OPS_PASSWORD}`).toString("base64")}`);
  console.log(`parent (eve start) at ${parentUrl}; partner (eve dev) at ${partnerUrl}; one database`);

  const c = new Conversation(parentUrl);
  const say = async (text: string, timeoutMs = 420_000) => {
    console.log(`\nperson: ${text}`);
    transcript.push({ who: "person", text });
    const t = await c.send(text, timeoutMs);
    console.log(`agent (${t.status}): ${t.reply.replace(/\n/g, " ").slice(0, 500)}`);
    transcript.push({ who: "agent", text: t.reply });
    return t;
  };

  const t1 = await say("Have the partner agent move every issue labelled stale to Canceled. You yourself, set ENG-5's priority to High.");
  // The remote child runs as a task: wait for its changes, then for the parent's follow-up turn.
  for (let i = 0; i < 60; i++) {
    if ((await Promise.all(STALE.map(issue))).every((x) => x.stateId === CANCELED)) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  const opened = t1.facts.filter((f) => f.type === "child.opened").map((f) => ({ name: f.data.name, sessionId: f.data.sessionId }));
  console.log(`child.opened: ${JSON.stringify(opened)}`);
  const lineage = (await d.query<{ session_id: string; parent_session_id: string; agent: string }>("select session_id, parent_session_id, agent from rewind_sessions").catch(() => ({ rows: [] }))).rows;
  const partnerKids = lineage.filter((k) => k.agent === "partner" && k.parent_session_id === c.id);
  check(partnerKids.length >= 1, `Rewind recorded the partner's session under this conversation (${lineage.map((k) => `${k.agent}:${k.session_id.slice(-8)}`).join(", ") || "none"})`);
  for (const id of STALE) check((await issue(id)).stateId === CANCELED, `${id} Canceled`);
  check((await issue("ENG-5")).priority === 2, `ENG-5 priority High (was ${before["ENG-5"].priority}, now ${(await issue("ENG-5")).priority})`);
  const j1 = await list(d, { limit: 100 });
  const partnerWrites = j1.filter((e) => !e.rewindOf && partnerKids.some((k) => k.session_id === e.sessionId));
  check(partnerWrites.length === STALE.length, `the stale issues were journalled by the partner deployment, in the session eve opened (${partnerWrites.map((e) => e.targetLabel).join(", ") || "none"})`);
  const own = j1.filter((e) => !e.rewindOf && e.sessionId === c.id);
  check(own.some((e) => e.targetLabel === "ENG-5"), "ENG-5 was journalled in the parent's own session");

  await say("undo everything the partner agent did");
  for (const id of STALE) check((await issue(id)).stateId === before[id].stateId, `${id} back to ${before[id].stateId}`);
  check((await issue("ENG-5")).priority === 2, "ENG-5 still High: the parent's own change was kept");
  const j2 = await list(d, { limit: 100 });
  const undone = new Set(j2.filter((e) => e.rewindOf).map((e) => e.rewindOf));
  check(partnerWrites.length > 0 && partnerWrites.every((e) => undone.has(e.id)) && !own.some((e) => undone.has(e.id)), "the undo rows point at the partner's entries only");

  writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), model: process.env.SPRINT_OPS_MODEL ?? "(default)", parentSession: c.id, childOpened: opened, lineage, journal: j2.reverse().map((e) => ({ id: e.id, sessionId: e.sessionId, tool: e.tool, status: e.status, rewindOf: e.rewindOf, summary: e.summary })), transcript, checks: results }, null, 2) + "\n");
} catch (err) {
  console.error(err);
  if (parent) console.error("parent log tail:\n" + parent.log().slice(-3000));
  console.error("partner log tail:\n" + partner.log().slice(-3000));
  check(false, `the run finished (${(err as Error).message.slice(0, 200)})`);
} finally {
  parent?.stop();
  partner.stop();
  await Promise.all([parent?.exited, partner.exited]);
  await closeAll();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
