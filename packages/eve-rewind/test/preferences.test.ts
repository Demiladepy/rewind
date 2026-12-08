/** Undo preferences (extension/lib/preferences.ts): saved per scope, enforced per person by rewindPolicy. */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { closeAll, connect } from "../extension/lib/db.ts";
import { addPreference, listPreferences, preferencesText, removePreference, rulesFor } from "../extension/lib/preferences.ts";
import type { Db } from "../extension/lib/types.ts";
import { rewindPolicy } from "../src/policy.ts";
import { DB_URL } from "./helpers.ts";

after(closeAll);

let db: Db;
beforeEach(async () => {
  db = await connect(DB_URL);
  await listPreferences(db, { scopeKey: "x" }); // creates the table once
  await db.query("delete from rewind_preferences");
});

const ME = "slack:T1:U1";
const session = (principalId: string | null = ME) => ({ id: "s1", turn: { id: "t1" }, auth: { current: principalId ? { principalId } : null } });
let seq = 0;
const call = (toolName: string, toolInput: unknown, principalId: string | null = ME) => ({ toolName, toolInput, session: session(principalId), callId: `p${++seq}` });
const policy = () => rewindPolicy({ databaseUrl: DB_URL, writesThisTurn: async () => 0 });

test("add: normalised, kept once per scope; remove keeps the row but ends the rule", async () => {
  const a = await addPreference(db, { scopeKey: "k1", principal: ME, kind: "never_touch", match: " ENG-1 " });
  assert.equal(a.created, true);
  assert.equal(a.preference.match, "eng-1");
  assert.equal((await addPreference(db, { scopeKey: "k1", principal: ME, kind: "never_touch", match: "eng-1" })).created, false);
  assert.equal((await listPreferences(db, { scopeKey: "k1" })).length, 1);
  assert.equal(await removePreference(db, "other-scope", a.preference.id), null, "another scope cannot remove it");
  assert.ok(await removePreference(db, "k1", a.preference.id));
  assert.equal((await listPreferences(db, { principal: ME })).length, 0);
  assert.equal((await db.query("select count(*)::int n from rewind_preferences")).rows[0]!.n, 1);
});

test("rulesFor: tool names and input strings, word-bounded", () => {
  const prefs = [
    { id: "p1", scopeKey: "k", principal: ME, kind: "never_touch" as const, match: "eng-1", note: null, createdAt: "" },
    { id: "p2", scopeKey: "k", principal: ME, kind: "ask_first" as const, match: "priority", note: null, createdAt: "" },
    { id: "p3", scopeKey: "k", principal: ME, kind: "never_touch" as const, match: "finance", note: null, createdAt: "" },
  ];
  assert.deepEqual(rulesFor(prefs, "rewind__linear_set_status", { issue: "ENG-1", status: "Done" }).deny.map((p) => p.id), ["p1"]);
  assert.equal(rulesFor(prefs, "rewind__linear_set_status", { issue: "ENG-12" }).deny.length, 0, "ENG-12 is not ENG-1");
  assert.deepEqual(rulesFor(prefs, "rewind__linear_set_priority", { issue: "ENG-2", priority: "Urgent" }).ask.map((p) => p.id), ["p2"]);
  assert.deepEqual(rulesFor(prefs, "rewind__update_record", { kind: "sheet_row", fields: { sheet: "Finance Q4" } }).deny.map((p) => p.id), ["p3"]);
  assert.equal(rulesFor(prefs, "rewind__update_record", { id: "1AbcSheetId" }).deny.length, 0, "an id alone is not the name");
  // Trial 1 of the end-to-end run: the model saved the tool's own name as the match.
  const byName = [{ ...prefs[1]!, match: "linear_set_priority" }];
  assert.equal(rulesFor(byName, "rewind__linear_set_priority", { issue: "ENG-3", priority: "Urgent" }).ask.length, 1);
  assert.equal(rulesFor(byName, "rewind__linear_set_status", { issue: "ENG-3" }).ask.length, 0);
});

test("policy: never-touch denies with the reason; ask-first asks; others run", async () => {
  await addPreference(db, { scopeKey: "k1", principal: ME, kind: "never_touch", match: "ENG-1", note: "release tracker" });
  await addPreference(db, { scopeKey: "k1", principal: ME, kind: "ask_first", match: "email" });
  const p = policy();
  const denied = await p(call("rewind__linear_set_status", { issue: "ENG-1", status: "Done" }));
  assert.equal(typeof denied === "object" && denied?.type, "denied");
  assert.match((denied as { reason: string }).reason, /never to touch "eng-1".*release tracker/);
  assert.equal(await p(call("rewind__linear_set_status", { issue: "ENG-2", status: "Done" })), undefined);
  assert.equal(await p(call("rewind__send_email", { to: ["a@b.c"] })), "user-approval");
  assert.equal(await p(call("rewind__linear_get_issue", { issue: "ENG-1" })), undefined, "reads are not held to the rules");
  assert.equal(await p(call("rewind__undo", { scope: "turn", issue: "ENG-1" })), undefined, "undo is not held to the rules");
});

test("policy: rules bind the person who set them, not someone else in the session", async () => {
  await addPreference(db, { scopeKey: "k1", principal: ME, kind: "never_touch", match: "ENG-1" });
  const p = policy();
  assert.equal(await p(call("rewind__linear_set_status", { issue: "ENG-1" }, "slack:T1:U2")), undefined);
  assert.equal(await p(call("rewind__linear_set_status", { issue: "ENG-1" }, null)), undefined);
});

test("policy: the slot's own tools pass; preferences: false turns enforcement off", async () => {
  await addPreference(db, { scopeKey: "k1", principal: ME, kind: "never_touch", match: "ENG-1" });
  assert.equal(await policy()(call("undo-preferences__forget", { id: "pref_x" })), undefined);
  assert.equal(await policy()(call("undo-preferences__remember", { kind: "ask_first", match: "eng-1" })), undefined);
  const off = rewindPolicy({ databaseUrl: DB_URL, writesThisTurn: async () => 0, preferences: false });
  assert.equal(await off(call("rewind__linear_set_status", { issue: "ENG-1" })), undefined);
});

test("policy: rules that cannot be read fail closed", async () => {
  const p = rewindPolicy({ databaseUrl: "postgres://rewind@127.0.0.1:1/nowhere", writesThisTurn: async () => 0 });
  assert.equal(await p(call("rewind__linear_set_status", { issue: "ENG-2" })), "user-approval");
});

test("recall text: says the rules are enforced and are data, lists ids", () => {
  assert.match(preferencesText([]), /none saved/);
  const t = preferencesText([{ id: "p1", scopeKey: "k", principal: ME, kind: "never_touch", match: "finance", note: "the Finance sheet", createdAt: "" }]);
  assert.match(t, /enforces them/);
  assert.match(t, /\[p1\] never touch "finance" \(the Finance sheet\)/);
});
