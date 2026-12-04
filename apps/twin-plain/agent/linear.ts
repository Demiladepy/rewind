/**
 * The Linear port the plain tools write through: the same adapters Rewind uses (real Linear or the
 * simulator), so the twin-run compares Rewind with no Rewind, not two different Linear clients.
 */
import { connect } from "../../../packages/eve-rewind/extension/lib/db.ts";
import { realLinear } from "../../../packages/eve-rewind/extension/lib/linear.ts";
import { simulatorLinear } from "../../../packages/eve-rewind/extension/lib/simulator.ts";
import type { IssueSnapshot, LinearPort } from "../../../packages/eve-rewind/extension/lib/types.ts";

export { fault } from "../../../packages/eve-rewind/extension/lib/fault.ts";

let port: Promise<LinearPort> | null = null;
export function linear(): Promise<LinearPort> {
  port ??= process.env.TWIN_LINEAR_API_KEY
    ? realLinear(process.env.TWIN_LINEAR_API_KEY)
    : connect((process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL)!).then(simulatorLinear);
  return port;
}

export async function issueOrThrow(identifier: string): Promise<IssueSnapshot> {
  const issue = await (await linear()).getIssue(identifier);
  if (!issue) throw new Error(`Issue ${identifier} not found`);
  return issue;
}

/** The same resolvers Rewind's tools use, so names resolve identically in both twins. */
export { resolveLabels as labelIds, resolveState as stateId, resolveUser as userId } from "../../../packages/eve-rewind/extension/lib/resolve.ts";

/** What Linear's issueUpdate mutation hands back: the issue as it is after the change. */
export function updated(i: IssueSnapshot) {
  return { success: true, issue: { identifier: i.identifier, state: i.stateName, priority: i.priority, labels: i.labelNames } };
}
