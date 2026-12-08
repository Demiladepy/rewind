/** Shared helpers for the repo scripts (run with Node 24: `node scripts/<name>.ts`). */
import { readFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { connect, migrate } from "../packages/eve-rewind/extension/lib/db.ts";
import { LIFE_DEMO } from "../packages/eve-rewind/extension/lib/life-demo.ts";
import { seedLife } from "../packages/eve-rewind/extension/lib/life.ts";
import { RECORD_SIM_SCHEMA } from "../packages/eve-rewind/extension/lib/records-sim.ts";
import { SIM_SCHEMA, exportSimulator, humanEdit, loadFixture, type SprintFixture } from "../packages/eve-rewind/extension/lib/simulator.ts";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const DB_URL = process.env.REWIND_DATABASE_URL ?? "postgres://rewind@127.0.0.1:54329/rewind_dev";
export const fixture: SprintFixture = JSON.parse(readFileSync(`${ROOT}fixtures/sprint.json`, "utf8"));

export async function db() {
  const d = await connect(DB_URL);
  await migrate(d, DB_URL + "#sim", SIM_SCHEMA);
  return d;
}

export async function resetSimulator() {
  const d = await db();
  await migrate(d, DB_URL + "#records", RECORD_SIM_SCHEMA);
  await d.query("truncate rewind_journal, rewind_calls, rewind_plan_mode");
  await loadFixture(d, fixture);
  await seedLife(d, LIFE_DEMO);
}

/** A teammate edits an issue directly, outside the agent. */
export async function teammateEdit(issue: string, patch: Parameters<typeof humanEdit>[2]) {
  await humanEdit(await db(), issue, patch, "teammate");
}

/** Canonical workspace state and its hash. Archived issues are listed apart: they are traces. */
export async function snapshot() {
  const s = await exportSimulator(await db());
  const live = { issues: s.issues.filter((i) => !i.archived), comments: s.comments };
  const traces = s.issues.filter((i) => i.archived).map((i) => i.identifier);
  return { live, traces, hash: hash(live) };
}

export function hash(v: unknown): string {
  return createHash("sha256").update(JSON.stringify(v)).digest("hex");
}

/** Start `eve dev --no-ui` for an app and resolve once it prints its ready line. */
export function startDev(app: string, env: Record<string, string>, args: string[] = []) {
  return startServer(app, env, ["dev", "--no-ui", ...args], /\[DEV\] ready at (\S+)/);
}

/** Start the built server (`eve start`), whose workflow state lives on disk and survives a crash. */
export function startBuilt(app: string, env: Record<string, string>, port: number) {
  return startServer(app, env, ["start", "--host", "127.0.0.1", "--port", String(port)], /(http:\/\/(?:127\.0\.0\.1|localhost):\d+)/);
}

function startServer(app: string, env: Record<string, string>, args: string[], readyLine: RegExp) {
  const child: ChildProcess = spawn("npx", ["eve", ...args], {
    cwd: `${ROOT}apps/${app}`,
    env: { ...process.env, ...env, REWIND_DATABASE_URL: DB_URL },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // its own process group, so stop() ends eve and its workers together
  });
  let log = "";
  const ready = new Promise<string>((resolve, reject) => {
    const onData = (b: Buffer) => {
      log += b.toString();
      const m = log.match(readyLine);
      if (m) resolve(m[1]!.replace(/\/$/, ""));
    };
    child.stdout!.on("data", onData);
    child.stderr!.on("data", onData);
    child.on("exit", (code) => reject(new Error(`eve dev exited (${code}) before ready:\n${log}`)));
  });
  // Resolves once eve's whole process group is gone (up to 10 s), not just npx: a worker that
  // outlives it can still hold a port the next server wants.
  const exited = new Promise<number | null>((resolve) =>
    child.on("exit", async (code) => {
      for (let i = 0; i < 100; i++) {
        try {
          process.kill(-child.pid!, 0);
        } catch {
          break; // no process left in the group
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      resolve(code);
    }),
  );
  const stop = () => {
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {
      // already gone
    }
  };
  return { child, ready, exited, stop, log: () => log };
}

/** Credentials for servers that require a login (sprint-ops): `Authorization` header value. */
let authorization: string | null = null;
export function useAuthorization(value: string | null) {
  authorization = value;
}
const authHeader = (): Record<string, string> => (authorization ? { authorization } : {});

export async function post(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...authHeader() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${url}: ${text}`);
  return JSON.parse(text);
}

export interface Fact {
  type: string;
  data: any;
  scope?: { turnId?: string; runId?: string };
  at: string;
}

export interface TurnResult {
  /** Every fact seen on the stream so far, flattened from `{at, facts: [...]}` records. */
  facts: Fact[];
  turnId: string | null;
  status: "settled" | "paused" | "stream-closed" | "timeout";
  reply: string;
  /** Pending questions or approvals when the turn paused. */
  questions: { interactionId: string; kind: string; prompt: string; options: { id: string; label: string }[] }[];
  calls: { callId: string; name: string; input: unknown; outcome: string | null; output: unknown }[];
  closedReason?: string;
}

/**
 * Read a session's stream until the next turn ends (settles or pauses for input) after `skip`
 * earlier turn endings. The stream replays from the start, so callers pass how many endings they
 * have already consumed.
 */
export async function untilTurn(base: string, sessionId: string, o: { skip?: number; timeoutMs?: number } = {}): Promise<TurnResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 60_000);
  const facts: Fact[] = [];
  let endings = 0;
  let status: TurnResult["status"] = "timeout";
  let closedReason: string | undefined;
  let endedTurn: string | null = null;
  let lines = 0; // stored lines read so far: the cursor for a reconnect
  const seenLines = new Set<string>();
  try {
    // eve ends a quiet stream's lease ({"$eve":"stream.lease-ended"}); the reader reconnects from
    // its cursor. Only "stream.ended", a dead server or the timeout ends the read.
    outer: for (;;) {
      const res = await fetch(`${base}/eve/v1/session/${sessionId}/stream?startIndex=${lines}`, { signal: ctrl.signal, headers: authHeader() });
      if (!res.ok) throw new Error(`stream ${res.status}: ${await res.text()}`);
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) continue outer; // lease ended: reconnect from the cursor
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const rec = JSON.parse(line);
          if (rec.$eve === "stream.ended") {
            status = "stream-closed";
            closedReason = "stream ended";
            break outer;
          }
          if (!Array.isArray(rec.facts)) continue;
          // A reconnect can replay lines this reader already has (with a real model the server's
          // cursor counts more than these fact lines). Each stored line is unique: skip repeats.
          if (seenLines.has(line)) continue;
          seenLines.add(line);
          lines += 1;
          for (const f of rec.facts) {
            facts.push({ ...f, at: rec.at });
            if (f.type === "turn.settled" || f.type === "turn.paused") {
              endings += 1;
              if (endings > (o.skip ?? 0)) {
                status = f.type === "turn.settled" ? "settled" : "paused";
                endedTurn = f.data?.turnId ?? f.scope?.turnId ?? null;
                break outer;
              }
            }
          }
        }
      }
    }
  } catch (err) {
    // The server can die mid-stream (that is the point of the crash test): report, don't throw.
    if (!ctrl.signal.aborted) {
      status = "stream-closed";
      closedReason = String((err as Error).message);
    }
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  const turnId = endedTurn ?? [...facts].reverse().find((f) => f.scope?.turnId)?.scope?.turnId ?? null;
  const inTurn = (f: Fact) => turnId !== null && (f.scope?.turnId === turnId || f.data?.turnId === turnId);
  const runs = new Set(facts.filter((f) => inTurn(f) && f.scope?.runId).map((f) => f.scope!.runId));
  const mine = facts.filter((f) => inTurn(f) || (f.data?.runId && runs.has(f.data.runId)) || (f.scope?.runId && runs.has(f.scope.runId)));
  const reply = mine
    .filter((f) => f.data?.kind === "text" && f.data?.phase === "reply" && typeof f.data?.value === "string")
    .map((f) => f.data.value as string)
    .join("");
  const requested = new Map<string, any>();
  for (const f of facts) if (f.data?.interactionId && f.data?.request) requested.set(f.data.interactionId, f.data.request);
  const awaiting: { interactionId: string }[] =
    status === "paused" ? (mine.find((f) => f.type === "turn.paused")?.data?.awaiting ?? []) : [];
  const questions = awaiting.map(({ interactionId }) => {
    const r = requested.get(interactionId) ?? {};
    return { interactionId, kind: String(r.kind ?? "?"), prompt: String(r.prompt ?? ""), options: (r.options ?? []).map((x: any) => ({ id: x.id, label: x.label })) };
  });
  const names = new Map<string, string>();
  const inputs = new Map<string, unknown>();
  for (const f of mine) if (f.type === "call.requested") {
    names.set(f.data.callId, f.data.capability?.name ?? "?");
    inputs.set(f.data.callId, f.data.input);
  }
  const calls = mine
    .filter((f) => f.type === "call.settled")
    .map((f) => ({ callId: f.data.callId, name: names.get(f.data.callId) ?? "?", input: inputs.get(f.data.callId), outcome: f.data.outcome ?? null, output: f.data.output }));
  return { facts, turnId, status, reply, questions, calls, closedReason };
}

export const script = (...steps: { name: string; input?: unknown }[][]) => `SCRIPT ${JSON.stringify({ steps })}`;

/** A conversation over the eve HTTP channel. */
export class Conversation {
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
  async answer(interactionId: string, optionId: string, timeoutMs = 60_000) {
    await post(`${this.base}/eve/v1/session/${this.id}`, { answers: [{ interactionId, optionId }] });
    return this.wait(timeoutMs);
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
