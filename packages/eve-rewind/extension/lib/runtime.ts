/** Glue between eve's runtime context and Rewind's engine. */
import extension from "../extension.ts";
import { depsFor, type RewindConfig } from "./deps.ts";
import type { CallRef, Deps } from "./types.ts";

export function config(): RewindConfig {
  return extension.config as RewindConfig;
}

export function deps(): Promise<Deps> {
  return depsFor(config());
}

interface CtxLike {
  callId: string;
  session: { id: string; turn?: { id: string } | null; auth?: { current?: { principalId?: string } | null } };
}

export function callRef(ctx: CtxLike): CallRef {
  return {
    sessionId: ctx.session.id,
    turnId: ctx.session.turn?.id ?? "no-turn",
    callId: ctx.callId,
    actor: ctx.session.auth?.current?.principalId ?? null,
  };
}

// Name resolution is pure and shared (apps/twin-plain uses the same code).
export { resolveLabels, resolveState, resolveUser } from "./resolve.ts";
