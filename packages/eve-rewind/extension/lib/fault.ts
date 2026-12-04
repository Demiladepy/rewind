/**
 * Fault injection for crash demos and tests. Off unless REWIND_FAULT is set.
 *
 *   REWIND_FAULT=exit-after-write          exit the process right after the external write,
 *                                          before Rewind records the outcome
 *   REWIND_FAULT=exit-after-write:ENG-3    only for that target
 *
 * This reproduces the window eve's durability docs describe: the side effect has landed, but the
 * process dies before anyone records that it did.
 */
export type FaultPoint = "after-intent" | "after-write";

export function fault(point: FaultPoint, target: string | null): void {
  const spec = typeof process !== "undefined" ? process.env.REWIND_FAULT : undefined;
  if (!spec) return;
  const [what, only] = spec.split(":");
  if (what !== `exit-${point}`) return;
  if (only && only !== target) return;
  // eslint-disable-next-line no-console
  console.error(`[rewind] REWIND_FAULT: exiting at ${point} for ${target ?? "(any)"}`);
  process.exit(86);
}
