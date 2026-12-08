# Trace trial 2: journal spans nest, the undo check failed as written

Same run as trial 1, after the fix to `trace.ts`.

**Passed (5 of 6):** Rewind's spans are exported, every one has an eve span as its parent, and
`rewind.journal intent` / `rewind.journal verified` sit under the tool's own
`execute_tool rewind__linear_set_status` / `execute_tool rewind__linear_comment` span. No span
carries a before/after value or summary.

**Failed:** "each undo is a span under the undo tool's span". The two `rewind.undo rewound` spans
were exported, with their journal spans under them, but their parent is `step.execute`, inside
`workflow.execute workflowToolRunWorkflow`, in a trace of its own, not under the turn's
`execute_tool rewind__undo` span. `rewind__undo` is a workflow tool: eve runs it as a workflow,
with its own trace. The undo spans carry `gen_ai.tool.call.id`, the same id as the turn's
`execute_tool rewind__undo` span, so the two can be joined.

The check was rewritten for trial 3 to describe where eve actually puts them: under the undo
tool's own span, or under its workflow step with the matching tool call id. This trial is kept
with its original check and its failure.

Note: this trial reset the simulator in the `rewind_dev` database while a real-model evidence run
was using it (see `../20261208T102952Z-linear-model-crash/README.md`). From trial 3 on, the script
refuses to run without a database of its own.
