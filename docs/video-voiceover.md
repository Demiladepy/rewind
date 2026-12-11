# Demo video: voiceover script

The video is 1:55, silent, 1440×900. It has title cards around one unedited recording of the
production demo (Sprint board tab, real Linear team RWD), played at normal speed. The recording was
made on 2026-12-11. Read at a calm pace, about 150 words a minute. Text in brackets is what is on
screen.

---

**0:00 – 0:06** [Title: Rewind. Agents make changes. Rewind makes them undoable.]

> This is Rewind, an eve extension that makes every change an agent makes undoable.

**0:06 – 0:16** [The problem, with a quote from eve's docs]

> eve sessions survive crashes, but the world an agent changes doesn't roll back. eve's own docs say
> an interrupted call may have taken effect, and the model can call it again.

**0:16 – 0:22** [Live, on production: an eve agent on a real Linear team]

> This is the deployed agent, working on a real Linear team. The panel on the right is Rewind's
> journal.

**0:22 – 0:33** [The Sprint board tab: what Rewind does, in three steps]

> The demo has two tabs, a sprint board and life admin. Here's the sprint board.

**0:33 – 0:44** [The request is typed and sent; the activity list fills in]

> I ask it to cancel every stale issue and leave a comment on each. Rewind records each issue before
> it's touched, makes the change, and reads it back. The page shows every step in plain words.

**0:44 – 0:52** [One "Approve Linear comment?" card; Approve]

> Comments notify people, so a review model, Jev, checks them first. It cleared two and asked a
> person about the third. I approve it.

**0:52 – 0:58** [The summary; six changes in the journal, each verified]

> Six changes, all verified against Linear. Each one is marked undoable or removable.

**0:58 – 1:13** [The Undo bar; Undo is pressed; the undo runs]

> And then the button that matters: Undo. Rewind walks the journal newest first. If a teammate had
> edited an issue in the meantime, it would stop and ask before overwriting them.

**1:13 – 1:19** [The reply; six undo rows in the journal, all verified]

> Everything is back. The statuses are restored exactly and the comments are deleted. Rewind is
> honest that people may already have seen them.

**1:19 – 1:29** [Card: the same turns, with and without Rewind]

> We tested this on real Linear with the same turns, with and without Rewind. Without it, the agent
> restored one change out of five, and after a crash it posted the comment twice. With Rewind:
> exact, and once.

**1:29 – 1:38** [Card: everywhere the agent works]

> It follows the agent everywhere: Slack, Linear agent sessions, GitHub comments, MCP, subagents,
> memory of your rules, and a notice after every undo.

**1:38 – 1:48** [The docs site scrolls by]

> All of it is documented, with the code and the evidence behind each feature, and you can install
> it from its own eve registry.

**1:48 – 1:55** [Closing card with links]

> Rewind. Agents make changes. Rewind makes them undoable.

---

## If you re-record

```bash
node scripts/video/record-demo.cjs <out-dir> sprint
```

```bash
node scripts/video/cards.cjs <out-dir>
```

`record-demo.cjs` drives the live demo with the demo login (`SPRINT_OPS_USER`, `SPRINT_OPS_PASSWORD`),
approves the comment cards itself, and saves the recording and its time marks to `<out-dir>`.
`cards.cjs` renders the title cards as PNGs. ffmpeg joins them; the cut points are in this file's
time windows. After a take that stops part-way, undo what it left in Linear by asking the agent:
"Undo every change made in any conversation since <time>."
