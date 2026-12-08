# Working on Rewind

- Node >= 24 and pnpm. `pnpm install`, `pnpm build`, `pnpm test`.
- Read the installed eve docs (`apps/sprint-ops/node_modules/eve/docs`) before using any eve API. Do not guess names. Verified names live in `docs/verified-apis.md`.
- Every external write goes through lib/journal: insert intent BEFORE the API call.
- Never restore a field without the conflict check in lib/snapshot.ts.
- Unknown tools must fail closed in the policy. Add a test when you add a tool.
- The agent-level policy returns `undefined`, `"user-approval"`, or a denial with a reason (a person's never-touch preference), never `"approved"` (it cannot lift a tool's gate).
- Workflow bodies have no `process.env` or Node APIs: do I/O and read `extension.config` inside `"use step"` helpers.
- Do not write numbers into README, docs, or posts unless they come from evidence/runs.
- Keep secrets out of the sandbox; Linear and Resend keys stay in the app runtime.
- Run `pnpm test && pnpm eval` before committing. Do not edit evals/ to make a run pass.
