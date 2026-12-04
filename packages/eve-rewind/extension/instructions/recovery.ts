/**
 * Before the model's first call in a turn, settle any write that an earlier process started but
 * never recorded (a crash, a timeout, a redeploy). The model then reads the truth instead of
 * eve's "this call may not have run", and does not repeat a write that already landed.
 *
 * The probe only reads Linear; the journal update it makes is Rewind's own bookkeeping, guarded so
 * that concurrent runs record the same outcome once.
 */
import { defineDynamic, defineInstructions } from "eve/instructions";
import { recoveryReport, sweep } from "../lib/recover.ts";
import { OWNER } from "../lib/deps.ts";
import { deps } from "../lib/runtime.ts";

export default defineDynamic(async (ctx) => {
  // Keyed by turn AND process: memos are saved with the session, so a turn replayed by a new
  // process after a crash would otherwise reuse the old process's "nothing to recover".
  const report = await ctx.memo(["rewind-recovery", ctx.turn?.id ?? null, OWNER], async () => {
    try {
      const d = await deps();
      return recoveryReport(await sweep(d, { sessionId: ctx.session.id, by: "recovery" }));
    } catch (err) {
      return `Rewind could not check for interrupted writes (${err instanceof Error ? err.message : String(err)}). Before repeating any change, read the issue first.`;
    }
  });
  return report ? defineInstructions({ content: report, role: "user" }) : null;
});
