# Verified APIs (eve 1.7.0, @linear/sdk 104.1.0)

Checked on 2026-12-03 against `node_modules/eve/docs` (installed version) and the Linear SDK type
declarations. Resolves the open questions in REWIND.md section 22.

## 1. Agent-level approval (`defineAgent({ approval })`) — human-in-the-loop.md, "Gate every call from one policy"

- Field: `approval` on `defineAgent`. Same type as a tool's `approval` (`ApprovalPolicy` from `eve/tools/approval`).
- Context: `{ session, toolName, toolInput, callId, abortSignal, toolAnnotations? }`. `toolName` is the final, prefixed name (`rewind__linear_set_status`, `linear__update_issue`).
- Returns `ApprovalStatus`: `"user-approval" | true`, `"not-applicable" | false`, `"approved"`, `"denied"`, `{ type: "denied", reason }`, or `undefined` (leave the tool's own decision).
- eve keeps the stricter of agent and tool policy: denied > user approval > approved. **The agent policy can add a gate but never remove one.**
- Gated: authored, built-in, extension, dynamic, workflow, connection tools, subagents (subagents run under the root policy).
- Not gated: `eve__search`, `eve__skill`, task controls, `ask_question`, `no_reply`, `sleep`, connection sign-in, provider-executed tools, and `ctx.agent()` in workflow code.
- Policy runs on every call: keep it fast, pass `abortSignal` to async work.

## 2. Reads and `"not-applicable"`

`"not-applicable"` exists, but at the agent level `undefined` is the right return for reads: it defers to the tool. Returning `"approved"` from the agent policy cannot lift a tool's own gate, so **`rewindPolicy()` returns `undefined` (pass) or `"user-approval"` (gate), never `"approved"`.** Plan section 7.5 is updated accordingly.

## 3. Workflow tools — tools/workflows.mdx, extensions/index.md

- `import { defineWorkflowTool } from "eve/tools"`; one entry point (`execute` | `task` | `serve`) starting with `"use workflow"`.
- Allowed in `extension/tools/`; helpers under `extension/lib/` can be `"use step"`. Workflow ids, step ids and `extension.config` are isolated per mount.
- Workflow bodies replay in a sandbox **without `process.env` or Node APIs**: read `extension.config` and do all I/O (Postgres, Linear) inside `"use step"` helpers.
- `ctx.ask({ prompt, display: "confirmation" | "select" | "text", options: [{ id, label, style? }] })` → `{ status: "answered", optionId?, text? } | { status: "cancelled" } | { status: "unavailable" }`. This is the conflict prompt (skip / overwrite / diff).
- Steps can't read `defineState`; return values instead. Durable primitives come from `eve/workflow` (`sleep`, `FatalError`, `RetryableError`, `getStepMetadata`).
- "An interrupted dispatch can start a second run for the same call, and both runs may execute. Use an application idempotency key." → undo must be idempotent (it is, by the conflict rule).

## 4. Audit hook — guides/hooks.md

- `import { defineHook } from "eve/hooks"`; file `extension/hooks/audit.ts`.
- `"call.settled"(event, ctx)`: `call(ctx.view, event.data.callId)` (from `eve/events`) gives name, kind, input, output, state.
- Denied calls settle with `outcome: "rejected"`, `cause: { policy: "approval" }`. `call.started` carries `clearedBy` (`{ policy: "approval" }` or `{ interactionId }`), which tells us whether a person approved.
- Hook effects are not exactly-once; key on `callId` or `ctx.occurrence.idempotencyKey`.

## 5. Tool context and the idempotency key

`defineTool` `execute(input, ctx)`: `ctx.session.id`, `ctx.session.turn.id`, `ctx.callId`, `ctx.toolName`, `ctx.session.auth.current`. Idempotency key `${session.id}:${turn.id}:${callId}` is available as planned.

## 6. The #5841 gap, in eve's own words — concepts/execution-model-and-durability.mdx

> A tool call whose start is in the recovered stream doesn't run again. The model reads each such call's name, input, and known status, such as completed with a lost result. [...] Recovery doesn't make external effects exactly-once: [...] A call reported as interrupted may have taken effect, and the model can call the tool again.

## 7. Linear SDK (`@linear/sdk` 104.1.0, `LinearClient`)

| Plan name | Real method |
|---|---|
| `issueUpdate(id, {...})` | `client.updateIssue(id, IssueUpdateInput)` — fields `stateId`, `assigneeId`, `labelIds`, `priority` (Int) all exist |
| `commentCreate` | `client.createComment({ issueId, body })` |
| `commentDelete` | `client.deleteComment(id)` |
| `issueCreate` | `client.createIssue(IssueCreateInput)` |
| `issueArchive` | `client.archiveIssue(id)`; reverse with `client.unarchiveIssue(id)` |
| read | `client.issue(id)` |

## 8. Slack — channels/slack/index.mdx

`eve add channel/slack` then `eve deploy` (Vercel Connect manages the app and tokens). Approvals and `ctx.ask` questions render as buttons. Needs the user's Vercel and Slack accounts.

## 9. Other findings

- eve 1.7.0 requires **Node >= 24**.
- `eve build` validates extension config **at build time**: a missing `REWIND_DATABASE_URL` fails the build. The value is read again at runtime and is **not** written into `.output` (checked: the build output contains the variable name only). `apps/sprint-ops` falls back to the simulator when `LINEAR_API_KEY` is unset.
- A custom `./policy` package export survives `eve extension build`; the policy is compiled separately (`scripts/build-policy.mjs`).
- Model ID `anthropic/claude-opus-5.5` is **not yet verified** against the AI Gateway catalog (this sandbox cannot reach `ai-gateway.vercel.sh`). Check on first `eve dev` with network. `modelContextWindowTokens: 1_000_000` is set from Anthropic's model reference (Claude Opus 5.5: 1M context) so the build works offline.
- Postgres provider (question 7) is still open: needs a Vercel account to add Neon from the Marketplace.

## 10. Crash and recovery behaviour, observed (2026-12-03, eve 1.7.0)

Found by running real servers and killing them mid-write (`scripts/evidence.ts`):

- **`eve dev --no-ui` keeps workflow state in memory** (`.eve/in-process/`): after the process dies,
  `--resume` has nothing to recover, and follow-ups to the old session return
  `409 session_not_active`. Crash tests must use the built server.
- **`eve start` (local world) persists workflow state** and recovers active runs on the next start. The
  interrupted tool call settles as `outcome: "abandoned"`, and the model is called again with this
  user-role notice (verbatim):

  > An infrastructure failure interrupted your previous attempt at this step before its results were
  > saved. It made these tool calls:
  > - rewind__linear_set_status {"issue":"ENG-3","status":"Done"}: The step running this call was interrupted. The call may or may not have taken effect.
  > Before repeating a call that changes anything outside this conversation, check whether it already took effect.

  The model's repeat is a **new call id**, so Rewind cannot rely on the idempotency key alone: it
  matches the repeat to the recovered journal entry (`recoveredWriteTo`, `guardRepeat`).
- **`ctx.memo` results are saved with the session.** A memo keyed only on the turn returns the dead
  process's cached value when the turn is replayed. The recovery instruction keys its memo on
  `[turn, process]`.
- Dynamic user-role instructions appear to the model after eve's interruption notice and before the
  turn's user message.
- **Stream format:** `GET /eve/v1/session/:id/stream` sends NDJSON records `{ at, facts: [{ type, data, scope }] }`
  plus `{"$eve":"heartbeat"}` lines; turn ends are `turn.settled` / `turn.paused` facts. Questions
  arrive with `data.interactionId` and `data.request` (`kind`, `prompt`, `options`); answer with
  `POST /eve/v1/session/:id {"answers":[{"interactionId","optionId"}]}`.
- **`eve start` runs in production mode:** `localDev()` auth no longer applies and `placeholderAuth()`
  refuses anonymous callers (checked: `401` on `POST /eve/v1/session`). `eve eval` needs the
  `local-dev` principal (`GET /eve/v1/info`). The harness uses `[localDev(), none()]`; the demo agent
  keeps real auth.
- `call(ctx.view, callId)` (from `eve/events`) returns `{ callId, name, kind, label, turnId, input,
  output, outcome, clearedBy, state }`; the audit hook uses it. `mockModel` (from `eve/evals`) gives a
  deterministic model for evals and evidence.

## 11. Real Linear, observed (2026-12-03/04, team RWD seeded by scripts/seed-linear.ts)

- **Exclusive label groups reject, they do not trim.** `issueUpdate` with two labels from one group
  fails the whole update: `LabelIds not exclusive child labels - The label 'Defect' is in the same group
  as 'Chore'. Only one label in a group can be applied to an issue.` Nothing changes. The simulator
  now returns the same error, and Rewind journals the write as `not_applied`. (An earlier simulator
  kept the last label silently; that was wrong and is fixed. `drifted` stays for values that change
  between Rewind's write and its read-back, e.g. an automation or a concurrent edit.)
- **Label names are unique across a team's labels and the workspace's labels.** The fixture's
  "Bug"/"Feature" collided with Linear's default workspace labels, so the demo uses Defect and
  Enhancement. Catalog labels carry `team { id }`; `null` means a workspace label.
- **Query complexity.** Reading a team with its states and labels in one query exceeds Linear's
  complexity limit ("Query too complex"); the seed reads them in separate queries, and issue history
  one issue at a time.
- **Issue history is one entry per update.** Three `issueUpdate` calls in one second gave three
  `IssueHistory` entries. The live evidence uses this as an API log that does not come from Rewind.
  Comment creation and deletion are not in issue history; the live runs show them through the
  exported comment lists.
- **Auth.** A personal API key goes in the `Authorization` header as is (no `Bearer`).
- **Network in this container.** Node's `fetch` needs `NODE_USE_ENV_PROXY=1` to use the HTTPS proxy.
- **eve dynamic subagents and the model catalog.** A dynamic subagent (`defineDynamic` returning
  `defineAgent`) is resolved before every model call of the host agent. If its model has no context
  window (the build could not read the AI Gateway catalog), the host's turn fails, not only the
  subagent's: `Cannot select model ... Return modelContextWindowTokens with this selection`. Rewind's
  `explainer` config takes `modelContextWindowTokens` for this reason.

## 12. Memory, denial, lineage, notifications (eve 1.7.0, read 2026-12-08)

From `node_modules/eve/docs/memory/*`, `human-in-the-loop.md`, `guides/hooks.md`,
`guides/session-context.md`, `subagents/index.mdx`, `guides/remote-agents.md`, `extensions/index.md`,
and the `.d.ts` files they name.

- **Memory providers.** `defineMemoryProvider({ recall: { "turn.started"(ctx) }, tools(ctx) })` from
  `eve/memory`; `defineMemory({ provider, scope, description })` in `agent/memory/<slot>.ts`;
  `byPrincipal` from `eve/memory/scope`. Recall returns `{ messages: [{ id, content }] }`; a stable
  `id` replaces the earlier copy. Every read and write is partitioned by `ctx.memory.scope.key`.
  Provider tools are named `<slot>__<tool>`. Extensions cannot add slots, so Rewind ships a provider
  and the agent declares the slot. In `eve dev`, `byPrincipal` returns one shared `local-dev` scope.
- **An agent-level approval policy may deny.** Returning `{ type: "denied", reason }` denies the call
  without a person, and the model receives `reason`. The settled call has `outcome: "rejected"`. eve
  keeps the strictest of the agent's and the tool's decisions.
- **Lineage.** A hook on `"child.opened"` gets `event.data.{ sessionId, name, owner, stream }` with
  `ctx.session.id` the parent. A child session's tools see `ctx.session.parent.{ sessionId,
  rootSessionId, callId, turn }`. For a remote agent, `child.opened.sessionId` is the session on the
  remote deployment, which is the session id the remote's own tools journal under (seen in
  `evidence/runs/20261208T-remote-agent-undo-trial1`).
- **Mounting an extension inside a declared subagent.** `agent/subagents/<name>/extensions/<mount>.ts`
  must itself call the package's factory (`export default rewind(config)`); re-exporting the root
  mount file fails discovery ("Could not resolve extension package"). The build accepted the Rewind
  mount there although the extension contributes a channel and schedules.
- **Remote agents.** `defineRemoteAgent({ url, description })` inside `defineDynamic(() => ... | null)`
  in `agent/subagents/<name>.ts`. Loopback callbacks work only when the remote runs `eve dev`.
