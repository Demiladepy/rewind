/**
 * Reversibility registry. Pure: no eve or SDK imports, so the policy and tests can use it.
 *
 * Tool names reach the agent-level policy fully qualified, e.g. `rewind__linear_set_status`
 * for a tool mounted from agent/extensions/rewind.ts.
 */
export type ReversibilityClass = "read" | "sandbox" | "restore" | "reversible" | "compensable" | "irreversible" | "unknown";

/** Rewind's own tools, by unprefixed name. */
export const REWIND_TOOLS: Readonly<Record<string, ReversibilityClass>> = {
  linear_search_issues: "read",
  linear_get_issue: "read",
  linear_workspace: "read",
  history: "read",
  // The explainer subagent: its only tool reads the journal and the live workspace.
  explainer: "read",
  linear_set_status: "reversible",
  linear_set_assignee: "reversible",
  linear_set_labels: "reversible",
  linear_set_priority: "reversible",
  linear_comment: "compensable",
  linear_create_issue: "compensable",
  send_email: "irreversible",
  // Everyday records (present when the mount configures them). Deleting moves to a trash.
  find_records: "read",
  get_record: "read",
  update_record: "reversible",
  delete_record: "reversible",
  create_record: "compensable",
  // Preview: start and discard change nothing external. Apply asks the person inside its own
  // workflow (the whole plan, as diffs) and every change it makes is journalled and undoable.
  preview_start: "read",
  preview_discard: "read",
  preview_apply: "restore",
  // undo only restores journalled before-states; a conflict with a later human edit asks a person
  // inside the workflow, so the policy does not add a gate of its own.
  undo: "restore",
};

/**
 * eve's built-in tools. Sandbox tools change only the agent's own sandbox, not other systems.
 * `agent` opens a subagent whose own calls run under this same policy.
 */
export const BUILTIN_TOOLS: Readonly<Record<string, ReversibilityClass>> = {
  read_file: "sandbox",
  write_file: "sandbox",
  edit_file: "sandbox",
  bash: "sandbox",
  web_fetch: "read",
  web_search: "read",
  agent: "read",
};

export interface ClassifyOptions {
  /** Mount name of the Rewind extension. Default "rewind". */
  mount?: string;
  /** Extra tools the app vouches for, by full name. */
  extra?: Readonly<Record<string, ReversibilityClass>>;
}

export function classify(toolName: string, opts: ClassifyOptions = {}): ReversibilityClass {
  const extra = opts.extra?.[toolName];
  if (extra) return extra;
  const prefix = `${opts.mount ?? "rewind"}__`;
  if (toolName.startsWith(prefix)) {
    return REWIND_TOOLS[toolName.slice(prefix.length)] ?? "unknown";
  }
  return BUILTIN_TOOLS[toolName] ?? "unknown";
}

/** Classes whose calls count as external writes for the blast-radius limit. */
export function isWrite(cls: ReversibilityClass): boolean {
  return cls === "reversible" || cls === "compensable" || cls === "irreversible";
}
