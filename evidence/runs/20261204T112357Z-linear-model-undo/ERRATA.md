# Note (added after the run; the run's own files are unchanged)

In trials rewind-1 and rewind-3 the model made no change, so there was nothing to undo. Both sides
had the same search tool, which could not filter by label; in those two trials the model looked for
"stale" in a way that returned no issues and stopped (transcript.json, `rewind-1-agent`,
`rewind-3-agent`). The tool inputs were not recorded in this run. Only trial 2 is a like-for-like
pair: with Rewind, 11 writes and an exact undo; without, 12 writes and two comments left behind.

Later runs record each call's input, and both search tools gained a `label` filter.
