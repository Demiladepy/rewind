/**
 * Export the demo workspace state as canonical JSON with a sha256, so two moments can be compared.
 *
 *   node scripts/export-state.ts sim  [out.json]   # the local simulator (REWIND_DATABASE_URL)
 *   node scripts/export-state.ts linear [out.json] # a real Linear team seeded by seed-linear.ts
 *
 * For Linear (LINEAR_API_KEY, LINEAR_TEAM_KEY) it reads only the issues seed-linear.ts marked, with
 * their live comments; assignees are a short hash of the member id. Archived issues are listed apart
 * from the live state: archiving is how an undo of a created issue is done, and Linear keeps them.
 * The evidence runs use the same snapshot functions (scripts/lib.ts, scripts/linear-live.ts).
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const [mode = "sim", out] = process.argv.slice(2);
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

let state: { live: unknown; traces: string[] };
if (mode === "sim") {
  const { snapshot } = await import("./lib.ts");
  const { closeAll } = await import("../packages/eve-rewind/extension/lib/db.ts");
  const s = await snapshot();
  state = { live: s.live, traces: s.traces };
  await closeAll();
} else if (mode === "linear") {
  const { linearSnapshot } = await import("./linear-live.ts");
  const s = await linearSnapshot();
  state = { live: s.live, traces: s.traces };
} else {
  throw new Error(`Unknown source "${mode}": use sim or linear`);
}
const doc = { source: mode, exportedAt: new Date().toISOString(), ...state, hash: sha(state.live) };
if (out) writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
console.log(`${mode} state sha256 ${doc.hash}${out ? `  -> ${out}` : ""}`);
