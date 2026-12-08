/**
 * Which agent made a change. Each subagent (declared, the built-in `agent` copy, or a remote agent)
 * runs in its own eve session, so its writes are journalled under that session. When a session
 * opens a child, eve records `child.opened` with the child's session id and name; Rewind's hook
 * stores it here. The tree under a conversation then answers "undo everything the research
 * subagent did", across nesting, and lets history name the agent behind each change.
 *
 * A remote agent's writes join the tree only when its deployment journals into the same database.
 */
import type { Db } from "./types.ts";

export const SCHEMA_LINEAGE = `
create table if not exists rewind_sessions (
  session_id         text primary key,
  parent_session_id  text not null,
  parent_turn_id     text,
  root_session_id    text not null,
  agent              text not null,
  created_at         timestamptz not null default now()
);
create index if not exists rewind_sessions_parent on rewind_sessions (parent_session_id);
create index if not exists rewind_sessions_root on rewind_sessions (root_session_id);
`;

const created = new WeakSet<object>();
async function ensure(db: Db) {
  if (created.has(db)) return;
  await db.query(SCHEMA_LINEAGE);
  created.add(db);
}

/** Record that `parentSessionId` opened `sessionId` for the agent `agent`. Idempotent. */
export async function recordChild(db: Db, c: { sessionId: string; parentSessionId: string; parentTurnId?: string | null; agent: string }): Promise<void> {
  await ensure(db);
  await db.query(
    `insert into rewind_sessions (session_id, parent_session_id, parent_turn_id, root_session_id, agent)
     values ($1, $2, $3, coalesce((select root_session_id from rewind_sessions where session_id = $2), $2), $4)
     on conflict (session_id) do nothing`,
    [c.sessionId, c.parentSessionId, c.parentTurnId ?? null, c.agent],
  );
}

export interface ChildSession {
  sessionId: string;
  parentSessionId: string;
  agent: string;
  /** The chain of agent names from the conversation down to this session, e.g. ["research", "agent"]. */
  path: string[];
}

/** Every session opened under `sessionId`, at any depth. */
export async function descendants(db: Db, sessionId: string): Promise<ChildSession[]> {
  await ensure(db);
  const r = await db.query<{ session_id: string; parent_session_id: string; agent: string; path: string[] }>(
    `with recursive tree as (
       select session_id, parent_session_id, agent, array[agent] as path from rewind_sessions where parent_session_id = $1
       union all
       select s.session_id, s.parent_session_id, s.agent, t.path || s.agent
         from rewind_sessions s join tree t on s.parent_session_id = t.session_id
     )
     select * from tree`,
    [sessionId],
  );
  return r.rows.map((x) => ({ sessionId: x.session_id, parentSessionId: x.parent_session_id, agent: x.agent, path: x.path }));
}

/** A mounted subagent's tool is `<mount>__<name>`; people say the name. */
export const bareAgent = (name: string) => {
  const sep = name.lastIndexOf("__");
  return (sep >= 0 ? name.slice(sep + 2) : name).toLowerCase();
};

/** Child sessions whose agent (at any level of its path) is `agent`; all of them when absent. */
export function sessionsOf(tree: ChildSession[], agent?: string): ChildSession[] {
  if (!agent) return tree;
  const want = bareAgent(agent);
  const direct = new Set(tree.filter((c) => bareAgent(c.agent) === want).map((c) => c.sessionId));
  // A session belongs to the agent when it, or any session above it, was opened for that agent.
  const byId = new Map(tree.map((c) => [c.sessionId, c]));
  return tree.filter((c) => {
    for (let s: ChildSession | undefined = c; s; s = byId.get(s.parentSessionId)) if (direct.has(s.sessionId)) return true;
    return false;
  });
}
