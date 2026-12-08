# Undo through an eve MCP connection (GitHub MCP server), local, trial 1 (2026-12-08)

`node scripts/connection-run.ts mcp`: sprint-ops built with `agent/connections/github-mcp.ts` (eve's MCP connection to GitHub's hosted MCP server at api.githubcopilot.com, issue tools only, one scratch repository), model `openai/gpt-5-mini`. Rewind has no GitHub code on this path: a recipe names `issue_read` as the read for `issue_write`. Raw output.

Result: failed at step 1. GitHub's MCP server refused the create ("missing owner header"): it wants the repository owner and name as `Mcp-Param-owner` / `Mcp-Param-repo` request headers as well as arguments, and the connection sent them only as arguments (eve's `providedArguments`). Rewind journalled the call before it ran and marked it `not_applied` after. Fixed by adding the two headers to the connection.
