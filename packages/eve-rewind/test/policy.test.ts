import { test } from "node:test";
import assert from "node:assert/strict";
import { rewindPolicy, classify } from "../src/policy.ts";

const session = { id: "s1", turn: { id: "t1" } };
let seq = 0;
const call = (toolName: string) => ({ toolName, session, callId: `c${++seq}` });

test("unknown tools fail closed", async () => {
  const p = rewindPolicy();
  assert.equal(await p(call("linear__update_issue")), "user-approval");
  assert.equal(await p(call("rewind__not_a_tool")), "user-approval");
  assert.equal(await p(call("billing__refund")), "user-approval");
});

test("irreversible tools need a person", async () => {
  assert.equal(await rewindPolicy()(call("rewind__send_email")), "user-approval");
});

test("reads pass through untouched", async () => {
  const p = rewindPolicy();
  assert.equal(await p(call("rewind__linear_get_issue")), undefined);
  assert.equal(await p(call("rewind__history")), undefined);
  assert.equal(await p(call("web_search")), undefined);
});

test("reversible writes run freely under the limit and gate at it", async () => {
  let n = 0;
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 3, writesThisTurn: async () => n });
  for (n = 0; n < 3; n++) assert.equal(await p(call("rewind__linear_set_status")), undefined);
  n = 3;
  assert.equal(await p(call("rewind__linear_set_status")), "user-approval");
  assert.equal(await p(call("rewind__linear_comment")), "user-approval");
});

test("parallel calls in one response count before any of them journals", async () => {
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 2, writesThisTurn: async () => 0 });
  const decisions = await Promise.all([1, 2, 3].map(() => p(call("rewind__linear_set_status"))));
  assert.deepEqual(decisions, [undefined, undefined, "user-approval"]);
});

test("a recheck of a call already let through is not counted twice", async () => {
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 1, writesThisTurn: async () => 0 });
  const c = call("rewind__linear_set_status");
  assert.equal(await p(c), undefined);
  assert.equal(await p(c), undefined);
});

test("if writes cannot be counted, the policy fails closed", async () => {
  const p = rewindPolicy({ writesThisTurn: async () => { throw new Error("db down"); } });
  assert.equal(await p(call("rewind__linear_set_status")), "user-approval");
});

test("undo and the workspace catalog pass; undo is not a gated write", async () => {
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 0, writesThisTurn: async () => 0 });
  assert.equal(await p(call("rewind__undo")), undefined);
  assert.equal(await p(call("rewind__linear_workspace")), undefined);
});

test("the explainer subagent is a read: it passes even at a zero write limit", async () => {
  assert.equal(classify("rewind__explainer"), "read");
  const p = rewindPolicy({ maxWritesPerTurnWithoutApproval: 0, writesThisTurn: async () => 0 });
  assert.equal(await p(call("rewind__explainer")), undefined);
});

test("mount name is respected", async () => {
  assert.equal(classify("undo__linear_set_status", { mount: "undo" }), "reversible");
  assert.equal(classify("rewind__linear_set_status", { mount: "undo" }), "unknown");
});

test("sandbox tools pass by default and can be gated", async () => {
  assert.equal(await rewindPolicy()(call("bash")), undefined);
  assert.equal(await rewindPolicy({ sandbox: "gate" })(call("bash")), "user-approval");
});
