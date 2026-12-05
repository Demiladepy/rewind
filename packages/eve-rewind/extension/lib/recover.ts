/**
 * Crash recovery: the answer to "a call reported as interrupted may have taken effect".
 *
 * Every write journals an `intent` row before the external call. If the process dies before the
 * outcome is recorded, the row stays `intent`. Recovery reads the live system and records what is
 * actually true: the write landed, it did not, or Rewind cannot tell.
 */
import { pick, sameFields } from "./fields.ts";
import { staleIntents, updateEntry, byId } from "./journal.ts";
import { probeRecord } from "./records.ts";
import type { Deps, JournalEntry } from "./types.ts";

export type Probe =
  | { state: "landed"; actual: Record<string, unknown> }
  | { state: "not_landed"; actual: Record<string, unknown> | null }
  | { state: "unknown"; actual: Record<string, unknown> | null; reason: string };

/** Read the live system to find out whether an entry's write happened. Reads only. */
export async function probe(deps: Deps, e: JournalEntry): Promise<Probe> {
  const intended = e.intendedAfter ?? {};
  switch (e.targetKind) {
    case "issue_fields": {
      const live = await deps.linear.getIssue(e.targetId);
      if (!live) return { state: "unknown", actual: null, reason: "the issue no longer exists" };
      const actual = pick(live, e.fields);
      if (sameFields(e.fields, actual, intended)) return { state: "landed", actual };
      if (e.before && sameFields(e.fields, actual, e.before)) return { state: "not_landed", actual };
      return { state: "unknown", actual, reason: "the live value matches neither the before nor the intended state" };
    }
    case "comment": {
      const c = await deps.linear.getComment(e.targetId);
      if (e.rewindOf) return c ? { state: "not_landed", actual: { exists: true } } : { state: "landed", actual: { exists: false } };
      return c
        ? { state: "landed", actual: { commentId: c.id, issueId: c.issueId, body: c.body } }
        : { state: "not_landed", actual: null };
    }
    case "issue": {
      const i = await deps.linear.getIssue(e.targetId);
      if (e.rewindOf) {
        return !i || i.archived ? { state: "landed", actual: { archived: true } } : { state: "not_landed", actual: { archived: false } };
      }
      return i
        ? { state: "landed", actual: { issueId: i.id, identifier: i.identifier, ...pick(i, ["stateId", "assigneeId", "labelIds", "priority"]) } }
        : { state: "not_landed", actual: null };
    }
    case "email": {
      if (!deps.email?.lookup) {
        return {
          state: "unknown",
          actual: null,
          reason: "the email provider cannot be asked whether this send happened",
        };
      }
      const found = await deps.email.lookup(e.idempotencyKey);
      return found ? { state: "landed", actual: { messageId: found.messageId } } : { state: "not_landed", actual: null };
    }
    case "record":
    case "record_created": {
      const p = await probeRecord(deps, e);
      if (p.state === "landed" && e.targetKind === "record_created" && !e.rewindOf && typeof p.actual.id === "string" && p.actual.id !== e.targetId) {
        await deps.db.query("update rewind_journal set target_id = $2 where id = $1", [e.id, p.actual.id]);
      }
      return p;
    }
  }
}

export interface Resolution {
  entry: JournalEntry;
  outcome: "landed" | "not_landed" | "unknown";
  reason?: string;
}

/** Probe an unresolved entry and record the truth. Safe to run concurrently: only one update wins. */
export async function resolve(deps: Deps, e: JournalEntry, by: string): Promise<Resolution> {
  const p = await probe(deps, e);
  if (p.state === "landed") {
    const updated = await updateEntry(
      deps.db,
      e.id,
      {
        status: "verified",
        actualAfter: p.actual,
        resolvedBy: by,
        note: "A restart cut this off before its outcome was recorded. Rewind read the live system: it had landed, so it was not repeated.",
      },
      ["intent", "unknown"],
    );
    if (updated && e.rewindOf) {
      await updateEntry(deps.db, e.rewindOf, { status: "rewound", resolvedBy: by }, ["verified", "drifted", "rewind_conflict", "unknown", "intent"]);
    }
    return { entry: updated ?? (await byId(deps.db, e.id))!, outcome: "landed" };
  }
  if (p.state === "not_landed") {
    const updated = await updateEntry(
      deps.db,
      e.id,
      {
        status: "not_applied",
        actualAfter: p.actual,
        resolvedBy: by,
        note: "A restart cut this off before its outcome was recorded. Rewind read the live system: it had not landed.",
      },
      ["intent", "unknown"],
    );
    return { entry: updated ?? (await byId(deps.db, e.id))!, outcome: "not_landed" };
  }
  const updated = await updateEntry(
    deps.db,
    e.id,
    { status: "unknown", actualAfter: p.actual, resolvedBy: by, note: `Interrupted, and Rewind cannot tell whether it landed: ${p.reason}.` },
    ["intent", "unknown"],
  );
  return { entry: updated ?? (await byId(deps.db, e.id))!, outcome: "unknown", reason: p.reason };
}

/**
 * Resolve every intent row no live process is finishing. Rows owned by another process (one that
 * died or was replaced) are stale at once; this process's own rows only after `staleMs`.
 */
export async function sweep(deps: Deps, o: { sessionId?: string; staleMs?: number; by?: string } = {}): Promise<Resolution[]> {
  const rows = await staleIntents(deps.db, deps.owner, o.staleMs ?? 120_000, o.sessionId);
  const out: Resolution[] = [];
  for (const e of rows) out.push(await resolve(deps, e, o.by ?? "recovery"));
  return out;
}

/** Plain-language report for the model, so it does not repeat a write that already happened. */
export function recoveryReport(rs: Resolution[]): string | null {
  if (rs.length === 0) return null;
  const lines = rs.map((r) => {
    const what = r.entry.summary || `${r.entry.tool} on ${r.entry.targetLabel ?? r.entry.targetId}`;
    if (r.outcome === "landed") return `- ${what}: it LANDED. Rewind read the live system and confirmed it. Do not repeat it.`;
    if (r.outcome === "not_landed") return `- ${what}: it did NOT land. Nothing changed. It is safe to try again if still wanted.`;
    return `- ${what}: UNKNOWN. ${r.reason ?? ""} Tell the person and check before retrying.`;
  });
  return [
    "Rewind recovery report. Before a restart, these writes were attempted but their outcome was not recorded. Rewind checked each one:",
    ...lines,
    "Tell the person plainly what happened before doing anything else.",
  ].join("\n");
}
