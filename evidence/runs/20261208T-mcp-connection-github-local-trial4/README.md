# Undo through an eve MCP connection (GitHub MCP server), local, trial 4 (2026-12-08)

`node scripts/connection-run.ts mcp`: sprint-ops built with `agent/connections/github-mcp.ts` (eve's MCP connection to GitHub's hosted MCP server at api.githubcopilot.com, issue tools only, one scratch repository), model `openai/gpt-5-mini`. Rewind has no GitHub code on this path: a recipe names `issue_read` as the read for `issue_write`. Raw output.

Result: all checks passed: create (#13), rename and close, "undo that" (title and state back), undo the creation (closed as not planned), each checked through the GitHub API. Undoing the creation did not ask about a conflict (the fix for the false conflict in the OpenAPI hosted trial 1).

Note: requests to api.github.com from this environment go through a proxy with its own credentials (the script's checks); requests to the MCP server use the token.
