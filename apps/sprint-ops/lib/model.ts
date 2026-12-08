/**
 * The model for sprint-ops and its control (apps/plain-ops), chosen at build time:
 *
 * - SPRINT_OPS_MODEL: an AI Gateway model id. Default: Claude Opus 5.5.
 * - SPRINT_OPS_MODEL_CONTEXT: its context window, for ids not listed below (else eve reads the
 *   Gateway catalog during the build).
 * - SPRINT_OPS_MODEL_RPM: only for rate-limited accounts (AI Gateway's free tier allows 5 model
 *   requests a minute). Spaces model calls to this many a minute and waits out a 429 instead of
 *   failing the turn. Unset, the agent uses the plain model id.
 *
 * Context windows are from AI Gateway's model list (checked 2026-12-04).
 */
import { gateway, wrapLanguageModel } from "ai";

const CONTEXT: Record<string, number> = {
  "anthropic/claude-opus-5.5": 1_000_000,
  "anthropic/claude-sonnet-5.5": 1_000_000,
  "openai/gpt-5-mini": 400_000,
};

export const MODEL_ID = process.env.SPRINT_OPS_MODEL || "anthropic/claude-opus-5.5";
export const MODEL_CONTEXT: number | undefined = Number(process.env.SPRINT_OPS_MODEL_CONTEXT) || CONTEXT[MODEL_ID];
const RPM = Number(process.env.SPRINT_OPS_MODEL_RPM) || 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const started: number[] = [];
let queue: Promise<void> = Promise.resolve();

/** Wait for a slot: at most RPM calls started in any 60-second window (one process). */
function slot(): Promise<void> {
  const next = queue.then(async () => {
    for (;;) {
      const now = Date.now();
      while (started.length && now - started[0]! >= 60_000) started.shift();
      if (started.length < RPM) break;
      await sleep(60_000 - (now - started[0]!) + 250);
    }
    started.push(Date.now());
  });
  queue = next.catch(() => {});
  return next;
}

const rateLimited = (e: unknown) => /rate limit|429/i.test(String((e as Error)?.message ?? e));

async function paced<T>(call: () => PromiseLike<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await slot();
    try {
      return await call();
    } catch (e) {
      if (!rateLimited(e) || attempt >= 5) throw e;
      await sleep(61_000);
    }
  }
}

export const MODEL = RPM
  ? wrapLanguageModel({
      model: gateway(MODEL_ID),
      middleware: {
        wrapGenerate: ({ doGenerate }) => paced(doGenerate),
        wrapStream: ({ doStream }) => paced(doStream),
      },
    })
  : MODEL_ID;
