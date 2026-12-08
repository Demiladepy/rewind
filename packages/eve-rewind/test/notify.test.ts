/** Undo notices (extension/lib/notify.ts): queued once, sent once, even when an answer is lost. */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { MARKER, claim, dispatch, enqueue, listOutbox, slackPort, undoNotice, type SlackPort } from "../extension/lib/notify.ts";
import { simulatorEmail } from "../extension/lib/simulator.ts";
import type { Deps, EmailPort } from "../extension/lib/types.ts";
import { freshDeps } from "./helpers.ts";

after(closeAll);

let d: Deps;
beforeEach(async () => {
  d = await freshDeps();
  await listOutbox(d.db); // creates the table once
  await d.db.query("delete from rewind_outbox");
  await d.db.query("delete from rewind_sim_email");
});

const cfg = { slack: { channelId: "C0OPS", botToken: "xoxb-test" }, email: { to: ["lead@example.com"] } };
const notice = undoNotice([
  { target: "ENG-3", result: "rewound", change: "ENG-3 priority: Medium → Low" },
  { target: "ENG-4", result: "conflict", change: "ENG-4 status: Todo → Done" },
])!;
const due = () => d.db.query("update rewind_outbox set retry_at = now() - interval '1 second'");

/** A Slack stand-in: `lose` loses the answer to that many posts after Slack has accepted them. */
function fakeSlack(o: { lose?: number; refuse?: number } = {}) {
  const posted: { channel: string; text: string; key: string; ts: string }[] = [];
  let lose = o.lose ?? 0;
  let refuse = o.refuse ?? 0;
  const port: SlackPort = {
    async post(channel, text, key) {
      if (refuse > 0) {
        refuse--;
        throw Object.assign(new Error("slack chat.postMessage: ratelimited"), { definite: true });
      }
      const ts = `${posted.length + 1}.000`;
      posted.push({ channel, text, key, ts });
      if (lose > 0) {
        lose--;
        throw new Error("socket hang up");
      }
      return { ts };
    },
    async find(channel, key) {
      const m = posted.find((p) => p.channel === channel && p.key === key);
      return m ? { ts: m.ts } : null;
    },
  };
  return { port, posted };
}

test("notice: lists what was put back and what was not; nothing undone, no notice", () => {
  assert.match(notice.subject, /^Rewind undid 1 change by the agent$/);
  assert.match(notice.text, /• ENG-3 priority: Medium → Low/);
  assert.match(notice.text, /Not undone \(1\):\n• ENG-4 status: Todo → Done \(conflict\)/);
  assert.equal(undoNotice([{ target: "x", result: "already", change: "x" }]), null);
});

test("enqueue: one row per destination; the same undo queued twice is still one", async () => {
  assert.deepEqual(await enqueue(d.db, cfg, "undo:s1:c1", notice), ["undo:s1:c1:slack", "undo:s1:c1:email"]);
  assert.deepEqual(await enqueue(d.db, cfg, "undo:s1:c1", notice), []);
  assert.equal((await listOutbox(d.db)).length, 2);
});

test("dispatch: Slack and email each sent once; a second run sends nothing", async () => {
  const s = fakeSlack();
  await enqueue(d.db, cfg, "undo:s1:c2", notice);
  assert.deepEqual(await dispatch(d.db, { slack: s.port, email: simulatorEmail(d.db) }), { sent: 2, found: 0, released: 0 });
  assert.deepEqual(await dispatch(d.db, { slack: s.port, email: simulatorEmail(d.db) }), { sent: 0, found: 0, released: 0 });
  assert.equal(s.posted.length, 1);
  assert.equal((await d.db.query("select count(*)::int n from rewind_sim_email")).rows[0]!.n, 1);
  assert.ok((await listOutbox(d.db)).every((r) => r.status === "sent" && r.providerId));
});

test("Slack accepted the post but the answer was lost: the retry finds it and does not post again", async () => {
  const s = fakeSlack({ lose: 1 });
  await enqueue(d.db, { slack: cfg.slack }, "undo:s1:c3", notice);
  assert.deepEqual(await dispatch(d.db, { slack: s.port }), { sent: 0, found: 0, released: 1 });
  await due();
  assert.deepEqual(await dispatch(d.db, { slack: s.port }), { sent: 0, found: 1, released: 0 });
  assert.equal(s.posted.length, 1, "one message in Slack");
  assert.equal((await listOutbox(d.db))[0]!.providerId, "1.000");
});

test("Slack refused the post: the retry posts it, once", async () => {
  const s = fakeSlack({ refuse: 1 });
  await enqueue(d.db, { slack: cfg.slack }, "undo:s1:c4", notice);
  assert.equal((await dispatch(d.db, { slack: s.port })).released, 1);
  assert.equal((await dispatch(d.db, { slack: s.port })).sent, 0, "not due yet");
  await due();
  assert.equal((await dispatch(d.db, { slack: s.port })).sent, 1);
  assert.equal(s.posted.length, 1);
});

test("email accepted but the answer lost: the retry finds it by its key; one email", async () => {
  const sim = simulatorEmail(d.db);
  let lose = 1;
  const flaky: EmailPort = {
    kind: "simulator",
    async send(m, key) {
      const r = await sim.send(m, key);
      if (lose-- > 0) throw new Error("timeout");
      return r;
    },
    lookup: sim.lookup,
  };
  await enqueue(d.db, { email: cfg.email }, "undo:s1:c5", notice);
  assert.equal((await dispatch(d.db, { email: flaky })).released, 1);
  await due();
  assert.equal((await dispatch(d.db, { email: flaky })).found, 1);
  assert.equal((await d.db.query("select count(*)::int n from rewind_sim_email")).rows[0]!.n, 1);
});

test("claim: two schedule runs at once never take the same row; an expired lease comes back", async () => {
  for (let i = 0; i < 6; i++) await enqueue(d.db, { slack: cfg.slack }, `undo:s2:c${i}`, notice);
  const [a, b] = await Promise.all([claim(d.db, { limit: 4 }), claim(d.db, { limit: 4 })]);
  const keys = [...a, ...b].map((r) => r.key);
  assert.equal(keys.length, 6);
  assert.equal(new Set(keys).size, 6);
  assert.equal((await claim(d.db)).length, 0, "all leased");
  await d.db.query("update rewind_outbox set lease_until = now() - interval '1 second'");
  assert.equal((await claim(d.db)).length, 6, "expired leases return");
});

test("slackPort: posts with the key in metadata and finds it in history", async () => {
  const calls: { url: string; body: any }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, body });
    if (url.endsWith("chat.postMessage")) return new Response(JSON.stringify({ ok: true, ts: "9.1" }));
    return new Response(JSON.stringify({ ok: true, messages: [{ ts: "9.1", metadata: { event_type: MARKER, event_payload: { key: "k1" } } }] }));
  }) as typeof fetch;
  const p = slackPort({ channelId: "C1", botToken: "t", apiBaseUrl: "http://slack.test/api" }, fake);
  assert.deepEqual(await p.post("C1", "hi", "k1"), { ts: "9.1" });
  assert.equal(calls[0]!.url, "http://slack.test/api/chat.postMessage");
  assert.deepEqual(calls[0]!.body.metadata, { event_type: MARKER, event_payload: { key: "k1" } });
  assert.deepEqual(await p.find("C1", "k1", new Date()), { ts: "9.1" });
  assert.equal(await p.find("C1", "k2", new Date()), null);
});
