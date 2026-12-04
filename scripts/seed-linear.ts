/**
 * Seed (or reset) a real Linear team to the demo state in fixtures/sprint.json.
 *
 *   LINEAR_API_KEY=... LINEAR_TEAM_KEY=ENG \
 *   LINEAR_USERS="dana=me,sam=sam@example.com" \
 *   node scripts/seed-linear.ts [--dry-run] [--create-team "Rewind Demo"]
 *
 * - The team is found by LINEAR_TEAM_KEY. With --create-team, a missing team is created with that
 *   key and name, so the demo never mixes with a team's real issues. Missing workflow states and
 *   labels are created on the team.
 * - Linear's API cannot create users. LINEAR_USERS maps fixture people to existing members by
 *   email, or to `me` (the API key's owner); anyone unmapped is left unassigned, and the script says so.
 * - Each seeded issue carries a marker in its description. Running the script again finds those
 *   issues and puts them back to the fixture state (state, assignee, labels, priority, title):
 *   that is how the demo is reset. Comments the agent added are not removed.
 *
 * Use --dry-run first and read the plan.
 */
import { readFileSync } from "node:fs";
import type { SprintFixture } from "../packages/eve-rewind/extension/lib/simulator.ts";

const ROOT = new URL("..", import.meta.url);
const fixture: SprintFixture = JSON.parse(readFileSync(new URL("fixtures/sprint.json", ROOT), "utf8"));
const DRY = process.argv.includes("--dry-run");
const ct = process.argv.indexOf("--create-team");
const CREATE_TEAM = ct >= 0 ? (process.argv[ct + 1] ?? "Rewind Demo") : null;
const KEY = process.env.LINEAR_API_KEY;
const TEAM = process.env.LINEAR_TEAM_KEY ?? fixture.team.key;
const MARK = (k: string) => `rewind-demo-seed:${k}`;
// The whole comment, so i1 does not match i10, i11 or i12.
const TAG = (k: string) => `<!-- ${MARK(k)} -->`;

if (!KEY) {
  console.error("Set LINEAR_API_KEY (a personal API key from Linear: Settings, Security & access).");
  process.exit(1);
}

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: KEY! },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length) throw new Error(`Linear: ${res.status} ${body.errors?.map((e) => e.message).join("; ") ?? ""}`);
  return body.data!;
}

let writes = 0;
async function mutate<T>(what: string, query: string, variables: Record<string, unknown>): Promise<T | null> {
  console.log(`${DRY ? "would" : "will"} ${what}`);
  if (DRY) return null;
  writes += 1;
  return gql<T>(query, variables);
}

const STATE_COLORS: Record<string, string> = { backlog: "#bec2c8", unstarted: "#e2e2e2", started: "#f2c94c", completed: "#5e6ad2", canceled: "#95a2b3" };

type Team = {
  id: string;
  key: string;
  states: { nodes: { id: string; name: string; type: string }[] };
  labels: { nodes: { id: string; name: string; isGroup: boolean; parent: { id: string } | null }[] };
};

// Linear caps query complexity: find the team first, then read its states and labels separately.
const TEAM_QUERY = `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id key } } }`;
async function loadTeam(id: string, key: string): Promise<Team> {
  const { team: st } = await gql<{ team: { states: Team["states"] } }>(
    `query($id: String!) { team(id: $id) { states(first: 50) { nodes { id name type } } } }`,
    { id },
  );
  const { team: lt } = await gql<{ team: { labels: Team["labels"] } }>(
    `query($id: String!) { team(id: $id) { labels(first: 100) { nodes { id name isGroup parent { id } } } } }`,
    { id },
  );
  return { id, key, states: st.states, labels: lt.labels };
}
let { teams } = await gql<{ teams: { nodes: { id: string; key: string }[] } }>(TEAM_QUERY, { key: TEAM });
if (!teams.nodes[0] && CREATE_TEAM) {
  await mutate(`create team ${TEAM} "${CREATE_TEAM}"`, `mutation($i: TeamCreateInput!) { teamCreate(input: $i) { success } }`, {
    i: { name: CREATE_TEAM, key: TEAM },
  });
  if (DRY) {
    console.log("dry run: the team does not exist yet, so the rest of the plan cannot be shown. Run without --dry-run to create it.");
    process.exit(0);
  }
  ({ teams } = await gql<{ teams: { nodes: { id: string; key: string }[] } }>(TEAM_QUERY, { key: TEAM }));
}
const found = teams.nodes[0];
if (!found) {
  console.error(`No team with key ${TEAM}. Create it in Linear, pass --create-team "<name>", or set LINEAR_TEAM_KEY.`);
  process.exit(1);
}
const team = await loadTeam(found.id, found.key);
console.log(`team ${team.key} (${team.id})${DRY ? "  [dry run: nothing is written]" : ""}`);

// Workflow states, by name.
const stateId = new Map<string, string>();
for (const s of fixture.states) {
  const have = team.states.nodes.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
  if (have) {
    stateId.set(s.key, have.id);
    continue;
  }
  const r = await mutate<{ workflowStateCreate: { workflowState: { id: string } } }>(
    `create state "${s.name}" (${s.type})`,
    `mutation($i: WorkflowStateCreateInput!) { workflowStateCreate(input: $i) { workflowState { id } } }`,
    { i: { teamId: team.id, name: s.name, type: s.type, color: STATE_COLORS[s.type] ?? "#bec2c8" } },
  );
  stateId.set(s.key, r?.workflowStateCreate.workflowState.id ?? `(new ${s.name})`);
}

// Labels: one exclusive group (Type) with children, plus plain labels.
const labelId = new Map<string, string>();
const findLabel = (name: string, parent: string | null) =>
  team.labels.nodes.find((l) => l.name.toLowerCase() === name.toLowerCase() && (l.parent?.id ?? null) === parent);
for (const g of fixture.labelGroups) {
  let gid = findLabel(g.name, null)?.id;
  if (!gid) {
    const r = await mutate<{ issueLabelCreate: { issueLabel: { id: string } } }>(
      `create label group "${g.name}"`,
      `mutation($i: IssueLabelCreateInput!) { issueLabelCreate(input: $i) { issueLabel { id } } }`,
      { i: { teamId: team.id, name: g.name, isGroup: true } },
    );
    gid = r?.issueLabelCreate.issueLabel.id ?? `(new ${g.name})`;
  }
  for (const l of g.labels) {
    let id = findLabel(l.name, gid)?.id;
    if (!id) {
      const r = await mutate<{ issueLabelCreate: { issueLabel: { id: string } } }>(
        `create label "${g.name} / ${l.name}"`,
        `mutation($i: IssueLabelCreateInput!) { issueLabelCreate(input: $i) { issueLabel { id } } }`,
        { i: { teamId: team.id, name: l.name, parentId: gid } },
      );
      id = r?.issueLabelCreate.issueLabel.id ?? `(new ${l.name})`;
    }
    labelId.set(l.key, id);
  }
}
for (const l of fixture.labels) {
  let id = findLabel(l.name, null)?.id;
  if (!id) {
    const r = await mutate<{ issueLabelCreate: { issueLabel: { id: string } } }>(
      `create label "${l.name}"`,
      `mutation($i: IssueLabelCreateInput!) { issueLabelCreate(input: $i) { issueLabel { id } } }`,
      { i: { teamId: team.id, name: l.name } },
    );
    id = r?.issueLabelCreate.issueLabel.id ?? `(new ${l.name})`;
  }
  labelId.set(l.key, id);
}

// People: map fixture keys to existing members by email.
const wanted = new Map(
  (process.env.LINEAR_USERS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.split("=").map((x) => x.trim()) as [string, string]),
);
const { users, viewer } = await gql<{ users: { nodes: { id: string; name: string; email: string; active: boolean }[] }; viewer: { id: string } }>(
  `query { viewer { id } users(first: 250) { nodes { id name email active } } }`,
);
const userId = new Map<string, string>();
for (const u of fixture.users) {
  const email = wanted.get(u.key);
  const m =
    email === "me"
      ? { id: viewer.id }
      : email
        ? users.nodes.find((x) => x.active && x.email.toLowerCase() === email.toLowerCase())
        : undefined;
  if (m) userId.set(u.key, m.id);
  else console.log(`note: fixture person "${u.name}" (${u.key}) is not mapped to a member; their issues stay unassigned`);
}

// Issues: create, or reset to the fixture state if the marker is already there.
const { issues } = await gql<{ issues: { nodes: { id: string; identifier: string; description: string | null; archivedAt: string | null }[] } }>(
  `query($team: ID!) { issues(first: 250, includeArchived: true, filter: { team: { id: { eq: $team } }, description: { contains: "rewind-demo-seed:" } }) {
     nodes { id identifier description archivedAt } } }`,
  { team: team.id },
);
const mapping: string[] = [];
for (const is of fixture.issues) {
  const fields = {
    title: is.title,
    stateId: stateId.get(is.state),
    assigneeId: is.assignee ? (userId.get(is.assignee) ?? null) : null,
    labelIds: is.labels.map((l) => labelId.get(l)!),
    priority: is.priority,
  };
  const description = `${is.description ?? "Demo issue for Rewind (fictional)."}\n\n${TAG(is.key)}`;
  const have = issues.nodes.find((n) => n.description?.includes(TAG(is.key)));
  if (have) {
    if (have.archivedAt) {
      await mutate(`unarchive ${have.identifier}`, `mutation($id: String!) { issueUnarchive(id: $id) { success } }`, { id: have.id });
    }
    await mutate(`reset ${have.identifier} "${is.title}"`, `mutation($id: String!, $i: IssueUpdateInput!) { issueUpdate(id: $id, input: $i) { success } }`, {
      id: have.id,
      i: fields,
    });
    mapping.push(`${is.key} -> ${have.identifier}`);
  } else {
    const r = await mutate<{ issueCreate: { issue: { identifier: string } } }>(
      `create "${is.title}"`,
      `mutation($i: IssueCreateInput!) { issueCreate(input: $i) { issue { identifier } } }`,
      { i: { teamId: team.id, description, ...fields } },
    );
    mapping.push(`${is.key} -> ${r?.issueCreate.issue.identifier ?? "(new)"}`);
  }
}
console.log(`\n${mapping.join("\n")}\n\n${DRY ? "dry run: no writes made" : `${writes} write(s) made`}`);
