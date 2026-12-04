# Deploy the hosted demo (apps/sprint-ops)

What you get: `https://<project>.vercel.app/demo`, a chat with the sprint-ops agent (Claude via AI
Gateway) on your real Linear demo team, and the Rewind timeline for the same conversation beside it.
Approvals and questions are buttons. A login protects the page and the agent's API.

Steps 1 to 4 need your accounts, so you do them; each says what to send back. Nothing here goes in
the repo: every key and password lives in the Vercel project's environment variables.

---

## 1. AI Gateway: add a card (this blocks the real-model runs today)

The key works, but every model call is refused with `customer_verification_required`: "To use free
AI Gateway credit, add a credit card in the Vercel dashboard". Open the Vercel dashboard → AI
Gateway → add a card. The free credit is still what gets used; the card is a verification step.

Then tell me, and I'll run the real-model evidence (`model-undo`, `model-crash`: Claude with and
without Rewind on your RWD team, 3 trials each side).

## 2. Database: Neon through the Vercel Marketplace

Rewind's journal needs Postgres. On Vercel, eve's own workflow state uses Vercel Workflow, so this
database is only for Rewind.

1. Vercel dashboard → your team → **Storage** → **Create Database** → **Neon** (free plan).
2. Connect it to the sprint-ops project once that exists (step 3). Vercel adds `DATABASE_URL` and
   similar variables.
3. Add `REWIND_DATABASE_URL` with the same value as `DATABASE_URL` (the pooled one is fine).
   Rewind creates its tables on first use.

## 3. Vercel project for apps/sprint-ops

From your machine, in a clone of the repo:

```bash
pnpm install
```

```bash
cd apps/sprint-ops && npx eve deploy
```

`eve deploy` links or creates a Vercel project, deploys to production and pulls its environment
(eve docs: guides/deployment/vercel). If Vercel asks for the root directory, it is `apps/sprint-ops`.
It is a pnpm workspace, and the Rewind package builds on install (`prepare`). I have built this app
locally but not deployed it to Vercel, so tell me if the build fails there and paste the log.

Environment variables (Vercel → Project → Settings → Environment Variables, Production):

| Name | Value |
|---|---|
| `REWIND_DATABASE_URL` | Neon connection string (step 2) |
| `LINEAR_API_KEY` | a **new** Linear key (rotate the one used in development) |
| `AI_GATEWAY_API_KEY` | not needed on Vercel (the deployment authenticates to AI Gateway itself); set it only if model calls fail |
| `SPRINT_OPS_USER` / `SPRINT_OPS_PASSWORD` | the demo login; give these to the judges in the submission notes only |
| `REWIND_TIMELINE_CODE` | any random string of 4+ characters; the demo page sets it as a cookie after login |
| `RESEND_API_KEY` / `EMAIL_FROM` | step 5; without them email goes to Rewind's email simulator |

Redeploy after setting them (`npx eve deploy` again). Then open `/demo`, log in, and try the
suggested prompts. If a judge's session goes wrong, "New conversation" starts clean; to put the
Linear team back, run `LINEAR_API_KEY=... LINEAR_TEAM_KEY=RWD node scripts/seed-linear.ts`.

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

1. resend.com → API Keys → create one with sending access.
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

Rotate the Linear key and the AI Gateway key that were pasted into chat during development.
