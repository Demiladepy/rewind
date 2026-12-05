/**
 * The write path. Every external write:
 *   1. reads the before-state,
 *   2. journals an `intent` row BEFORE the external call,
 *   3. makes the call,
 *   4. reads the live state back and records `verified` or `drifted`.
 * A retried call (same idempotency key) finds its own intent row, probes, and never writes twice.
 */
import { randomUUID } from "node:crypto";
import type { ReversibilityClass } from "./classify.ts";
import { catalogOf, describeChange } from "./describe.ts";
import { fault } from "./fault.ts";
import { inputHash, isFieldName, norm, pick, sameFields } from "./fields.ts";
import { byKey, insertEntry, recoveredWriteTo, sameInputThisTurn, updateEntry } from "./journal.ts";
import { PREVIEW_REFUSAL, inPreview } from "./plan.ts";
import { resolve, sweep } from "./recover.ts";
import { inFlight } from "./undo.ts";
import type { CallRef, Deps, EmailMessage, IssueFields, JournalEntry } from "./types.ts";

export interface WriteResult {
  ok: boolean;
  entryId: string | null;
  class: ReversibilityClass;
  status: JournalEntry["status"] | "no_change" | "refused";
  changed: boolean;
  summary: string;
  undoable: boolean;
  note?: string;
  /** Present when drift was detected: what Linear actually holds. */
  actual?: Record<string, unknown> | null;
}

export const idempotencyKey = (c: CallRef) => `${c.sessionId}:${c.turnId}:${c.callId}`;

function result(e: JournalEntry, extra: Partial<WriteResult> = {}): WriteResult {
  const landed = e.status === "verified" || e.status === "drifted";
  return {
    ok: landed,
    entryId: e.id,
    class: e.class,
    status: e.status,
    changed: landed,
    summary: e.summary,
    undoable: e.class !== "irreversible" && landed,
    note: e.note ?? undefined,
    ...extra,
  };
}

/** Before any new write, settle this session's interrupted writes, so state is known. */
async function settleSession(deps: Deps, call: CallRef) {
  await sweep(deps, { sessionId: call.sessionId, by: "recovery" });
}

/** In preview, writes that cannot be planned are refused, so a preview never changes anything. */
async function refuseInPreview(deps: Deps, call: CallRef, cls: ReversibilityClass, summary: string): Promise<WriteResult | null> {
  if (!(await inPreview(deps.db, call.sessionId))) return null;
  return { ok: false, entryId: null, class: cls, status: "refused", changed: false, summary, undoable: false, note: PREVIEW_REFUSAL };
}

/** If this exact call already journalled something, finish or report it instead of writing again. */
async function resumeExisting(deps: Deps, e: JournalEntry): Promise<WriteResult | "write"> {
  if (e.status === "not_applied") {
    // The same call ran before and never landed (checked against the live system): write it now.
    await updateEntry(deps.db, e.id, { status: "intent", resolvedBy: null, note: null });
    return "write";
  }
  if (e.status !== "intent" && e.status !== "unknown") {
    const recovered = e.resolvedBy === "recovery" || e.resolvedBy === "retry";
    return result(e, {
      note: recovered
        ? "This call was interrupted by a restart after the write reached Linear. Rewind read Linear, confirmed the write had landed, and did not repeat it."
        : "This call already ran; returning its recorded outcome.",
    });
  }
  if (e.status === "intent" && inFlight(deps, e)) {
    return { ...result(e), status: "refused", note: "This exact call is already running in this process. Not writing twice." };
  }
  const r = await resolve(deps, e, "retry");
  if (r.outcome === "landed") return result(r.entry, { note: "A retry found the earlier attempt had already landed. Nothing was written twice." });
  if (r.outcome === "unknown") return result(r.entry);
  return "write";
}

/** Set one or more fields on an issue. Class: reversible. */
export async function writeIssueFields(
  deps: Deps,
  call: CallRef,
  req: { tool: string; issue: string; patch: Partial<IssueFields> },
): Promise<WriteResult> {
  const fields = Object.keys(req.patch).filter(isFieldName);
  if (fields.length === 0) throw new Error("Nothing to change");
  const previewed = await refuseInPreview(deps, call, "reversible", `${req.issue}: not changed (preview)`);
  if (previewed) return previewed;
  await settleSession(deps, call);

  // A replayed call (eve re-runs an interrupted step with the same call id) answers from its own
  // journal row. Checked before the no-change shortcut: after a write that landed, the issue is
  // already in the target state, and "already in that state" would hide what happened.
  const prior = await byKey(deps.db, idempotencyKey(call));
  if (prior && prior.status !== "not_applied") {
    const r = await resumeExisting(deps, prior);
    if (r !== "write") return r;
  }

  const issue = await deps.linear.getIssue(req.issue);
  if (!issue) throw new Error(`Issue ${req.issue} not found`);
  const cat = await catalogOf(deps);
  const before = pick(issue, fields);
  const intended: Record<string, unknown> = { ...before };
  for (const f of fields) intended[f] = norm(f, req.patch[f]);
  const summary = describeChange(cat, issue.identifier, fields, before, intended);

  if (sameFields(fields, before, intended)) {
    // After a restart, eve reports the interrupted call as abandoned and the model may ask again
    // with a new call. If recovery confirmed an earlier call already made this change, say so.
    const earlier = await recoveredWriteTo(deps.db, call.sessionId, issue.id);
    if (earlier && fields.every((f) => earlier.fields.includes(f)) && sameFields(fields, pick((earlier.actualAfter ?? earlier.intendedAfter ?? {}) as never, fields), intended)) {
      return result(earlier, {
        changed: false,
        note: `Already done: an earlier call made this change (${earlier.summary}), then the server restarted before it was recorded. Rewind read Linear, confirmed it landed, and did not write it again. It is journalled and undoable.`,
      });
    }
    // Nothing would change, so nothing is written or journalled.
    return { ok: true, entryId: null, class: "reversible", status: "no_change", changed: false, summary: `${issue.identifier}: already in that state`, undoable: false };
  }

  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: idempotencyKey(call),
    tool: req.tool,
    class: "reversible",
    targetSystem: "linear",
    targetKind: "issue_fields",
    targetId: issue.id,
    targetLabel: issue.identifier,
    fields,
    before,
    intendedAfter: intended,
    status: "intent",
    owner: deps.owner,
    summary,
  });
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }

  fault("after-intent", issue.identifier);
  const patch: Partial<IssueFields> = {};
  for (const f of fields) (patch as Record<string, unknown>)[f] = intended[f];
  try {
    await deps.linear.updateIssue(issue.id, patch);
  } catch (err) {
    // The call failed, but a timeout can still have applied it. Probe rather than assume.
    const r = await resolve(deps, entry, "write-error");
    if (r.outcome === "landed") return result(r.entry, { note: "Linear reported an error, but the change is live. Recorded as landed." });
    throw err;
  }
  fault("after-write", issue.identifier);

  const live = await deps.linear.getIssue(issue.id);
  const actual = live ? pick(live, fields) : null;
  const ok = actual !== null && sameFields(fields, actual, intended);
  const updated = await updateEntry(deps.db, entry.id, {
    status: ok ? "verified" : "drifted",
    actualAfter: actual,
    summary: ok ? summary : describeChange(cat, issue.identifier, fields, before, actual ?? intended),
    note: ok ? null : `Drift: Linear holds a different value than Rewind wrote (${describeChange(cat, "intended", fields, before, intended)}). Undo restores the before-state from what Linear actually holds.`,
  });
  return result(updated!, ok ? {} : { actual });
}

/** Refuse a second identical creation in one turn: the #5841 repeat. */
async function guardRepeat(deps: Deps, call: CallRef, hash: string): Promise<WriteResult | null> {
  const prior = await sameInputThisTurn(deps.db, call, hash);
  if (!prior) return null;
  if ((prior.resolvedBy === "recovery" || prior.resolvedBy === "retry") && (prior.status === "verified" || prior.status === "drifted")) {
    return result(prior, {
      changed: false,
      note: `Already done: an identical earlier call landed (${prior.summary}), then the server restarted before it was recorded. Rewind confirmed it in the live system and did not repeat it, so there is no duplicate.`,
    });
  }
  return {
    ok: false,
    entryId: prior.id,
    class: prior.class,
    status: "refused",
    changed: false,
    summary: prior.summary,
    undoable: false,
    note: `Refused: an identical call already ran in this turn (entry ${prior.id}, status ${prior.status}). Repeating it would create a duplicate. Ask the person before trying again.`,
  };
}

/** Comment on an issue. Class: compensable (undo deletes it; watchers were already notified). */
export async function createComment(
  deps: Deps,
  call: CallRef,
  req: { tool: string; issue: string; body: string },
): Promise<WriteResult> {
  const previewed = await refuseInPreview(deps, call, "compensable", `${req.issue}: no comment (preview)`);
  if (previewed) return previewed;
  await settleSession(deps, call);
  const issue = await deps.linear.getIssue(req.issue);
  if (!issue) throw new Error(`Issue ${req.issue} not found`);
  const hash = inputHash(req.tool, { issue: issue.id, body: req.body });
  const refused = await guardRepeat(deps, call, hash);
  if (refused) return refused;

  const commentId = randomUUID();
  const preview = req.body.length > 60 ? `${req.body.slice(0, 57)}...` : req.body;
  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: idempotencyKey(call),
    tool: req.tool,
    class: "compensable",
    targetSystem: "linear",
    targetKind: "comment",
    targetId: commentId,
    targetLabel: issue.identifier,
    intendedAfter: { commentId, issueId: issue.id, body: req.body },
    status: "intent",
    inputHash: hash,
    owner: deps.owner,
    summary: `${issue.identifier} comment added: "${preview}"`,
  });
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }
  const id = String(entry.intendedAfter?.commentId ?? commentId);
  fault("after-intent", issue.identifier);
  try {
    await deps.linear.createComment({ id, issueId: issue.id, body: req.body });
  } catch (err) {
    const r = await resolve(deps, entry, "write-error");
    if (r.outcome === "landed") return result(r.entry);
    throw err;
  }
  fault("after-write", issue.identifier);
  const c = await deps.linear.getComment(id);
  const updated = await updateEntry(deps.db, entry.id, {
    status: c ? "verified" : "unknown",
    actualAfter: c ? { commentId: c.id, issueId: c.issueId, body: c.body } : null,
    note: c ? "Compensable: undo deletes the comment, but anyone notified has already seen it." : "Linear accepted the comment but it could not be read back.",
  });
  return result(updated!);
}

/** Create an issue. Class: compensable (undo archives it; it stays in history). */
export async function createIssue(
  deps: Deps,
  call: CallRef,
  req: { tool: string; teamId: string; title: string; description?: string; stateId?: string; assigneeId?: string; labelIds?: string[]; priority?: number },
): Promise<WriteResult> {
  const previewed = await refuseInPreview(deps, call, "compensable", `issue not created (preview)`);
  if (previewed) return previewed;
  await settleSession(deps, call);
  const { tool, ...input } = req;
  const hash = inputHash(tool, input);
  const refused = await guardRepeat(deps, call, hash);
  if (refused) return refused;

  const issueId = randomUUID();
  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: idempotencyKey(call),
    tool,
    class: "compensable",
    targetSystem: "linear",
    targetKind: "issue",
    targetId: issueId,
    targetLabel: null,
    intendedAfter: { issueId, ...input },
    status: "intent",
    inputHash: hash,
    owner: deps.owner,
    summary: `issue created: "${req.title}"`,
  });
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }
  const id = entry.targetId;
  fault("after-intent", req.title);
  try {
    await deps.linear.createIssue({ id, ...input });
  } catch (err) {
    const r = await resolve(deps, entry, "write-error");
    if (r.outcome === "landed") return result(r.entry);
    throw err;
  }
  fault("after-write", req.title);
  const live = await deps.linear.getIssue(id);
  const updated = await updateEntry(deps.db, entry.id, {
    status: live ? "verified" : "unknown",
    actualAfter: live ? { issueId: live.id, identifier: live.identifier, ...pick(live, ["stateId", "assigneeId", "labelIds", "priority"]) } : null,
    summary: live ? `${live.identifier} created: "${req.title}"` : entry.summary,
    note: live ? "Compensable: undo archives the issue; it remains in Linear's history." : "Linear accepted the issue but it could not be read back.",
  });
  if (live) await deps.db.query("update rewind_journal set target_label = $2 where id = $1", [entry.id, live.identifier]);
  return result({ ...updated!, targetLabel: live?.identifier ?? null });
}

/** Send an email. Class: irreversible. The policy has already required a person's approval. */
export async function sendEmail(deps: Deps, call: CallRef, req: { tool: string; message: EmailMessage }): Promise<WriteResult> {
  if (!deps.email) throw new Error("Email is not configured for Rewind (set the `email` option on the extension mount).");
  const previewed = await refuseInPreview(deps, call, "irreversible", `email not sent (preview)`);
  if (previewed) return previewed;
  await settleSession(deps, call);
  const hash = inputHash(req.tool, req.message);
  const refused = await guardRepeat(deps, call, hash);
  if (refused) return refused;

  const key = idempotencyKey(call);
  const { entry, existed } = await insertEntry(deps.db, {
    call,
    idempotencyKey: key,
    tool: req.tool,
    class: "irreversible",
    targetSystem: "email",
    targetKind: "email",
    targetId: req.message.to.join(","),
    targetLabel: req.message.to.join(", "),
    intendedAfter: { to: req.message.to, subject: req.message.subject, text: req.message.text },
    status: "intent",
    inputHash: hash,
    owner: deps.owner,
    summary: `email to ${req.message.to.join(", ")}: "${req.message.subject}"`,
  });
  if (existed) {
    const r = await resumeExisting(deps, entry);
    if (r !== "write") return r;
  }
  fault("after-intent", "email");
  // The journal key doubles as the provider's idempotency key: a retry does not deliver twice.
  const sent = await deps.email.send(req.message, key);
  fault("after-write", "email");
  const updated = await updateEntry(deps.db, entry.id, {
    status: "verified",
    actualAfter: { messageId: sent.messageId, to: req.message.to, subject: req.message.subject, text: req.message.text },
    note: "Irreversible: email cannot be recalled. This is the exact content that was sent.",
  });
  return result(updated!, { undoable: false });
}
