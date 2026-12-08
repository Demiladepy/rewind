/**
 * The GitHub REST API as an eve OpenAPI connection (agent/connections/github-api.ts), limited to
 * one scratch repository's issues, and the same description handed to Rewind so every write
 * through it can be undone (packages/eve-rewind/extension/lib/connections.ts).
 *
 * The spec is GitHub's published OpenAPI description, pinned to four operations with
 * scripts/pin-openapi.ts: issues/get, issues/update, issues/create, issues/list-for-repo.
 * Rewind pairs PATCH /repos/{owner}/{repo}/issues/{issue_number} with the GET of the same path
 * (reversible), and POST .../issues with that GET plus a "remove" patch (close as not planned),
 * since GitHub has no API to delete an issue.
 *
 * Set REWIND_GITHUB_TOKEN (a fine-grained token for that one repository, Issues: read and write)
 * and REWIND_GITHUB_REPO=owner/name. Without them there is no connection.
 */
import type { OpenAPIUndoConfig } from "@demilade/eve-rewind/policy";
import spec from "./github-issues.openapi.json" with { type: "json" };

const token = process.env.REWIND_GITHUB_TOKEN;
const [owner, repo] = (process.env.REWIND_GITHUB_REPO ?? "").split("/");

export const GITHUB_API: OpenAPIUndoConfig | null =
  token && owner && repo
    ? {
        name: "github-api",
        spec: spec as Record<string, unknown>,
        baseUrl: "https://api.github.com",
        headers: { authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", "user-agent": "rewind-sprint-ops" },
        // The model never picks the repository: eve fills these in, and Rewind reads with them.
        params: { owner, repo },
        removeCreated: { issues_create: { state: "closed", state_reason: "not_planned" } },
      }
    : null;
