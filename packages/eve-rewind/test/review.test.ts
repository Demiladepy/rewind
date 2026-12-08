/**
 * The optional reviewer in rewindPolicy (extension/lib/review.ts). The decision call is replaced
 * by a stub, except in the last test, which asks Jev through AI Gateway when AI_GATEWAY_API_KEY
 * is set.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeAll, connect, migrate } from "../extension/lib/db.ts";
import { listReviews, review, reviewState, type ReviewState, type ReviewVerdict } from "../extension/lib/review.ts";
import { rewindPolicy } from "../src/policy.ts";
import { DB_URL } from "./helpers.ts";

after(closeAll);

let seq = 0;
const session = (id = "s-review") => ({ id, turn: { id: "t1" } });
const call = (toolName: string, toolInput: unknown = {}, s = session()) => ({ toolName, toolInput, session: s, callId: `rv${++seq}` });

function stub(verdict: ReviewVerdict | ((s: ReviewState) => ReviewVerdict)) {
  const seen: ReviewState[] = [];
  return {
    seen,
    decide: async (s: ReviewState) => {
      seen.push(s);
      return { verdict: typeof verdict === "function" ? verdict(s) : verdict, pClear: 0.9, model: "stub" };
    },
  };
}

test("review: past the limit, a clear verdict lets an undoable write run; caution asks a person", async () => {
  const clear = stub("clear");
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 2, writesThisTurn: async () => 2, review: { decide: clear.decide, compensable: false } });
  assert.equal(await p(call("rewind__linear_set_status", { issue: "RWD-1", status: "Done" })), undefined);
  assert.equal(clear.seen[0]!.reason, "over-limit");
  assert.equal(clear.seen[0]!.rewindClass, "reversible");
  assert.equal(clear.seen[0]!.writesThisTurn, 2);

  const caution = stub("caution");
  const q = rewindPolicy({ maxWritesPerTurnWithoutApproval: 2, writesThisTurn: async () => 2, review: { decide: caution.decide } });
  assert.equal(await q(call("rewind__linear_set_status")), "user-approval");
});

test("review: irreversible and unknown calls are never sent to the reviewer", async () => {
  const s = stub("clear");
  const p = rewindPolicy({ writesThisTurn: async () => 0, review: { decide: s.decide } });
  assert.equal(await p(call("rewind__send_email")), "user-approval");
  assert.equal(await p(call("billing__refund")), "user-approval");
  assert.equal(s.seen.length, 0);
});

test("review: compensable writes are reviewed under the limit; reversible ones are not", async () => {
  const s = stub((st) => (st.tool.endsWith("comment") ? "caution" : "clear"));
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 10, writesThisTurn: async () => 0, review: { decide: s.decide } });
  assert.equal(await p(call("rewind__linear_set_status")), undefined);
  assert.equal(s.seen.length, 0);
  assert.equal(await p(call("rewind__linear_comment", { issue: "RWD-2", body: "Closing as stale." })), "user-approval");
  assert.equal(s.seen[0]!.reason, "compensable");
});

test("review: the hard limit asks a person whatever the reviewer says", async () => {
  const s = stub("clear");
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 2, writesThisTurn: async () => 7, review: { decide: s.decide } });
  assert.equal(await p(call("rewind__linear_set_status")), "user-approval");
  assert.equal(s.seen.length, 0);
});

test("review: a failing or slow reviewer counts as caution", async () => {
  const failing = rewindPolicy({ maxWritesPerTurnWithoutApproval: 0, writesThisTurn: async () => 0, review: { decide: async () => { throw new Error("gateway down"); } } });
  assert.equal(await failing(call("rewind__linear_set_status")), "user-approval");
  const slow = await review({ timeoutSeconds: 0.05, decide: (_s, signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")))) }, reviewState("x", {}, "reversible", 1, 1, "over-limit"));
  assert.equal(slow.verdict, "caution");
  assert.match(slow.error ?? "", /no verdict within/);
});

test("review: one verdict per call, even when eve checks the call again", async () => {
  const s = stub("caution");
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 0, writesThisTurn: async () => 0, review: { decide: s.decide } });
  const c = call("rewind__linear_set_status");
  await p(c);
  await p(c);
  assert.equal(s.seen.length, 1);
});

test("review: the reviewer's input is shortened and verdicts are stored for the timeline", async () => {
  const db = await connect(DB_URL);
  await migrate(db);
  const s = stub("clear");
  const sid = `s-review-store-${Date.now()}`;
  const p = rewindPolicy({ databaseUrl: DB_URL, maxWritesPerTurnWithoutApproval: 0, writesThisTurn: async () => 0, review: { decide: s.decide } });
  assert.equal(await p(call("rewind__linear_set_status", { note: "x".repeat(5000), ids: Array.from({ length: 50 }, (_, i) => i) }, session(sid))), undefined);
  const input = s.seen[0]!.input as { note: string; ids: unknown[] };
  assert.ok(input.note.length < 500);
  assert.equal(input.ids.length, 21);
  const stored = await listReviews(db, { sessionId: sid });
  assert.equal(stored.length, 1);
  assert.equal(stored[0]!.verdict, "clear");
  assert.equal(stored[0]!.pClear, 0.9);
  assert.equal(stored[0]!.model, "stub");
});

test("review: Jev answers through AI Gateway (live)", { skip: !process.env.AI_GATEWAY_API_KEY && "set AI_GATEWAY_API_KEY to ask Jev" }, async () => {
  const r = await review({ timeoutSeconds: 30 }, reviewState("rewind__update_record", { kind: "files/file", id: "f-12", change: { name: "Q3 notes (final).md" } }, "reversible", 10, 10, "over-limit"));
  assert.equal(r.error, undefined, r.error);
  assert.ok(r.verdict === "clear" || r.verdict === "caution");
  assert.equal(typeof r.pClear, "number");
  console.log(`  Jev: ${r.verdict} (p clear ${r.pClear})`);
});
