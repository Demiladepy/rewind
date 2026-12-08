/**
 * Pin a few operations of a published OpenAPI description into a small file the app keeps in
 * source control (eve's docs recommend an inline spec for "specs you pin"), with every component
 * they reference, so eve and Rewind read the same contract without fetching megabytes at runtime.
 *
 *   node scripts/pin-openapi.ts <spec.json> <out.json> <operationId>...
 *
 * Used for apps/sprint-ops/lib/github-issues.openapi.json from GitHub's published description
 * (github/rest-api-description, descriptions/api.github.com/api.github.com.json).
 */
import { readFileSync, writeFileSync } from "node:fs";

const [src, out, ...ids] = process.argv.slice(2);
if (!src || !out || ids.length === 0) throw new Error("usage: pin-openapi.ts <spec.json> <out.json> <operationId>...");
const spec = JSON.parse(readFileSync(src, "utf8"));

const paths: Record<string, Record<string, unknown>> = {};
for (const [path, item] of Object.entries<any>(spec.paths)) {
  for (const [method, op] of Object.entries<any>(item)) {
    if (op && typeof op === "object" && ids.includes(op.operationId)) {
      paths[path] ??= item.parameters ? { parameters: item.parameters } : {};
      paths[path]![method] = op;
    }
  }
}
const missing = ids.filter((id) => !Object.values(paths).some((p) => Object.values(p).some((o: any) => o?.operationId === id)));
if (missing.length) throw new Error(`not in the spec: ${missing.join(", ")}`);

// Every #/components/... reached from the kept operations, transitively.
const components: Record<string, Record<string, unknown>> = {};
const seen = new Set<string>();
function walk(v: unknown) {
  if (Array.isArray(v)) return v.forEach(walk);
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) {
    if (k === "$ref" && typeof x === "string" && x.startsWith("#/components/") && !seen.has(x)) {
      seen.add(x);
      const [, , kind, name] = x.split("/");
      const target = spec.components[kind!][name!];
      (components[kind!] ??= {})[name!] = target;
      walk(target);
    } else walk(x);
  }
}
walk(paths);

const pinned = {
  openapi: spec.openapi,
  info: { ...spec.info, description: `Pinned subset (${ids.join(", ")}) of ${spec.info.title} ${spec.info.version}.` },
  servers: spec.servers,
  paths,
  components,
};
writeFileSync(out, JSON.stringify(pinned) + "\n");
console.log(`${Object.keys(paths).length} paths, ${seen.size} components, ${JSON.stringify(pinned).length} bytes → ${out}`);
