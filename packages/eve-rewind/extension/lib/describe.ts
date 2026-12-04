import type { Deps, IssueSnapshot, JournalEntry, WorkspaceCatalog } from "./types.ts";

const cache = new WeakMap<object, { at: number; value: Promise<WorkspaceCatalog> }>();

/** The workspace catalog, cached per Linear port for a minute (names change rarely). */
export function catalogOf(deps: Deps): Promise<WorkspaceCatalog> {
  const hit = cache.get(deps.linear);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = deps.linear.catalog();
  value.catch(() => cache.delete(deps.linear));
  cache.set(deps.linear, { at: Date.now(), value });
  return value;
}

export const FIELD_LABEL: Record<string, string> = {
  stateId: "status",
  assigneeId: "assignee",
  labelIds: "labels",
  priority: "priority",
};

const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"];

/** A human-readable value for a journalled field. */
export function show(cat: WorkspaceCatalog, field: string, value: unknown): string {
  if (field === "stateId") return value ? (cat.states.find((s) => s.id === value)?.name ?? String(value)) : "none";
  if (field === "assigneeId") return value ? (cat.users.find((u) => u.id === value)?.name ?? String(value)) : "unassigned";
  if (field === "labelIds") {
    const ids = Array.isArray(value) ? value : [];
    return ids.length ? ids.map((id) => cat.labels.find((l) => l.id === id)?.name ?? String(id)).join(", ") : "no labels";
  }
  if (field === "priority") return PRIORITY[Number(value)] ?? String(value);
  return JSON.stringify(value);
}

export function describeChange(
  cat: WorkspaceCatalog,
  label: string,
  fields: readonly string[],
  from: Record<string, unknown>,
  to: Record<string, unknown>,
): string {
  return `${label} ${fields
    .map((f) => `${FIELD_LABEL[f] ?? f}: ${show(cat, f, from[f])} → ${show(cat, f, to[f])}`)
    .join("; ")}`;
}

export function issueView(i: IssueSnapshot) {
  return {
    id: i.id,
    identifier: i.identifier,
    title: i.title,
    status: i.stateName,
    statusType: i.stateType,
    stateId: i.stateId,
    assignee: i.assigneeName,
    assigneeId: i.assigneeId,
    labels: i.labelNames,
    labelIds: i.labelIds,
    priority: i.priority,
    archived: i.archived,
    updatedAt: i.updatedAt,
  };
}

/** What the model and the timeline see for one entry. */
export function entryView(e: JournalEntry) {
  return {
    entryId: e.id,
    at: e.createdAt,
    tool: e.tool,
    class: e.class,
    target: e.targetLabel ?? e.targetId,
    status: e.status,
    summary: e.summary,
    undoOf: e.rewindOf,
    recovered: e.resolvedBy,
    note: e.note,
    turnId: e.turnId,
    sessionId: e.sessionId,
  };
}
