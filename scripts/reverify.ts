/**
 * The frozen verifier. Re-checks every claim in an evidence run from the saved files alone.
 *
 *   node scripts/reverify.ts evidence/runs/<run-id>      # one run
 *   node scripts/reverify.ts evidence/runs               # every run
 *
 * It imports nothing from Rewind, calls no model and touches no database: it reads JSON files,
 * recomputes hashes and counts, and prints PASS or FAIL per claim. It also writes verifier.txt
 * into each run. Exit code 1 if any claim fails.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Claim =
  | { id: string; says: string; type: "state-equal" | "state-differs"; a: string; b: string }
  | { id: string; says: string; type: "api-count"; phase?: string; op?: string; target?: string; equals: number }
  | { id: string; says: string; type: "journal-count"; file?: string; where: Record<string, unknown>; equals: number }
  | { id: string; says: string; type: "field"; file: string; issue: string; field: string; equals: unknown }
  | { id: string; says: string; type: "reply-includes"; phase: string; text: string }
  | { id: string; says: string; type: "transcript"; phase: string; path: string; equals?: unknown; includes?: string }
  | { id: string; says: string; type: "log-includes"; file: string; text: string }
  | { id: string; says: string; type: "comment-count"; file: string; issue: string; equals: number }
  | { id: string; says: string; type: "log-matches"; file: string; pattern: string }
  | { id: string; says: string; type: "call-count"; phase: string; name: string; outcome?: string; equals: number };

const read = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function check(dir: string, c: Claim): { ok: boolean; got: string } {
  switch (c.type) {
    case "state-equal":
    case "state-differs": {
      const a = sha(read(dir, c.a).live);
      const b = sha(read(dir, c.b).live);
      const ok = c.type === "state-equal" ? a === b : a !== b;
      return { ok, got: `${c.a} ${a.slice(0, 16)} vs ${c.b} ${b.slice(0, 16)}` };
    }
    case "api-count": {
      const log = read(dir, "api-log.json") as { phase: string; op: string; target: string }[];
      // A target the log never names would make "0 calls" true for the wrong reason.
      if (c.target && !log.some((e) => e.target === c.target)) return { ok: false, got: `target ${c.target} never appears in the log` };
      const n = log.filter((e) => (!c.phase || e.phase === c.phase) && (!c.op || e.op === c.op) && (!c.target || e.target === c.target)).length;
      return { ok: n === c.equals, got: `${n} call(s)` };
    }
    case "journal-count": {
      const rows = read(dir, c.file ?? "journal.json") as Record<string, unknown>[];
      const n = rows.filter((r) => Object.entries(c.where).every(([k, v]) => same(r[k], v))).length;
      return { ok: n === c.equals, got: `${n} row(s)` };
    }
    case "field": {
      const issue = (read(dir, c.file).live.issues as Record<string, unknown>[]).find((i) => i.identifier === c.issue);
      const v = issue?.[c.field];
      return { ok: same(v, c.equals), got: JSON.stringify(v) };
    }
    case "reply-includes": {
      const t = read(dir, "transcript.json") as { phase: string; reply: string }[];
      const reply = t.filter((x) => x.phase === c.phase).map((x) => x.reply).join("\n");
      return { ok: reply.includes(c.text), got: reply.includes(c.text) ? "found" : `not found in ${reply.length} chars` };
    }
    case "transcript": {
      const t = read(dir, "transcript.json") as Record<string, unknown>[];
      let v: unknown = t.find((x) => x.phase === c.phase);
      for (const k of c.path.split(".")) v = v == null ? undefined : (v as Record<string, unknown>)[k];
      if (c.includes !== undefined) {
        const ok = typeof v === "string" && v.includes(c.includes);
        return { ok, got: ok ? "found" : JSON.stringify(v)?.slice(0, 120) ?? "undefined" };
      }
      return { ok: same(v, c.equals), got: JSON.stringify(v) };
    }
    case "log-matches": {
      const m = readFileSync(join(dir, c.file), "utf8").match(new RegExp(c.pattern, "m"));
      return { ok: m !== null, got: m ? m[0] : "no match" };
    }
    case "comment-count": {
      const n = (read(dir, c.file).live.comments as { issue: string }[]).filter((x) => x.issue === c.issue).length;
      return { ok: n === c.equals, got: `${n} comment(s)` };
    }
    case "call-count": {
      // Tool calls in a phase, by exact tool name and, if given, outcome ("completed", "abandoned", ...).
      const t = read(dir, "transcript.json") as { phase: string; calls?: { name: string; outcome?: string }[] }[];
      const n = t.filter((x) => x.phase === c.phase).flatMap((x) => x.calls ?? []).filter((x) => x.name === c.name && (!c.outcome || x.outcome === c.outcome)).length;
      return { ok: n === c.equals, got: `${n} call(s)` };
    }
    case "log-includes": {
      const text = readFileSync(join(dir, c.file), "utf8");
      return { ok: text.includes(c.text), got: text.includes(c.text) ? "found" : "not found" };
    }
  }
}

function verify(dir: string): boolean {
  const claims = read(dir, "claims.json") as Claim[];
  const lines = [`Rewind evidence verifier: ${dir.split("/").pop()}`, `claims: ${claims.length}`, ""];
  let failed = 0;
  for (const c of claims) {
    let r: { ok: boolean; got: string };
    try {
      r = check(dir, c);
    } catch (e) {
      r = { ok: false, got: `error: ${(e as Error).message}` };
    }
    if (!r.ok) failed += 1;
    lines.push(`${r.ok ? "PASS" : "FAIL"}  ${c.id}: ${c.says}  [${r.got}]`);
  }
  lines.push("", failed === 0 ? `all ${claims.length} claims hold` : `${failed} of ${claims.length} claims FAILED`);
  const text = lines.join("\n") + "\n";
  writeFileSync(join(dir, "verifier.txt"), text);
  process.stdout.write(text + "\n");
  return failed === 0;
}

const target = resolve(process.argv[2] ?? "evidence/runs");
const dirs = existsSync(join(target, "claims.json"))
  ? [target]
  : readdirSync(target)
      .map((d) => join(target, d))
      .filter((d) => statSync(d).isDirectory() && existsSync(join(d, "claims.json")))
      .sort();
if (dirs.length === 0) {
  console.error(`No evidence runs with claims.json under ${target}`);
  process.exit(1);
}
const ok = dirs.map(verify).every(Boolean);
process.exit(ok ? 0 : 1);
