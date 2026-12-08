import { httpBasic, localDev, placeholderAuth, vercelOidc } from "eve/channels/auth";
import { mcpChannel } from "eve/channels/mcp";

// The agent as an MCP server at /eve/v1/mcp, so Claude Code, Cursor and other MCP clients can hand
// it work: "move my dentist appointment", then later "undo that". Every change it makes goes
// through Rewind, so a client that has no undo of its own gets one.
//
// Clients get eve's agent_start / agent_get / agent_update / agent_cancel tools. With tools: true
// they can also call the agent's plain tools directly, such as rewind__history ("what did the
// agent change?"). Workflow tools (undo, preview_apply) and the record tools stay behind
// agent_start, where Rewind's approvals and conflict questions can reach a person.
//
// Same login as the web chat: SPRINT_OPS_USER / SPRINT_OPS_PASSWORD, sent as Basic auth, e.g.
//   claude mcp add --transport http rewind https://<host>/eve/v1/mcp --header "Authorization: Basic <base64 user:password>"
const user = process.env.SPRINT_OPS_USER;
const password = process.env.SPRINT_OPS_PASSWORD;

export default mcpChannel({
  auth: [
    vercelOidc(),
    ...(user && password ? [httpBasic({ username: user, password }, { realm: "Rewind demo" })] : []),
    localDev(),
    placeholderAuth(),
  ],
  tools: true,
});
