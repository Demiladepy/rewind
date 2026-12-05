/**
 * Notion as a record system: the pages of one database, with the same fields as the stand-in's
 * notes (title, status, tags, due, archived). Deleting archives a page (Notion's trash); undo
 * brings it back. A created page is archived on undo.
 *
 * The database's own property names are found by type: its title property, and properties
 * named Status (status or select), Tags (multi-select) and Due (date), case-insensitive. Missing
 * ones are simply not offered.
 */
import { PAGE } from "./life.ts";
import type { RecordAdapter } from "./records.ts";

export interface NotionConfig {
  token: string;
  databaseId: string;
  fetch?: typeof fetch;
}

const API = "https://api.notion.com/v1";

interface Props {
  title: string;
  status?: { name: string; type: "status" | "select" };
  tags?: string;
  due?: string;
}

export function notionAdapters(c: NotionConfig): RecordAdapter[] {
  const f = c.fetch ?? fetch;
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await f(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${c.token}`, "notion-version": "2022-06-28", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`Notion ${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  };

  let propsP: Promise<Props> | null = null;
  const props = () =>
    (propsP ??= call("GET", `/databases/${c.databaseId}`).then((db) => {
      if (!db) throw new Error("Notion database not found: share it with the integration (••• → Connections)");
      const entries = Object.entries(db.properties as Record<string, { type: string }>);
      const named = (n: string, types: string[]) => entries.find(([k, v]) => k.toLowerCase() === n && types.includes(v.type));
      const st = named("status", ["status", "select"]);
      return {
        title: entries.find(([, v]) => v.type === "title")![0],
        status: st ? { name: st[0], type: st[1].type as "status" | "select" } : undefined,
        tags: named("tags", ["multi_select"])?.[0],
        due: named("due", ["date"])?.[0],
      };
    }));

  const fieldsOf = (p: any, k: Props): Record<string, unknown> => {
    const pr = p.properties ?? {};
    const out: Record<string, unknown> = {
      title: (pr[k.title]?.title ?? []).map((t: any) => t.plain_text).join(""),
      archived: !!(p.archived || p.in_trash),
    };
    if (k.status) out.status = (k.status.type === "status" ? pr[k.status.name]?.status : pr[k.status.name]?.select)?.name ?? null;
    if (k.tags) out.tags = (pr[k.tags]?.multi_select ?? []).map((t: any) => t.name).sort();
    if (k.due) out.due = pr[k.due]?.date?.start ?? null;
    return out;
  };

  const toProps = (given: Record<string, unknown>, k: Props) => {
    const patch = { ...given };
    const out: Record<string, unknown> = {};
    if ("title" in patch) out[k.title] = { title: [{ text: { content: String(patch.title ?? "") } }] };
    if ("status" in patch) {
      if (!k.status) throw new Error("This database has no Status property");
      const v = patch.status == null ? null : { name: String(patch.status) };
      out[k.status.name] = k.status.type === "status" ? { status: v } : { select: v };
    }
    if ("tags" in patch && !k.tags && ((patch.tags as unknown[]) ?? []).length === 0) delete patch.tags;
    if ("tags" in patch) {
      if (!k.tags) throw new Error("This database has no Tags property");
      out[k.tags] = { multi_select: ((patch.tags as unknown[]) ?? []).map((n) => ({ name: String(n) })) };
    }
    if ("due" in patch) {
      if (!k.due) throw new Error("This database has no Due property");
      out[k.due] = { date: patch.due ? { start: String(patch.due) } : null };
    }
    return out;
  };

  const read = async (id: string) => {
    const p = await call("GET", `/pages/${id}`);
    if (!p) return null;
    const fields = fieldsOf(p, await props());
    return { label: PAGE.label(fields), fields };
  };

  const page: RecordAdapter = {
    system: "notion",
    kind: "page",
    noun: "Notion page",
    source: "live",
    about: PAGE.about.replace("A note or database page.", "A page in the Notion database."),
    writable: PAGE.writable,
    deletePatch: PAGE.deletePatch,
    createdFields: PAGE.createdFields,
    norm: PAGE.norm,
    async list(query, limit) {
      const k = await props();
      const r = await call("POST", `/databases/${c.databaseId}/query`, { page_size: 100 });
      const words = (query ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
      const rows = ((r?.results ?? []) as any[]).map((p) => {
        const fields = fieldsOf(p, k);
        return { id: p.id as string, label: PAGE.label(fields), fields };
      });
      if (!words.length) return rows.slice(0, limit);
      return rows
        .map((x) => ({ x, s: words.filter((w) => JSON.stringify(x.fields).toLowerCase().includes(w)).length }))
        .filter((y) => y.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((y) => y.x);
    },
    read,
    async write(id, patch) {
      const { archived, ...rest } = patch;
      const k = await props();
      const body: Record<string, unknown> = {};
      if (Object.keys(rest).length) body.properties = toProps(rest, k);
      if (archived !== undefined) body.archived = !!archived;
      await call("PATCH", `/pages/${id}`, body);
    },
    async create(input) {
      const { archived: _a, ...rest } = input;
      const r = await call("POST", "/pages", { parent: { database_id: c.databaseId }, properties: toProps(rest, await props()) });
      return r.id as string;
    },
    async remove(id) {
      await call("PATCH", `/pages/${id}`, { archived: true });
    },
  };
  return [page];
}
