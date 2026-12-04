/**
 * The Linear port the plain tools write through: the same adapters Rewind uses (real Linear or the
 * simulator), so the twin-run compares Rewind with no Rewind, not two different Linear clients.
 */
import { connect } from "../../../packages/eve-rewind/extension/lib/db.ts";
import { realLinear } from "../../../packages/eve-rewind/extension/lib/linear.ts";
import { simulatorLinear } from "../../../packages/eve-rewind/extension/lib/simulator.ts";
import type { IssueSnapshot, LinearPort, WorkspaceCatalog } from "../../../packages/eve-rewind/extension/lib/types.ts";

export { fault } from "../../../packages/eve-rewind/extension/lib/fault.ts";

let port: Promise<LinearPort> | null = null;
export function linear(): Promise<LinearPort> {
  port ??= process.env.TWIN_LINEAR_API_KEY
    ? realLinear(process.env.TWIN_LINEAR_API_KEY)
    : connect(process.env.REWIND_DATABASE_URL!).then(simulatorLinear);
  return port;
}

export async function issueOrThrow(identifier: string): Promise<IssueSnapshot> {
  const issue = await (await linear()).getIssue(identifier);
  if (!issue) throw new Error(`Issue ${identifier} not found`);
  return issue;
}

const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function stateId(cat: WorkspaceCatalog, teamId: string, name: string): string {
  const s = cat.states.find((x) => x.teamId === teamId && eq(x.name, name));
  if (!s) throw new Error(`No status "${name}"`);
  return s.id;
}

export function labelIds(cat: WorkspaceCatalog, teamId: string, names: string[]): string[] {
  return names.map((n) => {
    const l = cat.labels.find((x) => (x.teamId === teamId || x.teamId === null) && eq(x.name, n));
    if (!l) throw new Error(`No label "${n}"`);
    return l.id;
  });
}

/** What Linear's issueUpdate mutation hands back: the issue as it is after the change. */
export function updated(i: IssueSnapshot) {
  return { success: true, issue: { identifier: i.identifier, state: i.stateName, priority: i.priority, labels: i.labelNames } };
}
