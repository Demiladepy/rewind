import { defineAgent, defineDynamic } from "eve";
import extension from "../../extension.ts";

// Offered only when the mount configures `explainer: { model }`.
export default defineDynamic(() => {
  const cfg = (extension.config as { explainer?: { model: string; modelContextWindowTokens?: number } }).explainer;
  const model = cfg?.model;
  return model
    ? defineAgent({
        ...(cfg.modelContextWindowTokens ? { modelContextWindowTokens: cfg.modelContextWindowTokens } : {}),
        description:
          "Explains, in plain words for a person, what the agent changed: which changes can be undone, which were edited by someone since, and which cannot be undone. Give it Rewind entry ids (from tool results or rewind__history) or an ISO time to start from. Read-only.",
        model,
      })
    : null;
});
