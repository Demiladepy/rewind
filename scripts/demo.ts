/**
 * `pnpm demo`: the Rewind story, end to end, on your machine, with no model key and no Linear
 * account. A real `eve start` server runs the harness agent (scripted model) against the built-in
 * Linear simulator; this script plays the person and prints the board after each act. Open the
 * timeline URL it prints to watch the journal fill in.
 *
 *   REWIND_DATABASE_URL=postgres://... pnpm demo            # runs straight through
 *   REWIND_DATABASE_URL=postgres://... pnpm demo --step     # waits for Enter between acts
 *   REWIND_DATABASE_URL=postgres://... pnpm demo --hold     # keeps the server up afterwards
 *
 * Needs a built workspace (`pnpm build`). It resets the simulator and the journal in that database.
 */
import { createInterface } from "node:readline/promises";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { apiLog, simulatorLinear } from "../packages/eve-rewind/extension/lib/simulator.ts";
import { Conversation, db, resetSimulator, script, startBuilt, teammateEdit, type TurnResult } from "./lib.ts";

const STEP = process.argv.includes("--step");
const HOLD = process.argv.includes("--hold"); // keep the server up after the story (for the timeline)
const PORT = Number(process.env.DEMO_PORT ?? 3311);
const CODE = process.env.DEMO_TIMELINE_CODE ?? "rewind-demo";
const SHOW = ["ENG-1", "ENG-2", "ENG-3", "ENG-5", "ENG-6", "ENG-12"];

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
};

const rl = STEP ? createInterface({ input: process.stdin, output: process.stdout }) : null;
async function act(title: string, said: string) {
  console.log(`\n${c.bold(`── ${title} `.padEnd(78, "─"))}`);
  if (rl) await rl.question(c.dim("   press Enter to run "));
  console.log(`${c.cyan("person:")} ${said}`);
}

const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"];
type Row = { id: string; status: string; assignee: string; labels: string; priority: string; comments: number };
let last = new Map<string, Row>();

async function board(note?: string) {
  const d = await db();
  const linear = simulatorLinear(d);
  const cat = await linear.catalog();
  const comments = await d.query<{ issue: string; n: string }>(
    `select i.identifier as issue, count(*) as n from rewind_sim_comment c join rewind_sim_issue i on i.id = c.issue_id where c.deleted_at is null group by 1`,
  );
  const count = new Map(comments.rows.map((r) => [r.issue, Number(r.n)]));
  const rows: Row[] = [];
  for (const id of SHOW) {
    const i = (await linear.getIssue(id))!;
    rows.push({
      id,
      status: i.stateName ?? "",
      assignee: i.assigneeId ? (cat.users.find((u) => u.id === i.assigneeId)?.name ?? "?") : "unassigned",
      labels: i.labelNames.join(", "),
      priority: PRIORITY[i.priority] ?? String(i.priority),
      comments: count.get(id) ?? 0,
    });
  }
  const cols: (keyof Row)[] = ["id", "status", "assignee", "labels", "priority", "comments"];
  const w = [8, 13, 12, 20, 12, 8];
  console.log(c.dim(`   ${cols.map((k, n) => String(k).padEnd(w[n]!)).join("")}${note ? `  ${note}` : ""}`));
  for (const r of rows) {
    const prev = last.get(r.id);
    const cells = cols.map((k, n) => {
      const v = String(r[k]).padEnd(w[n]!);
      return prev && prev[k] !== r[k] ? c.yellow(v) : v;
    });
    console.log(`   ${cells.join("")}`);
  }
  last = new Map(rows.map((r) => [r.id, r]));
}

function agent(t: TurnResult) {
  const first = t.reply.split("\n")[0] ?? "";
  if (first.startsWith("RESULTS ")) {
    for (const r of JSON.parse(first.slice(8)) as { name: string; isError: boolean; output: any }[]) {
      const o = r.output ?? {};
      if (r.name.endsWith("undo")) {
        const parts = [`undone ${o.undone}`, o.keptLaterEdits ? `kept ${o.keptLaterEdits} later edit(s)` : "", o.notUndoable ? `${o.notUndoable} cannot be undone` : ""];
        console.log(`${c.green("rewind:")} ${parts.filter(Boolean).join(", ")}`);
        for (const x of o.results ?? []) console.log(`   ${x.result === "rewound" ? c.green("↺") : c.yellow("•")} ${x.detail ?? x.change ?? x.summary ?? ""}`);
      } else {
        const tag = o.class === "irreversible" ? c.red("irreversible") : o.class === "compensable" ? c.yellow("compensable") : c.green(o.class ?? "");
        console.log(`${c.green("rewind:")} ${o.summary ?? JSON.stringify(o).slice(0, 100)}  ${c.dim(`[${o.status}]`)} ${tag}${o.note ? `\n   ${c.dim(o.note)}` : ""}`);
      }
    }
  }
  const report = t.reply.indexOf("REPORT ");
  if (report >= 0) console.log(`${c.green("told the model:")}\n${c.dim(t.reply.slice(report + 7).split("\n").map((l) => `   ${l}`).join("\n"))}`);
}

const env = { HARNESS_TIMELINE_CODE: CODE };
let server = startBuilt("harness", env, PORT);
try {
  await resetSimulator();
  const base = await server.ready;
  console.log(c.bold("\nRewind demo") + c.dim("  (eve start + Rewind + Linear simulator; the model is a script)"));
  console.log(`timeline: ${c.cyan(`${base}/eve/v1/rewind?code=${CODE}`)}\n`);
  await board("the sprint, before");
  const chat = new Conversation(base);

  await act("1. A bad bulk change", '"Clean up the sprint: close stale issues, rebalance Dana\'s load."');
  agent(
    await chat.send(
      script([
        { name: "rewind__linear_set_status", input: { issue: "ENG-1", status: "Canceled" } },
        { name: "rewind__linear_set_status", input: { issue: "ENG-3", status: "Canceled" } },
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-5", assignee: "Sam Okoro" } },
        { name: "rewind__linear_set_labels", input: { issue: "ENG-6", labels: ["Chore", "stale"] } },
        { name: "rewind__linear_comment", input: { issue: "ENG-1", body: "Closing: no activity." } },
      ]),
    ),
  );
  await board("ENG-1 and ENG-3 were active. Wrong.");

  await act("2. Undo", '"Undo that."');
  agent(await chat.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }])));
  await board("back exactly as it was");

  await act("3. A teammate edits after the agent", '"Give ENG-1 and ENG-2 to Sam."  …then Priya takes ENG-1 herself.');
  agent(
    await chat.send(
      script([
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-1", assignee: "Sam Okoro" } },
        { name: "rewind__linear_set_assignee", input: { issue: "ENG-2", assignee: "Sam Okoro" } },
      ]),
    ),
  );
  await teammateEdit("ENG-1", { assigneeId: "sim_user_priya" });
  console.log(c.dim("   (Priya re-assigns ENG-1 to herself in Linear)"));
  await board();
  console.log(`${c.cyan("person:")} "Undo that."`);
  const asking = await chat.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }]));
  const q = asking.questions[0];
  if (!q) throw new Error(`undo did not ask: ${asking.reply}`);
  console.log(`${c.yellow("rewind asks:")} ${q.prompt.split("\n").join("\n   ")}`);
  console.log(`   options: ${q.options.map((o) => o.label).join(" / ")}`);
  console.log(`${c.cyan("person:")} keep their edit`);
  agent(await chat.answer(q.interactionId, "keep"));
  await board("Priya's edit survived; ENG-2 went back");

  await act("4. Something that cannot be undone", '"Email the stakeholder the summary."');
  const card = await chat.send(
    script([{ name: "rewind__send_email", input: { to: ["lead@example.com"], subject: "Sprint summary", text: "ENG-2 is back with Dana. No issues were closed." } }]),
  );
  const approval = card.questions[0];
  if (!approval) throw new Error(`no approval card: ${card.reply}`);
  console.log(`${c.yellow("approval card:")} ${approval.prompt.split("\n").join("\n   ")}`);
  console.log(`${c.cyan("person:")} approve`);
  agent(await chat.answer(approval.interactionId, "approve"));
  console.log(`${c.cyan("person:")} "Can you undo the email?"`);
  agent(await chat.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }])));

  await act("5. The server dies mid-write", '"Mark ENG-12 done."  …and the process is killed right after Linear accepts it.');
  server.stop();
  await server.exited;
  const doomed = startBuilt("harness", { ...env, REWIND_FAULT: "exit-after-write:ENG-12" }, PORT);
  chat.moveTo(await doomed.ready);
  const cut = await chat.send(script([{ name: "rewind__linear_set_status", input: { issue: "ENG-12", status: "Done" } }]), 45_000);
  await doomed.exited;
  console.log(`   ${c.red(`the server process exited right after the write; the turn's stream ${cut.status === "stream-closed" ? "was cut" : `ended: ${cut.status}`}`)}`);
  await board("the write landed; nothing recorded it");
  console.log(c.dim("   restarting the server; eve resumes the turn and tells the model the call may or may not have run"));
  server = startBuilt("harness", env, PORT);
  chat.moveTo(await server.ready);
  agent(await chat.wait(60_000));
  const eng12 = (await simulatorLinear(await db()).getIssue("ENG-12"))!.id;
  const updates = (await apiLog(await db())).filter((e) => e.op === "issueUpdate" && e.target === eng12).length;
  await board(`Linear API log: ${updates} update(s) to ENG-12 in the whole demo`);

  console.log(`\n${c.bold("Done.")} The timeline has every entry: ${c.cyan(`${base}/eve/v1/rewind?code=${CODE}`)}`);
  if (rl) await rl.question(c.dim("Press Enter to stop the server. "));
  else if (HOLD) {
    console.log(c.dim("Holding the server; stop with Ctrl+C."));
    await new Promise<void>((resolve) => process.once("SIGINT", () => resolve()));
  }
} finally {
  server.stop();
  rl?.close();
  await closeAll();
}
