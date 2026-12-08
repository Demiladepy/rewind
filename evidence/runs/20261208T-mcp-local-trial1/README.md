# Agent as an MCP server, local, trial 1 (2026-12-08)

`node scripts/mcp-run.ts` against the built sprint-ops (`eve start`) on the Postgres stand-in. Raw output.

Result: failed for a setup reason. The server was started without `SPRINT_OPS_MODEL`, so it used the
default model, which this AI Gateway account (free tier) cannot call. The MCP parts that need no
model passed: the endpoint refused a request without the login (401), listed eve's `agent_*` tools
and Rewind's published tools, and answered a direct `rewind__history` call.
