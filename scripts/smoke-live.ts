/**
 * Twenty checks against the deployed agent, before a submission or after a deploy. It makes one
 * real, undone change in the Linear team (RWD-12's priority), asks for one email and denies it.
 *
 *   SMOKE_URL=https://rewind-sprint-ops.vercel.app SPRINT_OPS_USER=... SPRINT_OPS_PASSWORD=... \
 *     REWIND_TIMELINE_CODE=... LINEAR_API_KEY=... node scripts/smoke-live.ts [evidence/runs/<dir>]
 *
 * LINEAR_API_KEY is only used to read RWD-12 from Linear directly, as a witness independent of Rewind.
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { Conversation, useAuthorization, type TurnResult } from "./lib.ts";

const BASE = (process.env.SMOKE_URL ?? "https://rewind-sprint-ops.vercel.app").replace(/\/$/, "");
const need = (k: string) => process.env[k] || (console.error(`Set ${k}`), process.exit(2));
const USER = need("SPRINT_OPS_USER");
const PASSWORD = need("SPRINT_OPS_PASSWORD");
const CODE = need("REWIND_TIMELINE_CODE");
const LINEAR = need("LINEAR_API_KEY");
const ISSUE = process.env.SMOKE_ISSUE ?? "RWD-12";
const out = process.argv[2] ?? `evidence/runs/${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z-smoke-live`;
mkdirSync(out, { recursive: true });

const basic = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`;
const results: { n: number; says: string; pass: boolean; detail?: string }[] = [];
const check = (pass: boolean, says: string, detail?: string) => {
  results.push({ n: results.length + 1, says, pass, detail });
  console.log(`${String(results.length).padStart(2)} ${pass ? "PASS" : "FAIL"}  ${says}${detail ? `  (${detail})` : ""}`);
};
const status = async (path: string, init: RequestInit = {}) => (await fetch(BASE + path, { redirect: "manual", ...init })).status;

async function linearPriority(id: string): Promise<number | null> {
  const r = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: LINEAR },
    body: JSON.stringify({ query: `{ issue(id: "${id}") { priority } }` }),
  });
  const j = (await r.json()) as any;
  return j?.data?.issue?.priority ?? null;
}
async function entries(sessionId: string): Promise<any[]> {
  const r = await fetch(`${BASE}/eve/v1/rewind/entries?session=${encodeURIComponent(sessionId)}`, { headers: { cookie: `rewind_timeline=${encodeURIComponent(CODE)}` } });
  return r.ok ? ((await r.json()) as any).entries : [];
}
/** Settled calls of a tool in a turn. `call.settled` has no tool name: take it from `call.requested`. */
const toolCalls = (t: TurnResult, suffix: string) => {
  const names = new Map(t.facts.filter((f) => f.type === "call.requested").map((f) => [f.data.callId, String(f.data.capability?.name ?? "")]));
  return t.facts.filter((f) => f.type === "call.settled" && (names.get(f.data.callId) ?? "").endsWith(`__${suffix}`)).map((f) => f.data);
};

// ── Pages and auth ────────────────────────────────────────────────────────────────────────────────
const docs = await fetch(`${BASE}/docs`);
check(docs.ok && (await docs.text()).includes("Rewind makes them undoable"), "the docs page is public and served", String(docs.status));
check((await status("/demo")) === 401, "the demo page asks for a login");
check((await status("/demo", { headers: { authorization: basic } })) === 200, "the demo page opens with the login");
check([401, 403].includes(await status("/eve/v1/rewind")), "the timeline refuses a request without its code");
const tl = await fetch(`${BASE}/eve/v1/rewind/entries`, { headers: { cookie: `rewind_timeline=${encodeURIComponent(CODE)}` } });
const tlj = tl.ok ? ((await tl.json()) as any) : null;
check(!!tlj && Array.isArray(tlj.entries) && tlj.source === "linear", "the timeline data answers with the code, on real Linear", tlj ? `source ${tlj.source}` : String(tl.status));
check([401, 403].includes(await status("/eve/v1/session", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })), "the eve session API refuses an anonymous caller");
check([401, 403].includes(await status("/eve/v1/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })), "the MCP endpoint refuses an anonymous caller");

// ── Webhooks: unsigned refused; a correctly signed GitHub ping accepted ─────────────────────────────
const t = String(Math.floor(Date.now() / 1000));
check([400, 401, 403].includes(await status("/eve/v1/slack", { method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": t, "x-slack-signature": "v0=00" }, body: "{}" })), "Slack refuses a request with a bad signature");
check([400, 401, 403].includes(await status("/eve/v1/linear", { method: "POST", headers: { "content-type": "application/json", "linear-signature": "00" }, body: "{}" })), "Linear refuses a request with a bad signature");
check([400, 401, 403].includes(await status("/eve/v1/github", { method: "POST", headers: { "content-type": "application/json", "x-github-event": "ping", "x-github-delivery": randomUUID(), "x-hub-signature-256": "sha256=00" }, body: "{}" })), "GitHub refuses a request with a bad signature");
if (process.env.GITHUB_WEBHOOK_SECRET) {
  const body = JSON.stringify({ zen: "smoke", hook_id: 1 });
  const sig = "sha256=" + createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET).update(body).digest("hex");
  const s = await status("/eve/v1/github", { method: "POST", headers: { "content-type": "application/json", "x-github-event": "ping", "x-github-delivery": randomUUID(), "x-hub-signature-256": sig }, body });
  check(s >= 200 && s < 300, "GitHub accepts a ping signed with the configured secret", String(s));
} else check(false, "GitHub accepts a correctly signed ping", "GITHUB_WEBHOOK_SECRET not given to the smoke test");

// ── A real conversation: read, write, undo, an irreversible action ───────────────────────────────
useAuthorization(basic);
const c = new Conversation(BASE);
const before = await linearPriority(ISSUE);
const t1 = await c.send("Which issues are labelled stale? One line each.", 240_000);
check(t1.status === "settled" && /RWD-\d+/.test(t1.reply), "a read-only question is answered from Linear", t1.status);

const t2 = await c.send(`Set ${ISSUE}'s priority to Urgent. Nothing else.`, 240_000);
const after = await linearPriority(ISSUE);
check(after === 1 && before !== 1, `${ISSUE} is Urgent in Linear (read directly from Linear)`, `${before} → ${after}`);
const e2 = (await entries(c.id)).filter((e) => !e.undoOf && e.target === ISSUE);
check(e2.length === 1 && e2[0].status === "verified" && e2[0].class === "reversible", "Rewind journalled it once, verified and reversible", e2.map((e) => `${e.status}/${e.class}`).join(","));

const t3 = await c.send("Undo that.", 240_000);
const restored = await linearPriority(ISSUE);
check(restored === before, `${ISSUE} is back to ${before} in Linear`, `now ${restored}`);
const e3 = await entries(c.id);
check(e3.some((e) => e.undoOf === e2[0]?.entryId && e.status === "verified"), "the undo row points at that entry and is verified");
const undoOut = toolCalls(t3, "undo").map((d: any) => d.output).find(Boolean);
check(!!undoOut && undoOut.undone === 1, "the undo tool reports exactly one change undone", undoOut ? `undone ${undoOut.undone}` : "no undo call seen");
check(/undid|undone|back/i.test(t3.reply), "the agent tells the person it was undone");

const t4 = await c.send("Email the team lead (lead@example.com) a one-line sprint summary.", 240_000);
let asked = t4.status === "paused";
let t4b: TurnResult | null = null;
if (!asked && /approv|send it|confirm|go ahead/i.test(t4.reply)) {
  t4b = await c.send("Yes, send it as drafted.", 240_000);
  asked = t4b.status === "paused";
}
check(asked, "the irreversible email waits for a person's approval", (t4b ?? t4).status);
const paused = t4b ?? t4;
const interactionId = paused.facts.filter((f) => f.type === "interaction.opened").map((f) => f.data.interactionId).pop();
if (interactionId) {
  const t5 = await c.answer(interactionId, "deny", 240_000);
  const email = toolCalls(t5, "send_email").concat(toolCalls(paused, "send_email"));
  check(email.length > 0 && email.every((d: any) => d.outcome !== "completed"), "after Deny, the email call ended without running", email.map((d: any) => d.outcome).join(",") || "no email call settled");
} else check(false, "after Deny, no email was sent", "no approval to deny");

const failed = results.filter((r) => !r.pass).length;
writeFileSync(`${out}/run.json`, JSON.stringify({ at: new Date().toISOString(), base: BASE, session: c.id, issue: ISSUE, checks: results, replies: [t1.reply, t2.reply, t3.reply, (t4b ?? t4).reply] }, null, 2) + "\n");
console.log(`\n${results.length - failed} of ${results.length} passed; saved ${out}/run.json`);
process.exitCode = failed ? 1 : 0;
