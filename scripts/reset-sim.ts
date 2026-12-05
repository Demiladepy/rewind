/**
 * Load fixtures/sprint.json and the everyday demo data into the simulator and clear Rewind's journal.
 *
 *   REWIND_DATABASE_URL=... node scripts/reset-sim.ts
 *
 * Use it before a local demo of apps/sprint-ops without a Linear key. It deletes the journal and
 * the simulated workspace in that database, so never point it at a database you care about.
 */
import { closeAll } from "../packages/eve-rewind/extension/lib/db.ts";
import { DB_URL, resetSimulator, snapshot } from "./lib.ts";

await resetSimulator();
const s = await snapshot();
console.log(`simulator reset in ${DB_URL.replace(/\/\/[^@]*@/, "//")}: ${s.live.issues.length} issues, state sha256 ${s.hash}`);
await closeAll();
