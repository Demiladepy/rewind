# GitHub channel: "@rewind-agent undo" in an issue comment (11 of 11)

```
SPRINT_OPS_MODEL=anthropic/claude-sonnet-5.5 REWIND_DATABASE_URL=.../rewind_window node scripts/github-channel-sim.ts evidence/runs/20261208T-github-channel-trial1
```

`apps/sprint-ops` under `eve dev` with its GitHub channel (`agent/channels/github.ts`,
`githubChannel` from `eve/channels/github`). The channel's REST calls go to a stand-in that records
every comment and reaction; the webhooks are GitHub `issue_comment` deliveries signed with the
webhook secret. The repository `demo-org/sprint-board` is made up; Rewind's Linear data is the
simulator. Claude Sonnet 5.5 through AI Gateway.

1. A comment with a wrong signature: refused (401).
2. "Looks good to me, merging after lunch." (no mention): no turn, no reply.
3. "@rewind-agent set ENG-3 to priority Low in Linear and leave a one-line comment on it…": the
   agent reacts 👀 and replies on the issue: "Both changes to ENG-3 … are made and verified …
   Comment `@rewind-agent undo` in this thread to reverse both." The simulator shows ENG-3 at Low
   with one comment.
4. "@rewind-agent undo": "I undid both changes to ENG-3 … back to Medium … the comment is
   deleted." The simulator shows ENG-3 at Medium with no comment.

`run.json` has every REST call the channel made, the journal and the checks. Not tested: a real
GitHub App (it needs creating in GitHub's settings), and the repository checkout, which eve does
only in Vercel's sandbox. A first attempt stopped before anything ran (the local Postgres was
down); its empty folder was removed.
