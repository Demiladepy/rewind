/**
 * The real Linear adapter. Reads use one GraphQL query each (exact fields, one round trip);
 * writes use the SDK's typed mutations. Creations pass a client-chosen `id`, which Linear
 * accepts on CommentCreateInput and IssueCreateInput, so Rewind can probe for them after a crash.
 */
import type { CommentSnapshot, IssueQuery, IssueSnapshot, LinearPort, WorkspaceCatalog } from "./types.ts";

const ISSUE_FIELDS = `
  id identifier title priority updatedAt archivedAt
  team { id }
  state { id name type }
  assignee { id name }
  labels(first: 100) { nodes { id name } }
`;

interface GqlIssue {
  id: string;
  identifier: string;
  title: string;
  priority: number;
  updatedAt: string;
  archivedAt: string | null;
  team: { id: string } | null;
  state: { id: string; name: string; type: string } | null;
  assignee: { id: string; name: string } | null;
  labels: { nodes: { id: string; name: string }[] };
}

function toSnapshot(i: GqlIssue): IssueSnapshot {
  const labels = [...i.labels.nodes].sort((a, b) => a.id.localeCompare(b.id));
  return {
    id: i.id,
    identifier: i.identifier,
    title: i.title,
    teamId: i.team?.id ?? "",
    stateId: i.state?.id ?? null,
    stateName: i.state?.name ?? null,
    stateType: i.state?.type ?? null,
    assigneeId: i.assignee?.id ?? null,
    assigneeName: i.assignee?.name ?? null,
    labelIds: labels.map((l) => l.id),
    labelNames: labels.map((l) => l.name),
    priority: i.priority,
    archived: i.archivedAt != null,
    updatedAt: i.updatedAt,
  };
}

function isNotFound(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|entity not found|could not find/i.test(msg);
}

export async function realLinear(apiKey: string): Promise<LinearPort> {
  const { LinearClient } = await import("@linear/sdk");
  const client = new LinearClient({ apiKey });
  const gql = <T>(query: string, variables: Record<string, unknown> = {}) => client.client.request<T, Record<string, unknown>>(query, variables);

  return {
    kind: "linear",
    async getIssue(id) {
      try {
        const data = await gql<{ issue: GqlIssue | null }>(`query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id });
        return data.issue ? toSnapshot(data.issue) : null;
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async searchIssues(q: IssueQuery) {
      const filter: Record<string, unknown> = {};
      if (q.teamKey) filter.team = { key: { eq: q.teamKey } };
      if (q.stateType) filter.state = { type: { eq: q.stateType } };
      if (q.assigneeId === null) filter.assignee = { null: true };
      else if (q.assigneeId) filter.assignee = { id: { eq: q.assigneeId } };
      if (q.text) filter.title = { containsIgnoreCase: q.text };
      if (q.label) filter.labels = { some: { name: { eqIgnoreCase: q.label } } };
      const data = await gql<{ issues: { nodes: GqlIssue[] } }>(
        `query($filter: IssueFilter, $first: Int, $archived: Boolean) {
           issues(filter: $filter, first: $first, includeArchived: $archived) { nodes { ${ISSUE_FIELDS} } }
         }`,
        { filter, first: Math.min(q.limit ?? 50, 250), archived: q.includeArchived ?? false },
      );
      return data.issues.nodes.map(toSnapshot).sort((a, b) => a.identifier.localeCompare(b.identifier, undefined, { numeric: true }));
    },
    async catalog(): Promise<WorkspaceCatalog> {
      const data = await gql<{
        teams: { nodes: { id: string; key: string; name: string }[] };
        workflowStates: { nodes: { id: string; name: string; type: string; position: number; team: { id: string } }[] };
        users: { nodes: { id: string; name: string; active: boolean }[] };
        issueLabels: { nodes: { id: string; name: string; isGroup: boolean; team: { id: string } | null; parent: { id: string; name: string } | null }[] };
      }>(`query {
        teams(first: 50) { nodes { id key name } }
        workflowStates(first: 250) { nodes { id name type position team { id } } }
        users(first: 250) { nodes { id name active } }
        issueLabels(first: 250) { nodes { id name isGroup team { id } parent { id name } } }
      }`);
      return {
        teams: data.teams.nodes,
        states: [...data.workflowStates.nodes]
          .sort((a, b) => a.position - b.position)
          .map((s) => ({ id: s.id, teamId: s.team.id, name: s.name, type: s.type })),
        users: data.users.nodes.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })),
        labels: data.issueLabels.nodes
          .filter((l) => !l.isGroup)
          .map((l) => ({ id: l.id, name: l.name, teamId: l.team?.id ?? null, groupId: l.parent?.id ?? null, groupName: l.parent?.name ?? null })),
      };
    },
    async updateIssue(id, patch) {
      const input: Record<string, unknown> = {};
      if ("stateId" in patch) input.stateId = patch.stateId;
      if ("assigneeId" in patch) input.assigneeId = patch.assigneeId;
      if ("labelIds" in patch) input.labelIds = patch.labelIds;
      if ("priority" in patch) input.priority = patch.priority;
      const res = await client.updateIssue(id, input);
      if (!res.success) throw new Error(`Linear rejected the update to ${id}`);
    },
    async createComment({ id, issueId, body }) {
      const res = await client.createComment({ id, issueId, body });
      if (!res.success) throw new Error(`Linear rejected the comment on ${issueId}`);
    },
    async getComment(id): Promise<CommentSnapshot | null> {
      try {
        const data = await gql<{ comment: { id: string; body: string; issue: { id: string } | null } | null }>(
          `query($id: String!) { comment(id: $id) { id body issue { id } } }`,
          { id },
        );
        const c = data.comment;
        return c ? { id: c.id, body: c.body, issueId: c.issue?.id ?? "" } : null;
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async deleteComment(id) {
      const res = await client.deleteComment(id);
      if (!res.success) throw new Error(`Linear rejected deleting comment ${id}`);
    },
    async createIssue(input) {
      const res = await client.createIssue({
        id: input.id,
        teamId: input.teamId,
        title: input.title,
        description: input.description,
        stateId: input.stateId,
        assigneeId: input.assigneeId,
        labelIds: input.labelIds,
        priority: input.priority,
      });
      if (!res.success) throw new Error("Linear rejected the new issue");
    },
    async archiveIssue(id) {
      const res = await client.archiveIssue(id);
      if (!res.success) throw new Error(`Linear rejected archiving ${id}`);
    },
  };
}
