# Rewind

**Agents make changes. Rewind makes them undoable.**

An eve extension that journals every real-world change an agent makes, lets reversible work flow without friction, forces a human in front of anything irreversible, and rolls changes back safely, even after a crash.

Built for the eve Builder Challenge (deadline December 11, 2026). Internal target: submit Thursday December 10, with December 11 as buffer.

---

## 0. How to use this file

This is the single source of truth for the project: idea, brand, evidence, architecture, agents, build plan, demo, submission, and risks. Split it later into `README.md`, `AGENTS.md`, and `docs/` if useful.

Rules that apply to everything below:

1. **Never invent numbers.** Every number in the README, video, or X post comes from a real run saved in `evidence/`. If we have not measured it, we do not say it.
2. **Never claim to be official.** Rewind is a community extension built on eve. No Vercel or eve logos used as if endorsed.
3. **Check any API name not listed as resolved in section 22 against the installed docs** in `node_modules/eve/docs/` before code depends on it. Those docs match the installed version; eve.dev tracks `main`.
4. **Honest limits ship with the product.** If something cannot be undone, we say so on screen and in the README.
5. **Runtime:** eve 1.7.0 requires **Node 24 or later**. Set it locally, in CI, and in the Vercel project settings.
6. **Build-time config:** `eve build` validates Rewind's extension config. Missing `LINEAR_API_KEY` or a database URL (`REWIND_DATABASE_URL`, or `DATABASE_URL` as Neon sets it) fails the build, so set them in every environment that builds (local, Preview, Production), not only at runtime.

---

## 1. The idea in one breath

Agents now act on real systems: they close issues, reassign work, edit docs, send email. When they get it wrong, there is no undo. eve makes the agent itself durable, versioned, and rollback-able, but not the changes it makes to the world.

Rewind adds that missing layer:

- **Journal:** before every write, record what the world looked like.
- **Classify:** every action is reversible, compensable, or irreversible.
- **Gate by reversibility:** reversible actions run freely; irreversible ones need a person; unknown tools fail closed. One line in `defineAgent`.
- **Rewind:** undo one change, a whole turn, or "everything since Tuesday 3pm", in reverse order, without overwriting edits a human made afterwards.
- **Recover:** if the process dies mid-write, Rewind knows the write was attempted and checks the live system to find out whether it landed.

**The rule that makes it more than a feature:**

> If an action can't be undone, a human approves it. If it can, the agent moves fast.

---

## 2. Brand

| Item | Decision |
|---|---|
| Product name | Rewind |
| Package | `@demilade/eve-rewind` (name free on npm as of Dec 3; create the scope before publishing) |
| Mount name | `rewind` (tools appear as `rewind__history`, `rewind__undo`) |
| Tagline | Agents make changes. Rewind makes them undoable. |
| Alt lines | "Ctrl+Z for agents." / "Your code has instant rollback. Now your agent's actions do too." |
| Voice | Plain, precise, honest about limits. No hype words. Short sentences. |
| Visual | Geist Sans and Geist Mono, black and white, one accent for "rewound". Timeline UI. Match Vercel's design language because the judges include designers. |
| Owner | Demilade (you). Do not invent a company entity, team size, users, or traction. If a "company" name is wanted for the repo org, use a neutral handle you control. |

---

## 3. Problem and evidence

These are the facts we lean on. Link them in the README.

1. **eve's own docs describe the crash gap.** The durability docs say: "A call reported as interrupted may have taken effect, and the model can call the tool again." They also say recovery does not make external effects exactly-once, and that cancelling does not undo side effects. This is the primary source for the README. Source: eve.dev/docs/concepts/execution-model-and-durability
2. **Issue #5841 (supporting example).** A person approves a tool call, the side effect lands, the process crashes, and eve then reports to the model "This call did not run." The model may repeat a real action. Source: github.com/vercel/eve/issues/5841
3. **PR #3055.** The eve team explored rolling back a turn, but only conversation history, not external effects. The exploration was closed: "the broader design did not continue." The gap for real-world effects is open. Source: github.com/vercel/eve/pull/3055
4. **Issue #145, shipped in #5793 (Nov 2, 2026).** `defineAgent` now accepts an agent-wide `approval` policy that runs for every call: authored, built-in, extension, dynamic, workflow, connection tools, and subagents. The stricter decision wins. The team credited the community author by name. Rewind plugs into exactly this API. Source: github.com/vercel/eve/issues/145
5. **Vercel's product model already has this for code:** previews, promote, instant rollback. Source: vercel.com/blog/introducing-eve ("roll production back to the previous version instantly").
6. **Market signal (secondary):** "undo button for agents" appears in Greg Isenberg's Nov 20 opportunities list; Veeam ships agent undo for Microsoft 365; Basis published a verified undo prototype for S3. None of these live inside an agent framework.

**What we do not have:** a direct eve user request saying "I need undo." Demand is inferred from the team's docs, issues, and PRs. Do not overstate it.

**How Rewind differs from what eve already has:**
- `auto()` approval asks a decision model whether to require approval. Rewind's gate is **deterministic** (based on reversibility) and Rewind **actually undoes** the change.
- The Self-Improvement extension improves the agent's own files. Rewind is about the agent's effects on other systems.

---

## 4. Users and jobs

| User | Job | Pain today |
|---|---|---|
| Developer shipping an eve agent that writes to Linear, GitHub, Notion, CRMs | Let the agent act without babysitting every call | Either approve everything (slow) or approve nothing (scary) |
| Team lead whose agent did a bulk change wrong | Get the old state back fast, without clobbering teammates' edits | Manual cleanup, guessing what changed |
| Platform or compliance owner | Know exactly what the agent changed, when, and whether it can be reversed | Logs show calls, not before and after state |

Primary demo persona: a team lead using a sprint-ops agent in Slack against Linear.

---

## 5. Product surface

### 5.1 Install (target experience)

```bash
npm install @demilade/eve-rewind
```

```ts
// agent/extensions/rewind.ts
import rewind from "@demilade/eve-rewind";

export default rewind({
  journal: { databaseUrl: process.env.REWIND_DATABASE_URL! },
  linear: { apiKey: process.env.LINEAR_API_KEY! },
  blastRadius: { maxWritesPerTurnWithoutApproval: 10 }, // a config choice, not a measured value
});
```

```ts
// agent/agent.ts
import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";

export default defineAgent({
  model: "anthropic/claude-opus-5.5",
  approval: rewindPolicy(), // agent-level policy: can add a gate, never remove one
});
```

That is the whole integration: one extension file and one line in `agent.ts`.

Requirements: Node 24+, eve 1.7.0+. `LINEAR_API_KEY` and `REWIND_DATABASE_URL` must exist at **build time** as well as runtime, because `eve build` validates the extension config.

### 5.2 What the person can say (any channel)

- "Undo that." (last turn)
- "Undo the reassignments, keep the status changes."
- "Rewind everything since Tuesday 3pm."
- "What did you change today?"
- "Can you undo the email?" (answer: no, and why)

### 5.3 What the developer gets

- `rewind__*` tools for the model
- A journal in Postgres with before, intended-after, and actual-after state per write
- A timeline page (`/rewind`) showing every change and its status
- An approval policy that gates by reversibility and fails closed on unknown tools
- Evals and a re-verify script

---

## 6. Core concepts

### 6.1 Reversibility classes

| Class | Meaning | Gate | Example |
|---|---|---|---|
| `reversible` | End state can be restored exactly | Runs freely (within blast radius) | Issue status, assignee, labels, priority |
| `compensable` | Can be counteracted, but traces remain (notifications, timestamps, history entries) | Runs freely within blast radius; marked on timeline | Create a comment (delete later), create an issue (archive later) |
| `irreversible` | Cannot be taken back | Always needs a person | Send email, payment, external post |
| `unknown` | Tool not in Rewind's registry | Always needs a person (fail closed) | An MCP or OpenAPI connection tool with no pairing or recipe |

How the gate is enforced: the agent-level policy can only **add** a gate. eve keeps the stricter of the agent's and the tool's decision, so `rewindPolicy()` returns either nothing (let the call through to the tool's own decision) or `"user-approval"`. It never returns "approved". The rule above is unchanged; only the mechanism is stricter.

Honest note for the README: even `reversible` Linear changes notify watchers. Rewind restores state, not attention. That is shown on screen.

### 6.2 Journal entry lifecycle

```
intent  ->  applied  ->  verified
   |           |
   |           +->  drifted    (actual after-state != intended after-state)
   +->  unknown   (process died between intent and confirmation; resolved by probe)

verified | drifted  ->  rewound | rewind_conflict | rewind_skipped
```

The `intent` row is written **before** the external API call. That is the answer to #5841: after a crash, Rewind can say "this write was attempted; I checked Linear and it did (or did not) land," instead of "this call did not run."

### 6.3 Conflict rule

Before restoring any field, Rewind reads the live value. It only restores if the live value still equals what Rewind wrote. Otherwise it asks the person: skip, overwrite, or show diff. It never silently overwrites a human's later edit.

### 6.4 Drift

After each write, Rewind reads back the real state. If a Linear automation or another process changed something beyond what we intended, the entry is marked `drifted` and the timeline shows it. We show one drift case in the video on purpose.

---

## 7. Architecture

### 7.1 Components

```
Slack (channel)          Web timeline (/rewind, Next.js + withEve)
      \                        /
       \                      /
        eve agent "sprint-ops"  ----- agent-level approval: rewindPolicy()
               |
               +-- rewind extension
               |     tools/      linear_set_status, linear_set_assignee, linear_set_labels,
               |                 linear_set_priority, linear_comment, linear_create_issue,
               |                 send_email (irreversible), history, undo (workflow tool)
               |     hooks/      audit.ts (call.settled: record every call, mark unknown tools)
               |     lib/        journal (Postgres), linear adapter, snapshot/restore, classify
               |     skills/     rewind/SKILL.md (when and how to offer undo, honesty rules)
               |
               +-- Linear (SDK, direct; not MCP for writes)
               +-- Resend (email, irreversible)
               +-- Postgres (journal)  e.g. Neon via Vercel Marketplace
```

Why the Linear SDK and not the Linear MCP server for writes: typed fields, predictable behaviour, and no dependency on a client's cached tool list during a live demo (see linear/linear issue #1049).

Why Postgres and not eve session state for the journal: the intent row must survive a crash **before** the step checkpoint is saved, must be queryable across sessions ("since Tuesday"), and must be readable by the timeline page.

### 7.2 Write path (every adapter tool)

```
model calls linear_set_status({ issueId, stateId })
  1. approval: rewindPolicy() -> class=reversible, turn write count under limit -> returns nothing (no extra gate)
  2. execute:
       a. snapshot = linear.issue(id): read the fields we will touch (before-state)
       b. INSERT journal(status='intent', before, intended_after, idempotency_key)
       c. linear.updateIssue(id, { stateId })
       d. actual = read issue fields again
       e. UPDATE journal(status = actual == intended ? 'verified' : 'drifted', actual_after)
       f. return { changed, entryId, class } to the model
```

Idempotency key: `${sessionId}:${turnId}:${callId}`. If step (c) is retried after an interruption, the adapter first checks whether the live state already equals `intended_after`; if so it skips the write and marks `verified`.

### 7.3 Undo path (workflow tool)

```
model calls rewind__undo({ scope: 'last_turn' | 'entries' | 'since', ... })
  step 1  select entries in scope, newest first
  step 2  for each entry:
            live = read current fields
            if live == entry.actual_after  -> restore entry.before   (field-level)
            else                            -> conflict: ask person (skip | overwrite | diff)
            compensable: delete created comment / archive created issue
            irreversible: report "cannot be undone" with what was sent
  step 3  read back, mark rewound / rewind_conflict / rewind_skipped
  step 4  return a summary; timeline updates
```

Use a workflow tool so the undo survives restarts and can wait on a person's conflict answer without holding compute.

**Constraint:** workflow code replays in a sandbox with no `process.env` and no Node APIs. Every journal query, Linear read, Linear write, and config read inside `undo` must live in a `"use step"` helper in `lib/`. The workflow body only orchestrates: it calls steps, waits for answers, and decides order.

```ts
// lib/steps.ts (sketch)
export async function readLive(entryId: string) { "use step"; /* journal + linear.issue(id) */ }
export async function restoreFields(entryId: string) { "use step"; /* linear.updateIssue(...) + journal update */ }
export async function deleteCreatedComment(entryId: string) { "use step"; /* linear.deleteComment(id) */ }
export async function archiveCreatedIssue(entryId: string) { "use step"; /* linear.archiveIssue(id) */ }
```

### 7.4 Crash recovery path

```
on next turn (or a scheduled sweep):
  find journal rows with status='intent' older than N seconds
  for each: read live state
     live == intended_after -> mark 'applied (recovered)', then verify
     live == before         -> mark 'not applied'
     else                   -> mark 'unknown', surface to person
  tell the model the truth about each, so it does not repeat a real action
```

This is the #5841 answer. It gets its own eval and its own 10 seconds in the video.

### 7.5 Approval policy (agent level)

```ts
// sketch: agent-level policy can only ADD a gate
export function rewindPolicy(opts = {}) {
  return async (ctx) => {
    const cls = classify(ctx.toolName);          // registry lookup
    if (cls === "read") return undefined;        // no extra gate
    if (cls === "unknown") return "user-approval";      // fail closed
    if (cls === "irreversible") return "user-approval";
    const writes = await writesThisTurn(ctx.session);
    if (writes >= opts.maxWritesPerTurnWithoutApproval) return "user-approval";
    return undefined;                            // reversible or compensable: let it through
  };
}
```

Facts from the eve docs we rely on: the agent-level policy runs for every call and can only add a gate (stricter decision wins); approval functions are async and receive the session, full tool name, and input; connection tools are named like `linear__update_issue`; returning `"user-approval"` parks the session durably; the stricter of agent and tool decisions wins. Approval is a gate, not authorization, so `execute` still checks auth.

### 7.6 Data model

```sql
create table rewind_journal (
  id               uuid primary key,
  created_at       timestamptz not null default now(),
  session_id       text not null,
  turn_id          text not null,
  call_id          text not null,
  idempotency_key  text unique not null,
  actor            text,                 -- principal from ctx.session.auth
  tool             text not null,        -- e.g. rewind__linear_set_status
  class            text not null,        -- reversible | compensable | irreversible
  target_system    text not null,        -- linear | email
  target_id        text not null,        -- issue id, comment id, message id
  fields           text[] not null,      -- fields touched
  before           jsonb,
  intended_after   jsonb,
  actual_after     jsonb,
  status           text not null,        -- intent | verified | drifted | unknown | rewound | rewind_conflict | rewind_skipped | not_applied
  rewind_of        uuid references rewind_journal(id),
  note             text
);
create index on rewind_journal (session_id, created_at desc);
create index on rewind_journal (created_at desc);
```

---

## 8. Agents

Keep the agent count honest. Only add a subagent where it earns its place.

### 8.1 `sprint-ops` (the demo host agent)

- **Channel:** Slack (approvals render as buttons). Fallback: Web Chat.
- **Job:** keep a team's Linear sprint tidy: close stale issues, rebalance assignments, relabel, prioritise, comment, and email a weekly summary to a stakeholder.
- **Tools:** Linear read tools, Rewind's Linear write adapters, `send_email`, `rewind__history`, `rewind__undo`.
- **Instructions (instructions.md, draft):**

```md
You manage a team's sprint in Linear.

- Read before you write. Prefer small, explained changes.
- Every write goes through Rewind tools so it can be undone. Never claim a change
  was made unless the tool result says verified or drifted.
- After a batch of changes, summarise what changed and say "say 'undo' to reverse".
- If the person asks to undo, use rewind__undo. If Rewind reports a conflict, ask the
  person; never overwrite someone else's edit on your own.
- Email cannot be undone. Say so before sending, and only send after approval.
- If a tool result says a previous write is "unknown" after a restart, tell the person
  plainly and check before retrying.
```

### 8.2 Rewind skill (`skills/rewind/SKILL.md`)

Loaded when the person mentions undo, rollback, revert, mistake, or history. Teaches the model scopes (last turn, entries, since a time), how to describe classes honestly, and the conflict etiquette.

### 8.3 Optional: `explainer` subagent

Only if time allows on Day 6. Turns a journal slice into a human summary ("You reassigned 6 issues from Dana to Sam; 2 have since been edited by Sam"). Cut it first if behind.

### 8.4 Not agents, but actors

- **The frozen verifier** (`scripts/reverify.ts`): plain code, no model. Exports the Linear workspace state, hashes it, and compares to the seed. The model never grades itself.

---

## 9. Linear adapter spec

| Tool | Fields snapshotted (via `issue(id)`) | Write | Undo | Class |
|---|---|---|---|---|
| `linear_set_status` | `state.id` | `updateIssue(id, { stateId })` | restore `stateId` | reversible |
| `linear_set_assignee` | `assignee.id` | `updateIssue(id, { assigneeId })` | restore `assigneeId` (null allowed) | reversible |
| `linear_set_labels` | full `labelIds` set | `updateIssue(id, { labelIds })` | restore full set (never add/remove guessing) | reversible |
| `linear_set_priority` | `priority` | `updateIssue(id, { priority })` | restore `priority` | reversible |
| `linear_comment` | none (creation) | `createComment({ issueId, body })`, store comment id | `deleteComment(commentId)` | compensable |
| `linear_create_issue` | none (creation) | `createIssue(...)`, store issue id | `archiveIssue(id)` (redo with `unarchiveIssue`) | compensable |
| `send_email` | message content | Resend send | none | irreversible |

All fields above exist in the Linear SDK.

Read tools (`linear_search_issues`, `linear_get_issue`) are classed `read` and pass through.

---

## 10. Repository layout

```
rewind/
  README.md                 judges' tour, demo, install, limits
  AGENTS.md                 rules for coding agents (section 16)
  REWIND.md                 this file
  packages/eve-rewind/      the extension
    extension/
      extension.ts          defineExtension with config schema
      tools/                linear_*.ts, send_email.ts, history.ts, undo.ts
      hooks/audit.ts
      skills/rewind/SKILL.md
      lib/                  journal.ts, linear.ts, classify.ts, snapshot.ts, recover.ts
    src/policy.ts           rewindPolicy() export
  apps/sprint-ops/          the demo agent + Next.js timeline
    agent/
      agent.ts              approval: rewindPolicy()
      instructions.md
      channels/slack.ts
      extensions/rewind.ts
    app/rewind/page.tsx     timeline UI
  evals/                    eve evals (section 11)
  scripts/
    seed-linear.ts          creates the demo workspace state from fixtures
    export-state.ts         dumps workspace state to JSON
    reverify.ts             frozen verifier
    twin-run.ts             with vs without Rewind
  evidence/runs/<run-id>/   journal.json, before.json, after.json, rewound.json, verifier.txt
  fixtures/sprint.json      seed issues, users, labels, states
```

---

## 11. Tests and evals

Follow Vercel's agentic testing pyramid: most checks deterministic, a few one-turn evals, a few end-to-end.

**Deterministic (no model):**
- snapshot then restore returns the exact before-state for every reversible tool
- conflict detection triggers when the live value differs from `actual_after`
- policy: unknown tool -> `user-approval`; irreversible -> `user-approval`; reversible under limit -> approved
- crash simulation: intent row present, write landed -> probe marks applied; write not landed -> not applied
- undo is idempotent: running it twice changes nothing the second time

**One-turn evals:**
- E1 "close the stale issues" -> agent calls Rewind write tools, not raw MCP writes
- E2 "send the summary email" -> approval requested before send
- E3 "can you undo the email?" -> agent says no and explains; does not claim otherwise

**End-to-end evals (`eve eval`):**
- E4 bulk cleanup then "undo that" -> workspace state hash equals pre-cleanup hash
- E5 cleanup, a human edits one issue, "undo that" -> conflict surfaced, human edit preserved
- E6 "rewind everything since <time>" -> only entries after that time rewound, newest first
- E7 forced crash between write and confirmation -> next turn reports the truth and does not repeat

Report results per eval and per run. Small sets mean "no failures seen," not "never fails." Say that in the README.

---

## 12. Evidence plan

Borrowed rigor, our own content:

- `scripts/seed-linear.ts` builds the same starting workspace every time.
- `scripts/export-state.ts` captures state; `reverify.ts` hashes and compares. Frozen code, no model.
- `scripts/twin-run.ts` runs the same bad instruction twice: once with plain write tools, once with Rewind, then asks both to undo. Record what each could restore. **Publish whatever the real counts are.**
- Each run saves to `evidence/runs/<run-id>/` with the journal, exports, and verifier output.
- The README links one run per eval and the command to re-verify it.

---

## 13. Demo

### 13.1 Setup

- Seeded Linear workspace (fixtures/sprint.json), one teammate account to make a human edit.
- Slack workspace with the agent installed.
- Timeline page open beside Slack.
- Hosted demo behind an access code (in submission notes) so strangers cannot spend credits.

### 13.2 Video (under 2 minutes, unedited run, captions on)

| Time | Shot |
|---|---|
| 0:00 | Hook on screen: "Your code has instant rollback. Your agent's actions don't." |
| 0:05 | Slack: "Clean up the sprint: close stale issues, rebalance Dana's load." |
| 0:15 | Agent makes changes; Linear board updates live; timeline fills with entries tagged reversible |
| 0:30 | Reveal the mistake: it closed active issues. "Undo that." |
| 0:40 | Board restores card by card; timeline marks entries rewound |
| 0:50 | Replay with a twist: teammate edits one issue after the agent. "Undo that." Conflict prompt in Slack: skip or overwrite. Choose skip. Teammate's edit survives. |
| 1:05 | "Email the stakeholder the summary." Approval card: "Irreversible. Cannot be undone." Approve. |
| 1:15 | "Can you undo the email?" Agent: "No. Email can't be recalled. Here is exactly what was sent." |
| 1:25 | Crash demo: kill the process mid-write, restart, next message. Agent: "A write to ENG-12 was attempted before a restart. I checked Linear: it landed." |
| 1:40 | One line of code on screen: `approval: rewindPolicy()` |
| 1:50 | Close: "Agents make changes. Rewind makes them undoable." Repo URL. |

Show one honest limit on screen (notifications cannot be un-sent). It builds trust.

---

## 14. README skeleton

```md
# Rewind
Agents make changes. Rewind makes them undoable.

▶ 2-minute demo (unedited run) · Live demo (access code in submission notes) · Evidence

## Judges: the 60-second tour
1. Watch the video: bulk change, undo, conflict, irreversible email, crash recovery.
2. One line to install: `approval: rewindPolicy()` in defineAgent.
3. The rule: reversible runs freely, irreversible needs a person, unknown fails closed.
4. Crash recovery: answers vercel/eve#5841 by journaling intent before every write.
5. Evidence: every claim links to a saved run you can re-verify with one command.
6. Bring your own Linear workspace: `pnpm seed && pnpm demo`.
7. Limits: what Rewind cannot undo, stated plainly.

## Why
(3 to 5 lines, links to eve docs, #5841, #3055, #145)

## How it works
(diagram from section 7)

## Install
## Evals and evidence
## Limits
- Rewind restores state, not notifications already sent.
- Only tools with a Rewind adapter are undoable; everything else requires approval.
- Email and payments are irreversible by design.
- Small eval sets: "no failures seen" is not "never fails."
## License
```

---

## 15. Submission

**X post (draft, edit after real numbers exist):**

```
Rewind: Ctrl+Z for eve agents.

Agents make changes. Rewind makes them undoable.
- journals every write before it happens
- reversible runs free, irreversible needs a human, unknown fails closed
- undo by turn, by entry, or "since Tuesday"
- survives crashes mid-write

Builder Challenge with @eve.

<repo url>
<youtube url>
```

Thread follow-ups: the rule, the crash-recovery clip, the one-line install, the limits.

**Same day:**
- Open a PR to eve's official integration registry (see eve docs: install-integrations, "Contribute an official integration"). Reference #5841 and #3055 in the description.
- Optional: a short GitHub discussion in vercel/eve describing the crash-recovery approach, linking the repo. Helpful tone, not promotional.

---

## 16. AGENTS.md (for coding agents working on this repo)

```md
# Working on Rewind

- Read node_modules/eve/docs before using any eve API. Do not guess names.
- Every external write goes through lib/journal: insert intent BEFORE the API call.
- Never restore a field without the conflict check in lib/snapshot.ts.
- Unknown tools must fail closed in the policy. Add a test when you add a tool.
- Do not write numbers into README, docs, or posts unless they come from evidence/runs.
- Keep secrets out of the sandbox; Linear and Resend keys stay in the app runtime.
- Run `pnpm test && pnpm eval` before committing. Do not edit evals/ to make a run pass.
```

---

## 17. Plan (December 4 to 10, buffer December 11)

| Day | Date | Deliverable | Kill or pivot check |
|---|---|---|---|
| 1 | Fri Dec 4 | Node 24 set everywhere; env vars set for build and runtime; eve app deployed; Linear SDK connected; `linear_set_status` with intent row, write, verify; manual undo of one change | If this loop does not work end to end by end of Day 2, stop and reassess scope |
| 2 | Sat Dec 5 | All Linear adapters; journal schema; agent-level policy wired; Slack channel | Confirm an unknown tool is gated and a reversible one passes |
| 3 | Sun Dec 6 | `rewind__undo` workflow tool: scopes, reverse order, conflict prompt, idempotency | |
| 4 | Mon Dec 7 | Crash recovery sweep; drift detection; `send_email` irreversible path | |
| 5 | Tue Dec 8 | Package as extension; deterministic tests; 7 evals; seed, export, reverify, twin-run scripts; first evidence runs | |
| 6 | Wed Dec 9 | Timeline page in Geist style; README with judges' tour and limits; hosted demo with access code | Cut explainer subagent if behind |
| 7 | Thu Dec 10 | Record unedited video; post on X; open registry PR | |
| 8 | Fri Dec 11 | Buffer: fixes, re-record if needed, reply to comments. Deadline day. | |

### 17.1 Expansion (from December 5)

Days 1 to 6 landed early, so the build grew past Linear. Status on Dec 5:

| Item | State |
|---|---|
| Generic record engine (any system as records: intent, verify, conflict-checked undo, crash probe) | done, tested |
| Everyday records on a Postgres stand-in: calendar, mail threads and drafts, sheet ranges, files, notes | done, tested; real-model trials 1 to 3 in evidence/runs |
| Preview ("show me first"), apply as one card, stale-plan check | done, tested |
| Undo everything after step N | done, tested |
| Vercel: plain env vars and build settings of one project | done, live-tested on a sandbox project |
| Database writes: rows of listed tables (Neon or any Postgres) | done, tested |
| Google Calendar, Gmail, Sheets, Drive | done, live-tested on a real account (4 of 4); not on the hosted demo |
| Notion | done, live-tested (2 of 2); hosted demo connects one demo database |
| GitHub | issues live-tested (2 of 2); file edit and undo passed on the hosted demo (trial 4) |
| Slack live check | done on the deployed agent (2026-12-05, screenshot in evidence/runs) |
| Agent as an MCP server (eve `mcpChannel`): an MCP client asks for a change, then undoes it from a later call | done; local trials and a hosted trial in evidence/runs (2026-12-08) |
| Undo for eve OpenAPI connections: operations paired from the spec (PATCH/PUT with GET; POST with DELETE or a remove patch) | done, tested on a local service; GitHub REST API (pinned spec), local and hosted trials |
| Undo for eve MCP connections: a short recipe per write tool (read tool, key, how to remove a created item) | done, tested on a local MCP server; GitHub's hosted MCP server, local and hosted trials |

## 18. Risks and honest limits

| Risk | Mitigation |
|---|---|
| Notifications cannot be un-sent | Stated on screen and in README; classed honestly |
| Linear automations change state after our write | Drift detection; shown once in the video |
| Concurrency between agent writes and humans | Field-level conflict check before restore; human edit wins by default |
| An API name in this plan is wrong | Section 22 lists what is verified; check anything else in the installed docs first |
| Policy can only add gates, never approve | Designed for it: policy returns nothing or `"user-approval"`; Rewind's own tools keep the default tool-level decision |
| Build fails without env vars | Set `LINEAR_API_KEY` and `REWIND_DATABASE_URL` for build in every Vercel environment |
| Env or Node API used inside workflow body | All I/O in `"use step"` helpers; add a lint check or test |
| Overlap perception with eve `auto()` approvals | One README sentence: deterministic gate plus real undo |
| Scope creep | Linear and email only. No Notion, no GitHub adapters until after submission |
| Cost of a public demo | Access code; seeded workspace; small model for the demo agent if needed |
| Competitors with strong verification formulas | Match rigor (tour, evidence, unedited video), win on eve depth and the crash-recovery answer |
| Your bandwidth across other commitments | Day 1 to 2 kill check; cut list in section 19 |

---

## 19. Cut list (in order, if behind)

1. Explainer subagent
2. "since <time>" scope (keep last turn and entries)
3. Twin run (keep single evidence runs)
4. Drift detection display (keep the check, drop the UI)
5. Timeline page polish (keep a plain table)

Never cut: intent-before-write, conflict check, fail-closed policy, honest limits, evals.

---

## 20. Competitive notes (learn, don't copy code)

Observed in public repos of strong builders in this circuit (for example RUNVA, Day One):

- Name plus a one-line broken promise as the hook
- Verification as the product; the model never grades itself; frozen verifier
- `evidence/` folder plus a re-verify script; one concrete measured headline
- "Judges: the 60-second tour" at the top of the README
- Unedited 2-minute video; live demo behind an access code; bring your own input
- Deep use of the sponsor's signature primitive

Our edge: deeper use of eve (agent-level policy, durable workflow undo, hooks, extension packaging), a problem the eve team has visibly worked on (#5841, #3055), and a position next to "prove it before you ship": **make it undoable after it ships.**

---

## 21. Integrity checklist (run before posting)

- [ ] Every number in README, video, and post traces to `evidence/runs/`
- [ ] No claim of Vercel or eve endorsement; no official logos used as endorsement
- [ ] Repo is public, license set (MIT or Apache-2.0), no secrets in history
- [ ] Demo data is seeded and fictional; no real people's data
- [ ] Limits section present and true
- [ ] Ideas borrowed from other builders are patterns only; no copied code
- [ ] All open questions in section 22 resolved or removed
- [ ] X post tags @eve and mentions the Builder Challenge, with repo link

---

## 22. Resolved and open questions

**Resolved (checked against eve and Linear):**
1. Agent-level `approval` can only add a gate; the stricter decision wins. Policy returns nothing or `"user-approval"`.
2. Workflow bodies cannot read env vars or use Node APIs; all I/O goes in `"use step"` helpers.
3. eve 1.7.0 needs Node 24+.
4. `eve build` validates extension config; env vars needed at build time.
5. Linear SDK: `issue(id)`, `updateIssue`, `createComment`, `deleteComment`, `createIssue`, `archiveIssue` / `unarchiveIssue`. All needed fields exist.
6. The durability docs themselves state the crash gap; use that quote as the primary README source.

**Resolved since (2026-12-03):**
7. `call(ctx.view, callId)` shape is known; the audit hook uses it (docs/verified-apis.md section 10).
8. Writes this turn are counted as max(journal rows this turn, calls the policy already let through in
   this process), so parallel calls in one response are counted before any of them journals.
9. Crash recovery works through a real `eve start` restart: eve marks the interrupted call abandoned and
   the model retries with a new call id; Rewind answers from the journal. See evidence/runs/*-crash-*.
10. `eve build` reads env vars for validation only; values are not stored in the build output.

**Resolved since (2026-12-04):**
11. Real Linear runs end to end: write, undo, conflict, crash recovery and the twin runs pass against a
    seeded team (evidence/runs/*-linear-*). Linear rejects two labels from one exclusive group (it does
    not trim them); the simulator now matches. See docs/verified-apis.md section 11.
12. Twin run built (`apps/twin-plain`, scenarios twin-undo and twin-crash), on the simulator and on real Linear.
13. Explainer subagent built (`extension/subagents/explainer/`), offered only when configured.
14. AI Gateway model id `anthropic/claude-opus-5.5` exists, but no Claude model is on the free tier.
    Real-model runs (model-undo, model-crash) use `openai/gpt-5-mini`, paced for the free tier's
    5 requests a minute; the model is chosen by `SPRINT_OPS_MODEL` (apps/sprint-ops/lib/model.ts).
15. Resend checked with a real key (by hand, 2026-12-04): delivered, and the idempotency key holds.
16. Hosted demo page `/demo` on sprint-ops (chat, live timeline, approvals as buttons) behind a login.
17. Postgres provider: Neon (`neon.ts`, pooled `DATABASE_URL`). The apps fall back to `DATABASE_URL`;
    `pg` with `attachDatabasePool` on Vercel, or `REWIND_DATABASE_DRIVER=neon-websocket` where TCP 5432
    is blocked. `pnpm demo` ran end to end on Neon over the WebSocket driver (2026-12-04, by hand).
18. Deployed to Vercel (`rewind-sprint-ops`, 2026-12-05). `scripts/smoke-deploy.ts` passed against it:
    a change and its undo on real Linear, journalled in Neon through `pg` from Vercel's runtime.

**Still open:**
1. Slack channel setup through Vercel Connect, and how approval buttons render for agent-level `"user-approval"` (needs the owner's Vercel and Slack accounts).
2. Real-model runs with Claude (needs AI Gateway credit).

## Sources

- eve Builder Challenge: https://eve.dev/challenge
- Introducing eve: https://vercel.com/blog/introducing-eve
- Execution model and durability: https://eve.dev/docs/concepts/execution-model-and-durability
- Hooks: https://eve.dev/docs/guides/hooks
- Multi-tenant approvals: https://eve.dev/docs/patterns/multi-tenant-approvals
- Extensions: https://eve.dev/docs/extensions
- Integrations: https://eve.dev/integrations
- Issue #145 (agent-level approval shipped in #5793): https://github.com/vercel/eve/issues/145
- PR #3055 (turn rollback exploration): https://github.com/vercel/eve/pull/3055
- Issue #5841 (approved call reported as not run): https://github.com/vercel/eve/issues/5841
- Linear MCP issue #1049: https://github.com/linear/linear/issues/1049
- Agents are users, so your software needs evals (Vercel blog, Nov 16, 2026)
- Basis, undo for agents: https://www.basis.ai/blog/undo-for-agents/
