import { defineDynamic, defineRemoteAgent } from "eve";

// A remote agent: another eve deployment, offered only when REWIND_PARTNER_AGENT_URL is set. When
// that deployment journals into the same Rewind database, its changes join this conversation's
// tree (Rewind records the child session eve opens), so "undo everything the partner agent did"
// works across deployments. scripts/remote-agent-run.ts runs two local servers this way.
export default defineDynamic(() =>
  process.env.REWIND_PARTNER_AGENT_URL
    ? defineRemoteAgent({
        url: () => process.env.REWIND_PARTNER_AGENT_URL!,
        description:
          "A partner team's agent, deployed separately, that can change the same sprint board in Linear. Give it the whole request; it does not see this conversation. Its changes go through Rewind and can be undone together.",
      })
    : null,
);
