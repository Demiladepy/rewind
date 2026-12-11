/** GET /docs: Rewind's public documentation page (lib/docs-page.ts). */
import { defineChannel, GET } from "eve/channels";
import { DOCS_HTML } from "../../lib/docs-page";

const headers = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=300",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https:; frame-ancestors 'none'",
};

export default defineChannel({
  routes: [
    GET("/docs", async () => new Response(DOCS_HTML, { headers })),
  ],
});
