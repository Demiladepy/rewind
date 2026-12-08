# Agent as an MCP server, local, trial 3 (2026-12-08)

Same script and model as trial 2, with the test-script fix. Raw output.

Result: all checks passed. An MCP client (the script, speaking Streamable HTTP as Claude Code or
Cursor would) started the agent with `agent_start`, polled `agent_get`, read Rewind's journal with a
direct `rewind__history` call, then undid the change from a second invocation (a new eve session).
