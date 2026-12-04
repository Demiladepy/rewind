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

## 2. Database: Neon

Rewind's journal needs Postgres. On Vercel, eve's own workflow state uses Vercel Workflow, so this
database is only for Rewind.

"Integration already installed" means the Neon integration is already on your Vercel team, so
don't install it again; create a database from it:

1. Vercel dashboard → **Storage** (top tabs of your team). If a Neon database is listed, open it;
   otherwise **Create Database** → **Neon** → pick a region → **Continue**.
2. On the database page, **Connect Project** → choose the sprint-ops project (create the project
   first, step 3a). Vercel adds `DATABASE_URL` and related variables to it.
3. Add `REWIND_DATABASE_URL` with the same value as `DATABASE_URL`. Rewind creates its tables on
   first use.

If the dashboard keeps refusing: create a free project at neon.tech, copy its connection string
(Dashboard → Connect), and paste it as `REWIND_DATABASE_URL` yourself. Rewind only needs the URL.

## 3. Vercel project for apps/sprint-ops

The build checks `REWIND_DATABASE_URL`, so the order matters: create and link the project, set the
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
| `REWIND_DATABASE_URL` | Neon connection string (step 2) |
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

I have built and run this app locally (including `/demo`) but not deployed it to Vercel, so if the
build fails there, paste me the log. Then open `/demo`, log in, and try the suggested prompts.
"New conversation" starts clean; to put the Linear team back, run
`LINEAR_API_KEY=... LINEAR_TEAM_KEY=RWD node scripts/seed-linear.ts`.

## 4. Slack (optional: the plan's video B)

eve's Slack channel is set up by its own guided command, which signs in to Vercel and creates the
Slack app through Vercel Connect (eve docs: channels/slack). From `apps/sprint-ops`:

```bash
npx eve add channel/slack
```

Pick the Vercel Connect option, install the app in your workspace when asked, then:

```bash
npx eve deploy
```

It writes `agent/channels/slack.ts`; commit that file (it holds no secret). In Slack, invite the bot
to a channel and mention it. Each thread is one session; approvals (the email) appear as buttons.
The `/demo` page is enough for judging; Slack is for the video.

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
