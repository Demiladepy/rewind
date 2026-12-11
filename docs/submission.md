# Submission kit

> Superseded for the final entry (2026-12-11): the post and form fields are in
> [submission-post.md](submission-post.md), and the video's voiceover script is in
> [video-voiceover.md](video-voiceover.md). This file is the earlier plan, kept as written.

Everything here uses numbers from `evidence/runs/` (2026-12-04). If a run is regenerated, update the
numbers from its `verifier.txt` before posting. Rewind is a community project: never say or imply
that Vercel or the eve team made, endorsed or supports it.

---

## 1. Video (under 2 minutes, one unedited take, captions on)

Two ways to record. **A** works today. **B** is the plan's version and needs Slack set up.

### A. Terminal + timeline (no accounts needed)

Setup: `pnpm build`, then two windows side by side: a terminal running
`REWIND_DATABASE_URL=... pnpm demo --step`, and a browser on the timeline URL it prints (refresh
after each act, or leave it: it polls).

| Time | On screen | Caption |
|---|---|---|
| 0:00 | Title card | "Your code has instant rollback. Your agent's actions don't." |
| 0:05 | Act 1: five writes; board shows ENG-1 and ENG-3 canceled | "The agent closed two active issues." |
| 0:20 | Act 2: "Undo that." Five ↺ lines; board back; timeline strikes the entries | "Undo is exact: same state hash as before." |
| 0:35 | Act 3: Priya edits ENG-1; undo asks; "keep" | "A teammate's later edit is never overwritten silently." |
| 0:55 | Act 4: approval card "Irreversible. Cannot be undone." → approve → "Can you undo the email?" → no | "Some things can't be undone. Rewind says so up front." |
| 1:10 | Act 5: server killed after the write; restart; "it LANDED … Do not repeat it"; API log: 1 update | "After a crash, the agent is told the truth. No duplicate." |
| 1:30 | `approval: rewindPolicy()` in `agent.ts` | "One line in defineAgent." |
| 1:40 | README twin table | "Same turn without Rewind: 4 of 5 changes can't be undone; the comment posts twice." |
| 1:50 | "Agents make changes. Rewind makes them undoable." + repo URL | |

Say on screen, once: the model in this take is a script (so the run is repeatable), and the same flows
pass against real Linear (link the `linear-*` runs).

### B. Slack + real Linear + real model (plan section 13.2)

Needs: AI Gateway access, a Slack app (eve's Slack channel), the RWD team seeded, the timeline open.
Use the plan's shot list. Record the crash shot with `REWIND_FAULT=exit-after-write:RWD-12` on the
server, then restart it.

---

## 2. X post (draft)

```
Rewind: undo for eve agents.

Agents make changes. Rewind makes them undoable.

- journals every write before it happens
- undo by turn, by entry, or "since 3pm", restoring the exact prior state
- never overwrites a teammate's later edit without asking
- irreversible actions (email) need a person; unknown tools fail closed
- after a crash mid-write, tells the agent what actually landed, so nothing runs twice

Tested on a real Linear workspace, with a scripted model and a real one. 310 claims you can re-check
with one command.

Built for the eve Builder Challenge.
<repo url>
<video url>
```

Thread:

1. **The gap.** eve's durability docs: "A call reported as interrupted may have taken effect, and the
   model can call the tool again." Rewind is that check, done in code. (link the docs page)
2. **The twin.** Same bad turn with plain Linear tools: asked to undo, the agent can delete its comment
   but can't restore the other 4 changes. Same crash: the comment posts twice. With Rewind: all 5
   restored, one comment. (link `linear-twin-undo`, `linear-twin-crash`)
3. **One line.** `approval: rewindPolicy()`. Reads run; reversible writes run up to a per-turn limit;
   email needs a person; tools Rewind can't undo need a person.
4. **Limits.** Rewind restores state, not notifications. Email can't be unsent. Small deterministic
   test sets: "no failures seen", not "never fails".

---

## 3. eve registry: open an issue first

eve's docs (install-integrations, "Contribute an official integration"): *open an issue and get
maintainer agreement before you submit a pull request*, then follow CONTRIBUTING.md. Draft:

> **Title:** Proposal: Rewind (journalled, undoable writes) as a registry integration
>
> Rewind is an eve extension that journals every external write before it happens, undoes it on
> request (by turn, entry or time) with a field-level conflict check, and after a crash answers a
> repeated call from its journal instead of writing again. It plugs into agent-level `approval` (#145)
> with `rewindPolicy()`, and addresses the gap described in "Execution model and durability" and
> #5841. Related: #3055 (turn rollback exploration).
>
> Today it covers Linear (status, assignee, labels, priority, comments, issue creation) and email
> (Resend, irreversible by design). Evidence, including runs against a real Linear workspace, is in
> the repo and re-checkable with one command: <repo url>
>
> Would you be open to a registry entry? If so, I'll follow CONTRIBUTING.md's registry section. Happy
> to change scope or naming to fit the registry.

Do not open the PR before a maintainer agrees.

---

## 4. Before submitting

- [ ] Rotate the Linear API key used during development (it was pasted in a chat).
- [ ] Publish `@demilade/eve-rewind` to npm, or say in the README that it installs from the repo.
- [x] Hosted demo: https://rewind-sprint-ops.vercel.app/demo on Neon, `REWIND_TIMELINE_CODE` set
      (2026-12-05; smoke test passed). Put the demo login in the submission notes only.
- [x] Check the model id `anthropic/claude-opus-5.5` against AI Gateway (exists; not on the free tier).
- [ ] With Gateway credit: re-run `model-undo model-crash` with Claude (build without
      `SPRINT_OPS_MODEL`) and add the runs to the README beside the gpt-5-mini ones.
- [ ] Record the video; put the link at the top of the README.
- [x] Re-run `pnpm reverify` on a clean clone (2026-12-05, at 93aa889: all 202 claims hold).
