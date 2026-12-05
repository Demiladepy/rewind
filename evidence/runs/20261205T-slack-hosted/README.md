# Slack on the deployed agent (2026-12-05)

The Slack app (made from docs/slack-app-manifest.json, shown in the workspace as "rewind") was added
to a channel in a test workspace, and mentioned with "what can you undo?". The deployed agent at
rewind-sprint-ops.vercel.app received the event and replied in the thread (thread.png, a screenshot
taken by the workspace owner; the bot token has no history scope, so there is no API transcript).

This checks the real Slack path end to end: Slack event → signature check → eve session → reply in
thread. Approvals as Slack buttons were tested earlier against a stand-in Slack server
(scripts/slack-sim.ts), not yet in this workspace.
