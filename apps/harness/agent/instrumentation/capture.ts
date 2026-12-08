import { appendFileSync } from "node:fs";
import { otelIntegration } from "eve/instrumentation/otel";

// For scripts/trace-run.ts: with REWIND_TRACE_FILE set, every span eve exports (its own and
// Rewind's) is appended to that file as one JSON line, the way an OpenTelemetry destination
// such as Vercel Agent Runs would receive it. Without the variable it writes nothing.
const file = process.env.REWIND_TRACE_FILE;

type Span = {
  name: string;
  spanContext(): { traceId: string; spanId: string };
  parentSpanContext?: { spanId: string };
  parentSpanId?: string;
  instrumentationScope?: { name: string };
  attributes: Record<string, unknown>;
};

export default otelIntegration({
  traceExporter: {
    export(spans: unknown[], done: (r: { code: number }) => void) {
      if (file) {
        for (const raw of spans) {
          const s = raw as Span;
          const ctx = s.spanContext();
          appendFileSync(
            file,
            JSON.stringify({
              name: s.name,
              traceId: ctx.traceId,
              spanId: ctx.spanId,
              parentSpanId: s.parentSpanContext?.spanId ?? s.parentSpanId ?? null,
              scope: s.instrumentationScope?.name ?? null,
              attributes: s.attributes,
            }) + "\n",
          );
        }
      }
      done({ code: 0 });
    },
    async shutdown() {},
  } as never,
});
