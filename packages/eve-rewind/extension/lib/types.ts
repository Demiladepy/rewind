import type { ReversibilityClass } from "./classify.ts";

/** The issue fields Rewind journals and restores. */
export interface IssueFields {
  stateId: string | null;
  assigneeId: string | null;
  labelIds: string[];
  priority: number;
}

export type FieldName = keyof IssueFields;
export const FIELD_NAMES: readonly FieldName[] = ["stateId", "assigneeId", "labelIds", "priority"];

/** A read of one issue, with display names for people. */
export interface IssueSnapshot extends IssueFields {
  id: string;
  identifier: string;
  title: string;
  teamId: string;
  stateName: string | null;
  stateType: string | null;
  assigneeName: string | null;
  labelNames: string[];
  archived: boolean;
  updatedAt: string;
}

export interface CommentSnapshot {
  id: string;
  issueId: string;
  body: string;
}

export interface WorkspaceCatalog {
  teams: { id: string; key: string; name: string }[];
  states: { id: string; teamId: string; name: string; type: string }[];
  users: { id: string; name: string }[];
  /** teamId null means a workspace label, usable by every team. */
  labels: { id: string; name: string; teamId: string | null; groupId: string | null; groupName: string | null }[];
}

export interface IssueQuery {
  teamKey?: string;
  stateType?: string;
  assigneeId?: string | null;
  text?: string;
  /** Label name, case-insensitive: issues that carry this label. */
  label?: string;
  includeArchived?: boolean;
  limit?: number;
}

/** Everything Rewind needs from Linear. Implemented by the real SDK and by the simulator. */
export interface LinearPort {
  readonly kind: "linear" | "simulator";
  getIssue(id: string): Promise<IssueSnapshot | null>;
  searchIssues(query: IssueQuery): Promise<IssueSnapshot[]>;
  catalog(): Promise<WorkspaceCatalog>;
  updateIssue(id: string, patch: Partial<IssueFields>): Promise<void>;
  createComment(input: { id: string; issueId: string; body: string }): Promise<void>;
  getComment(id: string): Promise<CommentSnapshot | null>;
  deleteComment(id: string): Promise<void>;
  createIssue(input: {
    id: string;
    teamId: string;
    title: string;
    description?: string;
    stateId?: string;
    assigneeId?: string;
    labelIds?: string[];
    priority?: number;
  }): Promise<void>;
  archiveIssue(id: string): Promise<void>;
}

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
}

/** Email cannot be recalled. `lookup` exists only where the provider can answer it honestly. */
export interface EmailPort {
  readonly kind: "resend" | "simulator";
  send(message: EmailMessage, idempotencyKey: string): Promise<{ messageId: string }>;
  lookup?(idempotencyKey: string): Promise<{ messageId: string } | null>;
}

export interface Db {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number }>;
  /** Run `fn` on one connection inside a transaction. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

export interface Deps {
  db: Db;
  linear: LinearPort;
  email: EmailPort | null;
  /** Generic record adapters (Google, Notion, Vercel, GitHub...), keyed `${system}/${kind}`. */
  records: ReadonlyMap<string, import("./records.ts").RecordAdapter>;
  /** Identifies this process. An intent row owned by another process is stale at once. */
  owner: string;
  /** OpenAPI connections Rewind journals (see connections.ts). */
  openapi?: readonly import("./connections.ts").OpenAPIUndoConfig[];
  /** MCP connections Rewind journals (see mcp-connections.ts). */
  mcp?: readonly import("./mcp-connections.ts").McpUndoConfig[];
}

/** Who and where a call came from. */
export interface CallRef {
  sessionId: string;
  turnId: string;
  callId: string;
  actor: string | null;
}

export type EntryStatus =
  | "intent"
  | "verified"
  | "drifted"
  | "unknown"
  | "not_applied"
  | "rewound"
  | "rewind_conflict"
  | "rewind_skipped"
  /** Preview mode: journalled with its diff, not applied until a person approves the plan. */
  | "planned";

/** `record` and `record_created` are written by the generic adapters in records.ts. */
export type TargetKind = "issue_fields" | "comment" | "issue" | "email" | "record" | "record_created";

export interface JournalEntry {
  id: string;
  seq: number;
  createdAt: string;
  sessionId: string;
  turnId: string;
  callId: string;
  idempotencyKey: string;
  actor: string | null;
  tool: string;
  class: ReversibilityClass;
  /** "linear", "email", or a record adapter's system, e.g. "google_calendar". */
  targetSystem: string;
  targetKind: TargetKind;
  targetId: string;
  targetLabel: string | null;
  fields: string[];
  before: Record<string, unknown> | null;
  intendedAfter: Record<string, unknown> | null;
  actualAfter: Record<string, unknown> | null;
  status: EntryStatus;
  rewindOf: string | null;
  inputHash: string | null;
  owner: string | null;
  resolvedBy: string | null;
  summary: string;
  note: string | null;
  updatedAt: string;
}
