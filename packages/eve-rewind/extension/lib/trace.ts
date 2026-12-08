/**
 * OpenTelemetry spans for what Rewind does, so a turn's trace (Vercel Agent Runs, or any eve
 * OpenTelemetry destination) shows the journal and every undo inside the tool call that caused it:
 *
 *   execute_tool rewind__linear_set_status
 *     ├── rewind.journal intent      (before the external call)
 *     └── rewind.journal verified    (after reading it back)
 *   execute_tool rewind__undo
 *     └── rewind.undo rewound
 *   agent.approval
 *     └── rewind.review caution
 *
 * Spans carry ids, classes and outcomes only: no before/after values, summaries or targets'
 * names, since those can hold personal data. They go to the tracer provider eve registers in
 * OpenTelemetry's shared global; without one, nothing is emitted and nothing breaks.
 */
import type { JournalEntry } from "./types.ts";

type Api = typeof import("@opentelemetry/api");
type Attrs = Record<string, string | number | boolean>;
type Span = import("@opentelemetry/api").Span;
type Context = import("@opentelemetry/api").Context;

/**
 * The provider and context manager eve registered, read from OpenTelemetry's shared global and
 * not through this package's own copy of @opentelemetry/api: that copy refuses a global
 * registered by an older minor version (eve 1.7 bundles API 1.9.1), and would fall back to a
 * no-op tracer. Our copy is only used for helpers that work on any context.
 */
interface Registered {
  version?: string;
  trace?: { getTracer(name: string): { startSpan(name: string, opts: { attributes: Attrs }, ctx?: Context): Span } };
  context?: { active(): Context; with<T>(ctx: Context, fn: () => T): T };
}

let api: Promise<Api | null> | null = null;
function otel(): Promise<Api | null> {
  api ??= import("@opentelemetry/api").then(
    (m) => m,
    () => null,
  );
  return api;
}

function registered(): Registered | undefined {
  return (globalThis as Record<symbol, Registered | undefined>)[Symbol.for("opentelemetry.js.api.1")];
}

const TRACER = "eve-rewind";

export function entryAttrs(e: JournalEntry): Attrs {
  return {
    "rewind.entry.id": e.id,
    "rewind.status": e.status,
    "rewind.class": e.class,
    "rewind.tool": e.tool,
    "rewind.target.system": e.targetSystem,
    "rewind.target.kind": e.targetKind,
    "gen_ai.tool.call.id": e.callId,
    ...(e.rewindOf ? { "rewind.undoes": e.rewindOf } : {}),
    ...(e.resolvedBy ? { "rewind.resolved_by": e.resolvedBy } : {}),
  };
}

/** A point-in-time span under the active one, e.g. a journal row changing status. Never throws. */
export async function traceEvent(name: string, attrs: Attrs): Promise<void> {
  try {
    const g = registered();
    if (!g?.trace) return;
    g.trace.getTracer(TRACER).startSpan(name, { attributes: attrs }, g.context?.active()).end();
  } catch {
    // Tracing never breaks a write.
  }
}

/**
 * Run `fn` inside a span, as the active span; `result` turns its return value into attributes,
 * and its first one is appended to the span name (`rewind.undo rewound`). Errors are recorded and
 * rethrown. Without a registered provider, `fn` just runs.
 */
export async function traced<T>(name: string, attrs: Attrs, fn: () => Promise<T>, result?: (r: T) => Attrs): Promise<T> {
  const g = registered();
  const a = g?.trace ? await otel().catch(() => null) : null;
  if (!g?.trace || !a) return fn();
  let span: Span;
  let ctx: Context | undefined;
  try {
    const parent = g.context?.active();
    span = g.trace.getTracer(TRACER).startSpan(name, { attributes: attrs }, parent);
    ctx = parent ? a.trace.setSpan(parent, span) : undefined;
  } catch {
    return fn();
  }
  try {
    const r = await (ctx && g.context ? g.context.with(ctx, fn) : fn());
    try {
      const extra = result?.(r) ?? {};
      span.setAttributes(extra);
      const first = Object.values(extra)[0];
      if (typeof first === "string") span.updateName(`${name} ${first}`);
    } catch {
      // attributes are best-effort
    }
    return r;
  } catch (err) {
    span.recordException(err as Error);
    span.setStatus({ code: a.SpanStatusCode.ERROR });
    throw err;
  } finally {
    span.end();
  }
}
