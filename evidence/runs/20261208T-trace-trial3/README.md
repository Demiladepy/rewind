# Trace trial 3: Rewind's spans inside eve's traces (6 of 6)

```
REWIND_DATABASE_URL=postgres://rewind@127.0.0.1:54329/rewind_trace node scripts/trace-run.ts evidence/runs/20261208T-trace-trial3
```

The scripted harness agent (eve 1.7.0, `eve start`, simulator) sets ENG-1 to Canceled and comments
on it, then undoes the last turn. An extra OpenTelemetry destination
(`apps/harness/agent/instrumentation/capture.ts`) writes every span eve exports to `spans.jsonl`;
`rewind-spans.json` lists Rewind's spans with their parents and the checks.

```
rewind.journal intent        ← execute_tool rewind__linear_comment
rewind.journal verified      ← execute_tool rewind__linear_comment
rewind.journal intent        ← execute_tool rewind__linear_set_status
rewind.journal verified      ← execute_tool rewind__linear_set_status
rewind.undo rewound          ← step.execute            (the rewind__undo workflow)
  rewind.journal intent / verified / rewound  ← rewind.undo rewound
```

All 6 checks pass. The undo spans live in the `rewind__undo` workflow's own trace (eve runs
workflow tools that way) and carry the tool call id of the turn's `execute_tool rewind__undo` span.

What this shows: Rewind's spans reach whatever OpenTelemetry destinations an eve agent has. On
Vercel, Agent Runs is eve's default destination, so the same spans should appear there; this trial
was run locally and did not check the Agent Runs UI.
