/**
 * GET /demo: the hosted demo page (chat + live Rewind timeline).
 *
 * Access: the same login as the eve channel (SPRINT_OPS_USER / SPRINT_OPS_PASSWORD, HTTP Basic,
 * same realm), so the browser asks once and sends the same credentials to /eve/v1/session. After
 * the login the page also gets the timeline's cookie, so the timeline frame opens without the
 * access code appearing in any URL. Without a login configured, the page answers only outside
 * production.
 */
import { timingSafeEqual } from "node:crypto";
import { defineChannel, GET } from "eve/channels";
import { DEMO_HTML } from "../../lib/demo-page";

const REALM = "Rewind demo";

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function loggedIn(request: Request): boolean | "no-login" {
  const user = process.env.SPRINT_OPS_USER;
  const password = process.env.SPRINT_OPS_PASSWORD;
  if (!user || !password) return "no-login";
  const h = request.headers.get("authorization") ?? "";
  if (!h.startsWith("Basic ")) return false;
  const [u, ...rest] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
  return same(u ?? "", user) && same(rest.join(":"), password);
}

export default defineChannel({
  routes: [
    GET("/demo", async (request) => {
      const ok = loggedIn(request);
      const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
      if (ok === "no-login" && production) return new Response("Set SPRINT_OPS_USER and SPRINT_OPS_PASSWORD to open the demo.", { status: 403 });
      if (ok === false) {
        return new Response("Login required.", { status: 401, headers: { "www-authenticate": `Basic realm="${REALM}", charset="UTF-8"` } });
      }
      const headers: Record<string, string> = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'",
      };
      const code = process.env.REWIND_TIMELINE_CODE;
      if (code) {
        const secure = new URL(request.url).protocol === "https:" ? " Secure;" : "";
        headers["set-cookie"] = `rewind_timeline=${encodeURIComponent(code)}; Path=/eve/v1/rewind; HttpOnly;${secure} SameSite=Lax; Max-Age=604800`;
      }
      return new Response(DEMO_HTML, { headers });
    }),
  ],
});
