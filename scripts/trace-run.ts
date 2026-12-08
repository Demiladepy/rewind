/**
 * Do Rewind's spans land inside eve's trace? Starts the scripted harness agent with an
 * OpenTelemetry destination that writes every exported span to a file
 * (apps/harness/agent/instrumentation/capture.ts), makes two writes and an undo on the
 * simulator, then checks where Rewind's spans sit in the trace tree.
 *
 *   REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_trace node scripts/trace-run.ts [evidence/runs/<dir>]
 *
 * It resets the simulator, which empties the journal: give it a database of its own, never one
 * another run is using.
 *
 * Needs a built harness (`pnpm --filter rewind-harness build`) and the local Postgres.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Conversation, DB_URL, ROOT, resetSimulator, script, startBuilt } from "./lib.ts";

type S = { name: string; traceId: string; spanId: string; parentSpanId: string | null; scope: string | null; attributes: Record<string, unknown> };

const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-trace`;
mkdirSync(out, { recursive: true });
const file = `${ROOT}${out}/spans.jsonl`;
if (existsSync(file)) rmSync(file);

if (!process.env.REWIND_DATABASE_URL || /rewind_(dev|test)$/.test(DB_URL)) {
  console.error("Set REWIND_DATABASE_URL to a database used by nothing else (e.g. .../rewind_trace): this run empties the journal.");
  process.exit(2);
}
await resetSimulator();
const server = startBuilt("harness", { REWIND_TRACE_FILE: file, REWIND_DATABASE_URL: DB_URL }, 3417);
const c = new Conversation(await server.ready);
try {
  await c.send(
    script([
      { name: "rewind__linear_set_status", input: { issue: "ENG-1", status: "Canceled" } },
      { name: "rewind__linear_comment", input: { issue: "ENG-1", body: "Closing: no activity." } },
    ]),
    120_000,
  );
  await c.send(script([{ name: "rewind__undo", input: { scope: "last_turn" } }]), 120_000);
  await new Promise((r) => setTimeout(r, 8_000)); // let the batch processor export
} finally {
  server.stop();
  await server.exited;
}

const spans: S[] = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const byId = new Map(spans.map((s) => [s.spanId, s]));
const rewind = spans.filter((s) => s.scope === "eve-rewind");
const rows = rewind.map((s) => {
  const parent = s.parentSpanId ? byId.get(s.parentSpanId) : undefined;
  return { span: s.name, parent: parent?.name ?? (s.parentSpanId ? "(parent not exported)" : "(root)"), sameTrace: parent ? parent.traceId === s.traceId : null, attributes: s.attributes };
});
const checks = [
  { says: "eve exported spans to the destination", pass: spans.length > 0 },
  { says: "Rewind emitted spans", pass: rewind.length > 0 },
  { says: "every Rewind span has an eve span as its parent", pass: rows.length > 0 && rows.every((r) => !r.parent.startsWith("(")) },
  { says: "journal intent and verified spans sit under the tool's execute_tool span", pass: rows.some((r) => r.span === "rewind.journal intent" && r.parent.startsWith("execute_tool")) && rows.some((r) => r.span === "rewind.journal verified" && r.parent.startsWith("execute_tool")) },
  // eve runs a workflow tool (rewind__undo) in a workflow of its own, with its own trace: the undo
  // spans sit under that workflow's step, and carry the undo tool call's id, which joins them to
  // the turn's `execute_tool rewind__undo` span.
  { says: "each undo is a span in the undo tool's run: under the tool's own span, or under its workflow step with the tool call's id", pass: undoPlaced() },
  { says: "no span carries a before/after value or summary", pass: rewind.every((s) => !Object.keys(s.attributes).some((k) => /before|after|summary|label|body/.test(k))) },
];
function undoPlaced() {
  const undos = rewind.filter((s) => s.name.startsWith("rewind.undo"));
  const calls = new Set(spans.filter((s) => s.name === "execute_tool rewind__undo").map((s) => s.attributes["gen_ai.tool.call.id"]));
  return undos.length === 2 && undos.every((u) => {
    const parent = u.parentSpanId ? byId.get(u.parentSpanId) : undefined;
    if (parent?.name === "execute_tool rewind__undo") return true;
    return !!parent?.name.startsWith("step.execute") && calls.has(u.attributes["gen_ai.tool.call.id"]);
  });
}
for (const r of rows) console.log(`${r.span.padEnd(28)} ← ${r.parent}`);
console.log("");
for (const k of checks) console.log(`${k.pass ? "PASS" : "FAIL"}  ${k.says}`);
writeFileSync(`${out}/rewind-spans.json`, JSON.stringify({ total: spans.length, rewind: rows, checks }, null, 2) + "\n");
console.log(`\n${spans.length} spans exported; saved ${out}/`);
process.exit(checks.every((k) => k.pass) ? 0 : 1);
