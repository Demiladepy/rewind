import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  // Every eval resets one shared simulated workspace, so they run one at a time.
  maxConcurrency: 1,
  timeoutMs: 120_000,
});
