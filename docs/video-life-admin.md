# Life-admin video: voiceover script

The video is 1:46, silent, 1440×900. It is two title cards around one unedited recording of the
production demo's **Life admin** tab, played at normal speed. The recording was made on
2026-12-11 against the simulated calendar, inbox and budget. Read at a calm pace. Text in brackets
is what is on screen.

---

**0:00 – 0:07** [Card: a personal assistant you can say "undo" to; Show me first · Apply · Undo]

> The same eve agent, now as a personal assistant: calendar, inbox, a budget sheet, files and
> notes. Every change goes through Rewind.

**0:07 – 0:14** [The Life admin tab and its three steps]

> The data here is simulated. The same adapters work with Google Calendar, Gmail, Sheets and Drive.

**0:14 – 0:33** ["What's on my calendar this week?"; the agent lists the week]

> First, a question. Reading changes nothing, so the journal on the right stays empty.

**0:33 – 0:57** ["Show me first: move my dentist to Thursday, archive the two newsletters, draft a reply to Ada…"]

> Now a real request, with "show me first". Rewind puts the conversation in preview: each change is
> planned and journalled, but nothing is touched yet.

**0:57 – 1:01** [One card lists the four changes, with Apply all and Discard plan]

> Every change on one card: the dentist from Tuesday to Thursday, two newsletters archived, a draft
> to Ada. I press Apply all.

**1:01 – 1:19** [The agent confirms the four changes; the journal shows them verified; the Undo bar appears]

> Rewind makes each change and reads it back. The journal shows all four, verified. The draft was
> saved, not sent. Nothing irreversible happened, and the page offers Undo.

**1:19 – 1:33** [Undo is pressed; the undo runs]

> One click.

**1:33 – 1:39** [The reply: dentist back on Tuesday, newsletters back in the inbox, draft deleted; four undo rows in the journal]

> Everything is back where it was: the dentist on Tuesday, the newsletters in the inbox, the draft
> gone.

**1:39 – 1:46** [Closing card]

> Rewind. Agents make changes. Rewind makes them undoable.

---

## If you re-record

```bash
node scripts/video/record-demo.cjs <out-dir> life
```

It needs the demo login (`SPRINT_OPS_USER`, `SPRINT_OPS_PASSWORD`), presses Apply all and Undo
itself, and saves time marks next to the recording. Cut the recording from 0:07 to its end mark and
put the two cards around it (`scripts/video/cards-life.cjs`).
