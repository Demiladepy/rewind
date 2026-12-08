# Undo through an eve MCP connection (GitHub MCP server), local, trial 3 (2026-12-08)

`node scripts/connection-run.ts mcp`: sprint-ops built with `agent/connections/github-mcp.ts` (eve's MCP connection to GitHub's hosted MCP server at api.githubcopilot.com, issue tools only, one scratch repository), model `openai/gpt-5-mini`. Rewind has no GitHub code on this path: a recipe names `issue_read` as the read for `issue_write`. Raw output.

Result: same failure as trial 2, run with a debug line that prints the tool result the hook receives. It showed why: through eve the result is wrapped, `{"issue":{"id":…,"url":…},"method":"create"}`, while a direct call returns `{"id":…,"url":…}`; the recipe looked for `url` at the top only. Rewind now finds the field at any depth (and the local test server wraps its result the same way). Issue #12 was closed by hand afterwards.
