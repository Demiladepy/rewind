import { defineAgent } from "eve";
import { mockModel } from "eve/evals";
import { respond } from "../../harness/agent/script.ts";

// The control for the twin-run: the same scripted model as apps/harness, no Rewind extension and no
// approval policy. Its write tools are in agent/tools/.
export default defineAgent({
  model: mockModel({ modelId: "rewind-script", provider: "rewind-twin-plain", respond }),
});
