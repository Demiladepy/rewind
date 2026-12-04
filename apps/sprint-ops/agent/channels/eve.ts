import { eveChannel } from "eve/channels/eve";
import { httpBasic, localDev, placeholderAuth, vercelOidc } from "eve/channels/auth";

// The hosted demo is behind one shared login (SPRINT_OPS_USER / SPRINT_OPS_PASSWORD), given to judges
// in the submission notes. The evidence runner uses the same login. Without both set, the login is
// left out of the walk, so `eve dev` keeps working with localDev().
const user = process.env.SPRINT_OPS_USER;
const password = process.env.SPRINT_OPS_PASSWORD;

export default eveChannel({
  auth: [
    // Lets the eve TUI and your Vercel deployments reach the deployed agent.
    vercelOidc(),
    ...(user && password ? [httpBasic({ username: user, password }, { realm: "Rewind demo" })] : []),
    // Open on localhost for `eve dev` and the REPL; ignored in production.
    localDev(),
    // Refuses everything else in production.
    placeholderAuth(),
  ],
});
