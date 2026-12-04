/**
 * Resend adapter. Email is irreversible: once accepted, it cannot be recalled. Rewind sends the
 * journal row's key as Resend's `Idempotency-Key`, so a retried send of the same journalled email
 * does not deliver twice while Resend remembers the key. There is no lookup by key, so after a
 * crash Rewind reports such a send as "unknown" instead of guessing.
 */
import type { EmailMessage, EmailPort } from "./types.ts";

export function resendEmail(apiKey: string, from: string): EmailPort {
  return {
    kind: "resend",
    async send(m: EmailMessage, idempotencyKey: string) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify({ from, to: m.to, subject: m.subject, text: m.text }),
      });
      if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as { id?: string };
      if (!body.id) throw new Error("Resend accepted the email but returned no id");
      return { messageId: body.id };
    },
  };
}
