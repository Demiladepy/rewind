import { defineMcpClientConnection } from "eve/connections";
import { GITHUB_MCP, GITHUB_MCP_HEADERS, GITHUB_MCP_URL } from "../../lib/github-mcp";

// GitHub's hosted MCP server, limited to its issue tools in one scratch repository. Rewind's
// policy journals each issue_write just before eve calls it and its hook verifies it after, so
// "undo that" works here too (see lib/github-mcp.ts for the recipe).
export default defineMcpClientConnection({
  url: GITHUB_MCP_URL,
  description: "GitHub's own MCP server, for issues in the team's scratch repository: read, list, create and update issues. Every change can be undone with Rewind.",
  auth: { principalType: "app", getToken: async () => ({ token: process.env.REWIND_GITHUB_TOKEN ?? "" }) },
  headers: GITHUB_MCP_HEADERS,
  toolCall: { providedArguments: { owner: GITHUB_MCP?.params?.owner ?? "", repo: GITHUB_MCP?.params?.repo ?? "" } },
  tools: { allow: ["issue_read", "issue_write", "list_issues"] },
});
