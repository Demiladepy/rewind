# Undo through an eve OpenAPI connection (GitHub), deployed, trial 2 (2026-12-08)

`SMOKE_URL=<deployment> node scripts/connection-run.ts openapi` against rewind-sprint-ops.vercel.app
(deployment of commit b1ba09f, which has the creation-conflict fix), model `openai/gpt-5-mini`.
Raw output.

Result: all checks passed: create (issue #16), rename and close, "undo that" (title and state back),
undo the creation (closed as not planned), each checked through the GitHub API. Unlike trial 1,
undoing the creation asked no conflict question: Rewind compared the fields the agent set at
creation, which nobody had changed.

The one question in the run is eve's own: "Approve Search tools for github-api__?", asked before the
model may search the connection's tools. The script answers Approve.
