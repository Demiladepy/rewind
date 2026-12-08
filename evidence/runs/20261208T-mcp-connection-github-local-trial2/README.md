# Undo through an eve MCP connection (GitHub MCP server), local, trial 2 (2026-12-08)

`node scripts/connection-run.ts mcp`: sprint-ops built with `agent/connections/github-mcp.ts` (eve's MCP connection to GitHub's hosted MCP server at api.githubcopilot.com, issue tools only, one scratch repository), model `openai/gpt-5-mini`. Rewind has no GitHub code on this path: a recipe names `issue_read` as the read for `issue_write`. Raw output.

Result: steps 1–3 passed (create #11, rename and close, undo restored title and state). Undoing the creation failed: the create stayed an `intent` in the journal, so undo reported it could not tell whether it landed. The hook had not found the new issue number in the tool result. Issue #11 was closed by hand afterwards.
