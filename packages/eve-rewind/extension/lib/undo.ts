/**
 * Undo one journal entry.
 *
 * The conflict rule: before restoring a field, read its live value. Restore only if it still
 * equals what Rewind wrote. If someone changed it since, stop and ask (unless the person already
 * chose "overwrite"). Rewind never silently overwrites a human's later edit.
 *
 * Every undo is itself journalled (an entry with `rewind_of`), with an intent row before the
 * external call, so an undo interrupted by a crash is recovered like any other write.
 */
import { catalogOf, describeChange, FIELD_LABEL, show } from "./describe.ts";
import { fault } from "./fault.ts";
import { pick, sameFields, sameValue } from "./fields.ts";
import { byId, insertEntry, updateEntry } from "./journal.ts";
import { resolve } from "./recover.ts";
import { planRecordUndo } from "./records.ts";
import type { CallRef, Deps, IssueFields, JournalEntry } from "./types.ts";
import { traced } from "./trace.ts";

export type UndoMode = "safe" | "overwrite";

export interface ConflictField {
  field: string;
  label: string;
  before: string;
  agentWrote: string;
  liveNow: string;
}

export interface UndoOutcome {
  entryId: string;
  target: string;
  result: "rewound" | "already" | "in_progress" | "conflict" | "skipped" | "not_undoable" | "nothing" | "failed";
  summary: string;
  detail?: string;
  conflict?: ConflictField[];
}

/** An intent row this process wrote moments ago is still being worked on, not interrupted. */
export function inFlight(deps: Deps, e: JournalEntry): boolean {
  return e.owner === deps.owner && Date.now() - Date.parse(e.updatedAt) < 120_000;
}

const label = (e: JournalEntry) => e.targetLabel ?? e.targetId;

function out(e: JournalEntry, result: UndoOutcome["result"], summary: string, extra: Partial<UndoOutcome> = {}): UndoOutcome {
  return { entryId: e.id, target: label(e), result, summary, ...extra };
}

/** Write the undo row, make the external call, verify, and mark the original. */
async function restore(
  deps: Deps,
  call: CallRef,
  e: JournalEntry,
  spec: {
    targetKind: JournalEntry["targetKind"];
    fields: string[];
    before: Record<string, unknown>;
    intended: Record<string, unknown>;
    summary: string;
    apply: () => Promise<void>;
    verify: () => Promise<{ ok: boolean; actual: Record<string, unknown> | null }>;
  },
): Promise<UndoOutcome> {
  const { entry: u, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: `undo:${e.id}`,
    tool: "undo",
    class: e.class,
    targetSystem: e.targetSystem,
    targetKind: spec.targetKind,
    targetId: e.targetId,
    targetLabel: e.targetLabel,
    fields: spec.fields,
    before: spec.before,
    intendedAfter: spec.intended,
    status: "intent",
    rewindOf: e.id,
    owner: deps.owner,
    summary: `undo: ${spec.summary}`,
  });
  if (existed && u.status !== "intent" && u.status !== "unknown") {
    if (u.status === "verified") {
      await updateEntry(deps.db, e.id, { status: "rewound" });
      return out(e, "already", e.summary, { detail: "Already undone by an earlier attempt." });
    }
  }
  if (existed && u.status === "intent" && inFlight(deps, u)) {
    return out(e, "in_progress", e.summary, { detail: "Another undo of this entry is running right now." });
  }
  if (existed && (u.status === "intent" || u.status === "unknown")) {
    // An earlier undo attempt was interrupted. Find out what happened before acting again.
    const r = await resolve(deps, u, "retry");
    if (r.outcome === "landed") return out(e, "already", e.summary, { detail: "An interrupted undo had already landed." });
    if (r.outcome === "unknown") return out(e, "failed", e.summary, { detail: r.reason });
    await updateEntry(deps.db, u.id, { status: "intent", resolvedBy: null, note: null });
  }

  fault("after-intent", label(e));
  await spec.apply();
  fault("after-write", label(e));
  const v = await spec.verify();
  await updateEntry(deps.db, u.id, { status: v.ok ? "verified" : "drifted", actualAfter: v.actual });
  if (!v.ok) {
    return out(e, "failed", e.summary, { detail: `The restore was sent, but ${e.targetSystem === "linear" ? "Linear" : e.targetSystem} does not show the restored value. Check it by hand.` });
  }
  await updateEntry(deps.db, e.id, { status: "rewound", note: e.note });
  return out(e, "rewound", e.summary, { detail: spec.summary });
}

/** Undo one entry. `mode: "overwrite"` is only used after a person chose to overwrite a conflict. */
export function undoEntry(deps: Deps, call: CallRef, entryId: string, mode: UndoMode = "safe"): Promise<UndoOutcome> {
  return traced(
    "rewind.undo",
    { "rewind.entry.id": entryId, "rewind.undo.mode": mode, "gen_ai.tool.call.id": call.callId },
    () => undoOne(deps, call, entryId, mode),
    (o) => ({ "rewind.undo.result": o.result }),
  );
}

async function undoOne(deps: Deps, call: CallRef, entryId: string, mode: UndoMode): Promise<UndoOutcome> {
  let e = await byId(deps.db, entryId);
  if (!e) return { entryId, target: "?", result: "failed", summary: "", detail: "No such journal entry." };
  if (e.rewindOf) return out(e, "not_undoable", e.summary, { detail: "This entry is itself an undo." });
  if (e.status === "rewound") return out(e, "already", e.summary, { detail: "Already undone." });
  if (e.status === "not_applied") return out(e, "nothing", e.summary, { detail: "This write never landed, so there is nothing to undo." });

  if (e.status === "intent" || e.status === "unknown") {
    const r = await resolve(deps, e, "undo-probe");
    e = r.entry;
    if (r.outcome === "not_landed") return out(e, "nothing", e.summary, { detail: "Rewind checked: this write never landed." });
    if (r.outcome === "unknown") return out(e, "failed", e.summary, { detail: `Cannot tell whether this write landed: ${r.reason}` });
  }

  if (e.class === "irreversible") {
    const a = e.actualAfter ?? e.intendedAfter ?? {};
    return out(e, "not_undoable", e.summary, {
      detail: `This cannot be undone. ${e.targetKind === "email" ? `The email was sent to ${String(a.to)} with subject "${String(a.subject)}".` : ""}`.trim(),
    });
  }

  switch (e.targetKind) {
    case "issue_fields":
      return undoFields(deps, call, e, mode);
    case "comment":
      return undoComment(deps, call, e, mode);
    case "issue":
      return undoCreatedIssue(deps, call, e, mode);
    case "record":
    case "record_created":
      return undoRecord(deps, call, e, mode);
    default:
      return out(e, "not_undoable", e.summary, { detail: `No undo for ${e.targetKind}.` });
  }
}

async function undoFields(deps: Deps, call: CallRef, e: JournalEntry, mode: UndoMode): Promise<UndoOutcome> {
  const live = await deps.linear.getIssue(e.targetId);
  if (!live) return out(e, "failed", e.summary, { detail: "The issue no longer exists." });
  const before = e.before ?? {};
  const wrote = e.actualAfter ?? e.intendedAfter ?? {};
  const now = pick(live, e.fields);
  const cat = await catalogOf(deps);

  const conflicts = e.fields.filter((f) => !sameValue(f, now[f], before[f]) && !sameValue(f, now[f], wrote[f]));
  if (conflicts.length > 0 && mode === "safe") {
    await updateEntry(deps.db, e.id, { status: "rewind_conflict" });
    return out(e, "conflict", e.summary, {
      detail: "Someone changed this after the agent did. Rewind did not overwrite it.",
      conflict: conflicts.map((f) => ({
        field: f,
        label: FIELD_LABEL[f] ?? f,
        before: show(cat, f, before[f]),
        agentWrote: show(cat, f, wrote[f]),
        liveNow: show(cat, f, now[f]),
      })),
    });
  }

  const toRestore = e.fields.filter((f) => !sameValue(f, now[f], before[f]));
  if (toRestore.length === 0) {
    await updateEntry(deps.db, e.id, { status: "rewound", resolvedBy: e.resolvedBy ?? "already-restored" });
    return out(e, "already", e.summary, { detail: "The issue is already back in its before-state." });
  }

  const patch: Partial<IssueFields> = {};
  for (const f of toRestore) (patch as Record<string, unknown>)[f] = before[f];
  const intended = { ...now, ...Object.fromEntries(toRestore.map((f) => [f, before[f]])) };
  return restore(deps, call, e, {
    targetKind: "issue_fields",
    fields: toRestore,
    before: pick(live, toRestore),
    intended: pick(intended as never, toRestore),
    summary: describeChange(cat, label(e), toRestore, now, intended) + (mode === "overwrite" && conflicts.length ? " (overwrote a later edit, as the person chose)" : ""),
    apply: () => deps.linear.updateIssue(e.targetId, patch),
    verify: async () => {
      const after = await deps.linear.getIssue(e.targetId);
      const actual = after ? pick(after, toRestore) : null;
      return { ok: actual !== null && sameFields(toRestore, actual, before), actual };
    },
  });
}

async function undoComment(deps: Deps, call: CallRef, e: JournalEntry, mode: UndoMode): Promise<UndoOutcome> {
  const c = await deps.linear.getComment(e.targetId);
  if (!c) {
    await updateEntry(deps.db, e.id, { status: "rewound", resolvedBy: "already-deleted" });
    return out(e, "already", e.summary, { detail: "The comment is already gone." });
  }
  const wrote = String((e.actualAfter ?? e.intendedAfter ?? {}).body ?? "");
  if (c.body !== wrote && mode === "safe") {
    await updateEntry(deps.db, e.id, { status: "rewind_conflict" });
    return out(e, "conflict", e.summary, {
      detail: "Someone edited this comment after the agent wrote it. Rewind did not delete it.",
      conflict: [{ field: "body", label: "comment", before: "(no comment)", agentWrote: wrote, liveNow: c.body }],
    });
  }
  return restore(deps, call, e, {
    targetKind: "comment",
    fields: [],
    before: { exists: true },
    intended: { exists: false },
    summary: `${label(e)} comment deleted`,
    apply: () => deps.linear.deleteComment(e.targetId),
    verify: async () => {
      const after = await deps.linear.getComment(e.targetId);
      return { ok: after === null, actual: { exists: after !== null } };
    },
  });
}

async function undoCreatedIssue(deps: Deps, call: CallRef, e: JournalEntry, mode: UndoMode): Promise<UndoOutcome> {
  const live = await deps.linear.getIssue(e.targetId);
  if (!live || live.archived) {
    await updateEntry(deps.db, e.id, { status: "rewound", resolvedBy: "already-archived" });
    return out(e, "already", e.summary, { detail: "The issue is already archived." });
  }
  const fields = ["stateId", "assigneeId", "labelIds", "priority"];
  const wrote = e.actualAfter ?? {};
  const now = pick(live, fields);
  const changed = fields.filter((f) => !sameValue(f, now[f], wrote[f]));
  if (changed.length > 0 && mode === "safe") {
    const cat = await catalogOf(deps);
    await updateEntry(deps.db, e.id, { status: "rewind_conflict" });
    return out(e, "conflict", e.summary, {
      detail: "Someone worked on this issue after the agent created it. Rewind did not archive it.",
      conflict: changed.map((f) => ({
        field: f,
        label: FIELD_LABEL[f] ?? f,
        before: "(did not exist)",
        agentWrote: show(cat, f, wrote[f]),
        liveNow: show(cat, f, now[f]),
      })),
    });
  }
  return restore(deps, call, e, {
    targetKind: "issue",
    fields: [],
    before: { archived: false },
    intended: { archived: true },
    summary: `${live.identifier} archived`,
    apply: () => deps.linear.archiveIssue(e.targetId),
    verify: async () => {
      const after = await deps.linear.getIssue(e.targetId);
      return { ok: !after || after.archived, actual: { archived: !after || after.archived } };
    },
  });
}

async function undoRecord(deps: Deps, call: CallRef, e: JournalEntry, mode: UndoMode): Promise<UndoOutcome> {
  const p = await planRecordUndo(deps, e, mode);
  if (p.kind === "failed") return out(e, "failed", e.summary, { detail: p.detail });
  if (p.kind === "already") {
    await updateEntry(deps.db, e.id, { status: "rewound", resolvedBy: e.resolvedBy ?? "already-restored" });
    return out(e, "already", e.summary, { detail: p.detail });
  }
  if (p.kind === "conflict") {
    await updateEntry(deps.db, e.id, { status: "rewind_conflict" });
    return out(e, "conflict", e.summary, { detail: p.detail, conflict: p.conflict });
  }
  return restore(deps, call, e, {
    targetKind: e.targetKind,
    fields: p.fields ?? [],
    before: p.before ?? {},
    intended: p.intended ?? {},
    summary: p.summary ?? e.summary,
    apply: p.apply!,
    verify: p.verify!,
  });
}

/** The person chose to keep the later edit. */
export async function skipEntry(deps: Deps, entryId: string, reason: string): Promise<UndoOutcome> {
  const e = await byId(deps.db, entryId);
  if (!e) return { entryId, target: "?", result: "failed", summary: "", detail: "No such journal entry." };
  await updateEntry(deps.db, e.id, { status: "rewind_skipped", note: reason });
  return out(e, "skipped", e.summary, { detail: reason });
}
