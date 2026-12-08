/**
 * Undo through an eve connection, with a real model and real GitHub:
 *
 *   node scripts/connection-run.ts openapi   agent/connections/github-api.ts: eve's OpenAPI
 *       connection built from GitHub's published description (four issue operations);
 *   node scripts/connection-run.ts mcp       agent/connections/github-mcp.ts: eve's MCP
 *       connection to GitHub's hosted MCP server (its issue tools).
 *
 * Both are limited to one scratch repository. Rewind has no GitHub-issue code on these paths:
 * its policy reads the issue just before eve sends each write (the spec's GET, or the recipe's
 * read tool), and its hook checks the result. The script talks to the agent as a person would:
 *
 *   1. create an issue through the connection,
 *   2. rename it and close it,
 *   3. "undo that": the title and state come back,
 *   4. undo the creation: the issue is closed as not planned (GitHub cannot delete issues).
 *
 * It checks the issue through the GitHub API after each step.
 *
 *   Local:  REWIND_GITHUB_TOKEN=... REWIND_GITHUB_REPO=owner/name AI_GATEWAY_API_KEY=...
 *           SPRINT_OPS_MODEL=openai/gpt-5-mini SPRINT_OPS_MODEL_RPM=4 node scripts/connection-run.ts <openapi|mcp>
 *   Hosted: SMOKE_URL=https://... SPRINT_OPS_USER=... SPRINT_OPS_PASSWORD=... GITHUB_READ_TOKEN=...
 *           REWIND_GITHUB_REPO=owner/name node scripts/connection-run.ts <openapi|mcp>
 */
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { Conversation, startBuilt, useAuthorization, type TurnResult } from "./lib.ts";

const MODE = process.argv[2] === "mcp" ? "mcp" : "openapi";
const CONN = MODE === "mcp" ? "github-mcp" : "github-api";
const CREATE = MODE === "mcp" ? /issue_write.*"create"|"method":"create"/ : /issues_create/;
const HOSTED = process.env.SMOKE_URL?.replace(/\/$/, "");
const REPO = process.env.REWIND_GITHUB_REPO ?? "Demiladepy/rewind-sandbox";
const READ = process.env.GITHUB_READ_TOKEN ?? process.env.REWIND_GITHUB_TOKEN;
const PORT = Number(process.env.CONNECTION_PORT ?? 3414);
const USER = HOSTED ? process.env.SPRINT_OPS_USER! : "openapi-run";
const PASSWORD = HOSTED ? process.env.SPRINT_OPS_PASSWORD! : "openapi-run-local-only";
const RUN = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
const TITLE = `Rewind ${MODE} connection test ${RUN}`;

let failed = 0;
const check = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (!cond) failed++;
};
const gh = async (path: string) => {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers: { authorization: `Bearer ${READ}`, accept: "application/vnd.github+json" } });
  return r.json() as Promise<any>;
};
/** The new issue. GitHub's issue list can lag a fresh issue by some seconds, so try a few times. */
async function findIssue() {
  for (let i = 0; i < 10; i++) {
    const hit = ((await gh(`/issues?state=all&per_page=30&sort=created&direction=desc`)) as any[]).find((x) => x.title.includes(RUN));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}

function show(label: string, t: TurnResult) {
  console.log(`\n── ${label} (${t.status})`);
  for (const c of t.calls) console.log(`   call ${c.name} ${JSON.stringify(c.input).slice(0, 200)} → ${c.outcome}`);
  for (const q of t.questions) console.log(`   asks: ${q.prompt.replace(/\n/g, "\n         ")}\n   options: ${q.options.map((o) => o.label).join(" | ")}`);
  if (t.reply) console.log(`   reply: ${t.reply.replace(/\n/g, "\n          ")}`);
}

/** Approve anything the turn asks (this run tests undo, not the approval gate). */
async function settle(c: Conversation, t: TurnResult, label: string): Promise<TurnResult> {
  for (let i = 0; i < 4 && t.questions.length > 0; i++) {
    const q = t.questions[0]!;
    const yes = q.options.find((o) => /approve|allow|yes|apply|overwrite/i.test(`${o.id} ${o.label}`)) ?? q.options[0]!;
    console.log(`   (answering "${yes.label}")`);
    t = await c.answer(q.interactionId, yes.id, 900_000);
    show(`${label} (after answer)`, t);
  }
  return t;
}

useAuthorization(`Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`);
const server = HOSTED ? null : startBuilt("sprint-ops", { SPRINT_OPS_USER: USER, SPRINT_OPS_PASSWORD: PASSWORD, NODE_USE_ENV_PROXY: "1" }, PORT);
try {
  const base = HOSTED ?? (await server!.ready);
  const c = new Conversation(base);

  let t = await c.send(`Using the ${CONN} connection, create an issue titled "${TITLE}" with the body "Scratch issue for an undo test." Nothing else.`, 900_000);
  show("create", t);
  t = await settle(c, t, "create");
  check(t.calls.some((x) => x.name.startsWith(`${CONN}__`) && CREATE.test(JSON.stringify(x))), `the agent created it through the ${CONN} connection`);
  let issue = await findIssue();
  check(!!issue && issue.state === "open", `the issue exists and is open (#${issue?.number})`);
  if (!issue) throw new Error("no issue to continue with");

  t = await c.send(`Now rename issue #${issue.number} to "${TITLE} (renamed)" and close it, using the ${CONN} connection.`, 900_000);
  show("rename and close", t);
  t = await settle(c, t, "rename and close");
  issue = await gh(`/issues/${issue.number}`);
  check(issue.title === `${TITLE} (renamed)` && issue.state === "closed", `renamed and closed (${issue.title} / ${issue.state})`);

  t = await c.send("Undo that last change.", 900_000);
  show("undo the edit", t);
  t = await settle(c, t, "undo the edit");
  check(t.calls.some((x) => x.name.endsWith("__undo")), "uses Rewind's undo");
  issue = await gh(`/issues/${issue.number}`);
  check(issue.title === TITLE && issue.state === "open", `title and state are back (${issue.title} / ${issue.state})`);

  t = await c.send("Also undo creating the issue.", 900_000);
  show("undo the creation", t);
  t = await settle(c, t, "undo the creation");
  issue = await gh(`/issues/${issue.number}`);
  check(issue.state === "closed" && issue.state_reason === "not_planned", `the issue is closed as not planned (${issue.state} / ${issue.state_reason})`);

  t = await c.send("Show me Rewind's history for this conversation.", 600_000);
  show("history", t);
} finally {
  if (server) {
    // Rewind's own log lines from the server, e.g. what a hook could not record.
    const lines = server.log().split("\n").filter((l) => l.includes("[rewind]"));
    if (lines.length) console.log(`\nserver log ([rewind] lines):\n${lines.join("\n")}`);
    server.stop();
    await server.exited;
  }
  await closeAll();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
