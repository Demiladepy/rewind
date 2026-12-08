/**
 * After an undo, tell people once: a Slack message and/or an email, sent from a durable outbox
 * (eve's "durable cross-channel notifications" pattern) with Rewind's own rule for ambiguity.
 *
 *   enqueue    one row per destination, keyed `undo:<call id>:<destination>`; a second enqueue of
 *              the same key does nothing (event handlers and steps can run twice)
 *   claim      lease pending rows, so overlapping schedule runs never send the same row together
 *   deliver    email: the outbox key is Resend's idempotency key, so a resend returns the first
 *              message. Slack: each message carries the key in its metadata; before any retry
 *              the channel's recent history is searched for it, and a message already there
 *              completes the row instead of posting again.
 *   complete / release   sent with the provider's id, or back to pending with the error and a time
 *
 * Nothing here runs the model.
 */
import type { Db, EmailPort } from "./types.ts";

export interface NotifyConfig {
  slack?: { channelId: string; botToken: string; apiBaseUrl?: string };
  email?: { to: string[] };
}

export const SCHEMA_OUTBOX = `
create table if not exists rewind_outbox (
  key          text primary key,
  provider     text not null check (provider in ('slack', 'email')),
  target       text not null,
  subject      text,
  message      text not null,
  status       text not null default 'pending' check (status in ('pending', 'sending', 'sent')),
  attempts     int not null default 0,
  lease_until  timestamptz,
  retry_at     timestamptz,
  provider_id  text,
  error        text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
`;

export interface OutboxRow {
  key: string;
  provider: "slack" | "email";
  target: string;
  subject: string | null;
  message: string;
  status: "pending" | "sending" | "sent";
  attempts: number;
  providerId: string | null;
  error: string | null;
  createdAt: string;
}

const created = new WeakSet<object>();
async function ensure(db: Db) {
  if (created.has(db)) return;
  await db.query(SCHEMA_OUTBOX);
  created.add(db);
}

function toRow(r: Record<string, unknown>): OutboxRow {
  return {
    key: String(r.key),
    provider: r.provider as OutboxRow["provider"],
    target: String(r.target),
    subject: (r.subject as string) ?? null,
    message: String(r.message),
    status: r.status as OutboxRow["status"],
    attempts: Number(r.attempts),
    providerId: (r.provider_id as string) ?? null,
    error: (r.error as string) ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

export interface UndoResultLine {
  target: string;
  result: string;
  change: string;
}

/** The notice for one undo call: what was put back, what was not. */
export function undoNotice(results: UndoResultLine[], o: { actor?: string | null; timelineUrl?: string } = {}): { subject: string; text: string } | null {
  const rewound = results.filter((r) => r.result === "rewound");
  if (rewound.length === 0) return null;
  const other = results.filter((r) => r.result !== "rewound");
  const subject = `Rewind undid ${rewound.length} change${rewound.length === 1 ? "" : "s"} by the agent`;
  const lines = [
    `${subject}${o.actor ? `, asked by ${o.actor}` : ""}:`,
    ...rewound.map((r) => `• ${r.change}`),
    ...(other.length ? ["", `Not undone (${other.length}):`, ...other.map((r) => `• ${r.change} (${r.result})`)] : []),
    ...(o.timelineUrl ? ["", `Timeline: ${o.timelineUrl}`] : []),
  ];
  return { subject, text: lines.join("\n") };
}

/** One row per configured destination. Returns the keys inserted now (none if already queued). */
export async function enqueue(db: Db, cfg: NotifyConfig, key: string, notice: { subject: string; text: string }): Promise<string[]> {
  await ensure(db);
  const rows: [string, string, string][] = [];
  if (cfg.slack) rows.push([`${key}:slack`, "slack", cfg.slack.channelId]);
  if (cfg.email?.to.length) rows.push([`${key}:email`, "email", cfg.email.to.join(",")]);
  const inserted: string[] = [];
  for (const [k, provider, target] of rows) {
    const r = await db.query(
      `insert into rewind_outbox (key, provider, target, subject, message) values ($1,$2,$3,$4,$5) on conflict (key) do nothing`,
      [k, provider, target, notice.subject, notice.text],
    );
    if (r.rowCount) inserted.push(k);
  }
  return inserted;
}

/** Lease up to `limit` rows that are due: pending and past retry_at, or sending with an expired lease. */
export async function claim(db: Db, o: { limit?: number; leaseMs?: number } = {}): Promise<OutboxRow[]> {
  await ensure(db);
  const r = await db.query<Record<string, unknown>>(
    `update rewind_outbox set status = 'sending', attempts = attempts + 1, lease_until = now() + $2::interval
      where key in (
        select key from rewind_outbox
         where (status = 'pending' and (retry_at is null or retry_at <= now()))
            or (status = 'sending' and lease_until < now())
         order by created_at limit $1
         for update skip locked)
      returning *`,
    [o.limit ?? 25, `${o.leaseMs ?? 300_000} milliseconds`],
  );
  return r.rows.map(toRow);
}

export async function complete(db: Db, key: string, providerId: string): Promise<void> {
  await db.query(`update rewind_outbox set status = 'sent', provider_id = $2, sent_at = now(), lease_until = null, error = null where key = $1`, [key, providerId]);
}

export async function release(db: Db, key: string, error: string, retryAt: Date): Promise<void> {
  await db.query(`update rewind_outbox set status = 'pending', error = $2, retry_at = $3, lease_until = null where key = $1 and status <> 'sent'`, [key, error.slice(0, 500), retryAt.toISOString()]);
}

export async function listOutbox(db: Db): Promise<OutboxRow[]> {
  await ensure(db);
  return (await db.query<Record<string, unknown>>(`select * from rewind_outbox order by created_at`)).rows.map(toRow);
}

// ── Transports ───────────────────────────────────────────────────────────────────────────────────

export interface SlackPort {
  post(channel: string, text: string, key: string): Promise<{ ts: string }>;
  /** A message in the channel since `since` that carries this key, if any. */
  find(channel: string, key: string, since: Date): Promise<{ ts: string } | null>;
}

export const MARKER = "rewind_undo_notice";

export function slackPort(cfg: NonNullable<NotifyConfig["slack"]>, fetchImpl: typeof fetch = fetch): SlackPort {
  const base = (cfg.apiBaseUrl ?? "https://slack.com/api/").replace(/\/?$/, "/");
  async function call(method: string, body: Record<string, unknown>) {
    const res = await fetchImpl(`${base}${method}`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${cfg.botToken}` },
      body: JSON.stringify(body),
    });
    const j = (await res.json()) as Record<string, any>;
    if (!j.ok) throw Object.assign(new Error(`slack ${method}: ${j.error ?? res.status}`), { definite: true });
    return j;
  }
  return {
    async post(channel, text, key) {
      const j = await call("chat.postMessage", { channel, text, metadata: { event_type: MARKER, event_payload: { key } } });
      return { ts: String(j.ts) };
    },
    async find(channel, key, since) {
      const j = await call("conversations.history", { channel, oldest: String(Math.floor(since.getTime() / 1000) - 60), include_all_metadata: true, limit: 200 });
      const m = (j.messages ?? []).find((x: any) => x?.metadata?.event_type === MARKER && x?.metadata?.event_payload?.key === key);
      return m ? { ts: String(m.ts) } : null;
    },
  };
}

/**
 * Send the due rows. A Slack row on a second or later attempt first looks for its own message: the
 * earlier attempt may have reached Slack before its answer was lost. A definite refusal (Slack
 * answered `ok: false`) and an ambiguous failure both go back to pending; only the lookup decides
 * whether a later attempt posts.
 */
export async function dispatch(
  db: Db,
  t: { slack?: SlackPort | null; email?: EmailPort | null },
  o: { limit?: number; leaseMs?: number; retryMs?: number } = {},
): Promise<{ sent: number; found: number; released: number }> {
  const out = { sent: 0, found: 0, released: 0 };
  for (const row of await claim(db, o)) {
    try {
      if (row.provider === "slack") {
        if (!t.slack) throw new Error("slack is not configured");
        const earlier = row.attempts > 1 ? await t.slack.find(row.target, row.key, new Date(row.createdAt)) : null;
        if (earlier) {
          await complete(db, row.key, earlier.ts);
          out.found++;
          continue;
        }
        const { ts } = await t.slack.post(row.target, row.message, row.key);
        await complete(db, row.key, ts);
      } else {
        if (!t.email) throw new Error("email is not configured");
        const earlier = row.attempts > 1 && t.email.lookup ? await t.email.lookup(row.key) : null;
        if (earlier) {
          await complete(db, row.key, earlier.messageId);
          out.found++;
          continue;
        }
        const { messageId } = await t.email.send({ to: row.target.split(","), subject: row.subject ?? "Rewind", text: row.message }, row.key);
        await complete(db, row.key, messageId);
      }
      out.sent++;
    } catch (err) {
      await release(db, row.key, String((err as Error)?.message ?? err), new Date(Date.now() + (o.retryMs ?? 60_000)));
      out.released++;
    }
  }
  return out;
}
