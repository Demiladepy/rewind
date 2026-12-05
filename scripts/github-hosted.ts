/**
 * The GitHub flow on the deployed agent: the agent edits a text file in the scratch repository
 * (a commit), then "Undo that." commits the old text back. Checks read the repository directly.
 *
 *   SMOKE_URL=https://… SPRINT_OPS_USER=… SPRINT_OPS_PASSWORD=… GITHUB_READ_TOKEN=… \
 *     node scripts/github-hosted.ts [owner/repo]
 *
 * GITHUB_READ_TOKEN only reads (the deployment holds the write token). The model is real, so the
 * wording differs between runs; the checks are on the file.
 */
import { Conversation, useAuthorization, type TurnResult } from "./lib.ts";

const URL_ = process.env.SMOKE_URL!.replace(/\/$/, "");
const REPO = process.argv[2] ?? "Demiladepy/rewind-sandbox";
const PATH = "docs/setup.md";
useAuthorization(`Basic ${Buffer.from(`${process.env.SPRINT_OPS_USER}:${process.env.SPRINT_OPS_PASSWORD}`).toString("base64")}`);

let failed = 0;
const ok = (cond: boolean, what: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${what}`);
  if (!cond) failed++;
};
const file = async () => {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${PATH}?ref=main`, {
    headers: { authorization: `Bearer ${process.env.GITHUB_READ_TOKEN}`, accept: "application/vnd.github+json" },
  });
  const j: any = await r.json();
  return Buffer.from(j.content, "base64").toString("utf8");
};
const commits = async () => {
  const r = await fetch(`https://api.github.com/repos/${REPO}/commits?path=${PATH}&sha=main&per_page=5`, {
    headers: { authorization: `Bearer ${process.env.GITHUB_READ_TOKEN}`, accept: "application/vnd.github+json" },
  });
  return ((await r.json()) as any[]).map((c) => c.commit.message.split("\n")[0] as string);
};
const show = (label: string, t: TurnResult) => {
  console.log(`\n── ${label} (${t.status})`);
  for (const c of t.calls) console.log(`   call ${c.name} ${JSON.stringify(c.input).slice(0, 160)} → ${c.outcome}`);
  if (t.reply) console.log(`   reply: ${t.reply.replace(/\n/g, "\n          ")}`);
};

const before = await file();
const c = new Conversation(URL_);
let t = await c.send(`In the GitHub sandbox repo, change ${PATH} so step 1 says "Install Node 22." instead of "Install Node 24.". Change nothing else.`, 900_000);
show("edit", t);
if (t.status === "settled" && /\?\s*$/.test(t.reply.trim())) {
  t = await c.send("Yes, make exactly that change.", 900_000);
  show("edit (follow-up)", t);
}
const edited = await file();
ok(edited === before.replace("Install Node 24.", "Install Node 22."), "the file now says Node 22, and nothing else changed");
console.log(`   commits: ${(await commits()).join(" | ")}`);

t = await c.send("Undo that.", 900_000);
show("undo", t);
ok((await file()) === before, "undo put the old text back");
console.log(`   commits: ${(await commits()).join(" | ")}`);
console.log(`\n${failed ? `${failed} failed` : "all passed"}`);
process.exit(failed ? 1 : 0);
