import { defineAgent } from "eve";
import { mockModel } from "eve/evals";
import { rewindPolicy } from "@demilade/eve-rewind/policy";
import { respond } from "./script.ts";

export default defineAgent({
  model: mockModel({ modelId: "rewind-script", provider: "rewind-harness", respond }),
  // A small blast radius so evals can reach it.
  approval: rewindPolicy({ maxWritesPerTurnWithoutApproval: 5 }),
});
