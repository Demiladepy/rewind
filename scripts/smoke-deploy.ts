/**
 * Smoke-test a deployed sprint-ops against real Linear and its journal database:
 * login → one change through the agent → "Undo that." → Linear back to where it was, and the
 * journal (read straight from the database) shows the change and its undo.
 *
 *   SMOKE_URL=https://… SPRINT_OPS_USER=… SPRINT_OPS_PASSWORD=… LINEAR_API_KEY=… \
 *   DATABASE_URL=… node scripts/smoke-deploy.ts [RWD-2]
 *
 * It changes one issue's priority and undoes it. Set REWIND_DATABASE_DRIVER=neon-websocket where
 * outbound TCP 5432 is blocked.
 */
import { closeAll, connect } from "../packages/eve-rewind/extension/lib/db.ts";
import { Conversation, useAuthorization, type TurnResult } from "./lib.ts";

const URL_ = process.env.SMOKE_URL!.replace(/\/$/, "");
const ISSUE = process.argv[2] ?? "RWD-2";
const auth = `Basic ${Buffer.from(`${process.env.SPRINT_OPS_USER}:${process.env.SPRINT_OPS_PASSWORD}`).toString("base64")}`;
const DB = (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL)!;
const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"];
const ok = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (!cond) process.exitCode = 1;
};

async function linearPriority(id: string): Promise<number> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: process.env.LINEAR_API_KEY! },
    body: JSON.stringify({ query: `query($id: String!) { issue(id: $id) { priority } }`, variables: { id } }),
  });
  const j = (await res.json()) as { data?: { issue: { priority: number } }; errors?: unknown };
  if (!j.data) throw new Error(`Linear: ${JSON.stringify(j.errors)}`);
  return j.data.issue.priority;
}

/** Run a turn to its end, approving anything the agent asks to do. */
async function turn(c: Conversation, first: TurnResult): Promise<TurnResult[]> {
  const all = [first];
  let t = first;
  while (t.status === "paused" && t.questions.length) {
    const q = t.questions[0];
    const yes = q.options.find((o) => /approve|yes|allow|continue|go ahead/i.test(o.label)) ?? q.options[0];
    console.log(`      asked: ${q.prompt.split("\n")[0]} → ${yes.label}`);
    t = await c.answer(q.interactionId, yes.id, 300_000);
    all.push(t);
  }
  return all;
}

// 1. The demo page is behind the login.
const noLogin = await fetch(`${URL_}/demo`);
ok(noLogin.status === 401, `/demo without a login → ${noLogin.status}`);
const withLogin = await fetch(`${URL_}/demo`, { headers: { authorization: auth } });
ok(withLogin.status === 200, `/demo with the login → ${withLogin.status}`);

// 2. One change, then undo, through the deployed agent.
useAuthorization(auth);
const before = await linearPriority(ISSUE);
const target = before === 4 ? 3 : 4;
console.log(`      ${ISSUE} priority before: ${PRIORITY[before]}; asking for ${PRIORITY[target]}`);
const c = new Conversation(URL_);
const t1 = await turn(c, await c.send(`Set the priority of ${ISSUE} to ${PRIORITY[target]}.`, 300_000));
console.log(`      agent: ${t1.at(-1)!.reply.slice(0, 160).replace(/\s+/g, " ")}`);
const mid = await linearPriority(ISSUE);
ok(mid === target, `Linear ${ISSUE} priority is now ${PRIORITY[mid]}`);

const t2 = await turn(c, await c.send("Undo that.", 300_000));
console.log(`      agent: ${t2.at(-1)!.reply.slice(0, 160).replace(/\s+/g, " ")}`);
ok(t2.flatMap((t) => t.calls).some((x) => x.name.includes("undo")), "the agent called Rewind's undo");
const after = await linearPriority(ISSUE);
ok(after === before, `Linear ${ISSUE} priority is back to ${PRIORITY[after]}`);

// 3. The journal, read straight from the database the deployment writes to.
const db = await connect(DB);
const { rows } = await db.query<{ status: string; target_label: string; fields: string[] }>(
  `select status, target_label, fields from rewind_journal where session_id = $1 order by seq`,
  [c.id],
);
console.log(`      journal for session ${c.id}: ${JSON.stringify(rows)}`);
ok(rows.some((r) => r.target_label === ISSUE && r.status === "rewound"), `journal: the ${ISSUE} change is marked rewound`);
ok(rows.some((r) => r.target_label === ISSUE && r.status === "verified"), "journal: the undo write is verified");
await closeAll();
