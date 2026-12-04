/**
 * A real Linear team as an evidence workspace: reset, export and an API log that does not come
 * from Rewind.
 *
 * - reset: runs seed-linear.ts (puts the marked demo issues back to the fixture state) and deletes
 *   comments on those issues, so each run starts from the same state.
 * - state: the marked issues and their comments, read from Linear. Assignees are exported as a short
 *   hash of the member id, so a public evidence file holds no one's name.
 * - API log: Linear's own issue history. Linear records one IssueHistory entry per issue update
 *   (checked on 2026-12-03: three updates in one second gave three entries). Each phase is the set of
 *   history entries that appeared since the previous phase began. Comment creation and deletion are
 *   not in issue history; they are shown by the comment lists in the state files instead.
 *
 * Needs LINEAR_API_KEY and LINEAR_TEAM_KEY. In this container Node's fetch needs NODE_USE_ENV_PROXY=1.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MARK = "rewind-demo-seed:";

export function team(): string {
  const t = process.env.LINEAR_TEAM_KEY;
  if (!t) throw new Error("Set LINEAR_TEAM_KEY (the demo team seeded by scripts/seed-linear.ts).");
  return t;
}

export async function gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const key = process.env.LINEAR_API_KEY;
  if (!key) throw new Error("Set LINEAR_API_KEY.");
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: key },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length) throw new Error(`Linear: ${res.status} ${body.errors?.map((e) => e.message).join("; ") ?? ""}`);
  return body.data!;
}

const short = (v: string | null | undefined) => (v ? `member:${createHash("sha256").update(v).digest("hex").slice(0, 8)}` : null);
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

type Node = {
  id: string;
  identifier: string;
  title: string;
  priority: number;
  archivedAt: string | null;
  state: { name: string } | null;
  assignee: { id: string } | null;
  labels: { nodes: { name: string }[] };
  comments: { nodes: { id: string; body: string }[] };
};

async function marked(): Promise<Node[]> {
  const d = await gql<{ issues: { nodes: Node[] } }>(
    `query($team: String!) { issues(first: 100, includeArchived: true, filter: { team: { key: { eq: $team } }, description: { contains: "${MARK}" } }) {
      nodes { id identifier title priority archivedAt state { name } assignee { id } labels { nodes { name } } comments(first: 50) { nodes { id body } } } } }`,
    { team: team() },
  );
  return d.issues.nodes.sort((a, b) => a.identifier.localeCompare(b.identifier, "en", { numeric: true }));
}

/** Same shape as the simulator snapshot: { live: { issues, comments }, traces, hash }. */
export async function linearSnapshot() {
  const nodes = await marked();
  const alive = nodes.filter((n) => !n.archivedAt);
  const live = {
    issues: alive.map((n) => ({
      identifier: n.identifier,
      title: n.title,
      state: n.state?.name ?? null,
      assignee: short(n.assignee?.id),
      labels: n.labels.nodes.map((l) => l.name).sort(),
      priority: n.priority,
    })),
    comments: alive
      .flatMap((n) => n.comments.nodes.map((c) => ({ id: c.id, issue: n.identifier, body: c.body })))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  return { live, traces: nodes.filter((n) => n.archivedAt).map((n) => n.identifier), hash: sha(live) };
}

/** Reset the demo team: re-run the seed, then delete every comment on the marked issues. */
export async function resetLinear(): Promise<void> {
  const r = spawnSync(process.execPath, [`${ROOT}scripts/seed-linear.ts`], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`seed-linear failed:\n${r.stdout}${r.stderr}`);
  for (const n of await marked()) {
    for (const c of n.comments.nodes) await gql(`mutation($id: String!) { commentDelete(id: $id) { success } }`, { id: c.id });
  }
}

export type HistoryEntry = { seq: number; op: string; target: string; detail: Record<string, unknown>; at: string; linearId: string };

/**
 * Issue history of the marked issues, as an append-only log. `sync()` reads Linear and appends the
 * entries it has not seen, in Linear's createdAt order.
 */
export class LinearHistory {
  seen = new Set<string>();
  log: HistoryEntry[] = [];
  /** Mark everything that exists now as seen, without logging it (the reset is not part of the run). */
  async baseline() {
    this.log = []; // like the simulator's, the log starts again at a reset
    for (const e of await this.read()) this.seen.add(e.id);
  }
  async sync() {
    const fresh = (await this.read()).filter((e) => !this.seen.has(e.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const e of fresh) {
      this.seen.add(e.id);
      const detail: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e as Record<string, unknown>)) if (v !== null && v !== false && !["id", "createdAt", "identifier", "actorId"].includes(k)) detail[k] = v;
      this.log.push({ seq: this.log.length + 1, op: "issueUpdate", target: e.identifier, detail, at: e.createdAt, linearId: e.id });
    }
    return this.log;
  }
  private async read() {
    const issues = (await marked()).map((n) => n.id);
    const out: Record<string, any>[] = [];
    // One issue per query keeps each request well under Linear's complexity limit.
    for (const id of issues) {
      const d = await gql(
        `query($id: String!) { issue(id: $id) { identifier history(first: 100) { nodes {
          id createdAt fromStateId toStateId fromPriority toPriority addedLabelIds removedLabelIds fromAssigneeId toAssigneeId fromTitle toTitle archived trashed } } } }`,
        { id },
      );
      for (const h of d.issue.history.nodes) out.push({ ...h, identifier: d.issue.identifier });
    }
    // Keep only entries that record a field change (Linear also logs non-field events).
    return out.filter(
      (h) =>
        h.archived === true ||
        ["toStateId", "toPriority", "addedLabelIds", "removedLabelIds", "toAssigneeId", "fromAssigneeId", "toTitle"].some(
          (k) => h[k] !== null && h[k] !== undefined && !(Array.isArray(h[k]) && h[k].length === 0),
        ),
    ) as { id: string; createdAt: string; identifier: string }[];
  }
}
