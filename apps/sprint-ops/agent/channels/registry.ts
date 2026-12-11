/**
 * Rewind's eve registry (shadcn format): GET /r/registry.json lists the items, GET /r/<name>.json
 * serves one with its files. Built from registry/ by scripts/build-registry.mjs.
 *
 *   eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json
 *   eve add @rewind/rewind
 */
import { defineChannel, GET } from "eve/channels";
import { REGISTRY, REGISTRY_ITEMS } from "../../lib/registry-data";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } });

export default defineChannel({
  routes: [
    GET("/r/registry.json", async () => json(REGISTRY)),
    GET("/r/:name", async (request) => {
      const file = new URL(request.url).pathname.split("/").pop() ?? "";
      const item = file.endsWith(".json") ? REGISTRY_ITEMS[file.slice(0, -5)] : undefined;
      return item ? json(item) : json({ error: `No registry item ${file}` }, 404);
    }),
  ],
});
