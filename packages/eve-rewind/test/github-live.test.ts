/**
 * Live: Rewind's record engine against a real GitHub repository. Opt-in, because it changes that
 * repository: set REWIND_GITHUB_TOKEN and REWIND_GITHUB_REPO (owner/name of a scratch repository).
 * Run with NODE_USE_ENV_PROXY=1 behind a proxy. Without them, every test here is skipped.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId } from "../extension/lib/journal.ts";
import { createRecordOf, deleteRecord, getRecord, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { githubAdapters } from "../extension/lib/github.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, freshDeps } from "./helpers.ts";

const token = process.env.REWIND_GITHUB_TOKEN;
const full = process.env.REWIND_GITHUB_REPO;
// File writes go through the contents API; some proxies refuse it. Set REWIND_GITHUB_FILES=1 to run them.
const skipFiles = !process.env.REWIND_GITHUB_FILES ? "set REWIND_GITHUB_FILES=1 (the token must be allowed to write repository contents)" : false;
const skip = !token || !full ? "set REWIND_GITHUB_TOKEN and REWIND_GITHUB_REPO to run against a real GitHub repository" : false;
const [owner, repo] = (full ?? "/").split("/");
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return t ? JSON.parse(t) : {};
};
const fileText = async (path: string) => {
  const r = await api("GET", `/contents/${path}?ref=main`);
  return Buffer.from(r.content, "base64").toString("utf8");
};

let d: Deps;
const run = `${Date.now()}`;
before(async () => {
  if (skip) return;
  const base = await freshDeps();
  d = { ...base, records: new Map(githubAdapters({ token: token!, owner: owner!, repo: repo!, branch: "main" }).map((a) => [adapterKey(a.system, a.kind), a])) };
  for (const name of ["bug", "docs"]) await api("POST", "/labels", { name, color: "ededed" }).catch(() => {});
});
after(() => closeAll());

test("github: an issue is created, relabelled, closed; each step undone", { skip }, async () => {
  const c = await createRecordOf(d, callRef(`g-${run}-1`), "rewind__create_record", "github/issue", { title: `Login button misaligned (${run})`, body: "Seen on mobile.", labels: ["bug"] });
  assert.equal(c.status, "verified", c.note);
  const n = (await byId(d.db, c.entryId!))!.targetId;
  const labelled = await updateRecord(d, callRef(`g-${run}-2`), "rewind__update_record", "github/issue", n, { labels: ["bug", "docs"], title: `Login button misaligned on mobile (${run})` });
  assert.equal(labelled.status, "verified", labelled.note);
  const closed = await deleteRecord(d, callRef(`g-${run}-3`), "rewind__delete_record", "github/issue", n);
  assert.equal((await api("GET", `/issues/${n}`)).state, "closed");

  for (const e of [closed, labelled]) assert.equal((await undoEntry(d, callRef(`g-${run}-4`), e.entryId!)).result, "rewound");
  const back = await api("GET", `/issues/${n}`);
  assert.deepEqual([back.state, back.title, back.labels.map((l: any) => l.name)], ["open", `Login button misaligned (${run})`, ["bug"]]);
  assert.equal((await getRecord(d, "github/issue", n)).fields.body, "Seen on mobile.", "the marker is hidden");

  assert.equal((await undoEntry(d, callRef(`g-${run}-4`), c.entryId!)).result, "rewound");
  const gone = await api("GET", `/issues/${n}`);
  assert.deepEqual([gone.state, gone.state_reason], ["closed", "not_planned"]);
});

test("github: undo keeps a teammate's later edit to the issue unless told otherwise", { skip }, async () => {
  const c = await createRecordOf(d, callRef(`g-${run}-5`), "rewind__create_record", "github/issue", { title: `Flaky test (${run})`, body: "" });
  const n = (await byId(d.db, c.entryId!))!.targetId;
  const w = await updateRecord(d, callRef(`g-${run}-6`), "rewind__update_record", "github/issue", n, { title: `Flaky test in CI (${run})` });
  await api("PATCH", `/issues/${n}`, { title: `Flaky auth test in CI (${run})` });
  assert.equal((await undoEntry(d, callRef(`g-${run}-7`), w.entryId!)).result, "conflict");
  assert.equal((await api("GET", `/issues/${n}`)).title, `Flaky auth test in CI (${run})`);
  await api("PATCH", `/issues/${n}`, { state: "closed", state_reason: "not_planned" });
});

test("github: a file edit is a commit; undo commits the old text back", { skip: skip || skipFiles }, async () => {
  const before = await fileText("docs/setup.md");
  const w = await updateRecord(d, callRef(`g-${run}-8`), "rewind__update_record", "github/file", "docs/setup.md", { content: before.replace("Node 24", "Node 22") });
  assert.equal(w.status, "verified", w.note);
  assert.match(await fileText("docs/setup.md"), /Node 22/);
  assert.equal((await undoEntry(d, callRef(`g-${run}-9`), w.entryId!)).result, "rewound");
  assert.equal(await fileText("docs/setup.md"), before);
});

test("github: a deleted file comes back; a created file is removed on undo", { skip: skip || skipFiles }, async () => {
  const before = await fileText("docs/setup.md");
  const del = await deleteRecord(d, callRef(`g-${run}-10`), "rewind__delete_record", "github/file", "docs/setup.md");
  assert.equal(del.status, "verified", del.note);
  await assert.rejects(api("GET", "/contents/docs/setup.md?ref=main"), /404/);
  assert.equal((await undoEntry(d, callRef(`g-${run}-11`), del.entryId!)).result, "rewound");
  assert.equal(await fileText("docs/setup.md"), before);

  const path = `notes/scratch-${run}.md`;
  const c = await createRecordOf(d, callRef(`g-${run}-12`), "rewind__create_record", "github/file", { path, content: "# Scratch\n" });
  assert.equal(c.status, "verified", c.note);
  assert.equal(await fileText(path), "# Scratch\n");
  assert.equal((await undoEntry(d, callRef(`g-${run}-13`), c.entryId!)).result, "rewound");
  await assert.rejects(api("GET", `/contents/${path}?ref=main`), /404/);
});
