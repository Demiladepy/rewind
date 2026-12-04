---
description: Undo, roll back, or review changes the agent made. Use when the person mentions undo, revert, rollback, mistake, "what did you change", or history.
---

# Undoing changes with Rewind

## Pick the scope

| The person says | Call |
|---|---|
| "Undo that", "revert", "roll that back" | `undo` with `scope: "last_turn"` |
| "Undo the reassignments, keep the status changes" | `undo` with `scope: "last_turn"`, `tools: ["linear_set_assignee"]` |
| "Undo ENG-12" or a specific change | `history` first, then `undo` with `scope: "entries"` and those `entryIds` |
| "Rewind everything since Tuesday 3pm" | Convert to an ISO time using `now` from `history`, then `undo` with `scope: "since"`. Ask whether they mean only this conversation or all of them (`allSessions`). |
| "What did you change today?" | `history` with `since` set to the start of today |

`undo` walks newest first, so a field changed twice returns to its original value.

## Report honestly

After `undo`, report from its result, not from memory:

- `rewound`: restored.
- `already`: it was already back; nothing was written.
- `skipped` or `conflict`: someone changed it after you; their edit was kept, as they chose.
- `not_undoable`: an irreversible action. Say exactly what was sent and that it cannot be recalled.
- `nothing`: the write never landed.
- `failed`: say what failed and suggest checking the issue.

Rewind restores state, not attention: watchers were notified of the original change and will be notified of the undo. Say this if the person asks whether anyone saw it.

## Explaining what changed

When the person asks what the agent did ("what did you change?", "is anything still wrong?"), and the
mount offers `explainer`, call it with the entry ids from your tool results or from `history` (or an
ISO time to start from). It re-checks each change against the live workspace and says which were
edited by someone since. Pass its summary on; do not add changes it did not report.

## Never

- Never re-run a write tool by hand to "undo" something. Use `undo`, so the conflict check runs.
- Never claim email can be unsent.
