# Submission post

The challenge page asks for three things: follow and tag @eve on X, mention the Builder Challenge in
a public post, and fill in the form (repository URL, a description of at most 100 characters, and an
optional YouTube video). Entries with a video are reviewed first.

## The form

**Code Repository URL**

```
https://github.com/Demiladepy/rewind
```

**Description** (93 of 100 characters)

```
Rewind: an eve extension that makes every change an agent makes undoable, even after a crash.
```

**YouTube Video:** the 1:55 Sprint board video with your voiceover (`docs/video-voiceover.md`); the 1:46 Life admin video (`docs/video-life-admin.md`) can go in a reply or the README. Upload it as
Unlisted or Public. A Private video can't be watched by the reviewers.

The form builds this post from those fields:

```
Rewind: an eve extension that makes every change an agent makes undoable, even after a crash.

Builder Challenge with @eve.

https://github.com/Demiladepy/rewind
```

## A thread to follow it (optional)

Post these as replies to the form's post, so the entry stays one link. Every number here comes from
a saved run in the repository.

**1/**
An agent cancels the wrong issues, comments on each, and emails the team. Then someone says
"undo that". Most agents can't: nothing recorded what was there before.

Rewind journals every write before it happens, then undoes it exactly. Built on @eve.

**2/**
How it works: read the before-state, write an intent row to Postgres, make the call, read it back.

Undo walks that journal newest first. If a teammate changed the issue after the agent, it stops
and asks. It never overwrites them.

**3/**
Crashes: eve's docs say an interrupted call "may have taken effect" and the model may call it
again.

We killed the server right after Linear accepted a comment. Without Rewind: posted twice. With
Rewind: once. Checked on real Linear.

**4/**
Same 5-change turn, then "undo":
plain write tools: 1 of 5 restored
Rewind: 5 of 5, and the workspace hash matches the one from before the turn

310 claims in 18 runs, re-checked from saved files by `pnpm reverify`.

**5/**
It goes where the agent goes: Slack threads, Linear agent sessions, GitHub comments, MCP,
subagents, remote agents, rules you set once ("never touch ENG-1"), and a notice after every undo.

Docs: https://rewind-sprint-ops.vercel.app/docs

## Before posting

- Follow @eve on X. The challenge requires it.
- Post from your own account. The form's "Open Draft" button opens X with the post above.
- Rewind is a community project. Don't say it's made or endorsed by Vercel or the eve team.
- Give reviewers the demo login (`SPRINT_OPS_USER` and `SPRINT_OPS_PASSWORD`) privately if they ask
  for it. Never post it.
