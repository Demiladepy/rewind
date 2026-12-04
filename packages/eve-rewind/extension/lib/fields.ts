import { createHash } from "node:crypto";
import type { FieldName, IssueFields } from "./types.ts";

/** Normalise a field value so equal states compare equal (label order is not meaningful). */
export function norm(field: string, value: unknown): unknown {
  if (field === "labelIds") {
    return Array.isArray(value) ? [...new Set(value.map(String))].sort() : [];
  }
  if (value === undefined) return null;
  return value;
}

export function sameValue(field: string, a: unknown, b: unknown): boolean {
  return JSON.stringify(norm(field, a)) === JSON.stringify(norm(field, b));
}

/** Pick and normalise the named fields from an issue. */
export function pick(issue: IssueFields, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = norm(f, (issue as unknown as Record<string, unknown>)[f]);
  return out;
}

export function sameFields(fields: readonly string[], a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return fields.every((f) => sameValue(f, a[f], b[f]));
}

export function isFieldName(f: string): f is FieldName {
  return f === "stateId" || f === "assigneeId" || f === "labelIds" || f === "priority";
}

/** Stable hash of a tool input, used to refuse an accidental repeat of a creation in one turn. */
export function inputHash(tool: string, input: unknown): string {
  return createHash("sha256").update(tool).update("\0").update(canonical(input)).digest("hex").slice(0, 32);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as object).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
