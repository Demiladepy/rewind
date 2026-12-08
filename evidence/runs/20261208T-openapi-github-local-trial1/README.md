# Undo through an eve OpenAPI connection (GitHub), local, trial 1 (2026-12-08)

`node scripts/openapi-run.ts`: sprint-ops built with `agent/connections/github-api.ts` (eve's
OpenAPI connection from GitHub's published description, four issue operations, one scratch
repository), model `openai/gpt-5-mini`, real GitHub API. Raw output.

Result: stopped after step 1, because of the test script. The agent created issue #7 through
`github-api__issues_create` and Rewind journalled it as verified, but the script's check listed
the repository's issues once, immediately, and GitHub's list did not include the new issue yet.
The script now retries for up to 30 seconds. Issue #7 was left open by this run and closed by hand
afterwards.
