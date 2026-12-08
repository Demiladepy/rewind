/**
 * The agent as an MCP server, driven the way an MCP client (Claude Code, Cursor) drives it:
 *
 *   1. tools/list: eve's agent_* tools and the agent's published tools are there;
 *   2. agent_start "move my dentist appointment to Thursday", poll agent_get until it finishes;
 *   3. tools/call rewind__history directly (no model): the change is in Rewind's journal;
 *   4. a second, separate agent_start "undo the dentist move": a new MCP invocation is a new eve
 *      session, so the agent has to find the change in the journal and undo it by entry.
 *
 * Local (default): builds nothing; runs the built sprint-ops with `eve start` on the Postgres
 * stand-in and checks the calendar record in the database.
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=openai/gpt-5-mini SPRINT_OPS_MODEL_RPM=4 \
 *     REWIND_DATABASE_URL=postgres://... node scripts/mcp-run.ts
 *
 * Hosted: SMOKE_URL=https://... SPRINT_OPS_USER=... SPRINT_OPS_PASSWORD=... node scripts/mcp-run.ts
 * (checks through rewind__history and the agent's own reads, as a client can).
 *
 * The model is real, so wording differs between runs; the checks are on the record and journal.
 */
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { db, resetSimulator, startBuilt } from "./lib.ts";
import { McpClient } from "./mcp-client.ts";

const HOSTED = process.env.SMOKE_URL?.replace(/\/$/, "");
const PORT = Number(process.env.MCP_PORT ?? 3413);
const USER = HOSTED ? process.env.SPRINT_OPS_USER! : "mcp-run";
const PASSWORD = HOSTED ? process.env.SPRINT_OPS_PASSWORD! : "mcp-run-local-only";

let failed = 0;
const check = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (!cond) failed++;
};
const dentist = async () =>
  ((await (await db()).query<{ fields: any }>("select fields from rewind_sim_record where system='calendar' and kind='event' and id='ev-dentist'")).rows[0]?.fields ?? null);

function show(label: string, inv: any) {
  console.log(`\n── ${label}: ${inv.status}`);
  for (const i of inv.interactions ?? []) console.log(`   asks: ${JSON.stringify(i).slice(0, 300)}`);
  if (inv.result) console.log(`   result: ${String(typeof inv.result === "string" ? inv.result : JSON.stringify(inv.result)).replace(/\n/g, "\n           ")}`);
  if (inv.error) console.log(`   error: ${JSON.stringify(inv.error)}`);
}

let server: ReturnType<typeof startBuilt> | null = null;
if (!HOSTED) {
  await resetSimulator();
  server = startBuilt("sprint-ops", { SPRINT_OPS_USER: USER, SPRINT_OPS_PASSWORD: PASSWORD, NODE_USE_ENV_PROXY: "1" }, PORT);
}
try {
  const base = HOSTED ?? (await server!.ready);
  const mcp = new McpClient(`${base}/eve/v1/mcp`, { authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}` });
  console.log(`MCP endpoint: ${HOSTED ? "<hosted>" : base}/eve/v1/mcp`);

  const unauth = await fetch(`${base}/eve/v1/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  check(unauth.status === 401, `without the login the endpoint refuses (${unauth.status})`);

  const init = await mcp.initialize();
  console.log(`server: ${init.serverInfo?.name} ${init.serverInfo?.version ?? ""}, protocol ${init.protocolVersion}`);
  const names = (await mcp.tools()).map((t) => t.name);
  console.log(`tools: ${names.join(", ")}`);
  check(["agent_start", "agent_get", "agent_update", "agent_cancel"].every((n) => names.includes(n)), "eve's agent_* tools are published");
  check(names.includes("rewind__history"), "Rewind's history tool is published for direct calls");
  check(!names.some((n) => n.endsWith("__undo")), "undo stays behind agent_start (a workflow tool; it may ask a person)");

  if (!HOSTED) check((await dentist())?.start === "2026-12-08T15:00:00+01:00", "before: the dentist is on Tuesday Dec 8, 15:00");

  // 2. A change, through agent_start.
  let inv = await mcp.runAgent("Move my Dentist appointment to Thursday Dec 10 at the same time. Do it now, no preview needed.");
  show("move the dentist (agent_start)", inv);
  check(inv.status === "completed", "the invocation completes");
  if (!HOSTED) {
    const d = await dentist();
    check(typeof d?.start === "string" && d.start.startsWith("2026-12-10T15:00"), `the dentist is now Thursday 15:00 (${d?.start})`);
  }

  // 3. The journal, straight from the client.
  const h1 = await mcp.call("rewind__history", { scope: "all", limit: 10 });
  check(!h1.isError, `rewind__history answers a direct call${h1.isError ? `: ${JSON.stringify(h1.data)}` : ""}`);
  const moved = (h1.data?.entries ?? []).find((e: any) => /dentist/i.test(JSON.stringify(e)) && e.status === "verified");
  console.log(`   history: ${(h1.data?.entries ?? []).map((e: any) => `${e.status} ${e.summary ?? ""}`).join(" | ")}`);
  check(!!moved, "the dentist move is journalled as verified");

  // 4. Undo, from a new invocation (a new eve session).
  inv = await mcp.runAgent("Undo the dentist appointment move you made earlier (it was in another conversation; look in Rewind's history across all sessions).");
  show("undo (second agent_start)", inv);
  check(inv.status === "completed", "the undo invocation completes");
  if (!HOSTED) check((await dentist())?.start === "2026-12-08T15:00:00+01:00", `the dentist is back on Tuesday 15:00 (${(await dentist())?.start})`);
  const h2 = await mcp.call("rewind__history", { scope: "all", limit: 10 });
  const after = (h2.data?.entries ?? []).find((e: any) => moved && e.entryId === moved.entryId);
  check(after?.status === "rewound", `the journal marks the move rewound (${after?.status})`);
} finally {
  if (server) {
    server.stop();
    await server.exited;
  }
  await closeAll();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
