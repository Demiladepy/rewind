# Demo video: voiceover script

The video is 2:00, silent, 1440×900. It has title cards and one unedited screen recording of the
production demo on the real Linear team. The recording was made on 2026-12-11 and plays at normal
speed. Read at a calm pace, about 150 words a minute. Each block fits its time window with room to
spare. Text in brackets is what is on screen and is not read.

---

**0:00 – 0:06** [Title: Rewind. Agents make changes. Rewind makes them undoable.]

> This is Rewind, an eve extension that makes every change an agent makes undoable.

**0:06 – 0:16** [The problem, with a quote from eve's docs]

> eve sessions survive crashes, but the world an agent changes doesn't roll back. eve's own docs say
> a call reported as interrupted may have taken effect, and the model can call it again.

**0:16 – 0:22** [Live, on production: an eve agent on a real Linear team]

> Here's the deployed agent on a real Linear team. The panel on the right is Rewind's journal.

**0:22 – 0:39** [The request is typed and sent: "Cancel every stale issue and leave a one-line comment on each saying why."]

> I ask it to cancel every stale issue and comment on each one. Before every write, Rewind records
> what the issue looked like, then makes the change and reads it back.

**0:39 – 0:55** [Three "Approve Linear comment?" cards; each is approved; the status changes show verified and reversible]

> The status changes are reversible, so they run straight away. Comments notify people, so a review
> model, Jev, flags them and a person approves each one.

**0:55 – 1:02** [The agent's summary; the timeline lists six changes, each verified]

> Six changes, all verified against Linear, each marked with whether it can be undone.

**1:02 – 1:17** ["Undo that." is typed and sent; the undo runs]

> Now: "Undo that." One call. Rewind walks the journal newest first and checks that nobody changed
> the issues since. If a teammate had, it would stop and ask, not overwrite them.

**1:17 – 1:24** [The reply; the timeline shows six undo rows, all verified]

> Everything is back. The statuses are restored exactly and the comments are deleted. Rewind is
> honest that people may already have seen them.

**1:24 – 1:34** [Card: the same turns, with and without Rewind]

> We tested this against real Linear with the same turns, with and without Rewind. Without it, the
> agent restored one change out of five, and after a crash it posted the comment twice. With Rewind:
> exact, and once. Every claim can be re-checked from the saved runs.

**1:34 – 1:43** [Card: everywhere the agent works]

> It follows the agent everywhere: Slack, Linear agent sessions, GitHub comments, MCP, subagents,
> remote agents, memory of your rules, and notices after every undo.

**1:43 – 1:53** [The docs site scrolls by]

> Everything is documented, with the code and the evidence behind each feature.

**1:53 – 2:00** [Closing card with links]

> Rewind. Agents make changes. Rewind makes them undoable.

---

## If you re-record

```bash
node scripts/video/record.cjs <out-dir>
```

```bash
node scripts/video/cards.cjs <out-dir>
```

`record.cjs` drives the live demo with the demo login (`SPRINT_OPS_USER`, `SPRINT_OPS_PASSWORD`),
approves the comment cards itself, and saves the recording and its time marks to `<out-dir>`.
`cards.cjs` renders the title cards as PNGs. ffmpeg joins them; the cut points are in this file's
time windows. After a take that stops part-way, undo what it left in Linear by asking the agent:
"Undo every change made in any conversation since <time>."
