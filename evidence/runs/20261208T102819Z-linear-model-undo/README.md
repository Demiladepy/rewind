# Stopped: the harness could not start the second server (2026-12-08)

`node scripts/evidence.ts --linear model-undo model-crash` with `anthropic/claude-sonnet-5.5`.
Without Rewind, trial 1 ran to the end (`plain-1-*.json`). The Rewind server for trial 1 then failed to start:
`listen EADDRINUSE 127.0.0.1:38870`, a port still held by the previous server's processes. The
harness waited for `npx` to exit but not for eve's workers. It now waits for the whole process
group (scripts/lib.ts). No model or Linear result from this attempt is used; it has no
claims.json, so `pnpm reverify` skips it.
