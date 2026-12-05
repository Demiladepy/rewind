/**
 * The everyday-records flow with a real model, on the Postgres stand-in: sprint-ops runs here
 * (`eve start`) with `life: { simulator: true }`. The script talks to it as a person would:
 *
 *   1. asks what is on the calendar (read only),
 *   2. asks to SEE a plan first: move the dentist, archive two newsletters, draft a reply to Ada,
 *      then clicks "Apply all" on the plan card,
 *   3. asks to undo everything after the dentist move (the newsletters and the draft come back,
 *      the dentist move stays).
 *
 * It checks the stand-in after each step and prints what the agent called. The model is real, so
 * wording and call order differ between runs; the checks are on the records, not the words.
 *
 *   pnpm --filter sprint-ops build   # with SPRINT_OPS_MODEL set, as for the free tier
 *   AI_GATEWAY_API_KEY=... SPRINT_OPS_MODEL=openai/gpt-5-mini SPRINT_OPS_MODEL_RPM=4 \
 *     REWIND_DATABASE_URL=postgres://... node scripts/life-run.ts
 *
 * It resets the stand-in and the journal in that database.
 */
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { list } from "../packages/eve-rewind/extension/lib/journal.ts";
import { Conversation, db, resetSimulator, startBuilt, useAuthorization, type TurnResult } from "./lib.ts";

const PORT = Number(process.env.LIFE_PORT ?? 3412);
const USER = "life-run";
const PASSWORD = "life-run-local-only";

let passed = 0;
let failed = 0;
const check = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (cond) passed++;
  else failed++;
};

const rec = async (system: string, kind: string, id: string) =>
  ((await (await db()).query<{ fields: Record<string, any> }>("select fields from rewind_sim_record where system=$1 and kind=$2 and id=$3", [system, kind, id])).rows[0]?.fields ?? null);
const drafts = async () => (await (await db()).query("select id from rewind_sim_record where system='mail' and kind='draft'")).rows.length;

function show(label: string, t: TurnResult) {
  console.log(`\n── ${label} (${t.status})`);
  for (const c of t.calls) console.log(`   call ${c.name} ${JSON.stringify(c.input).slice(0, 160)} → ${c.outcome}`);
  for (const q of t.questions) console.log(`   asks: ${q.prompt.replace(/\n/g, "\n         ")}\n   options: ${q.options.map((o) => o.label).join(" | ")}`);
  if (t.reply) console.log(`   reply: ${t.reply.replace(/\n/g, "\n          ")}`);
}

/** Answer follow-up questions in words until the turn pauses on a card or settles with no question. */
async function drive(c: Conversation, t: TurnResult, label: string, nudge: string, max = 2): Promise<TurnResult> {
  for (let i = 0; i < max && t.status === "settled" && t.questions.length === 0 && /\?\s*$/.test(t.reply.trim()); i++) {
    t = await c.send(nudge, 600_000);
    show(`${label} (follow-up)`, t);
  }
  return t;
}

await resetSimulator();
useAuthorization(`Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`);
const server = startBuilt("sprint-ops", { SPRINT_OPS_USER: USER, SPRINT_OPS_PASSWORD: PASSWORD, NODE_USE_ENV_PROXY: "1" }, PORT);
try {
  const base = await server.ready;
  const c = new Conversation(base);

  // 1. Read only.
  let t = await c.send("What's on my calendar from Monday Dec 7 to Friday Dec 11? Just list it.", 600_000);
  show("calendar", t);
  check(t.calls.some((x) => /find_records|get_record/.test(x.name)), "reads the calendar with the record tools");
  check((await list((await db()), {})).length === 0, "reading changes nothing (journal empty)");

  // 2. Preview, then apply.
  t = await c.send(
    "Show me the plan before you change anything: move my Dentist appointment to Thursday Dec 10, same time; archive the two newsletter emails (the AI agents one and the deals one); and draft a reply to Ada saying Wednesday 11:00 works for our 1:1. Don't send it.",
    900_000,
  );
  show("plan", t);
  t = await drive(c, t, "plan", "Yes, go ahead and plan it exactly like that, then show me the plan.");
  const names = t.calls.map((x) => x.name);
  check(names.some((n) => n.endsWith("preview_start")), "turns preview on");
  check((await rec("calendar", "event", "ev-dentist"))?.start === "2026-12-08T15:00:00+01:00", "while previewing, the dentist has not moved");
  const card = t.questions.find((q) => q.options.some((o) => o.id === "apply"));
  check(!!card, "shows the whole plan on one card with Apply / Discard");
  if (card) {
    t = await c.answer(card.interactionId, "apply", 900_000);
    show("apply", t);
  }
  const dentist = await rec("calendar", "event", "ev-dentist");
  check(typeof dentist?.start === "string" && dentist.start.startsWith("2026-12-10T15:00"), `after Apply, dentist is on Thursday 15:00 (${dentist?.start})`);
  const n1 = await rec("mail", "thread", "th-newsletter1");
  const n2 = await rec("mail", "thread", "th-newsletter2");
  check(!n1?.labels.includes("INBOX") && !n2?.labels.includes("INBOX"), "both newsletters archived (INBOX removed)");
  check((await rec("mail", "thread", "th-ada"))?.labels.includes("INBOX"), "Ada's thread untouched");
  check((await drafts()) === 1, "one draft to Ada exists, nothing sent");

  // 3. Undo everything after the dentist move.
  t = await c.send("Actually, undo everything after the dentist move. Keep the dentist change.", 900_000);
  show("undo after", t);
  t = await drive(c, t, "undo after", "Yes, undo everything after the dentist move, keep the dentist move.");
  check(t.calls.some((x) => x.name.endsWith("__undo")), "uses Rewind's undo");
  check((await rec("calendar", "event", "ev-dentist"))?.start.startsWith("2026-12-10T15:00"), "dentist move kept");
  check((await rec("mail", "thread", "th-newsletter1"))?.labels.includes("INBOX") && (await rec("mail", "thread", "th-newsletter2"))?.labels.includes("INBOX"), "newsletters back in the inbox");
  check((await drafts()) === 0, "the draft is gone");

  const journal = await list(await db(), {});
  console.log("\njournal:");
  for (const e of journal.reverse()) console.log(`   ${e.status.padEnd(12)} ${e.tool.padEnd(24)} ${e.summary}`);
} finally {
  server.stop();
  await server.exited;
  await closeAll();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
