import { eveChannel } from "eve/channels/eve";
import { localDev, none } from "eve/channels/auth";

// The harness is a local test agent: a scripted model, simulated Linear, never deployed.
// localDev() gives `eve dev` and `eve eval` their operator principal. none() lets the evidence
// scripts reach the built server (`eve start --host 127.0.0.1`), which only listens on this
// machine. Do not copy this to a deployed agent; apps/sprint-ops keeps real auth.
export default eveChannel({ auth: [localDev(), none()] });
