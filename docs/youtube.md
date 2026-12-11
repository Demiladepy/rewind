# YouTube uploads

Two videos, both 1920×1080 at 30 fps, with your voiceover, an original ambient music bed (synthesized
for this project, so no licence or Content ID issues) and loudness at YouTube's target (about
-14 LUFS). They are built by `scripts/video/final/` from the production recordings.

The challenge form takes **one** YouTube link: use the **Sprint board** video. It shows real Linear
and the with/without comparison. Put the Life admin video in the README and in a reply under the X
post.

---

## Video 1: Sprint board (2:10), the one for the form

Uploaded: https://youtu.be/HBmQKfFmf0U

**Title**

```
Rewind: undo for AI agents (eve Builder Challenge)
```

**Description**

```
Agents make changes. Rewind makes them undoable.

Rewind is an eve extension. It journals every write an agent makes before the write happens, undoes it exactly on request, keeps a teammate's later edit instead of overwriting it, and after a crash tells the agent what actually landed, so a write is never repeated.

In this video: the deployed agent works on a real Linear team. It cancels the stale issues and comments on each, a review model holds a comment for a person's approval, every change is verified against Linear, and one click on Undo puts everything back.

Tested on real Linear, with and without Rewind: with plain write tools, undo restored 1 of 5 changes and a crash posted a comment twice. With Rewind: 5 of 5 restored exactly, and posted once. 310 claims in 18 saved runs can be re-checked with pnpm reverify.

Code: https://github.com/Demiladepy/rewind
Docs: https://rewind-sprint-ops.vercel.app/docs
Install: eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json, then eve add @rewind/rewind

Chapters
0:00 Rewind and the problem
0:18 Live demo on a real Linear team
0:33 Ask for a change
0:48 Review, approval, verification
1:05 Undo
1:17 Restored
1:29 With and without Rewind
1:41 Everywhere the agent works
1:52 Docs, registry and links

Built for the eve Builder Challenge. A community project: not made, endorsed or supported by Vercel or the eve team.
```

**Tags:** `eve, AI agents, agent safety, undo, Linear, Vercel, AI Gateway, Claude, eve Builder Challenge, TypeScript`

**Thumbnail:** a frame from 0:01 (the title card) or 1:06 (the Undo button), or upload
`docs/thumbnail.png`.

---

## Video 2: Life admin (1:41)

Uploaded: https://youtu.be/gY6rA8Y9gTU

**Title**

```
Rewind: a personal assistant you can say "undo" to (eve)
```

**Description**

```
The same eve agent as a personal assistant: calendar, inbox, a budget sheet, files and notes. Ask it to show you first, apply the whole plan in one click, and undo all of it later.

In this video: a calendar question (reading changes nothing), then "show me first: move my dentist to Thursday, archive the two newsletters, draft a reply to Ada". Rewind plans and journals every change without touching anything, shows one card with Apply all, makes and verifies each change, and puts all of them back with one click on Undo.

The life-admin data in this demo is simulated. The same record adapters work with Google Calendar, Gmail, Sheets and Drive, and Notion.

Code: https://github.com/Demiladepy/rewind
Docs: https://rewind-sprint-ops.vercel.app/docs

Chapters
0:00 A personal assistant you can say undo to
0:18 A question, then "show me first"
0:40 The plan, on one card
0:53 Applied and verified
1:15 Undo, and everything restored

Built for the eve Builder Challenge. A community project: not made, endorsed or supported by Vercel or the eve team.
```

**Tags:** `eve, AI agents, personal assistant, undo, calendar, Gmail, Google Calendar, eve Builder Challenge`

---

## Upload settings

- Visibility: **Public** or **Unlisted**. Reviewers can't watch a Private video.
- Audience: "No, it's not made for kids".
- Category: Science & Technology.
- Leave "Altered or synthetic content" off: the footage is a real screen recording. The music is
  synthesized but is not a realistic person, place or event.
