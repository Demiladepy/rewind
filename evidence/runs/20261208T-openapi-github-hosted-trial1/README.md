# Undo through an eve OpenAPI connection (GitHub), deployed, trial 1 (2026-12-08)

`SMOKE_URL=<deployment> node scripts/openapi-run.ts` (since renamed `scripts/connection-run.ts openapi`) against rewind-sprint-ops.vercel.app (its own
GitHub token, limited to the scratch repository), model `openai/gpt-5-mini`. Raw output.

Result: all checks passed: create (issue #9), rename and close, "undo that" (title and state
back), undo the creation (closed as not planned), each checked through the GitHub API.

One thing the checks do not show: when undoing the creation, Rewind stopped with a conflict
("changed by someone after the agent's edit") and the script answered "overwrite". Nobody else had
touched the issue: Rewind compared the issue's `updated_at`, which the agent's own rename and its
undo had moved. Fixed after this run: for things created through a connection, Rewind now
compares the fields the agent set at creation (here title and body), so a person's edit still
stops the undo and Rewind's own round trips do not (tests in test/connections.test.ts and
test/mcp-connections.test.ts).
