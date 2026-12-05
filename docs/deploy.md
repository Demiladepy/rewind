# Deploy the hosted demo (apps/sprint-ops)

What you get: `https://<project>.vercel.app/demo`, a chat with the sprint-ops agent (Claude via AI
Gateway) on your real Linear demo team, and the Rewind timeline for the same conversation beside it.
Approvals and questions are buttons. A login protects the page and the agent's API.

Steps 1 to 4 need your accounts, so you do them; each says what to send back. Nothing here goes in
the repo: every key and password lives in the Vercel project's environment variables.

---

## 1. AI Gateway: which model

With a card on file, the free tier works, but **no Claude model is on it** (checked 2026-12-04:
every `anthropic/*` id answers "Free tier users do not have access to this model"). Two options:

- **Buy AI Gateway credit** (Vercel dashboard → AI Gateway → top up). Then leave `SPRINT_OPS_MODEL`
  unset: the agent uses Claude Opus 5.5. Recommended for the hosted demo.
- **Stay on the free tier**: set `SPRINT_OPS_MODEL=openai/gpt-5-mini` and `SPRINT_OPS_MODEL_RPM=4`.
  The free tier allows 5 model requests a minute; with `SPRINT_OPS_MODEL_RPM` the agent spaces its
  calls and waits out a 429 instead of failing, so replies are slow (several seconds per step).

The model is chosen when the app is built, so set these before deploying (Vercel env vars apply to
builds).

The deployment (2026-12-05) runs on the free tier with gpt-5-mini. To switch it to Claude after
buying credit: delete `SPRINT_OPS_MODEL` and `SPRINT_OPS_MODEL_RPM` from the Vercel project
(Production and Preview) and redeploy (or push to `main`). The deployment reaches AI Gateway through
the project's OIDC token, so no key is needed, and the credit must be on the same Vercel team.

## 2. Database: Neon

Rewind's journal needs Postgres. On Vercel, eve's own workflow state uses Vercel Workflow, so this
database is only for Rewind.

The repo is linked to a Neon project: `neon.ts` at the root, and `.neon` (gitignored) holding the
org, project and branch (`production`). `neon deploy` applies `neon.ts` and pulls the branch's
variables into `.env.local` (gitignored): `DATABASE_URL` (pooled, `-pooler` host) and
`DATABASE_URL_UNPOOLED` (direct).

The apps read `REWIND_DATABASE_URL` and, if it is unset, `DATABASE_URL`, so the Neon variables are
enough. Use the pooled URL for the app. Rewind creates its tables on first use; its migration lock
is transaction-scoped (`pg_advisory_xact_lock`), so it works through the pooler.

Driver (`REWIND_DATABASE_DRIVER`):
- `pg` (default) for Vercel: node-postgres over TCP. When `VERCEL` is set, the pool is passed to
  `attachDatabasePool` from `@vercel/functions`, so Fluid compute closes idle connections before a
  function suspends.
- `neon-websocket` where outbound TCP to port 5432 is blocked: `@neondatabase/serverless`, the
  same Postgres protocol over a WebSocket on port 443.

On Vercel, give the project the database one of two ways:
1. **Neon integration** ("Integration already installed" means it is on your team; don't install
   it again). Vercel → **Storage** → open the Neon database, or **Create Database** → **Neon** →
   **Connect Project** → the sprint-ops project (create it first, step 3a). Vercel adds
   `DATABASE_URL` and related variables.
2. **By hand:** copy `DATABASE_URL` from `.env.local` (or `neon connection-string --pooled`) into
   the project's environment variables.

## 3. Vercel project for apps/sprint-ops

The build checks the database URL (`REWIND_DATABASE_URL` or `DATABASE_URL`), so the order matters: create and link the project, set the
variables, then deploy. From your machine, in a clone of the repo:

**3a.** Install and link (creates the project if needed):

```bash
pnpm install
```

```bash
cd apps/sprint-ops && npx eve link
```

If Vercel asks for the root directory, it is `apps/sprint-ops`. It is a pnpm workspace; the Rewind
package builds on install (`prepare`).

**3b.** Environment variables (Vercel → Project → Settings → Environment Variables, Production):

| Name | Value |
|---|---|
| `DATABASE_URL` (or `REWIND_DATABASE_URL`) | Neon pooled connection string (step 2); the integration sets `DATABASE_URL` |
| `LINEAR_API_KEY` | a **new** Linear key (rotate the one used in development) |
| `SPRINT_OPS_MODEL` / `SPRINT_OPS_MODEL_RPM` | only for the free tier (step 1) |
| `SPRINT_OPS_USER` / `SPRINT_OPS_PASSWORD` | the demo login; give these to the judges in the submission notes only |
| `REWIND_TIMELINE_CODE` | any random string of 4+ characters; the demo page sets it as a cookie after login |
| `RESEND_API_KEY` / `EMAIL_FROM` | step 5; without them email goes to Rewind's email simulator |

On Vercel the deployment authenticates to AI Gateway by itself; `AI_GATEWAY_API_KEY` is only needed
when running elsewhere.

**3c.** Deploy:

```bash
npx eve deploy
```

Deployed this way on 2026-12-05 as the Vercel project `rewind-sprint-ops`
(https://rewind-sprint-ops.vercel.app). The project's root directory is `apps/sprint-ops`, and the
repo root is what gets uploaded (the app needs the workspace's Rewind package); `.vercelignore` keeps
env files, `.neon`, build outputs and `evidence/` out of the upload. Without the CLI's login, set
`VERCEL_TOKEN` and run `vercel deploy --prod` from the repo root.

**3d.** Check it:

```bash
SMOKE_URL=https://rewind-sprint-ops.vercel.app SPRINT_OPS_USER=... SPRINT_OPS_PASSWORD=... LINEAR_API_KEY=... DATABASE_URL=... node scripts/smoke-deploy.ts RWD-2
```

It logs in, asks the agent to change one issue's priority, says "Undo that.", and checks Linear and
the journal (read from the database). Then open `/demo`, log in, and try the suggested prompts.
"New conversation" starts clean; to put the Linear team back, run
`LINEAR_API_KEY=... LINEAR_TEAM_KEY=RWD node scripts/seed-linear.ts`.

## 4. Slack (optional: the plan's video B)

`apps/sprint-ops/agent/channels/slack.ts` is already in the repo, using portable credentials
(`SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`). Until they are set, Slack requests are refused (401) and
the rest of the app is unaffected. To turn it on:

1. https://api.slack.com/apps → **Create New App** → **From a manifest** → pick your workspace →
   paste [`docs/slack-app-manifest.json`](slack-app-manifest.json) → **Create**. Slack may say the
   Request URL is not verified yet: expected, the app does not know the signing secret yet.
   If you already made an empty app, open it → **Features** → **App Manifest**, replace the JSON with
   the manifest, and **Save Changes** instead.
2. **Basic Information** → copy the **Signing Secret**.
3. **Install App** → **Install to Workspace** → **Allow** → copy the **Bot User OAuth Token**
   (`xoxb-…`).
4. Add both to the Vercel project (Production and Preview) as `SLACK_SIGNING_SECRET` and
   `SLACK_BOT_TOKEN`, then redeploy (or push).
5. **Event Subscriptions** → next to the Request URL, **Retry** until it shows Verified → **Save**.
6. In Slack, `/invite @rewind` in a channel and mention it: "@rewind what's in the RWD sprint?"
   Each thread is one session; Rewind's approvals (the email) appear as buttons.

**Test it without Slack:** `node scripts/slack-sim.ts` runs sprint-ops locally with its Slack channel
pointed at a stand-in Slack API, sends signed mentions and a button click as Slack would, and checks
the result: reply in the thread, the change, "undo that" in the thread, the email approval as
Approve/Deny buttons, and one email after Approve. It passed 6/6 on 2026-12-05 with gpt-5-mini (by
hand, outside a saved run). If it passes but the real bot never answers, Slack is not delivering
events: check **Event Subscriptions** is On with the Request URL Verified, and that the bot is in the
channel.

eve's other route, `npx eve add channel/slack` with Vercel Connect, keeps the tokens out of the
project but needs an interactive sign-in on your machine.

## 5. Resend (real email)

Checked 2026-12-04 with your key: Rewind's Resend adapter delivered to Resend's test inbox, and a
second send with the same idempotency key returned the same message id (no second email).

1. resend.com → API Keys → create one with sending access (done).
2. Without a verified domain, Resend sends only from `onboarding@resend.dev`, and only to the email
   address that owns the Resend account. So set `EMAIL_FROM` to `Rewind demo <onboarding@resend.dev>`.
3. When you demo the email, type your own address in the chat ("email me at …"). It goes to the
   agent at run time and is journalled in your database, never in the repo. The email is still
   irreversible: Rewind asks you to approve it, and undo reports that it cannot be unsent.

## 6. npm (optional)

```bash
cd packages/eve-rewind && npm publish --access public
```

Needs an npm account that owns the `@demilade` scope. If you skip it, the README already says to
install from the repo.

---

## After the challenge

Rotate the Linear, AI Gateway and Resend keys that were pasted into chat during development.
