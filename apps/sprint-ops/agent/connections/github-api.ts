import { defineOpenAPIConnection } from "eve/connections";
import { GITHUB_API } from "../../lib/github-api";

// GitHub issues in one scratch repository, through eve's OpenAPI connection. Rewind's policy
// journals each write just before eve sends it, and its hook verifies it after, so "undo that"
// works here as it does for Rewind's own tools (see lib/github-api.ts). Without a token the
// connection points at nothing and its operations are blocked.
const c = GITHUB_API;

export default defineOpenAPIConnection({
  spec: (c?.spec ?? { openapi: "3.0.3", info: { title: "GitHub (not configured)", version: "0" }, paths: {} }) as never,
  baseUrl: "https://api.github.com",
  description: "GitHub issues in the team's scratch repository: list, read, create and edit issues (title, body, state, labels, assignees). Every change can be undone with Rewind.",
  auth: { principalType: "app", getToken: async () => ({ token: process.env.REWIND_GITHUB_TOKEN ?? "" }) },
  headers: { "x-github-api-version": "2022-11-28" },
  toolCall: { providedArguments: { owner: c?.params?.owner ?? "", repo: c?.params?.repo ?? "" } },
  operations: { allow: ["issues/get", "issues/update", "issues/create", "issues/list-for-repo"] },
});
