# Undo through an eve MCP connection (GitHub's MCP server), deployed, trial 2 (2026-12-08)

`SMOKE_URL=<deployment> node scripts/connection-run.ts mcp` against rewind-sprint-ops.vercel.app
(deployment of commit b1ba09f; its own GitHub token, limited to the scratch repository), model
`openai/gpt-5-mini`. Raw output.

Result: all checks passed: create through `github-mcp__issue_write` (issue #15), rename and close,
"undo that" (title and state back), undo the creation (closed as not planned), each checked through
the GitHub API. No conflict question this time: the undo of the creation compared the fields the
agent set, not `updated_at` (the fix described in 20261208T-openapi-github-hosted-trial1).

The one question in the run is eve's own: "Approve Search tools for github-mcp__?", asked before the
model may search the connection's tools. The script answers Approve; a person would see it once per
conversation.

Trial 1, a few minutes earlier on the same deployment, also passed all checks (issue #14), but its
output was only printed to the terminal, not saved, so there is no transcript for it here.
