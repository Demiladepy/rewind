/**
 * A Linear stand-in backed by Postgres, for tests, evals, and demos without a Linear workspace.
 *
 * It is not Linear. It models only what Rewind touches: issue status, assignee, labels, priority,
 * comments, issue creation and archiving. One Linear rule is modelled on purpose because it causes
 * drift: labels inside a label group are exclusive, so setting two labels from one group keeps
 * only the last. State lives in Postgres so it survives a process crash, like a real remote system.
 */
import { randomUUID } from "node:crypto";
import type {
  CommentSnapshot,
  Db,
  EmailMessage,
  EmailPort,
  IssueFields,
  IssueQuery,
  IssueSnapshot,
  LinearPort,
  WorkspaceCatalog,
} from "./types.ts";

export const SIM_SCHEMA = `
create table if not exists rewind_sim_team (id text primary key, key text unique not null, name text not null);
create table if not exists rewind_sim_state (id text primary key, team_id text not null, name text not null, type text not null, position int not null default 0);
create table if not exists rewind_sim_user (id text primary key, name text not null);
create table if not exists rewind_sim_label (id text primary key, name text not null, group_id text, is_group boolean not null default false);
create table if not exists rewind_sim_issue (
  id text primary key, identifier text unique not null, team_id text not null, title text not null,
  description text, state_id text, assignee_id text, label_ids text[] not null default '{}',
  priority int not null default 0, archived_at timestamptz, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), updated_by text
);
create table if not exists rewind_sim_comment (
  id text primary key, issue_id text not null, body text not null, created_at timestamptz not null default now(), deleted_at timestamptz
);
create table if not exists rewind_sim_api_log (
  seq bigserial primary key, op text not null, target text not null, detail jsonb, at timestamptz not null default now()
);
create table if not exists rewind_sim_email (
  id text primary key, idempotency_key text unique not null, recipients text[] not null, subject text not null,
  body text not null, sent_at timestamptz not null default now()
);
`;

/** Fixture format shared by the simulator loader and the real-Linear seed script. */
export interface SprintFixture {
  team: { key: string; name: string };
  states: { key: string; name: string; type: string }[];
  users: { key: string; name: string }[];
  labelGroups: { key: string; name: string; labels: { key: string; name: string }[] }[];
  labels: { key: string; name: string }[];
  issues: {
    key: string;
    title: string;
    state: string;
    assignee: string | null;
    labels: string[];
    priority: number;
    description?: string;
  }[];
}

type Row = Record<string, unknown>;

/** Every mutating API call the agent side makes is logged, so evidence can count external writes. */
async function logCall(db: Db, op: string, target: string, detail: unknown): Promise<void> {
  await db.query("insert into rewind_sim_api_log (op, target, detail) values ($1,$2,$3)", [op, target, JSON.stringify(detail ?? null)]);
}

/** The simulated API's write log, oldest first. */
export async function apiLog(db: Db): Promise<{ seq: number; op: string; target: string; detail: unknown; at: string }[]> {
  const res = await db.query<Row>("select seq, op, target, detail, at from rewind_sim_api_log order by seq");
  return res.rows.map((r) => ({ seq: Number(r.seq), op: String(r.op), target: String(r.target), detail: r.detail, at: new Date(r.at as string).toISOString() }));
}

export function simulatorLinear(db: Db): LinearPort {
  async function names() {
    const [states, users, labels] = await Promise.all([
      db.query<Row>("select id, name, type from rewind_sim_state"),
      db.query<Row>("select id, name from rewind_sim_user"),
      db.query<Row>("select id, name from rewind_sim_label"),
    ]);
    return {
      state: new Map(states.rows.map((r) => [String(r.id), { name: String(r.name), type: String(r.type) }])),
      user: new Map(users.rows.map((r) => [String(r.id), String(r.name)])),
      label: new Map(labels.rows.map((r) => [String(r.id), String(r.name)])),
    };
  }

  function snap(r: Row, n: Awaited<ReturnType<typeof names>>): IssueSnapshot {
    const stateId = (r.state_id as string) ?? null;
    const assigneeId = (r.assignee_id as string) ?? null;
    const labelIds = ((r.label_ids as string[]) ?? []).slice().sort();
    return {
      id: String(r.id),
      identifier: String(r.identifier),
      title: String(r.title),
      teamId: String(r.team_id),
      stateId,
      stateName: stateId ? (n.state.get(stateId)?.name ?? null) : null,
      stateType: stateId ? (n.state.get(stateId)?.type ?? null) : null,
      assigneeId,
      assigneeName: assigneeId ? (n.user.get(assigneeId) ?? null) : null,
      labelIds,
      labelNames: labelIds.map((id) => n.label.get(id) ?? id),
      priority: Number(r.priority),
      archived: r.archived_at != null,
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  }

  /**
   * Linear's rule: one label per label group. Real Linear rejects the whole update (checked against
   * the live API on 2026-12-03); this returns the same message.
   */
  async function enforceGroups(labelIds: string[]): Promise<string[]> {
    if (labelIds.length === 0) return [];
    const res = await db.query<Row>("select id, name, group_id from rewind_sim_label where id = any($1::text[])", [labelIds]);
    const byGroup = new Map<string, string>();
    for (const id of labelIds) {
      const r = res.rows.find((x) => x.id === id);
      const g = (r?.group_id as string) ?? null;
      if (!g) continue;
      const other = byGroup.get(g);
      if (other && other !== String(r!.name)) {
        throw new Error(
          `LabelIds not exclusive child labels - The label '${other}' is in the same group as '${String(r!.name)}'. Only one label in a group can be applied to an issue.`,
        );
      }
      byGroup.set(g, String(r!.name));
    }
    return [...new Set(labelIds)].sort();
  }

  async function resolve(idOrIdentifier: string): Promise<Row | null> {
    const res = await db.query<Row>("select * from rewind_sim_issue where id = $1 or identifier = $1", [idOrIdentifier]);
    return res.rows[0] ?? null;
  }

  return {
    kind: "simulator",
    async getIssue(id) {
      const r = await resolve(id);
      return r ? snap(r, await names()) : null;
    },
    async searchIssues(q: IssueQuery) {
      const params: unknown[] = [];
      const where: string[] = [];
      if (!q.includeArchived) where.push("i.archived_at is null");
      if (q.teamKey) {
        params.push(q.teamKey);
        where.push(`t.key = $${params.length}`);
      }
      if (q.stateType) {
        params.push(q.stateType);
        where.push(`s.type = $${params.length}`);
      }
      if (q.assigneeId !== undefined) {
        if (q.assigneeId === null) where.push("i.assignee_id is null");
        else {
          params.push(q.assigneeId);
          where.push(`i.assignee_id = $${params.length}`);
        }
      }
      if (q.text) {
        params.push(`%${q.text}%`);
        where.push(`(i.title ilike $${params.length} or i.identifier ilike $${params.length})`);
      }
      if (q.label) {
        params.push(q.label);
        where.push(`exists (select 1 from rewind_sim_label l where l.id = any(i.label_ids) and lower(l.name) = lower($${params.length}))`);
      }
      params.push(Math.min(q.limit ?? 50, 250));
      const res = await db.query<Row>(
        `select i.* from rewind_sim_issue i
           join rewind_sim_team t on t.id = i.team_id
           left join rewind_sim_state s on s.id = i.state_id
          ${where.length ? `where ${where.join(" and ")}` : ""}
          order by i.identifier limit $${params.length}`,
        params,
      );
      const n = await names();
      return res.rows.map((r) => snap(r, n));
    },
    async catalog(): Promise<WorkspaceCatalog> {
      const [teams, states, users, labels] = await Promise.all([
        db.query<Row>("select id, key, name from rewind_sim_team order by key"),
        db.query<Row>("select id, team_id, name, type from rewind_sim_state order by position"),
        db.query<Row>("select id, name from rewind_sim_user order by name"),
        db.query<Row>(
          `select l.id, l.name, l.group_id, g.name as group_name from rewind_sim_label l
             left join rewind_sim_label g on g.id = l.group_id where not l.is_group order by l.name`,
        ),
      ]);
      return {
        teams: teams.rows.map((r) => ({ id: String(r.id), key: String(r.key), name: String(r.name) })),
        states: states.rows.map((r) => ({ id: String(r.id), teamId: String(r.team_id), name: String(r.name), type: String(r.type) })),
        users: users.rows.map((r) => ({ id: String(r.id), name: String(r.name) })),
        labels: labels.rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          groupId: (r.group_id as string) ?? null,
          groupName: (r.group_name as string) ?? null,
          teamId: null, // simulator labels are workspace labels
        })),
      };
    },
    async updateIssue(id, patch) {
      await logCall(db, "issueUpdate", id, patch);
      await applyPatch(db, id, patch, "agent", enforceGroups);
    },
    async createComment({ id, issueId, body }) {
      const issue = await resolve(issueId);
      if (!issue) throw new Error(`Issue ${issueId} not found`);
      await logCall(db, "commentCreate", String(issue.id), { id, body });
      // Linear rejects a duplicate client id; so does this.
      await db.query("insert into rewind_sim_comment (id, issue_id, body) values ($1,$2,$3)", [id, issue.id, body]);
    },
    async getComment(id): Promise<CommentSnapshot | null> {
      const res = await db.query<Row>("select id, issue_id, body from rewind_sim_comment where id = $1 and deleted_at is null", [id]);
      const r = res.rows[0];
      return r ? { id: String(r.id), issueId: String(r.issue_id), body: String(r.body) } : null;
    },
    async deleteComment(id) {
      await logCall(db, "commentDelete", id, null);
      await db.query("update rewind_sim_comment set deleted_at = now() where id = $1 and deleted_at is null", [id]);
    },
    async createIssue(input) {
      const team = await db.query<Row>("select key from rewind_sim_team where id = $1", [input.teamId]);
      if (!team.rows[0]) throw new Error(`Team ${input.teamId} not found`);
      const key = String(team.rows[0].key);
      const labels = await enforceGroups(input.labelIds ?? []);
      await logCall(db, "issueCreate", input.id, { title: input.title });
      await db.transaction(async (tx) => {
        await tx.query("select pg_advisory_xact_lock(727002)");
        const n = await tx.query<Row>(
          "select coalesce(max(split_part(identifier, '-', 2)::int), 0) + 1 as n from rewind_sim_issue where team_id = $1",
          [input.teamId],
        );
        await tx.query(
          `insert into rewind_sim_issue (id, identifier, team_id, title, description, state_id, assignee_id, label_ids, priority, updated_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'agent')`,
          [input.id, `${key}-${n.rows[0]!.n}`, input.teamId, input.title, input.description ?? null, input.stateId ?? null,
            input.assigneeId ?? null, labels, input.priority ?? 0],
        );
      });
    },
    async archiveIssue(id) {
      await logCall(db, "issueArchive", id, null);
      await db.query("update rewind_sim_issue set archived_at = now(), updated_at = now() where (id = $1 or identifier = $1) and archived_at is null", [id]);
    },
  };
}

async function applyPatch(
  db: Db,
  id: string,
  patch: Partial<IssueFields>,
  by: string,
  enforceGroups: (ids: string[]) => Promise<string[]>,
): Promise<void> {
  const sets: string[] = ["updated_at = now()"];
  const params: unknown[] = [id, by];
  sets.push("updated_by = $2");
  const add = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if ("stateId" in patch) add("state_id", patch.stateId);
  if ("assigneeId" in patch) add("assignee_id", patch.assigneeId);
  if ("labelIds" in patch) add("label_ids", await enforceGroups(patch.labelIds ?? []));
  if ("priority" in patch) add("priority", patch.priority);
  const res = await db.query(`update rewind_sim_issue set ${sets.join(", ")} where id = $1 or identifier = $1`, params);
  if (res.rowCount === 0) throw new Error(`Issue ${id} not found`);
}

/** A person edits an issue directly, outside the agent (used to show the conflict rule). */
export async function humanEdit(db: Db, idOrIdentifier: string, patch: Partial<IssueFields>, who = "human"): Promise<void> {
  await applyPatch(db, idOrIdentifier, patch, who, async (ids) => ids);
}

/** A person edits a comment the agent wrote. */
export async function humanEditComment(db: Db, commentId: string, body: string): Promise<void> {
  await db.query("update rewind_sim_comment set body = $2 where id = $1", [commentId, body]);
}

/** Stable ids derived from fixture keys, so every load of a fixture produces the same workspace. */
export function simId(kind: string, key: string): string {
  return `sim_${kind}_${key}`;
}

/** Load a fixture into the simulator, replacing anything already there. */
export async function loadFixture(db: Db, f: SprintFixture): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query(SIM_SCHEMA);
    await tx.query(
      "truncate rewind_sim_team, rewind_sim_state, rewind_sim_user, rewind_sim_label, rewind_sim_issue, rewind_sim_comment, rewind_sim_email, rewind_sim_api_log restart identity",
    );
    const teamId = simId("team", f.team.key);
    await tx.query("insert into rewind_sim_team (id, key, name) values ($1,$2,$3)", [teamId, f.team.key, f.team.name]);
    for (const [i, s] of f.states.entries()) {
      await tx.query("insert into rewind_sim_state (id, team_id, name, type, position) values ($1,$2,$3,$4,$5)", [
        simId("state", s.key), teamId, s.name, s.type, i,
      ]);
    }
    for (const u of f.users) {
      await tx.query("insert into rewind_sim_user (id, name) values ($1,$2)", [simId("user", u.key), u.name]);
    }
    for (const g of f.labelGroups) {
      await tx.query("insert into rewind_sim_label (id, name, is_group) values ($1,$2,true)", [simId("label", g.key), g.name]);
      for (const l of g.labels) {
        await tx.query("insert into rewind_sim_label (id, name, group_id) values ($1,$2,$3)", [
          simId("label", l.key), l.name, simId("label", g.key),
        ]);
      }
    }
    for (const l of f.labels) {
      await tx.query("insert into rewind_sim_label (id, name) values ($1,$2)", [simId("label", l.key), l.name]);
    }
    for (const [i, is] of f.issues.entries()) {
      await tx.query(
        `insert into rewind_sim_issue (id, identifier, team_id, title, description, state_id, assignee_id, label_ids, priority, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'seed')`,
        [
          simId("issue", is.key), `${f.team.key}-${i + 1}`, teamId, is.title, is.description ?? null,
          simId("state", is.state), is.assignee ? simId("user", is.assignee) : null,
          is.labels.map((l) => simId("label", l)).sort(), is.priority,
        ],
      );
    }
  });
}

/** Records email instead of sending it. Can answer whether a key was sent, unlike a real provider. */
export function simulatorEmail(db: Db): EmailPort {
  return {
    kind: "simulator",
    async send(m: EmailMessage, key: string) {
      await logCall(db, "emailSend", m.to.join(","), { key, subject: m.subject });
      const id = `sim_email_${randomUUID()}`;
      const res = await db.query<Row>(
        `insert into rewind_sim_email (id, idempotency_key, recipients, subject, body) values ($1,$2,$3,$4,$5)
         on conflict (idempotency_key) do update set idempotency_key = excluded.idempotency_key returning id`,
        [id, key, m.to, m.subject, m.text],
      );
      return { messageId: String(res.rows[0]!.id) };
    },
    async lookup(key: string) {
      const res = await db.query<Row>("select id from rewind_sim_email where idempotency_key = $1", [key]);
      return res.rows[0] ? { messageId: String(res.rows[0].id) } : null;
    },
  };
}

/** Everything in the simulated workspace, for exports and hashing. */
export async function exportSimulator(db: Db) {
  const issues = await db.query<Row>(
    "select identifier, title, state_id, assignee_id, label_ids, priority, archived_at is not null as archived from rewind_sim_issue order by identifier",
  );
  const comments = await db.query<Row>(
    "select c.id, i.identifier, c.body from rewind_sim_comment c join rewind_sim_issue i on i.id = c.issue_id where c.deleted_at is null order by c.id",
  );
  return {
    issues: issues.rows.map((r) => ({
      identifier: String(r.identifier),
      title: String(r.title),
      stateId: (r.state_id as string) ?? null,
      assigneeId: (r.assignee_id as string) ?? null,
      labelIds: ((r.label_ids as string[]) ?? []).slice().sort(),
      priority: Number(r.priority),
      archived: Boolean(r.archived),
    })),
    comments: comments.rows.map((r) => ({ id: String(r.id), issue: String(r.identifier), body: String(r.body) })),
  };
}
