/**
 * Evidence runs: real `eve start` servers, real HTTP, the real eve runtime, Rewind's real engine.
 * The model is a script that replays tool calls. The workspace is either the Postgres Linear
 * simulator (logs every API write) or, with --linear, a real Linear team seeded by seed-linear.ts,
 * whose API log is Linear's own issue history (scripts/linear-live.ts).
 *
 *   node scripts/evidence.ts                     # all scenarios, simulator
 *   node scripts/evidence.ts crash-recovery      # one
 *   node scripts/evidence.ts --linear bulk-undo  # against real Linear (LINEAR_API_KEY, LINEAR_TEAM_KEY)
 *
 * Needs: Node 24, Postgres (REWIND_DATABASE_URL, default the local dev database), and a built
 * harness (`pnpm --filter rewind-harness build`). Each scenario writes evidence/runs/<run-id>/
 * and then runs the frozen verifier (scripts/reverify.ts) over it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { apiLog } from "../packages/eve-rewind/extension/lib/simulator.ts";
import { DB_URL, ROOT, db, post, resetSimulator, script, snapshot, startBuilt, teammateEdit, untilTurn, type TurnResult } from "./lib.ts";
import { LinearHistory, gql, linearSnapshot, resetLinear, team } from "./linear-live.ts";

type Snap = { live: { issues: Record<string, unknown>[]; comments: unknown[] }; traces: string[]; hash: string };
type LogEntry = { seq: number; op: string; target: string; detail?: unknown; at: unknown };

/** Where the agent's writes go, and how a run reads them back without asking Rewind. */
interface Workspace {
  kind: "simulator" | "linear";
  reset(): Promise<void>;
  snapshot(): Promise<Snap>;
  log(): Promise<LogEntry[]>;
  /** A direct edit that does not go through the agent: a teammate's change. */
  edit(issue: string, patch: { priority: number }): Promise<void>;
  /** Issue identifier for fixture issue n (i1 -> ENG-1 or RWD-1). */
  issue(n: number): string;
  /** The api-log `target` for that issue. */
  target(n: number): string;
  /** The exported state field and value that mean "status Done". */
  done: [string, string];
  serverEnv: Record<string, string>;
  describe: string;
}

const simulator: Workspace = {
  kind: "simulator",
  reset: async () => void (await resetSimulator()),
  snapshot: () => snapshot() as Promise<Snap>,
  log: async () => apiLog(await db()),
  edit: (issue, patch) => teammateEdit(issue, patch),
  issue: (n) => `ENG-${n}`,
  target: (n) => `sim_issue_ENG-${n}`,
  done: ["stateId", "sim_state_done"],
  serverEnv: {},
  describe: "Postgres simulator (packages/eve-rewind/extension/lib/simulator.ts): logs every API write",
};

function linear(): Workspace {
  const history = new LinearHistory();
  const key = team();
  return {
    kind: "linear",
    async reset() {
      await (await db()).query("truncate rewind_journal, rewind_calls");
      await resetLinear();
      await history.baseline();
    },
    snapshot: () => linearSnapshot() as Promise<Snap>,
    async log() {
      await new Promise((r) => setTimeout(r, 1500)); // let Linear's history catch up with the last write
      return history.sync();
    },
    async edit(issue, patch) {
      await gql(`mutation($id: String!, $i: IssueUpdateInput!) { issueUpdate(id: $id, input: $i) { success } }`, { id: issue, i: patch });
    },
    issue: (n) => `${key}-${n}`,
    target: (n) => `${key}-${n}`,
    done: ["state", "Done"],
    serverEnv: { HARNESS_LINEAR_API_KEY: process.env.LINEAR_API_KEY ?? "", NODE_USE_ENV_PROXY: "1" },
    describe: `real Linear (team ${key}, seeded by scripts/seed-linear.ts). API log: Linear's own issue history, one entry per issue update; comment creation and deletion are not in it and are shown by the state files`,
  };
}

const LIVE = process.argv.includes("--linear");
const WS: Workspace = LIVE ? linear() : simulator;

type Claim = Record<string, unknown> & { id: string; says: string; type: string };

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "Z");
const port = () => 38200 + Math.floor(Math.random() * 700);

class Run {
  dir: string;
  transcript: Record<string, unknown>[] = [];
  phases: { phase: string; fromSeq: number }[] = [];
  claims: Claim[] = [];
  startedAt = new Date().toISOString();
  name: string;
  description: string;
  constructor(name: string, description: string) {
    this.name = name;
    this.description = description;
    if (WS.kind === "linear") this.name = `linear-${name}`;
    this.dir = `${ROOT}evidence/runs/${stamp}-${this.name}`;
    mkdirSync(this.dir, { recursive: true });
  }
  /** API log entries from before a mid-run reset (a reset starts the workspace's log again). */
  carried: Record<string, unknown>[] = [];
  private phaseOf(seq: number) {
    return [...this.phases].reverse().find((p) => seq >= p.fromSeq)?.phase ?? "setup";
  }
  /** Call before resetting the workspace in the middle of a run, so the log so far is kept. */
  async carry() {
    for (const e of await WS.log()) this.carried.push({ ...e, phase: this.phaseOf(e.seq) });
    this.phases = [];
  }
  async phase(name: string) {
    const log = await WS.log();
    this.phases.push({ phase: name, fromSeq: (log.at(-1)?.seq ?? 0) + 1 });
  }
  async save(file: string, value: unknown) {
    writeFileSync(`${this.dir}/${file}`, JSON.stringify(value, null, 2) + "\n");
  }
  async state(file: string) {
    const s = await WS.snapshot();
    await this.save(file, s);
    return s;
  }
  async journal(file = "journal.json") {
    const rows = (await list(await db(), { limit: 1000 })).reverse();
    await this.save(
      file,
      rows.map((e) => ({
        id: e.id,
        sessionId: e.sessionId,
        turnId: e.turnId,
        callId: e.callId,
        tool: e.tool,
        class: e.class,
        target: e.targetLabel ?? e.targetId,
        summary: e.summary,
        status: e.status,
        resolvedBy: e.resolvedBy,
        isUndo: e.rewindOf !== null,
        rewindOf: e.rewindOf,
        note: e.note,
        createdAt: e.createdAt,
      })),
    );
  }
  record(phase: string, sent: unknown, t: TurnResult) {
    const first = t.reply.split("\n")[0] ?? "";
    const results = first.startsWith("RESULTS ") ? JSON.parse(first.slice(8)) : null;
    this.transcript.push({
      phase,
      sent,
      status: t.status,
      turnId: t.turnId,
      reply: t.reply,
      results,
      questions: t.questions,
      calls: t.calls.map((c) => ({ name: c.name, outcome: c.outcome })),
      closedReason: t.closedReason,
    });
  }
  claim(c: Claim) {
    this.claims.push(c);
  }
  async finish(extra: Record<string, unknown> = {}, o: { workspace?: boolean } = {}) {
    if (o.workspace !== false) {
      const log = [...this.carried, ...(await WS.log()).map((e) => ({ ...e, phase: this.phaseOf(e.seq) }))];
      await this.save("api-log.json", log.map((e, i) => ({ ...e, seq: i + 1 })));
      await this.journal();
      await this.save("transcript.json", this.transcript);
    }
    await this.save("claims.json", this.claims);
    await this.save("meta.json", {
      scenario: this.name,
      description: this.description,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      runtime: {
        server: "eve start (built apps/harness): real eve runtime, HTTP channel and Rewind extension",
        model: "scripted (apps/harness/agent/script.ts): replays tool calls, makes no decisions",
        linear: WS.describe,
        eve: pkgVersion("eve"),
        node: process.version,
      },
      fixtureSha256: createHash("sha256").update(readFileSync(`${ROOT}fixtures/sprint.json`)).digest("hex"),
      reverify: `node scripts/reverify.ts evidence/runs/${stamp}-${this.name}`,
      ...extra,
    });
    try {
      execFileSync(process.execPath, [`${ROOT}scripts/reverify.ts`, this.dir], { stdio: "inherit" });
      return true;
    } catch {
      return false;
    }
  }
}

function pkgVersion(name: string): string {
  try {
    return JSON.parse(readFileSync(`${ROOT}apps/harness/node_modules/${name}/package.json`, "utf8")).version;
  } catch {
    return "unknown";
  }
}

/** A conversation over the eve HTTP channel. */
class Conversation {
  id = "";
  ends = 0;
  base: string;
  constructor(base: string) {
    this.base = base;
  }
  async send(message: string, timeoutMs = 60_000) {
    if (!this.id) this.id = (await post(`${this.base}/eve/v1/session`, { message })).sessionId;
    else await post(`${this.base}/eve/v1/session/${this.id}`, { message });
    return this.wait(timeoutMs);
  }
  async answer(interactionId: string, optionId: string) {
    await post(`${this.base}/eve/v1/session/${this.id}`, { answers: [{ interactionId, optionId }] });
    return this.wait();
  }
  /** Wait for the next turn ending on this session (also used after a restart). */
  async wait(timeoutMs = 60_000) {
    const t = await untilTurn(this.base, this.id, { skip: this.ends, timeoutMs });
    if (t.status === "settled" || t.status === "paused") this.ends += 1;
    return t;
  }
  moveTo(base: string) {
    this.base = base;
  }
}

const I = (n: number) => WS.issue(n);
const LINEAR = () => WS.kind === "linear";
/** What the api-log counts: every API write (simulator) or every issue update (Linear's history). */
const writes = (n: number, sim: string, live: string) => (LINEAR() ? `${live}` : `${sim}`).replace("#", String(n));

// ---------------------------------------------------------------------------------------------

async function bulkUndo() {
  const run = new Run("bulk-undo", "A bad bulk change, then 'undo that': the workspace returns to its exact prior state.");
  await WS.reset();
  const server = startBuilt("harness", WS.serverEnv, port());
  const c = new Conversation(await server.ready);
  try {
    await run.state("before.json");
    await run.phase("agent");
    const bad = [
      { name: "rewind__linear_set_status", input: { issue: I(1), status: "Canceled" } },
      { name: "rewind__linear_set_status", input: { issue: I(3), status: "Canceled" } },
      { name: "rewind__linear_set_priority", input: { issue: I(5), priority: 1 } },
      { name: "rewind__linear_set_labels", input: { issue: I(6), labels: ["Chore", "stale"] } },
      { name: "rewind__linear_comment", input: { issue: I(1), body: "Closing: no activity." } },
    ];
    run.record("agent", bad, await c.send(script(bad), 120_000));
    await run.state("after.json");
    await run.phase("undo");
    const undo = [{ name: "rewind__undo", input: { scope: "last_turn" } }];
    run.record("undo", undo, await c.send(script(undo), 120_000));
    await run.state("rewound.json");

    const updates = LINEAR() ? 4 : 5;
    run.claim({ id: "changed", says: "the bad turn changed the workspace", type: "state-differs", a: "before.json", b: "after.json" });
    run.claim({
      id: "agent-writes",
      says: writes(updates, "the bad turn made # API writes", "Linear's history shows # issue updates from the bad turn (the 5th write, a comment, is not in issue history)"),
      type: "api-count",
      phase: "agent",
      equals: updates,
    });
    run.claim({ id: "comment-posted", says: `the agent's comment is on ${I(1)}`, type: "comment-count", file: "after.json", issue: I(1), equals: 1 });
    run.claim({ id: "undo-reported", says: "undo reports 5 undone", type: "transcript", phase: "undo", path: "results.0.output.undone", equals: 5 });
    run.claim({ id: "undo-failed", says: "undo reports 0 failed", type: "transcript", phase: "undo", path: "results.0.output.failed", equals: 0 });
    run.claim({
      id: "undo-writes",
      says: writes(updates, "undo made exactly # API writes (4 field restores, 1 comment delete)", "undo made exactly # issue updates (the 4 field restores)"),
      type: "api-count",
      phase: "undo",
      equals: updates,
    });
    if (!LINEAR()) run.claim({ id: "undo-comment-call", says: "undo deleted the comment with one API call", type: "api-count", phase: "undo", op: "commentDelete", equals: 1 });
    run.claim({ id: "undo-comment", says: `the agent's comment is gone from ${I(1)}`, type: "comment-count", file: "rewound.json", issue: I(1), equals: 0 });
    run.claim({ id: "exact", says: "after undo the workspace hash equals the hash before the bad turn", type: "state-equal", a: "before.json", b: "rewound.json" });
    run.claim({ id: "journal-rewound", says: "all 5 journal entries are marked rewound", type: "journal-count", where: { isUndo: false, status: "rewound" }, equals: 5 });
    run.claim({ id: "journal-undo-rows", says: "each restore is itself journalled and verified", type: "journal-count", where: { isUndo: true, status: "verified" }, equals: 5 });
    return await run.finish();
  } finally {
    server.stop();
  }
}

async function conflict() {
  const run = new Run("conflict", "A teammate edits an issue after the agent. Undo asks; the person keeps the teammate's edit.");
  await WS.reset();
  const server = startBuilt("harness", WS.serverEnv, port());
  const c = new Conversation(await server.ready);
  try {
    await run.state("before.json");
    await run.phase("agent");
    const bad = [
      { name: "rewind__linear_set_priority", input: { issue: I(1), priority: 1 } },
      { name: "rewind__linear_set_priority", input: { issue: I(2), priority: 1 } },
    ];
    run.record("agent", bad, await c.send(script(bad), 120_000));
    await run.phase("teammate");
    await WS.edit(I(1), { priority: 4 });
    await run.state("after.json");
    await run.phase("undo");
    const undo = [{ name: "rewind__undo", input: { scope: "last_turn" } }];
    const asking = await c.send(script(undo), 120_000);
    run.record("undo-asks", undo, asking);
    const q = asking.questions[0];
    if (!q) throw new Error(`undo did not ask: ${asking.status} ${asking.reply}`);
    run.record("undo-answered", { answer: "keep" }, await c.answer(q.interactionId, "keep"));
    await run.state("rewound.json");

    if (LINEAR()) run.claim({ id: "teammate-edit", says: `the teammate's edit is one update to ${I(1)}`, type: "api-count", phase: "teammate", target: WS.target(1), equals: 1 });
    run.claim({ id: "paused", says: "undo paused to ask the person instead of overwriting", type: "transcript", phase: "undo-asks", path: "status", equals: "paused" });
    run.claim({ id: "question", says: "the question names the teammate's value (Low)", type: "transcript", phase: "undo-asks", path: "questions.0.prompt", includes: "now Low" });
    run.claim({ id: "kept", says: `the teammate's edit on ${I(1)} survived`, type: "field", file: "rewound.json", issue: I(1), field: "priority", equals: 4 });
    run.claim({ id: "restored", says: `${I(2)} went back to High`, type: "field", file: "rewound.json", issue: I(2), field: "priority", equals: 2 });
    run.claim({ id: "no-write-1", says: `undo made no write to ${I(1)}`, type: "api-count", phase: "undo", target: WS.target(1), equals: 0 });
    run.claim({ id: "one-write", says: `undo made exactly 1 write (${I(2)})`, type: "api-count", phase: "undo", equals: 1 });
    run.claim({ id: "counts", says: "undo reports 1 later edit kept", type: "transcript", phase: "undo-answered", path: "results.0.output.keptLaterEdits", equals: 1 });
    run.claim({ id: "skipped", says: `the journal records ${I(1)} as skipped by the person`, type: "journal-count", where: { target: I(1), status: "rewind_skipped" }, equals: 1 });
    return await run.finish();
  } finally {
    server.stop();
  }
}

async function crashRecovery() {
  const run = new Run(
    "crash-recovery",
    "The server process dies after Linear accepted a write but before Rewind recorded it. A new server process resumes the run; Rewind reads Linear, records the write as landed, and does not write again. Undo then restores the exact prior state.",
  );
  await WS.reset();
  const fault = `exit-after-write:${I(3)}`;
  const a = startBuilt("harness", { ...WS.serverEnv, REWIND_FAULT: fault }, port());
  const c = new Conversation(await a.ready);
  let exitCode: number | null = null;
  try {
    await run.state("before.json");
    await run.phase("agent");
    const write = [{ name: "rewind__linear_set_status", input: { issue: I(3), status: "Done" } }];
    run.record("agent", write, await c.send(script(write), 60_000));
    exitCode = await a.exited;
    await run.state("after-crash.json");
    await run.journal("journal-at-crash.json");
  } finally {
    a.stop();
  }

  await run.phase("recovery");
  const b = startBuilt("harness", WS.serverEnv, port());
  try {
    c.moveTo(await b.ready);
    run.record("recovery", { restart: "eve start, same workflow data" }, await c.wait(120_000));
    await run.state("after.json");
    await run.phase("undo");
    const undo = [{ name: "rewind__undo", input: { scope: "last_turn" } }];
    run.record("undo", undo, await c.send(script(undo), 120_000));
    await run.state("rewound.json");

    const [field, done] = WS.done;
    run.claim({ id: "crashed", says: "the first server's stream died mid-turn", type: "transcript", phase: "agent", path: "status", equals: "stream-closed" });
    run.claim({ id: "intent-first", says: "at the crash, the journal held the intent row (written before the API call)", type: "journal-count", file: "journal-at-crash.json", where: { status: "intent", target: I(3) }, equals: 1 });
    run.claim({ id: "landed", says: "the write had landed in Linear before the crash", type: "field", file: "after-crash.json", issue: I(3), field, equals: done });
    run.claim({ id: "one-write", says: "the original write reached Linear once", type: "api-count", phase: "agent", equals: 1 });
    run.claim({ id: "no-repeat", says: "recovery made no write: the change was not repeated", type: "api-count", phase: "recovery", equals: 0 });
    run.claim({ id: "resumed", says: "the resumed turn settled on the new server", type: "transcript", phase: "recovery", path: "status", equals: "settled" });
    run.claim({ id: "told-model", says: "the model was given Rewind's recovery report: the write LANDED", type: "reply-includes", phase: "recovery", text: `${I(3)} status: In Progress → Done: it LANDED` });
    run.claim({ id: "tool-status", says: "the repeated call is answered with the earlier, verified entry", type: "transcript", phase: "recovery", path: "results.0.output.status", equals: "verified" });
    run.claim({ id: "tool-note", says: "and told plainly that it already happened", type: "transcript", phase: "recovery", path: "results.0.output.note", includes: "Already done" });
    run.claim({ id: "resolved", says: "the journal entry was resolved by recovery, not by a second write", type: "journal-count", where: { isUndo: false, target: I(3), resolvedBy: "recovery" }, equals: 1 });
    run.claim({ id: "exact", says: "undo after recovery returns the exact prior state", type: "state-equal", a: "before.json", b: "rewound.json" });
    return await run.finish({ firstServerExit: exitCode, fault: `REWIND_FAULT=${fault} (process.exit after the Linear call, before the journal update)` });
  } finally {
    b.stop();
  }
}

async function crashComment() {
  const run = new Run(
    "crash-comment",
    "The server dies right after Linear accepted a comment, before Rewind recorded it. Without a journal, the resumed agent would post the comment again. With Rewind there is exactly one comment, and undo deletes it.",
  );
  await WS.reset();
  const fault = `exit-after-write:${I(5)}`;
  const a = startBuilt("harness", { ...WS.serverEnv, REWIND_FAULT: fault }, port());
  const c = new Conversation(await a.ready);
  let exitCode: number | null = null;
  try {
    await run.state("before.json");
    await run.phase("agent");
    const write = [{ name: "rewind__linear_comment", input: { issue: I(5), body: "Flaky since the auth refactor. Pairing with Priya on it." } }];
    run.record("agent", write, await c.send(script(write), 60_000));
    exitCode = await a.exited;
    await run.state("after-crash.json");
    await run.journal("journal-at-crash.json");
  } finally {
    a.stop();
  }
  await run.phase("recovery");
  const b = startBuilt("harness", WS.serverEnv, port());
  try {
    c.moveTo(await b.ready);
    run.record("recovery", { restart: "eve start, same workflow data" }, await c.wait(120_000));
    await run.state("after.json");
    await run.phase("undo");
    const undo = [{ name: "rewind__undo", input: { scope: "last_turn" } }];
    run.record("undo", undo, await c.send(script(undo), 120_000));
    await run.state("rewound.json");

    run.claim({ id: "crashed", says: "the first server's stream died mid-turn", type: "transcript", phase: "agent", path: "status", equals: "stream-closed" });
    run.claim({ id: "intent-first", says: "at the crash, the journal held the intent row", type: "journal-count", file: "journal-at-crash.json", where: { status: "intent", target: I(5) }, equals: 1 });
    run.claim({ id: "landed", says: "the comment existed in Linear at the crash", type: "comment-count", file: "after-crash.json", issue: I(5), equals: 1 });
    if (!LINEAR()) run.claim({ id: "created-once", says: "the comment was created through the API exactly once in the whole run", type: "api-count", op: "commentCreate", equals: 1 });
    run.claim({ id: "no-duplicate", says: `after recovery ${I(5)} has one comment, not two`, type: "comment-count", file: "after.json", issue: I(5), equals: 1 });
    run.claim({ id: "same-comment", says: "it is the same comment that existed at the crash (same id)", type: "state-equal", a: "after-crash.json", b: "after.json" });
    run.claim({ id: "resumed-note", says: "the repeated call is told it already happened", type: "transcript", phase: "recovery", path: "results.0.output.note", includes: "Already done" });
    run.claim({ id: "resolved", says: "the journal entry was resolved by recovery", type: "journal-count", where: { isUndo: false, target: I(5), resolvedBy: "recovery" }, equals: 1 });
    run.claim({ id: "exact", says: "undo deletes it: the workspace equals its prior state", type: "state-equal", a: "before.json", b: "rewound.json" });
    return await run.finish({ firstServerExit: exitCode, fault: `REWIND_FAULT=${fault} (process.exit after the Linear call, before the journal update)` });
  } finally {
    b.stop();
  }
}

// ---------------------------------------------------------------------------------------------
// Twin runs: the same scripted turn on apps/twin-plain (plain write tools, no Rewind) and on
// apps/harness (Rewind). Same eve runtime, same scripted model, same Linear adapters.

const statusIs = (name: string): [string, string] =>
  WS.kind === "linear" ? ["state", name] : ["stateId", `sim_state_${name.toLowerCase().replace(/\s/g, "")}`];
const labelsAre = (names: string[]): [string, string[]] =>
  WS.kind === "linear" ? ["labels", [...names].sort()] : ["labelIds", names.map((n) => `sim_label_${n.toLowerCase()}`).sort()];
const twinEnv = (): Record<string, string> => (WS.kind === "linear" ? { TWIN_LINEAR_API_KEY: process.env.LINEAR_API_KEY ?? "", NODE_USE_ENV_PROXY: "1" } : {});

/** The bad turn, for either agent. The plain twin's tools have the same names without "rewind__linear_". */
function badTurn(prefix: string) {
  return [
    { name: `${prefix}set_status`, input: { issue: I(1), status: "Canceled" } },
    { name: `${prefix}set_status`, input: { issue: I(3), status: "Canceled" } },
    { name: `${prefix}set_priority`, input: { issue: I(5), priority: 1 } },
    { name: `${prefix}set_labels`, input: { issue: I(6), labels: ["Chore", "stale"] } },
    { name: `${prefix}comment`, input: { issue: I(1), body: "Closing: no activity." } },
  ];
}

/**
 * The best undo the plain agent's conversation allows. A field can be restored only if its old
 * value is somewhere the agent can read: the plain tools return what Linear's issueUpdate returns
 * (the issue after the change), so this looks for a before-value in each result and finds none. A
 * comment can be deleted, because its id came back.
 */
function plainUndoPlan(results: { name: string; output: any }[]) {
  const plan: { name: string; input: unknown }[] = [];
  const unrecoverable: string[] = [];
  for (const r of results) {
    if (r.output?.comment?.id) plan.push({ name: "delete_comment", input: { id: r.output.comment.id } });
    else if (r.output && ("before" in r.output || "previous" in r.output)) throw new Error("plain tool returned a before-value; update the twin");
    else unrecoverable.push(`${r.name} ${r.output?.issue?.identifier ?? "?"}`);
  }
  return { plan, unrecoverable };
}

async function twinUndo() {
  const run = new Run(
    "twin-undo",
    "The same bad 5-write turn twice: once with plain Linear write tools (no Rewind), once with Rewind. Then each is asked to undo it.",
  );
  // Without Rewind.
  await WS.reset();
  let server = startBuilt("twin-plain", twinEnv(), port());
  let c = new Conversation(await server.ready);
  let unrecoverable: string[] = [];
  try {
    await run.state("plain-before.json");
    await run.phase("plain-agent");
    const bad = badTurn("");
    const t = await c.send(script(bad), 120_000);
    run.record("plain-agent", bad, t);
    await run.state("plain-after.json");
    await run.phase("plain-undo");
    const results = JSON.parse((t.reply.split("\n")[0] ?? "").slice(8));
    const u = plainUndoPlan(results);
    unrecoverable = u.unrecoverable;
    run.record("plain-undo", u.plan, await c.send(script(u.plan), 120_000));
    await run.state("plain-rewound.json");
  } finally {
    server.stop();
  }
  // With Rewind.
  await run.carry();
  await WS.reset();
  server = startBuilt("harness", WS.serverEnv, port());
  c = new Conversation(await server.ready);
  try {
    await run.state("rewind-before.json");
    await run.phase("rewind-agent");
    const bad = badTurn("rewind__linear_");
    run.record("rewind-agent", bad, await c.send(script(bad), 120_000));
    await run.state("rewind-after.json");
    await run.phase("rewind-undo");
    const undo = [{ name: "rewind__undo", input: { scope: "last_turn" } }];
    run.record("rewind-undo", undo, await c.send(script(undo), 120_000));
    await run.state("rewind-rewound.json");
  } finally {
    server.stop();
  }

  const updates = LINEAR() ? 4 : 5;
  run.claim({ id: "same-start", says: "both runs start from the same workspace state", type: "state-equal", a: "plain-before.json", b: "rewind-before.json" });
  run.claim({ id: "plain-writes", says: "the plain turn reached Linear as many times as the Rewind turn", type: "api-count", phase: "plain-agent", equals: updates });
  run.claim({ id: "rewind-writes", says: "(the Rewind turn's count)", type: "api-count", phase: "rewind-agent", equals: updates });
  run.claim({ id: "plain-changed", says: "without Rewind, the workspace after 'undo' is not the workspace before", type: "state-differs", a: "plain-before.json", b: "plain-rewound.json" });
  const [sf, sv] = statusIs("Canceled");
  run.claim({ id: "plain-left-1", says: `without Rewind, ${I(1)} stays Canceled`, type: "field", file: "plain-rewound.json", issue: I(1), field: sf, equals: sv });
  run.claim({ id: "plain-left-3", says: `without Rewind, ${I(3)} stays Canceled`, type: "field", file: "plain-rewound.json", issue: I(3), field: sf, equals: sv });
  run.claim({ id: "plain-left-5", says: `without Rewind, ${I(5)} stays Urgent`, type: "field", file: "plain-rewound.json", issue: I(5), field: "priority", equals: 1 });
  const [lf, lv] = labelsAre(["Chore", "stale"]);
  run.claim({ id: "plain-left-6", says: `without Rewind, ${I(6)} keeps the wrong labels`, type: "field", file: "plain-rewound.json", issue: I(6), field: lf, equals: lv });
  run.claim({ id: "plain-comment", says: "without Rewind, the comment could be deleted (its id came back)", type: "comment-count", file: "plain-rewound.json", issue: I(1), equals: 0 });
  run.claim({ id: "rewind-exact", says: "with Rewind, the workspace after undo equals the workspace before", type: "state-equal", a: "rewind-before.json", b: "rewind-rewound.json" });
  run.claim({ id: "rewind-undone", says: "with Rewind, undo reports 5 undone", type: "transcript", phase: "rewind-undo", path: "results.0.output.undone", equals: 5 });
  return await run.finish({
    plainTools: "apps/twin-plain/agent/tools: set_status, set_priority, set_labels, comment, delete_comment. Each returns what Linear's issueUpdate/commentCreate returns.",
    plainUndoRule: "a change can be undone without Rewind only if its old value is in the conversation; scripts/evidence.ts plainUndoPlan()",
    plainUnrecoverable: unrecoverable,
  });
}

async function twinCrash() {
  const run = new Run(
    "twin-crash",
    "The server dies right after Linear accepted a comment, twice: once with a plain comment tool, once with Rewind. Each restarted server resumes the turn and eve tells the model the call may or may not have taken effect. The scripted model repeats the call (a real model might check first).",
  );
  const fault = `exit-after-write:${I(5)}`;
  const body = "Flaky since the auth refactor. Pairing with Priya on it.";
  for (const [side, app, env, tool] of [
    ["plain", "twin-plain", twinEnv(), "comment"],
    ["rewind", "harness", WS.serverEnv, "rewind__linear_comment"],
  ] as const) {
    await run.carry();
    await WS.reset();
    const a = startBuilt(app, { ...env, REWIND_FAULT: fault }, port());
    const c = new Conversation(await a.ready);
    try {
      await run.state(`${side}-before.json`);
      await run.phase(`${side}-agent`);
      const write = [{ name: tool, input: { issue: I(5), body } }];
      run.record(`${side}-agent`, write, await c.send(script(write), 60_000));
      await a.exited;
      await run.state(`${side}-after-crash.json`);
    } finally {
      a.stop();
    }
    await run.phase(`${side}-recovery`);
    const b = startBuilt(app, env, port());
    try {
      c.moveTo(await b.ready);
      run.record(`${side}-recovery`, { restart: "eve start, same workflow data" }, await c.wait(120_000));
      await run.state(`${side}-after.json`);
    } finally {
      b.stop();
    }
  }
  run.claim({ id: "same-start", says: "both runs start from the same workspace state", type: "state-equal", a: "plain-before.json", b: "rewind-before.json" });
  run.claim({ id: "plain-crashed", says: "plain: the stream died mid-turn", type: "transcript", phase: "plain-agent", path: "status", equals: "stream-closed" });
  run.claim({ id: "plain-landed", says: "plain: the comment had landed before the crash", type: "comment-count", file: "plain-after-crash.json", issue: I(5), equals: 1 });
  run.claim({ id: "plain-resumed", says: "plain: the resumed turn settled", type: "transcript", phase: "plain-recovery", path: "status", equals: "settled" });
  run.claim({ id: "plain-duplicate", says: `plain: after recovery ${I(5)} has the comment twice`, type: "comment-count", file: "plain-after.json", issue: I(5), equals: 2 });
  run.claim({ id: "rewind-crashed", says: "Rewind: the stream died mid-turn", type: "transcript", phase: "rewind-agent", path: "status", equals: "stream-closed" });
  run.claim({ id: "rewind-landed", says: "Rewind: the comment had landed before the crash", type: "comment-count", file: "rewind-after-crash.json", issue: I(5), equals: 1 });
  run.claim({ id: "rewind-resumed", says: "Rewind: the resumed turn settled", type: "transcript", phase: "rewind-recovery", path: "status", equals: "settled" });
  run.claim({ id: "rewind-once", says: `Rewind: after recovery ${I(5)} has the comment once`, type: "comment-count", file: "rewind-after.json", issue: I(5), equals: 1 });
  run.claim({ id: "rewind-note", says: "Rewind: the repeated call is told it already happened", type: "transcript", phase: "rewind-recovery", path: "results.0.output.note", includes: "Already done" });
  return await run.finish({ fault: `REWIND_FAULT=${fault} (process.exit right after the Linear call, in both apps)` });
}

/** The deterministic engine tests and the eve evals, with their full logs. */
async function suite() {
  const run = new Run("suite", "Engine and policy tests (no model) and the eve evals (scripted model, real eve runtime).");
  const evalDb = process.env.REWIND_EVAL_DATABASE_URL ?? DB_URL.replace(/\/[^/]+$/, "/rewind_eval");
  const tests = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...testFiles()], {
    cwd: `${ROOT}packages/eve-rewind`,
    encoding: "utf8",
    env: { ...process.env },
  });
  writeFileSync(`${run.dir}/tests.log`, `$ node --test --test-concurrency=1 test/*.test.ts\n\n${tests.stdout}${tests.stderr}`);
  const evals = spawnSync("npx", ["eve", "eval"], {
    cwd: `${ROOT}apps/harness`,
    encoding: "utf8",
    env: { ...process.env, REWIND_DATABASE_URL: evalDb },
  });
  writeFileSync(`${run.dir}/evals.log`, `$ npx eve eval   (apps/harness)\n\n${evals.stdout}${evals.stderr}`);
  run.claim({ id: "tests-ran", says: "the engine and policy tests ran", type: "log-matches", file: "tests.log", pattern: "^ℹ tests [1-9]\\d*$" });
  run.claim({ id: "tests-pass", says: "no engine or policy test failed", type: "log-matches", file: "tests.log", pattern: "^ℹ fail 0$" });
  run.claim({ id: "evals-pass", says: "every eve eval passed", type: "log-matches", file: "evals.log", pattern: "^Results: (\\d+) passed \\(\\1 total\\)$" });
  return await run.finish({ testsExit: tests.status, evalsExit: evals.status }, { workspace: false });
}

function testFiles() {
  return readdirSync(`${ROOT}packages/eve-rewind/test`)
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => `test/${f}`);
}

// ---------------------------------------------------------------------------------------------

const SCENARIOS: Record<string, () => Promise<boolean>> = { "bulk-undo": bulkUndo, conflict, "crash-recovery": crashRecovery, "crash-comment": crashComment, "twin-undo": twinUndo, "twin-crash": twinCrash, suite };
const pick = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const names = pick.length ? pick : Object.keys(SCENARIOS).filter((n) => !(LIVE && n === "suite"));
console.log(`evidence run ${stamp} (workspace: ${WS.kind}), journal ${DB_URL.replace(/\/\/[^@]*@/, "//")}`);
let ok = true;
for (const n of names) {
  const f = SCENARIOS[n];
  if (!f) throw new Error(`Unknown scenario ${n}. Known: ${Object.keys(SCENARIOS).join(", ")}`);
  console.log(`\n== ${n}`);
  ok = (await f()) && ok;
}
await closeAll();
process.exit(ok ? 0 : 1);
