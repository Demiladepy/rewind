/** Glue between eve's runtime context and Rewind's engine. */
import extension from "../extension.ts";
import { depsFor, type RewindConfig } from "./deps.ts";
import type { CallRef, Deps, WorkspaceCatalog } from "./types.ts";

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

const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function resolveState(cat: WorkspaceCatalog, teamId: string, value: string): string {
  const s = cat.states.find((x) => x.teamId === teamId && (x.id === value || eq(x.name, value)));
  if (!s) {
    const names = cat.states.filter((x) => x.teamId === teamId).map((x) => x.name);
    throw new Error(`No status "${value}" for this team. Use one of: ${names.join(", ")}`);
  }
  return s.id;
}

export function resolveUser(cat: WorkspaceCatalog, value: string | null): string | null {
  if (value === null || value === "" || eq(value, "unassigned") || eq(value, "none")) return null;
  const u = cat.users.find((x) => x.id === value || eq(x.name, value) || eq(x.name.split(" ")[0]!, value));
  if (!u) throw new Error(`No user "${value}". Use one of: ${cat.users.map((x) => x.name).join(", ")}`);
  return u.id;
}

/** Labels by name or id, among those the team can use: its own labels first, then workspace labels. */
export function resolveLabels(cat: WorkspaceCatalog, teamId: string, values: string[]): string[] {
  const usable = cat.labels.filter((x) => x.teamId === teamId || x.teamId === null);
  return values.map((v) => {
    const l =
      usable.find((x) => x.id === v) ??
      usable.find((x) => x.teamId === teamId && eq(x.name, v)) ??
      usable.find((x) => eq(x.name, v));
    if (!l) throw new Error(`No label "${v}" for this team. Use one of: ${usable.map((x) => x.name).join(", ")}`);
    return l.id;
  });
}
