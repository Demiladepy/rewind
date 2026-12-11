# Live smoke test, trial 1: 19 of 20, a bug in the test

```
SMOKE_URL=https://rewind-sprint-ops.vercel.app node scripts/smoke-live.ts evidence/runs/20261211T-smoke-live-trial1
```

Against the production deployment (commit 02ff567), real Linear team RWD, Claude Sonnet 5.5.
Check 17 ("the undo tool reports exactly one change undone") failed because the script looked for
the tool's name on `call.settled` events, which do not carry it; the name is on `call.requested`.
The undo itself worked: checks 15 and 16 read RWD-12 back from Linear and found the undo row in the
journal. The same blind spot made check 20 pass without seeing the email call. Fixed in the script;
[trial 2](../20261211T-smoke-live-trial2/README.md) is the rerun.
