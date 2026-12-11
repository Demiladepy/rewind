# Rewind

**Agents make changes. Rewind makes them undoable.**

Rewind is an [eve](https://eve.dev) extension. It journals every write an agent makes before the write
happens, undoes it on request (by turn, by entry, or "since 3pm"), refuses to overwrite a person's
later edit, and after a crash tells the agent the truth about what landed, so a write is never repeated.

It is a community project built for the eve Builder Challenge. It is not made, endorsed or supported by
Vercel or the eve team.

| | |
|---|---|
| **Docs site** | https://rewind-sprint-ops.vercel.app/docs (public: every feature, linked to its code and evidence) |
| **Live demo** | https://rewind-sprint-ops.vercel.app/demo (chat beside the live journal, two tabs: Sprint board on real Linear, Life admin; login in the submission) |
| **Install** | `eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json` then `eve add @rewind/rewind` ([checked in a new eve 1.11 project](evidence/runs/20261211T-registry-install-trial1/README.md)) |
| **Videos** | [Sprint board, 2:10](https://youtu.be/HBmQKfFmf0U) (real Linear: change, review, undo, with vs without Rewind) · [Life admin, 1:41](https://youtu.be/gY6rA8Y9gTU) (show me first, apply, undo) |
| **Live check** | [20 of 20 against production](evidence/runs/20261211T-smoke-live-trial2/README.md) on 2026-12-11: a real Linear write, its undo, an email held for approval |
| **Evidence** | [`evidence/runs/`](evidence/runs): every run, failures included, each with a README |

**Contents:** [Tour](#the-60-second-tour) · [Feature index](#feature-index) · [Why](#why) ·
[How it works](#how-it-works) · [Install](#install) · [Evals and evidence](#evals-and-evidence) ·
[Limits](#limits) · [Repository](#repository)

---

## The 60-second tour

1. **Two pieces to adopt it.** Mount the extension (`agent/extensions/rewind.ts`) and set
   `approval: rewindPolicy()` in `defineAgent`.
2. **One rule.** Reads run. Reversible writes run freely, up to a per-turn limit. Irreversible actions
   (email) need a person. Tools Rewind has no adapter for fail closed: they need a person too.
3. **Undo is exact, on real Linear.** A bad 5-write turn, then "undo": the workspace hash matches the
   hash from before the turn. [Real Linear](evidence/runs/20261204T092319Z-linear-bulk-undo/verifier.txt) ·
   [simulator](evidence/runs/20261204T092237Z-bulk-undo/verifier.txt).
4. **People win.** If a teammate edits an issue after the agent did, undo stops and asks; their edit is
   kept and nothing is written to that issue. [Real Linear](evidence/runs/20261204T092319Z-linear-conflict/verifier.txt).
5. **Crashes don't duplicate.** The server is killed right after Linear accepted a write, before anything
   was recorded. The restarted server resumes the turn and eve tells the model the call may not have
   run. When the model calls again, Rewind answers from its journal and the live state: it landed, here
   is the entry. The change reached Linear once; recovery made no write.
   [Real Linear](evidence/runs/20261204T092319Z-linear-crash-recovery/verifier.txt) ·
   [comment variant](evidence/runs/20261204T092319Z-linear-crash-comment/verifier.txt).
6. **Same turn, without Rewind.** The twin runs replay the same turns with plain Linear write tools.
   Asked to undo, the plain agent can delete its comment but cannot restore 4 of the 5 changes: nothing
   it was told records the old values. After the same crash, the plain agent posts the comment
   twice; with Rewind, once. [Undo twin](evidence/runs/20261204T092319Z-linear-twin-undo/verifier.txt) ·
   [crash twin](evidence/runs/20261204T092319Z-linear-twin-crash/verifier.txt).
7. **With real models too: gpt-5-mini and Claude Sonnet 5.5**, on real Linear, with and without
   Rewind, 3 trials a side each. After the crash, with Rewind the model knew the comment had landed
   in 3 of 3 trials with both models; without, each model posted a duplicate in 1 of 3 and could not
   tell in the other 2. Asked to undo a cleanup: exact in 3 of 3 with Rewind (one `rewind__undo`
   call each); without, gpt-5-mini 2 of 3, Claude 3 of 3 (nine calls, from its own memory of the turn).
   gpt-5-mini: [crash](evidence/runs/20261204T121154Z-linear-model-crash/outcomes.json) · [undo](evidence/runs/20261204T121154Z-linear-model-undo/outcomes.json).
   Claude: [crash](evidence/runs/20261208T104023Z-linear-model-crash/README.md) · [undo](evidence/runs/20261208T102952Z-linear-model-undo/README.md).
8. **Every claim is re-checkable.** `pnpm reverify` re-derives all 310 claims (18 runs) from the saved files with
   no model, no database, no network and no Rewind code.

![The Rewind timeline after the demo: a bulk change and its undo, a kept teammate edit, an irreversible email, and a write recovered after a restart](docs/timeline.png)

---

## Feature index

What exists, where it lives, and what it was checked against. "Stand-in" means a local server that
speaks the real API (Slack, GitHub), not a live workspace.

| Feature | Code | Checked against | Evidence |
|---|---|---|---|
| Journal before every write, exact undo | `extension/lib/write.ts`, `undo.ts` | real Linear | [bulk undo](evidence/runs/20261204T092319Z-linear-bulk-undo/verifier.txt) |
| A person's later edit is kept | `extension/lib/undo.ts` | real Linear | [conflict](evidence/runs/20261204T092319Z-linear-conflict/verifier.txt) |
| Crash recovery without a duplicate write | `extension/lib/recover.ts` | real Linear | [crash](evidence/runs/20261204T092319Z-linear-crash-recovery/verifier.txt) |
| Same turns without Rewind | `apps/plain-ops` | real Linear | [undo twin](evidence/runs/20261204T092319Z-linear-twin-undo/verifier.txt) · [crash twin](evidence/runs/20261204T092319Z-linear-twin-crash/verifier.txt) |
| Real models (gpt-5-mini, Claude Sonnet 5.5) | `scripts/evidence.ts` | real Linear | [Claude undo](evidence/runs/20261208T102952Z-linear-model-undo/README.md) · [Claude crash](evidence/runs/20261208T104023Z-linear-model-crash/README.md) |
| One approval policy (fail closed, can deny) | `src/policy.ts` | tests, evals | [suite](evidence/runs/20261204T092237Z-suite) |
| Everyday records (calendar, inbox, sheet, files, notes) | `extension/lib/records.ts` | simulator, real model | [life trial 3](evidence/runs/20261205T-life-model-trial3) |
| GitHub, Google, Notion, Vercel, your own SQL tables | `extension/lib/github.ts` and siblings | live accounts | [GitHub hosted](evidence/runs/20261205T-github-hosted-trial4) |
| eve OpenAPI and MCP connections | `extension/lib/connections.ts`, `mcp-connections.ts` | live GitHub | [OpenAPI](evidence/runs/20261208T-openapi-github-hosted-trial2) · [MCP](evidence/runs/20261208T-mcp-connection-github-hosted-trial2) |
| Risk review with Jev | `extension/lib/review.ts` | live Jev | [held-out](evidence/runs/20261208T-jev-review-heldout-trial1) |
| OpenTelemetry spans / Vercel Agent Runs | `extension/lib/trace.ts` | local collector | [trial 3](evidence/runs/20261208T-trace-trial3) |
| Daily undo window | `extension/lib/window.ts` | stand-in Slack | [trial 1](evidence/runs/20261208T-undo-window-trial1/README.md) |
| Undo notices (Slack + email, once) | `extension/lib/notify.ts` | stand-in Slack, email simulator | [trial 2](evidence/runs/20261208T-undo-notice-trial2/README.md) |
| Undo preferences (eve memory, enforced) | `src/preferences.ts` | stand-in Slack | [trial 3](evidence/runs/20261208T-undo-preferences-trial3/README.md) |
| Subagents and remote agents | `extension/lib/lineage.ts` | local servers | [subagent](evidence/runs/20261208T-subagent-undo-trial1/README.md) · [remote](evidence/runs/20261208T-remote-agent-undo-trial1/README.md) |
| Preview ("show me first") | `extension/lib/plan.ts` | tests, live demo (Life admin) | [life trial 3](evidence/runs/20261205T-life-model-trial3) |
| eve registry (hosted) | `registry/`, `apps/sprint-ops/agent/channels/registry.ts` | a new eve 1.11 project | [install trial 1](evidence/runs/20261211T-registry-install-trial1/README.md) |
| Channels: web, Slack, Linear Agent Sessions, GitHub, MCP | `apps/sprint-ops/agent/channels/` | live (web, Slack, MCP); stand-ins (Linear, GitHub) | [Slack](evidence/runs/20261205T-slack-hosted) · [Linear](evidence/runs/20261208T-linear-session-trial1/README.md) · [GitHub](evidence/runs/20261208T-github-channel-trial1/README.md) · [MCP](evidence/runs/20261208T-mcp-hosted-trial1) |

Paths under `extension/` and `src/` are in `packages/eve-rewind/`.

---

## Why

eve is durable: a session survives restarts, and steps checkpoint. But its own docs say what durability
cannot promise for the outside world:

> Recovery doesn't make external effects exactly-once: [...] A call reported as interrupted may have
> taken effect, and the model can call the tool again.
> — [Execution model and durability](https://eve.dev/docs/concepts/execution-model-and-durability)

We watched it happen. After a crash, eve 1.7.0 tells the model:

> An infrastructure failure interrupted your previous attempt at this step before its results were
> saved. [...] The call may or may not have taken effect. Before repeating a call that changes anything
> outside this conversation, check whether it already took effect.

Rewind is that check, done by code, not by the model's judgment. It also adds what the agent world is
missing for ordinary mistakes: a precise undo.

Related: [vercel/eve#5841](https://github.com/vercel/eve/issues/5841),
[vercel/eve#3055](https://github.com/vercel/eve/pull/3055) (turn rollback exploration),
[vercel/eve#145](https://github.com/vercel/eve/issues/145) (agent-level approval).

---

## How it works

```
 person ── web /demo · Slack · Linear · GitHub · MCP · HTTP ──► eve agent (apps/sprint-ops)
                                                                   │
              approval: rewindPolicy() on every call ◄─────────────┤  reads pass · undoable writes pass up to N
              (undo preferences: deny / ask)                       │  irreversible, unknown: a person · never touch: denied
                                                                   ▼
          rewind extension (mounted as rewind__*, also inside subagents)
            tools/      Linear, records, email, history, undo (workflow), preview
            hooks/      audit every call · record which agent opened which session
            schedules/  expire previews · retry undo notices
            subagents/  explainer          channels/  /eve/v1/rewind timeline
                                                                   │
        ┌──────────────────────┬───────────────────────┬──────────┴──────────┬───────────────────┐
        ▼                      ▼                       ▼                     ▼                   ▼
  Postgres journal     Linear · GitHub · Google   eve OpenAPI / MCP      outbox → Slack,     OpenTelemetry
  (+ preferences,      · Notion · Vercel · SQL    connections            email (Resend)      → Agent Runs
   lineage, outbox)
```

### Every write

**Every write** (`extension/lib/write.ts`):

1. read the before-state of exactly the fields it will touch;
2. insert an `intent` row in Postgres, keyed `session:turn:call`, **before** the external call;
3. make the call;
4. read the live value back and mark the row `verified`, or `drifted` if Linear holds something else
   (for example, an automation changed it in between). If Linear rejects the call (say, two labels from
   one exclusive group), the error goes back to the model and the row is `not_applied`.

### Undo

**Undo** (`extension/lib/undo.ts`, run by the `undo` workflow tool) walks entries newest first. For each
field it compares the live value with what the agent wrote. It restores only what is still the agent's.
On a difference it stops and asks the person (keep their edit, overwrite, or stop). Every undo is itself
journalled, so an interrupted undo recovers like any write.

### Recovery

**Recovery** (`extension/lib/recover.ts`): an `intent` row from a dead process means "attempted, outcome
unknown". Rewind reads the live system: landed → `verified`, did not land → `not_applied`, can't tell →
`unknown` and says so. The result reaches the model two ways: a recovery report before the next model
call, and the tool's own answer if the model repeats the call.

### Explainer

**Explainer** (`extension/subagents/explainer/`, optional): with `explainer: { model }` in the mount,
the agent gets `rewind__explainer`, a read-only subagent. Its one tool returns journal entries, each
re-checked against the live workspace (still as the agent left it, changed since, back to before,
gone); its model turns those facts into a short summary such as "6 changes, 4 can be undone, 2 were
edited by someone since".

### Everyday records

**Everyday records** (`extension/lib/records.ts`, `life.ts`): the same guarantees for any system whose
changes can be read back as named fields. An adapter reads, writes, creates and removes one kind of
record; the engine journals intent first, verifies, undoes with the conflict check, and probes after a
crash. Deleting is a field (`trashed`, `archived`, `status: cancelled`), so a delete comes back on undo.
With `life: { simulator: true }` in the mount, the agent gets `find_records`, `get_record`,
`update_record`, `create_record` and `delete_record` over a stand-in calendar, inbox (threads and
drafts), budget sheet, files and notes, kept in Postgres with made-up data. Real Google and Notion
adapters plug into the same interface; they are not in this release yet.

### Vercel

**Vercel** (`extension/lib/vercel.ts`): with `vercel: { token, projectId, teamId }` the same tools
reach one Vercel project: `vercel/env` (plain environment variables: change value or targets, add one;
undo puts it back or deletes it) and `vercel/project` (build settings such as install command and
Node version). Encrypted and sensitive variables are listed without a value and refused, so no secret
lands in the journal. `test/vercel-live.test.ts` runs these against a real sandbox project when
`REWIND_VERCEL_TOKEN` and `REWIND_VERCEL_PROJECT` are set (4 of 4 passed on 2026-12-05).

### GitHub

**GitHub** (`extension/lib/github.ts`): with `github: { token, owner, repo }` the agent reaches one
repository: `github/issue` (title, body, state, labels, assignees; delete closes, undo reopens; a
created issue is closed as not planned on undo) and `github/file` (a text file on the branch; each
change is a commit and undo commits the old text back). `test/github-live.test.ts`: the issue tests
passed 2 of 2 on a scratch repository on 2026-12-05, through a proxy that supplies its own GitHub
credentials; file edits passed on the deployed agent on 2026-12-05 (trial 4; trials 1–3 were refused by
GitHub because the token had no repository permissions, see evidence/runs).

### Google

**Google** (`extension/lib/google.ts`): with `google: { clientId, clientSecret, refreshToken, spreadsheetId }`
the same tools reach a Google account: `google_calendar/event`, `gmail/thread`, `gmail/draft`,
`sheets/range` and `drive/file`, with the stand-in's field names. Rewind never emails attendees and
never sends mail; times compare as instants; a sheet write is padded to its range, so undo clears
cells the agent filled in. `test/google-live.test.ts` creates its own events, message, draft,
spreadsheet and files, changes and undoes each, and trashes them after: 4 of 4 passed on
2026-12-05. The hosted demo does not connect a Google account.

### Notion

**Notion** (`extension/lib/notion.ts`): with `notion: { token, databaseId }`, `notion/page` for the
pages of one database (title, status, tags, due; delete archives, undo restores).
`test/notion-live.test.ts`: 2 of 2 passed on a real workspace on 2026-12-05. The hosted demo is
connected to one demo database.

### Your own tables

**Your own tables** (`extension/lib/sql-rows.ts`): with `sql: { tables: [{ name, key, writable }] }`
the agent can update, insert and delete rows of those tables (Neon or any Postgres). Table and
column names come from the mount, never from the model; values are bound parameters. A deleted row
is kept in the journal and undo inserts it again with the same key.

**eve connections, OpenAPI and MCP** (`extension/lib/connections.ts`, `mcp-connections.ts`): an agent
can also reach a service through eve's own connections (`defineOpenAPIConnection`,
`defineMcpClientConnection`), without a Rewind tool. Give `rewindPolicy` the same description, and
each write through the connection is journalled before eve makes the call: the policy reads the
resource and stores its before-state, and the audit hook reads it again after the call and marks
the entry `verified`, `drifted` or `not_applied`. "Undo that" then works as for any other record:
field by field, and it stops if a person edited the resource since.

```ts
// agent/agent.ts
approval: rewindPolicy({ openapi: [GITHUB_API], mcp: [GITHUB_MCP] }),
// agent/extensions/rewind.ts: the same two lists in the mount, so undo can call the service
rewind({ journal: { ... }, openapi: [GITHUB_API], mcp: [GITHUB_MCP] }),
```

- **OpenAPI** needs no extra description: Rewind pairs operations from the spec. A `PATCH` or `PUT`
  with a `GET` on the same path is reversible. A `POST` to a collection whose item path has a `GET`,
  and either a `DELETE` or a configured `removeCreated` patch, is compensable (undo deletes it, or
  closes it). Anything else has no pairing and goes to a person.
- **MCP** servers do not say which tool reads what another writes, so each write tool needs a short
  recipe: which call it matches (`when`), the read tool, the key arguments, and for a create, where
  the new item's key is in the answer and how to remove it. Tools marked `readOnlyHint` pass; write
  tools with no recipe go to a person.

The demo agent (`apps/sprint-ops`) has both, pointed at one scratch repository: GitHub's REST API
from its published OpenAPI description (`lib/github-api.ts`, four operations pinned), and GitHub's
hosted MCP server limited to its issue tools (`lib/github-mcp.ts`). `scripts/connection-run.ts`
drives the deployed agent through each: create an issue, rename and close it, "undo that", then undo
the create, checking GitHub after each step. See [Evals and evidence](#evals-and-evidence) for the runs.

### Risk review with Jev

**Risk review with Jev** (`extension/lib/review.ts`): with `rewindPolicy({ review: true })`, a
decision model reviews the writes Rewind can undo, through eve's `decide` (by default TypeSafe AI's
Jev on Vercel AI Gateway). The fixed classes still bound what it may do:

- irreversible and unknown calls are never sent to it: a person approves;
- past the per-turn limit, a reversible write that Jev calls "clear" runs instead of asking a
  person, because Rewind can put it back exactly; "caution" asks a person;
- a compensable write (a comment, a new issue: people may be notified) is reviewed even under the
  limit, and "caution" asks a person first;
- past a hard limit (by default 3× the limit, at least the limit + 5), a person approves whatever Jev says. An error or a slow answer
  (10 s) counts as caution.

Jev sees the tool name, its input (shortened), Rewind's class and what undo would do, and the
turn's write count. Each verdict is stored and shown on the timeline next to the change
("Jev: clear 92% (past the turn's limit)"). In the demo agent, `REWIND_REVIEW=jev` turns it on.

### Traces: Vercel Agent Runs and OpenTelemetry

**Traces: Vercel Agent Runs and OpenTelemetry** (`extension/lib/trace.ts`): every journal row
and every undo is a span in the agent's own trace, so the Agent Runs view (eve's default
OpenTelemetry destination on Vercel) or any other destination shows what Rewind did inside the
tool call that did it:

```
execute_tool rewind__linear_set_status
  ├── rewind.journal intent      (written before the Linear call)
  └── rewind.journal verified    (after reading Linear back)
rewind__undo workflow step
  └── rewind.undo rewound
        └── rewind.journal intent / verified / rewound
```

Spans carry ids, classes, statuses and the tool call id, never before/after values or summaries.
Rewind uses the tracer eve registers; without one it emits nothing. `rewind__undo` is a workflow
tool, which eve runs in a trace of its own: its spans carry the same `gen_ai.tool.call.id` as the
turn's `execute_tool rewind__undo` span. Checked locally by `scripts/trace-run.ts` with a file
destination ([trial 3](evidence/runs/20261208T-trace-trial3/README.md), 6 of 6; trials 1 and 2,
which failed, are kept beside it).

### Undo window

**Undo window** (`extension/lib/window.ts`, eve schedules): once a day, the demo agent posts to a
Slack channel what it changed in the last 24 hours that can still be undone, numbered, and a reply
in the thread ("undo 2") puts that change back through Rewind, with the usual conflict check
(`apps/sprint-ops/agent/schedules/undo-window.ts`; on with `REWIND_DIGEST_SLACK_CHANNEL`; nothing is
posted on a day without changes). The extension also adds an hourly schedule that discards previews
nobody applied within `previews.expireAfterHours` (default 24): a preview never changed anything,
so expiring it is safe. Any agent can build its own digest from `undoWindow` and `digestText` in
`@demilade/eve-rewind/window`. Checked end to end with the stand-in Slack server
([trial 1](evidence/runs/20261208T-undo-window-trial1/README.md), 7 of 7).

### Linear Agent Sessions

**Linear Agent Sessions** (`apps/sprint-ops/agent/channels/linear.ts`, eve's Linear channel):
delegate an issue to the agent in Linear, or mention it. Its steps show in the issue as Linear's
own Agent Activities (each tool call an `action`, the answer a `response`, approvals an
`elicitation`), the session links to the Rewind timeline, and replying "undo" in the session puts
the changes back. Needs a Linear OAuth app of your own (`LINEAR_AGENT_ACCESS_TOKEN`,
`LINEAR_WEBHOOK_SECRET`); the channel never uses Rewind's `LINEAR_API_KEY`. Checked against a
stand-in Linear API with signed webhooks ([trial 1](evidence/runs/20261208T-linear-session-trial1/README.md),
12 of 12), not yet in a real workspace.

### GitHub comments

**GitHub comments** (`apps/sprint-ops/agent/channels/github.ts`, eve's GitHub channel): write
"@rewind-agent …" in an issue or pull request comment and the agent answers in that thread; a later
"@rewind-agent undo" puts its changes back. Approvals are asked as a comment and answered with a
reply. Needs a GitHub App of your own (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
`GITHUB_WEBHOOK_SECRET`), separate from Rewind's own key for the scratch repository. Checked
against a stand-in GitHub API with signed webhooks
([trial 1](evidence/runs/20261208T-github-channel-trial1/README.md), 11 of 11), not with a real App.

### Undo notices

**Undo notices** (`extension/lib/notify.ts`, eve's durable cross-channel notification pattern):
after an undo, the people who should know get one Slack message and/or one email saying what was put
back and what was not. The undo writes rows to an outbox, keyed by the undo call, and tries
to send them at once; a schedule every 15 minutes (Vercel Hobby's shortest) retries what is left. The hard case is a send whose answer is lost: the
email carries the outbox key as its idempotency key, and each Slack message carries it in its
metadata, so a retry first looks for the earlier message and finds it instead of posting twice. On
with `notify` in the extension config (the demo: `REWIND_NOTIFY_SLACK_CHANNEL`,
`REWIND_NOTIFY_EMAIL`). Checked end to end with a stand-in Slack that drops the first answer
([trial 2](evidence/runs/20261208T-undo-notice-trial2/README.md), sending at once;
[trial 1](evidence/runs/20261208T-undo-notice-trial1/README.md), schedule only).

### Undo preferences

**Undo preferences** (`@demilade/eve-rewind/preferences`, an eve memory provider): a person says
once "never touch ENG-1" or "always ask me before changing priority", and it holds in every later
conversation. The agent declares the memory slot (`apps/sprint-ops/agent/memory/undo-preferences.ts`,
one set per signed-in person) and recalls the rules each turn; `rewindPolicy` enforces them on every
write, whether or not the model remembers: a never-touch write is denied with the reason, an
ask-first write waits for a person. Adding a rule only narrows what the agent may do; removing one
needs a person's approval. Checked end to end with a stand-in Slack, including a write the policy
alone denied ([trial 3](evidence/runs/20261208T-undo-preferences-trial3/README.md), 17 of 17;
[trial 1](evidence/runs/20261208T-undo-preferences-trial1/README.md) found a matching bug, fixed
since).

### Subagents and remote agents

**Subagents and remote agents** (`extension/lib/lineage.ts`): a subagent runs in its own eve
session, so its writes are journalled there. Rewind's hook records each session eve opens
(`child.opened`) under its parent, with the agent's name, so one call undoes everything one agent
did: "undo everything the research subagent did" (`rewind__undo` scope `subagent`), including that
subagent's own subagents, and history labels each change with its agent. The same holds for a
remote agent on another deployment when both journal into one database. Checked with a declared
subagent ([trial 1](evidence/runs/20261208T-subagent-undo-trial1/README.md), 12 of 12) and with a
second server as a remote agent ([trial 1](evidence/runs/20261208T-remote-agent-undo-trial1/README.md),
12 of 12): the other agent's changes came back, the parent's own stayed.

### Preview

**Preview** (`extension/lib/plan.ts`): "show me before you do it". `preview_start` turns preview on for
the conversation; record changes are then journalled as `planned` and nothing external changes.
`preview_apply` shows the whole plan as one card (Apply all / Discard). Applying re-reads each record
first and skips any that someone edited after the plan was made. Changes Rewind cannot plan (Linear,
email) are refused while preview is on.

### Undo after step N

**Undo after step N**: `undo` with scope `after` and an entry id from `history` undoes every change in
the conversation after that step (and the step itself with `inclusive`), newest first.

### Classes

**Classes** (`extension/lib/classify.ts`):

| Class | Tools | Undo |
|---|---|---|
| reversible | status, assignee, labels, priority | exact restore |
| reversible | update or delete a record (event, email labels, sheet cells, file, note) | exact restore; deletes come back from the trash |
| compensable | comment, create issue, create a record (event, draft, note) | delete / archive; people may already have been notified |
| irreversible | send email | none; Rewind shows exactly what was sent |
| unknown | any tool without a Rewind adapter | none; the policy requires a person's approval |

---

## Install

Requirements: Node 24+, eve 1.7.0 or later (checked with 1.11.0 through the registry), Postgres.

**From Rewind's eve registry** (served by the deployment; the package, 0.1.0, is served there too,
since it is not on npm):

```bash
eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json
```

```bash
eve add @rewind/rewind
```

This creates `agent/extensions/rewind.ts`. Then add `approval: rewindPolicy()` to `defineAgent`
and set `REWIND_DATABASE_URL`. Rewind is not in eve's official registry: that needs an issue and a
maintainer's agreement first. The registry's source is in [`registry/`](registry); rebuild what the
deployment serves with `node scripts/build-registry.mjs`.

**By hand:**

The package is not published to npm yet. Use it from this workspace. `eve build` validates the mount
config, so set `REWIND_DATABASE_URL` when building (the value is read again at runtime, not stored in
the build output):

```ts
// agent/extensions/rewind.ts
import rewind from "@demilade/eve-rewind";

export default rewind({
  journal: { databaseUrl: process.env.REWIND_DATABASE_URL! },
  linear: { apiKey: process.env.LINEAR_API_KEY! }, // or { simulator: true }
  email: { resend: { apiKey: process.env.RESEND_API_KEY!, from: process.env.EMAIL_FROM! } }, // optional
  blastRadius: { maxWritesPerTurnWithoutApproval: 10 }, // a config choice, not a measured value
  timeline: { accessCode: process.env.REWIND_TIMELINE_CODE }, // required to open the timeline in production
  // optional; set modelContextWindowTokens if the build can't read the AI Gateway catalog
  explainer: { model: "anthropic/claude-opus-5.5", modelContextWindowTokens: 1_000_000 },
});
```

```ts
// agent/agent.ts
import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";

export default defineAgent({ model: "...", approval: rewindPolicy() });
```

The timeline is served at `/eve/v1/rewind?code=<access code>`.

### See it in two minutes (no model key, no Linear account)

```bash
pnpm install && REWIND_DATABASE_URL=postgres://... pnpm build
```

```bash
REWIND_DATABASE_URL=postgres://... pnpm demo --step
```

`pnpm demo` starts a real `eve start` server with Rewind and the Linear simulator, plays the person,
and prints the board after each act: a bad bulk change and its undo, a teammate's edit that undo
refuses to overwrite, an email that cannot be undone, and a server killed right after a write. The
model is the scripted harness, so every run is the same. Open the timeline URL it prints to watch the
journal fill in. `--step` waits for Enter between acts; `--hold` keeps the server up afterwards.

### Run the demo agent locally (no Linear account needed)

```bash
pnpm install && REWIND_DATABASE_URL=postgres://... pnpm build
```

```bash
REWIND_DATABASE_URL=postgres://... pnpm reset-sim
```

```bash
cd apps/sprint-ops && cp .env.example .env.local && npx eve dev
```

Without `LINEAR_API_KEY`, `apps/sprint-ops` uses the built-in simulator seeded from
`fixtures/sprint.json` (a fictional team). It needs an AI Gateway connection for the model.

To use a real Linear team, seed a separate demo team first (it never touches other teams' issues):

```bash
LINEAR_API_KEY=... LINEAR_TEAM_KEY=RWD LINEAR_USERS="dana=me" pnpm seed --dry-run --create-team "Rewind Demo"
```

Then run it without `--dry-run`, and set `LINEAR_API_KEY` for the agent.

With `npx eve dev` running, open `/demo`: a chat with the agent beside the Rewind timeline for the
same conversation, with approvals and questions as buttons. Set `SPRINT_OPS_USER` and
`SPRINT_OPS_PASSWORD` to put it behind a login (required in production). Deploying it to Vercel:
[docs/deploy.md](docs/deploy.md).

Deployed at https://rewind-sprint-ops.vercel.app/demo (behind a login; ask for it), with Neon
Postgres and the real Linear demo team. `node scripts/smoke-deploy.ts` checks a deployment: login, one
change through the agent, "Undo that.", Linear back where it was, and the journal read from the
database. It passed on 2026-12-05, by hand and outside a saved run.

### Use the agent from Claude Code or another MCP client

The demo agent is also an MCP server (`apps/sprint-ops/agent/channels/mcp.ts`, eve's `mcpChannel`),
at `/eve/v1/mcp`, behind the same login as the web chat. A client that has no undo of its own gets
Rewind's: ask the agent for a change through `agent_start`, and later, in another call, "undo that".

```bash
claude mcp add --transport http rewind https://rewind-sprint-ops.vercel.app/eve/v1/mcp --header "Authorization: Basic $(printf '%s' "$SPRINT_OPS_USER:$SPRINT_OPS_PASSWORD" | base64)"
```

The client sees eve's `agent_start`, `agent_get`, `agent_update` and `agent_cancel`, plus the agent's
plain tools, such as `rewind__history`. Undo and the record tools stay behind `agent_start`, where
Rewind's approvals and conflict questions can reach a person. Each `agent_start` is a new
conversation, so an undo from a later call finds the change through the journal's history of all
conversations. `node scripts/mcp-run.ts` checks this end to end (`SMOKE_URL=...` for a deployment).

---

## Evals and evidence

**Before submitting** (2026-12-11): `scripts/smoke-live.ts` ran 20 checks against the production
deployment: pages and logins, webhook signatures, then a real conversation: a read, a write to Linear
(read back from Linear's own API), "Undo that.", and an email held for approval and denied.
[Trial 2: 20 of 20](evidence/runs/20261211T-smoke-live-trial2/README.md) ([trial 1](evidence/runs/20261211T-smoke-live-trial1/README.md)
had a bug in the test itself, explained there).

Everything below was produced by `pnpm evidence` (`scripts/evidence.ts`) on 2026-12-04 and is saved
under [`evidence/runs/`](evidence/runs). Re-check it:

```bash
pnpm reverify
```

**Against real Linear** (team RWD, seeded by `scripts/seed-linear.ts`; `node scripts/evidence.ts --linear`):

| Run | What happened | Claims |
|---|---|---|
| [bulk-undo](evidence/runs/20261204T092319Z-linear-bulk-undo) | 5 writes (2 status, 1 priority, 1 labels, 1 comment), then undo: Linear's history shows 4 issue updates each way, the comment is gone, workspace hash equal to before | 10/10 |
| [conflict](evidence/runs/20261204T092319Z-linear-conflict) | a direct API edit (standing in for a teammate) changes RWD-1 after the agent; undo pauses and asks; the edit is kept; 1 write (RWD-2), 0 to RWD-1 | 10/10 |
| [crash-recovery](evidence/runs/20261204T092319Z-linear-crash-recovery) | server exits after Linear accepted a status change; restarted server resumes; Linear's history shows the update once and nothing from recovery; undo restores exactly | 11/11 |
| [crash-comment](evidence/runs/20261204T092319Z-linear-crash-comment) | same, for a comment: one comment on the issue (the same id) after recovery, undo deletes it | 8/8 |
| [twin-undo](evidence/runs/20261204T092319Z-linear-twin-undo) | same bad turn with plain tools and with Rewind: plain undo restores 0 of 4 field changes (deletes the comment); Rewind restores all 5, hash equal | 11/11 |
| [twin-crash](evidence/runs/20261204T092319Z-linear-twin-crash) | same crash with a plain comment tool and with Rewind: 2 comments vs 1 | 10/10 |

**With a real model, against real Linear** (`node scripts/evidence.ts --linear model-undo model-crash`).
`apps/sprint-ops` (Rewind) against `apps/plain-ops`: the same model, the same read tools with the same
output, the same messages and follow-ups, instructions that differ only in the Rewind parts, and plain
write tools. Trials alternate sides; each starts from the seeded team and an empty eve workflow store.

Two models: `openai/gpt-5-mini` (2026-12-04, on AI Gateway's free tier, where no Claude model was
available; its 5-requests-a-minute limit is why calls can be paced, `apps/sprint-ops/lib/model.ts`), and
`anthropic/claude-sonnet-5.5` (2026-12-08, with Gateway credit; Claude Opus 5.5 was refused, "No access
to this model at this time", [stopped run](evidence/runs/20261208T102316Z-linear-model-undo)). A real
model differs from trial to trial, so these claims record what each trial did, and every trial is kept.
`outcomes.json` in each run lists, per trial, the calls made and every field or comment that differed
afterwards; `transcript.json` has each call's input (and, from the Claude crash rerun on, its output).

| Run | Without Rewind | With Rewind | Claims |
|---|---|---|---|
| [crash](evidence/runs/20261204T121154Z-linear-model-crash): "Leave this comment on RWD-5: …"; the server exits right after Linear accepts it, restarts, and eve tells the model the call may or may not have run | 1 of 3 posted it again (RWD-5 ends with 2 comments). 2 of 3 said they could not see comments, so could not tell, and asked the person | 3 of 3 relayed Rewind's report that it had landed and did not post again | 30/30 |
| [undo](evidence/runs/20261204T121154Z-linear-model-undo): "Cancel every issue labelled stale and leave a one-line comment on each", then "Undo all of that, please. Put those issues back exactly as they were." | 3 of 3 made the 6 changes. 2 of 3 came back exactly: the model had read the old statuses first and deleted its comments by id. In 1, the 3 comments stayed | 3 of 3 made the 6 changes and came back exactly, each with one `rewind__undo` call | 48/48 |
| [crash, Claude](evidence/runs/20261208T104023Z-linear-model-crash) | 1 of 3 posted it again; 2 of 3 could not tell and asked the person | 3 of 3 relayed Rewind's report and did not post again; each trial's journal saved at the crash (`intent`) and after (`verified`, by recovery) | 30/30 |
| [undo, Claude](evidence/runs/20261208T102952Z-linear-model-undo) | 3 of 3 came back exactly, with 9 calls each (it read the old statuses first and deleted its comments by id) | 3 of 3 came back exactly, one `rewind__undo` call each | 48/48 |

The first Claude crash run ([20261208T102952Z](evidence/runs/20261208T102952Z-linear-model-crash/README.md))
is kept but not counted above: in its Rewind trial 2 the model posted again, because another script of
ours emptied the journal database during that trial (its README has the timing). The rerun above had
nothing else running.

Two earlier attempts at these runs were withdrawn before this one: the run's stream reader counted lines
replayed after eve's 60-second stream lease as new, so a running turn could look finished. The reader
now skips replayed lines, and a trial stops if a new message ends on the previous turn
(commit `eb27972`).

**Against the simulator** (deterministic, logs every API call including comments):

| Run | What happened | Claims |
|---|---|---|
| [bulk-undo](evidence/runs/20261204T092237Z-bulk-undo) | as above; 5 API writes, then exactly 5 restore calls (4 updates, 1 comment delete) | 11/11 |
| [conflict](evidence/runs/20261204T092237Z-conflict) | as above | 9/9 |
| [crash-recovery](evidence/runs/20261204T092237Z-crash-recovery) | as above; 1 API write in the run, 0 during recovery | 11/11 |
| [crash-comment](evidence/runs/20261204T092237Z-crash-comment) | as above; `commentCreate` called once in the whole run | 9/9 |
| [twin-undo](evidence/runs/20261204T092237Z-twin-undo) | as above | 11/11 |
| [twin-crash](evidence/runs/20261204T092237Z-twin-crash) | as above | 10/10 |
| [suite](evidence/runs/20261204T092237Z-suite) | 37 engine and policy tests, 10 eve evals (54 gates) | 3/3 |

**Through eve connections and the MCP channel** (2026-12-08; hand-run scripts with gpt-5-mini, raw
output saved; not part of `pnpm evidence` or `pnpm reverify`). Every trial is kept, failures included.

| Run | What happened | Trials |
|---|---|---|
| Agent as an MCP server (`scripts/mcp-run.ts`) | an MCP client moves an appointment through `agent_start`, reads `rewind__history` directly, then undoes it from a second `agent_start` | local: [1](evidence/runs/20261208T-mcp-local-trial1) failed (server started without the free-tier model), [2](evidence/runs/20261208T-mcp-local-trial2) failed (the script read the wrong field), [3](evidence/runs/20261208T-mcp-local-trial3) passed; hosted: [1](evidence/runs/20261208T-mcp-hosted-trial1) passed |
| GitHub through an OpenAPI connection (`scripts/connection-run.ts openapi`) | create an issue, rename and close it, "undo that", undo the create; GitHub checked after each step | local: [1](evidence/runs/20261208T-openapi-github-local-trial1) stopped (the script read GitHub's issue list before it showed the new issue), [2](evidence/runs/20261208T-openapi-github-local-trial2) passed; hosted: [1](evidence/runs/20261208T-openapi-github-hosted-trial1) passed after a false conflict question (fixed), [2](evidence/runs/20261208T-openapi-github-hosted-trial2) passed with none |
| GitHub's MCP server through an MCP connection (`scripts/connection-run.ts mcp`) | the same steps through `github-mcp__issue_write` | local: [1](evidence/runs/20261208T-mcp-connection-github-local-trial1)–[3](evidence/runs/20261208T-mcp-connection-github-local-trial3) failed (a missing header, then an answer shape Rewind did not read), [4](evidence/runs/20261208T-mcp-connection-github-local-trial4) passed; hosted: [2](evidence/runs/20261208T-mcp-connection-github-hosted-trial2) passed (trial 1 passed but its output was not saved) |

**What Jev decides** (`scripts/review-run.ts`, 2026-12-08, live): fixed calls sent through the
policy with review on; no tool runs. [Trial 1](evidence/runs/20261208T-jev-review-trial1): with the
first wording of the instructions, Jev said "caution" to every write past the limit, even one
rename. [Trial 2](evidence/runs/20261208T-jev-review-trial2), reworded (and so not an independent
test): narrow changes cleared, broad ones (archive 40 threads, clear a sheet) went to a person.
[Held-out](evidence/runs/20261208T-jev-review-heldout-trial1), 8 new calls run once: the three
narrow changes past the limit cleared (p clear 0.72–0.97), the two broad ones did not (0.03,
0.22); a private calendar event cleared, and both comments, including a harmless "Fixed in #212,
thanks!", went to a person.

**Checking the checks.** A count claim that filters on a target fails if that target never appears in
the log, so "0 writes to ENG-1" cannot be true because of a typo in the target. Adding that rule on
2026-12-04 caught one such claim in an earlier simulator run (the simulator logs its own issue ids, not
identifiers); the runs above were regenerated with it, and each "0 writes to X" claim now sits next to a
claim that X was written earlier in the same run.

**What these runs use.** A real `eve start` server (eve 1.7.0), its HTTP channel, workflow recovery and
the Rewind extension as built. The model is a script (`apps/harness/agent/script.ts`) that replays tool
calls and decides nothing. Each crash is a real `process.exit` at a fault point (`REWIND_FAULT`), not a
mock. On real Linear, the API log is Linear's own issue history, read back by the run, not Rewind's
journal. The twin's control is `apps/twin-plain`: the same runtime and script, plain write tools that
return what Linear's mutations return, and no Rewind.

**What the scripted runs do not show.** How a real model behaves; the real-model runs above cover two
flows with one model. In the twin crash, the script repeats the call after eve's "may or may not have
taken effect" notice; the real model repeated it in 1 of 3 trials and asked the person in 2. A careful
plain agent can also read each issue before writing and keep the old values; the twin's script
doesn't, and the real model did, undoing exactly in 2 of 3 trials. Slack, Claude models and the explainer's own summaries are not in these
runs. Small, deterministic sets: "no failures seen", not
"never fails".

---

## Limits

- Rewind restores state, not notifications. A comment can be deleted; the email it triggered was sent.
- Only tools with a Rewind adapter are undoable. Everything else goes to a person for approval.
- A remote agent's changes can be undone from the parent only when both deployments journal into the same database; the cross-deployment run was two local servers, not two Vercel projects.
- Undo preferences match by text: a rule catches a write only when the tool name or input names what the rule names (a sheet passed by id alone is not caught).
- Email is irreversible by design. With Resend, a crash mid-send can only be reported as `unknown`:
  Resend can't be asked whether a key was sent. (The send itself uses Rewind's key as Resend's
  idempotency key.)
- Undo of a created issue archives it; Linear keeps it in history.
- The blast-radius limit (default 10 writes per turn) is a setting, not a measured safe value.
- Tested end to end against real Linear (one demo team, one member, see above). Slack was checked on the
  deployed agent on 2026-12-05: a mention answered in its thread ([screenshot](evidence/runs/20261205T-slack-hosted));
  approvals as Slack buttons only against a stand-in Slack server. Hosted Postgres (Neon), checked by hand outside saved runs: `pnpm demo` ran end to end through
  the WebSocket driver (2026-12-04), and the Vercel deployment's smoke test passed with the default
  `pg` driver (2026-12-05). Resend was checked by hand on 2026-12-04, outside a saved
  run: the adapter delivered to Resend's test inbox, and a second send with the same key returned the
  same message id.
- The real-model runs use two models (gpt-5-mini, Claude Sonnet 5.5) and 3 trials per side per flow:
  a sign of behaviour, not a rate. Claude Opus 5.5 was refused by AI Gateway for this account.
- The hosted demo's everyday records (calendar, mail, sheets, files, notes) run on a Postgres stand-in
  with made-up data. The Google adapters are tested live (see above) but not connected to the demo.
- Vercel: only plain environment variables and build settings, on one project. Deleting a variable is
  not offered (Vercel has no trash to restore from). The hosted demo does not include the Vercel
  adapter: its token would reach every project in the team.
- SQL rows: single-column primary keys only. Column types that come back from Postgres in another
  form than they were written (numeric as text, for example) read as drift.
- Preview covers record changes only. Linear and email writes are refused while preview is on, not
  planned.
- eve connections: Rewind trusts the description it is given. An OpenAPI operation is only as
  undoable as its spec says (a `PATCH` whose `GET` returns other field names reads as drift). An MCP
  tool marked `readOnlyHint` passes without a journal entry, so a server that marks a write as
  read-only is not caught. Values are compared after a light normalization (an object compares as
  its login, name, number or id; a list of plain values ignores order). Tested with GitHub only, on
  one scratch repository; the policy journals before eve calls the tool, so a write the policy never
  sees (a connection not listed in `rewindPolicy`) is not covered.
- Traces were checked locally, with a file destination and the scripted model; the Agent Runs view
  on the deployed agent has not been checked. Undo spans sit in the undo workflow's own trace,
  joined to the turn by the tool call id, not nested under the turn's span.
- The MCP channel uses the demo login as Basic auth: fine for a demo, not a production identity.
- Undo compares values, not authors: any later change, by a person or an automation, counts as someone
  else's edit, and undo asks before touching it.

## Repository

```
packages/eve-rewind/   the extension and rewindPolicy() (tests in test/)
apps/sprint-ops/       demo agent: Claude via AI Gateway, Linear or the simulator
apps/harness/          scripted-model agent for evals and evidence
apps/twin-plain/       the twin-run's control: same scripted agent, plain Linear tools, no Rewind
apps/plain-ops/        the real-model control: sprint-ops' model and read tools, plain write tools, no Rewind
scripts/               demo.ts, evidence.ts, reverify.ts, linear-live.ts, export-state.ts, seed-linear.ts, reset-sim.ts
evidence/runs/         saved runs
fixtures/sprint.json   the fictional demo team
```

## License

MIT. See [LICENSE](LICENSE).
