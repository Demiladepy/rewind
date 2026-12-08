# Agent as an MCP server, deployed, trial 1 (2026-12-08)

`SMOKE_URL=<deployment> node scripts/mcp-run.ts` against rewind-sprint-ops.vercel.app, with the demo
login sent as Basic auth. Model `openai/gpt-5-mini` (AI Gateway free tier). Raw output.

Result: all checks passed. On the deployed agent, an MCP client moved the dentist appointment
through `agent_start`, read the change with a direct `rewind__history` call, and undid it from a
second, separate invocation. The hosted run checks through the journal and the agent's own reply
(it has no access to the hosted database), so "the record is back" is shown by the journal marking
the move `rewound` rather than by reading the record directly.
