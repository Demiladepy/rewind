/**
 * Facts for the explainer subagent: a journal slice, each change re-checked against the live
 * system. The subagent's model only turns these facts into a short summary; every fact comes from
 * here, so the summary has nothing to guess.
 */
import { catalogOf, FIELD_LABEL, show } from "./describe.ts";
import { pick, sameValue } from "./fields.ts";
import { byId, list } from "./journal.ts";
import type { Deps, JournalEntry } from "./types.ts";

export interface ExplainQuery {
  entryIds?: string[];
  since?: string;
  limit?: number;
}

export type LiveCheck =
  | { now: "as-the-agent-left-it" }
  | { now: "changed-since"; fields: { field: string; agentWrote: string; now: string }[] }
  | { now: "back-to-before" }
  | { now: "gone" }
  | { now: "not-checked"; why: string };

export interface ExplainedChange {
  entryId: string;
  at: string;
  target: string;
  change: string;
  class: JournalEntry["class"];
  status: JournalEntry["status"];
  undoable: boolean;
  live: LiveCheck;
}

const UNDOABLE_STATUS = new Set(["verified", "drifted", "unknown"]);

export async function explainFacts(deps: Deps, q: ExplainQuery) {
  const rows = q.entryIds?.length
    ? (await Promise.all(q.entryIds.map((id) => byId(deps.db, id)))).filter((e): e is JournalEntry => e !== null)
    : await list(deps.db, { since: q.since, limit: q.limit ?? 50 });
  const changes: ExplainedChange[] = [];
  for (const e of rows.filter((r) => r.rewindOf === null).sort((a, b) => a.seq - b.seq)) {
    changes.push({
      entryId: e.id,
      at: e.createdAt,
      target: e.targetLabel ?? e.targetId,
      change: e.summary,
      class: e.class,
      status: e.status,
      undoable: (e.class === "reversible" || e.class === "compensable") && UNDOABLE_STATUS.has(e.status),
      live: await liveCheck(deps, e),
    });
  }
  const count = (f: (c: ExplainedChange) => boolean) => changes.filter(f).length;
  return {
    changes,
    totals: {
      changes: changes.length,
      undoable: count((c) => c.undoable),
      changedSinceByOthers: count((c) => c.live.now === "changed-since"),
      irreversible: count((c) => c.class === "irreversible"),
      alreadyUndone: count((c) => c.status === "rewound"),
      outcomeUnknown: count((c) => c.status === "unknown"),
    },
  };
}

async function liveCheck(deps: Deps, e: JournalEntry): Promise<LiveCheck> {
  if (e.status === "rewound" || e.status === "not_applied") return { now: "not-checked", why: e.status === "rewound" ? "already undone" : "never applied" };
  try {
    if (e.targetKind === "issue_fields") {
      const issue = await deps.linear.getIssue(e.targetId);
      if (!issue) return { now: "gone" };
      const now = pick(issue, e.fields);
      const wrote = e.actualAfter ?? e.intendedAfter ?? {};
      const before = e.before ?? {};
      if (e.fields.every((f) => sameValue(f, now[f], wrote[f]))) return { now: "as-the-agent-left-it" };
      if (e.fields.every((f) => sameValue(f, now[f], before[f]))) return { now: "back-to-before" };
      const cat = await catalogOf(deps);
      return {
        now: "changed-since",
        fields: e.fields
          .filter((f) => !sameValue(f, now[f], wrote[f]))
          .map((f) => ({ field: FIELD_LABEL[f] ?? f, agentWrote: show(cat, f, wrote[f]), now: show(cat, f, now[f]) })),
      };
    }
    if (e.targetKind === "comment") {
      const c = await deps.linear.getComment(e.targetId);
      if (!c) return { now: "gone" };
      const wrote = String((e.actualAfter ?? e.intendedAfter ?? {}).body ?? "");
      return c.body === wrote ? { now: "as-the-agent-left-it" } : { now: "changed-since", fields: [{ field: "comment", agentWrote: wrote, now: c.body }] };
    }
    if (e.targetKind === "issue") {
      const i = await deps.linear.getIssue(e.targetId);
      return !i ? { now: "gone" } : i.archived ? { now: "back-to-before" } : { now: "as-the-agent-left-it" };
    }
    return { now: "not-checked", why: e.class === "irreversible" ? "sent; cannot be checked or undone" : "no live check for this kind" };
  } catch (err) {
    return { now: "not-checked", why: `could not read it now: ${(err as Error).message}` };
  }
}
