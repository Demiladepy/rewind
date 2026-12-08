/**
 * The Rewind timeline: every change the agent made, whether it can be undone, and what happened
 * to it. Served by the extension itself at /eve/v1/rewind (HTML) and /eve/v1/rewind/entries (JSON).
 *
 * Access: with `timeline.accessCode` set, a visitor opens /eve/v1/rewind?code=<code> once and gets
 * a cookie. Without a code, the timeline answers only outside production.
 */
import { timingSafeEqual } from "node:crypto";
import { defineChannel, GET } from "eve/channels";
import { entryView } from "../lib/describe.ts";
import { list, listCalls } from "../lib/journal.ts";
import { listReviews } from "../lib/review.ts";
import { config, deps } from "../lib/runtime.ts";
import { TIMELINE_HTML } from "../lib/timeline-page.ts";

const COOKIE = "rewind_timeline";

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function access(request: Request): { ok: true; setCookie?: string } | { ok: false; response: Response } {
  const code = config().timeline?.accessCode;
  if (!code) {
    const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
    return production
      ? { ok: false, response: new Response("Set timeline.accessCode on the Rewind mount to open the timeline in production.", { status: 403 }) }
      : { ok: true };
  }
  const url = new URL(request.url);
  const given = url.searchParams.get("code");
  if (given && same(given, code)) {
    const secure = url.protocol === "https:" ? " Secure;" : "";
    return { ok: true, setCookie: `${COOKIE}=${encodeURIComponent(code)}; Path=/eve/v1/rewind; HttpOnly;${secure} SameSite=Lax; Max-Age=604800` };
  }
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`));
  if (cookie && same(decodeURIComponent(cookie.slice(COOKIE.length + 1)), code)) return { ok: true };
  return { ok: false, response: new Response("Access code required: open /eve/v1/rewind?code=<code>", { status: 401 }) };
}

export default defineChannel({
  routes: [
    GET("/eve/v1/rewind", async (request) => {
      const a = access(request);
      if (!a.ok) return a.response;
      const headers: Record<string, string> = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'",
      };
      if (a.setCookie) headers["set-cookie"] = a.setCookie;
      return new Response(TIMELINE_HTML, { headers });
    }),
    GET("/eve/v1/rewind/entries", async (request) => {
      const a = access(request);
      if (!a.ok) return a.response;
      const url = new URL(request.url);
      const sessionId = url.searchParams.get("session") ?? undefined;
      const d = await deps();
      const [entries, calls, reviews] = await Promise.all([
        list(d.db, { sessionId, limit: 300 }),
        listCalls(d.db, { sessionId, limit: 300 }),
        listReviews(d.db, { sessionId, limit: 300 }),
      ]);
      const reviewOf = new Map(reviews.map((r) => [`${r.sessionId}:${r.callId}`, r]));
      const external = calls.filter((c) => c.class === "unknown");
      return Response.json(
        {
          source: d.linear.kind,
          generatedAt: new Date().toISOString(),
          entries: entries.map((e) => {
            const r = reviewOf.get(`${e.sessionId}:${e.callId}`);
            return {
              ...entryView(e),
              fields: e.fields,
              kind: e.targetKind,
              ...(r ? { review: { verdict: r.verdict, pClear: r.pClear, model: r.model, reason: r.reason, error: r.error ?? null } } : {}),
            };
          }),
          external,
        },
        { headers: { "cache-control": "no-store" } },
      );
    }),
  ],
});
