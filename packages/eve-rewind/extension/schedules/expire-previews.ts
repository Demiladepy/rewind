/**
 * Hourly: discard previews nobody applied within `previews.expireAfterHours` (default 24). A
 * preview never changed anything external, so expiring one only marks its planned changes as
 * not applied and turns preview off for that conversation.
 */
import { defineSchedule } from "eve/schedules";
import { config, deps } from "../lib/runtime.ts";
import { expirePreviews } from "../lib/window.ts";

export default defineSchedule({
  cron: "17 * * * *",
  async run() {
    const d = await deps();
    const r = await expirePreviews(d.db, { hours: config().previews?.expireAfterHours ?? 24 });
    if (r.sessions) console.log(`rewind: expired ${r.sessions} preview(s), ${r.discarded} planned change(s) discarded`);
  },
});
