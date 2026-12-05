/**
 * GitHub as a record system, pinned to one repository: its issues and the text files on one branch.
 *
 * - Issues: title, body, state, labels, assignees. Closing is the delete (GitHub has no issue
 *   deletion over the API), so a closed issue reopens on undo. A created issue is closed on undo
 *   (as "not planned"); it stays in the repository's history.
 * - Files: a file's text on the branch. Each change is a commit; undo is a new commit that puts the
 *   old text back (history keeps both). A deleted file comes back with its old text.
 *
 * Interrupted creates are found again by a hidden marker in the issue body.
 */
import type { KindSpec } from "./life.ts";
import type { RecordAdapter } from "./records.ts";

export interface GithubConfig {
  token: string;
  owner: string;
  repo: string;
  /** Branch whose files the agent may change. Default: the repository's default branch. */
  branch?: string;
  /** For tests. Default: global fetch. */
  fetch?: typeof fetch;
}

const API = "https://api.github.com";
const MAX_FILE_BYTES = 200_000;

const sortedSet = (sets: readonly string[]) => (f: string, v: unknown) =>
  sets.includes(f) && Array.isArray(v) ? [...new Set(v.map(String))].sort() : v;

export const GITHUB_ISSUE: KindSpec = {
  kind: "issue",
  noun: "GitHub issue",
  about:
    "An issue in the GitHub repository; its id is the issue number. Fields: title, body, state (open or closed), labels (names), assignees (logins). Deleting closes it; undo reopens it. Creating one is undone by closing it as not planned (it stays in the repository's history).",
  writable: ["title", "body", "state", "labels", "assignees"],
  deletePatch: { state: "closed" },
  createdFields: ["title", "body", "labels", "assignees"],
  createDefaults: { state: "open" },
  searchFields: ["title", "body", "labels"],
  label: (f) => `#${f.number ?? "?"} "${f.title ?? ""}"`,
  norm: sortedSet(["labels", "assignees"]),
  note: "Watchers may have been notified of this change; undo restores the issue, not their inbox.",
};

export const GITHUB_FILE: KindSpec = {
  kind: "file",
  noun: "repository file",
  about:
    "A text file on the repository's branch; its id is the path, e.g. README.md or docs/setup.md. Fields: content (the whole text). Each change is a commit; undo commits the old text back. Deleting removes the file; undo brings it back. To change part of a file, read it first and send the whole new text.",
  writable: ["content"],
  deletePatch: { exists: false },
  createdFields: ["path", "content"],
  searchFields: ["path"],
  label: (f) => String(f.path ?? "file"),
  note: "Each change is a commit on the branch; undo is a new commit, so history keeps both.",
};

const marker = (key: string) => `<!-- rewind:${key.slice(-16)} -->`;
const MARKER = /<!-- rewind:[^>]* -->/;
/** The body as the agent wrote it: everything before Rewind's creation marker, if any. */
const stripMarker = (body: string) => {
  const m = MARKER.exec(body);
  return m ? body.slice(0, m.index).trimEnd() : body;
};

export function githubAdapters(c: GithubConfig): RecordAdapter[] {
  const f = c.fetch ?? fetch;
  const base = `/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`;
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await f(`${API}${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${c.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub ${method} ${path.split("?")[0]}: ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  };
  let branchP: Promise<string> | null = null;
  const branch = () => (branchP ??= c.branch ? Promise.resolve(c.branch) : call("GET", "").then((r) => r.default_branch as string));

  // ── Issues ──
  const issueFields = (i: any): Record<string, unknown> => ({
    number: i.number,
    title: i.title,
    body: stripMarker(i.body ?? ""),
    state: i.state,
    labels: (i.labels ?? []).map((l: any) => (typeof l === "string" ? l : l.name)).sort(),
    assignees: (i.assignees ?? []).map((a: any) => a.login).sort(),
  });
  const allIssues = async (): Promise<any[]> => {
    const out: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const r: any[] = (await call("GET", `/issues?state=all&per_page=100&page=${page}`)) ?? [];
      out.push(...r.filter((i) => !i.pull_request));
      if (r.length < 100) break;
    }
    return out;
  };
  const issue: RecordAdapter = {
    system: "github",
    kind: "issue",
    noun: GITHUB_ISSUE.noun,
    source: "live",
    about: GITHUB_ISSUE.about,
    writable: GITHUB_ISSUE.writable,
    deletePatch: GITHUB_ISSUE.deletePatch,
    createdFields: GITHUB_ISSUE.createdFields,
    norm: GITHUB_ISSUE.norm,
    note: GITHUB_ISSUE.note,
    async list(query, limit) {
      const words = (query ?? "").toLowerCase().split(/[^\p{L}\p{N}#]+/u).filter((w) => w.length >= 2);
      const rows = (await allIssues()).map((i) => ({ id: String(i.number), label: GITHUB_ISSUE.label(issueFields(i)), fields: issueFields(i) }));
      if (!words.length) return rows.slice(0, limit);
      return rows
        .map((r) => ({ r, s: words.filter((w) => JSON.stringify(r.fields).toLowerCase().includes(w.replace(/^#/, ""))).length }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((x) => x.r);
    },
    async read(id) {
      const i = await call("GET", `/issues/${encodeURIComponent(id)}`);
      if (!i || i.pull_request) return null;
      return { label: GITHUB_ISSUE.label(issueFields(i)), fields: issueFields(i) };
    },
    async write(id, patch) {
      const body: Record<string, unknown> = { ...patch };
      if (patch.state === "closed") body.state_reason = "completed";
      if (patch.state === "open") body.state_reason = "reopened";
      if (typeof patch.body === "string") {
        // Keep the creation marker, so an interrupted create can still be found.
        const cur = await call("GET", `/issues/${encodeURIComponent(id)}`);
        const m = MARKER.exec(cur?.body ?? "");
        if (m) body.body = `${patch.body}\n\n${m[0]}`;
      }
      await call("PATCH", `/issues/${encodeURIComponent(id)}`, body);
    },
    async create(input, key) {
      const r = await call("POST", "/issues", {
        title: input.title,
        body: `${String(input.body ?? "")}\n\n${marker(key)}`,
        labels: input.labels ?? [],
        assignees: input.assignees ?? [],
      });
      return String(r.number);
    },
    async findCreated(key) {
      const hit = (await allIssues()).find((i) => (i.body ?? "").includes(marker(key)));
      return hit ? String(hit.number) : null;
    },
    async remove(id) {
      await call("PATCH", `/issues/${encodeURIComponent(id)}`, { state: "closed", state_reason: "not_planned" });
    },
  };

  // ── Files ──
  const pathOf = (id: string) => id.split("/").map(encodeURIComponent).join("/");
  const getFile = async (id: string): Promise<{ sha: string; content: string } | null> => {
    const r = await call("GET", `/contents/${pathOf(id)}?ref=${encodeURIComponent(await branch())}`);
    if (!r || Array.isArray(r) || r.type !== "file") return null;
    if (r.size > MAX_FILE_BYTES) throw new Error(`${id} is ${r.size} bytes: Rewind handles text files up to ${MAX_FILE_BYTES} bytes`);
    const text = Buffer.from(r.content ?? "", "base64").toString("utf8");
    if (text.includes("\u0000")) throw new Error(`${id} is not a text file`);
    return { sha: r.sha, content: text };
  };
  const put = async (id: string, content: string, sha: string | undefined, message: string) =>
    call("PUT", `/contents/${pathOf(id)}`, { message, content: Buffer.from(content, "utf8").toString("base64"), branch: await branch(), ...(sha ? { sha } : {}) });
  const file: RecordAdapter = {
    system: "github",
    kind: "file",
    noun: GITHUB_FILE.noun,
    source: "live",
    about: GITHUB_FILE.about,
    writable: GITHUB_FILE.writable,
    deletePatch: GITHUB_FILE.deletePatch,
    deletePatchFor: () => ({ content: null, exists: false }),
    createdFields: GITHUB_FILE.createdFields,
    note: GITHUB_FILE.note,
    async list(query, limit) {
      const t = await call("GET", `/git/trees/${encodeURIComponent(await branch())}?recursive=1`);
      const q = query?.trim().toLowerCase();
      return ((t?.tree ?? []) as any[])
        .filter((e) => e.type === "blob" && (!q || e.path.toLowerCase().includes(q)))
        .slice(0, limit)
        .map((e) => ({ id: e.path, label: e.path, fields: { path: e.path, size: e.size } }));
    },
    async read(id) {
      const r = await getFile(id);
      return r ? { label: id, fields: { path: id, content: r.content, exists: true } } : { label: id, fields: { path: id, exists: false } };
    },
    async write(id, patch) {
      const cur = await getFile(id);
      if (patch.exists === false) {
        if (cur) await call("DELETE", `/contents/${pathOf(id)}`, { message: `Rewind: delete ${id}`, sha: cur.sha, branch: await branch() });
        return;
      }
      if (typeof patch.content !== "string") throw new Error("content must be the file's whole text");
      await put(id, patch.content, cur?.sha, cur ? `Rewind: update ${id}` : `Rewind: restore ${id}`);
    },
    async create(input) {
      const path = String(input.path ?? "");
      if (!path) throw new Error("A new file needs a path");
      if (await getFile(path)) throw new Error(`${path} already exists: change it with update_record instead`);
      await put(path, String(input.content ?? ""), undefined, `Rewind: add ${path}`);
      return path;
    },
    async findCreated() {
      return null;
    },
    async remove(id) {
      const cur = await getFile(id);
      if (cur) await call("DELETE", `/contents/${pathOf(id)}`, { message: `Rewind: remove ${id} (undo of its creation)`, sha: cur.sha, branch: await branch() });
    },
  };
  return [issue, file];
}
