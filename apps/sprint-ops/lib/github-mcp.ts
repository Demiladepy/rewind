/**
 * GitHub's hosted MCP server (api.githubcopilot.com/mcp/) as an eve MCP connection
 * (agent/connections/github-mcp.ts), limited to its issue tools and one scratch repository, and
 * the recipe Rewind needs to undo its writes (packages/eve-rewind/extension/lib/mcp-connections.ts):
 *
 *   issue_write { method: "update" }  →  read back with issue_read { method: "get" }; undo writes the old values
 *   issue_write { method: "create" }  →  undo closes the issue as not planned (GitHub cannot delete issues)
 *
 * Same token and repository as the GitHub OpenAPI connection: REWIND_GITHUB_TOKEN (Issues: read
 * and write on that one repository) and REWIND_GITHUB_REPO=owner/name.
 */
import type { McpUndoConfig } from "@demilade/eve-rewind/policy";

const token = process.env.REWIND_GITHUB_TOKEN;
const [owner, repo] = (process.env.REWIND_GITHUB_REPO ?? "").split("/");

export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";
/**
 * The server's own toolset filter (only the issue tools are listed), and the repository as the
 * `Mcp-Param-*` headers the server asks for alongside its owner and repo arguments.
 */
export const GITHUB_MCP_HEADERS: Record<string, string> = {
  "x-mcp-toolsets": "issues",
  ...(owner && repo ? { "mcp-param-owner": owner, "mcp-param-repo": repo } : {}),
};

const issue = { tool: "issue_read", args: { method: "get" } };
const key = ["owner", "repo", "issue_number"];

export const GITHUB_MCP: McpUndoConfig | null =
  token && owner && repo
    ? {
        name: "github-mcp",
        url: GITHUB_MCP_URL,
        headers: { authorization: `Bearer ${token}`, ...GITHUB_MCP_HEADERS },
        params: { owner, repo },
        tools: {
          issue_write: [
            { kind: "update", when: { method: "update" }, read: issue, key },
            {
              kind: "create",
              when: { method: "create" },
              read: issue,
              key,
              created: { field: "url", pattern: "/issues/(\\d+)$", as: "number" },
              remove: { tool: "issue_write", args: { method: "update", state: "closed", state_reason: "not_planned" } },
            },
          ],
        },
      }
    : null;
