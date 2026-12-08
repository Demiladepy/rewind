# Trace trial 1: no Rewind spans (failed)

`node scripts/trace-run.ts` against the scripted harness agent on the simulator, with an OpenTelemetry
destination that writes every exported span to `spans.jsonl`.

**Result:** eve exported 2186 spans; none came from Rewind.

**Why:** eve 1.7.0 bundles `@opentelemetry/api` 1.9.1 and registers its tracer provider in
OpenTelemetry's shared global. Rewind's own copy of the API resolved to 1.10.0, which refuses a
global registered by an older minor version and falls back to a no-op tracer. Every Rewind span was
dropped silently.

**Fix (before trial 2):** `extension/lib/trace.ts` reads the provider and context manager eve
registered directly from the global (`Symbol.for("opentelemetry.js.api.1")`), whatever API copy
registered them.

Kept as-is: `rewind-spans.json` records 2 of 6 checks passing (spans exported; no values in spans, trivially, since there were none).
