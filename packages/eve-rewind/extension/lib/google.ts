/**
 * Google as record systems, with the same field names as the stand-in (life.ts), so the agent
 * sees one shape whichever is configured:
 *
 *   google_calendar/event   summary, start, end, location, description, attendees, status
 *   gmail/thread            subject, from, snippet, date, labels, trashed
 *   gmail/draft             to, subject, body (a draft sends nothing)
 *   sheets/range            values of 'Sheet!A1:C5' in one spreadsheet
 *   drive/file              name, folder, starred, trashed, type
 *
 * Every change goes through Rewind's record engine. Rewind never notifies attendees
 * (sendUpdates=none) and never sends mail. Deleting is the system's own trash or cancel, so a
 * delete comes back on undo. Times are compared as instants, so "15:00+01:00" and "14:00Z" match.
 */
import { DRAFT, EVENT, FILE, RANGE, THREAD, type KindSpec } from "./life.ts";
import type { RecordAdapter } from "./records.ts";

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Calendar to use. Default: "primary". */
  calendarId?: string;
  /** Spreadsheet for sheets/range. Without it, sheets are not offered. */
  spreadsheetId?: string;
  fetch?: typeof fetch;
}

type Row = { id: string; label: string; fields: Record<string, unknown> };

const sortedSet = (sets: readonly string[]) => (f: string, v: unknown) =>
  sets.includes(f) && Array.isArray(v) ? [...new Set(v.map(String))].sort() : v;

const instant = (v: unknown) => {
  if (typeof v !== "string" || !/\dT\d/.test(v)) return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? v : new Date(t).toISOString();
};

export const G_EVENT: KindSpec = {
  ...EVENT,
  norm: (f, v) => (f === "start" || f === "end" ? instant(v) : sortedSet(["attendees"])(f, v)),
  about: EVENT.about.replace("A calendar event.", "An event in Google Calendar.") + " Attendees are never emailed by Rewind's changes or undo.",
};
export const G_THREAD: KindSpec = { ...THREAD, about: THREAD.about.replace("An email thread.", "A Gmail thread.") };
export const G_DRAFT: KindSpec = { ...DRAFT, about: DRAFT.about.replace("An email draft", "A Gmail draft") };
export const G_RANGE: KindSpec = { ...RANGE, about: RANGE.about.replace("Cells in a spreadsheet", "Cells in the Google Sheet") };
export const G_FILE: KindSpec = { ...FILE, about: FILE.about.replace("A file in cloud storage.", "A file in Google Drive.") };

export const GOOGLE_KINDS: readonly { system: string; spec: KindSpec; needs?: "spreadsheetId" }[] = [
  { system: "google_calendar", spec: G_EVENT },
  { system: "gmail", spec: G_THREAD },
  { system: "gmail", spec: G_DRAFT },
  { system: "sheets", spec: G_RANGE, needs: "spreadsheetId" },
  { system: "drive", spec: G_FILE },
];

function base(spec: KindSpec, system: string): Omit<RecordAdapter, "list" | "read" | "write"> {
  return {
    system,
    kind: spec.kind,
    noun: spec.noun,
    source: "live",
    about: spec.about,
    writable: spec.writable,
    deletePatch: spec.deletePatch,
    createdFields: spec.createdFields,
    norm: spec.norm,
    note: spec.note,
  };
}

// ── A1 ranges ─────────────────────────────────────────────────────────────────────────────────────

const colNum = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
/** Rows and columns a bounded A1 range covers, e.g. 'Budget!A1:C6' → 6 × 3. */
export function rangeSize(a1: string): { rows: number; cols: number } | null {
  const m = /!?\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(a1);
  if (!m) return null;
  return { rows: Number(m[4]) - Number(m[2]) + 1, cols: colNum(m[3]!) - colNum(m[1]!) + 1 };
}
/** Values as Sheets returns them (trailing blanks dropped), for comparison. */
export function trimValues(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  const rows = v.map((r) => {
    const a = Array.isArray(r) ? [...r] : [r];
    while (a.length && (a[a.length - 1] === "" || a[a.length - 1] == null)) a.pop();
    return a;
  });
  while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}
/** Pad values to the range's size with "", so a write also clears cells the old values left empty. */
export function padValues(values: unknown[][], a1: string): unknown[][] {
  const size = rangeSize(a1);
  if (!size) return values;
  return Array.from({ length: size.rows }, (_, r) => Array.from({ length: size.cols }, (_, c) => values[r]?.[c] ?? ""));
}

// ── MIME ──────────────────────────────────────────────────────────────────────────────────────────

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const header = (msg: any, name: string) => (msg?.payload?.headers ?? []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
function textBody(part: any): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
  for (const p of part.parts ?? []) {
    const t = textBody(p);
    if (t) return t;
  }
  return "";
}
function rfc822(f: Record<string, unknown>): string {
  const to = Array.isArray(f.to) ? f.to.join(", ") : String(f.to ?? "");
  const subject = String(f.subject ?? "");
  const enc = /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
  return [`To: ${to}`, `Subject: ${enc}`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: 8bit", "", String(f.body ?? "")].join("\r\n");
}
const addresses = (s: string) => s.split(",").map((x) => (/<([^>]+)>/.exec(x)?.[1] ?? x).trim()).filter(Boolean);

// ── Adapters ──────────────────────────────────────────────────────────────────────────────────────

export function googleAdapters(c: GoogleConfig): RecordAdapter[] {
  const f = c.fetch ?? fetch;
  let token: { value: string; until: number } | null = null;
  const accessToken = async () => {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const res = await f("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: "refresh_token" }),
    });
    const j: any = await res.json();
    if (!res.ok) throw new Error(`Google sign-in failed: ${j.error ?? res.status} ${j.error_description ?? ""}`.trim());
    token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return token.value;
  };
  const call = async (method: string, url: string, body?: unknown): Promise<any> => {
    const res = await f(url, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404 || res.status === 410) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`Google ${method} ${url.replace(/\?.*/, "")}: ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  };
  const words = (q: string | undefined) => (q ?? "").toLowerCase().split(/[^\p{L}\p{N}@.]+/u).filter((w) => w.length >= 2);
  const rank = (rows: Row[], q: string | undefined, limit: number) => {
    const ws = words(q);
    if (!ws.length) return rows.slice(0, limit);
    return rows
      .map((r) => ({ r, s: ws.filter((w) => `${r.label} ${JSON.stringify(r.fields)}`.toLowerCase().includes(w)).length }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.r);
  };

  // Calendar
  const CAL = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.calendarId ?? "primary")}/events`;
  const evFields = (e: any): Record<string, unknown> => ({
    summary: e.summary ?? "",
    start: e.start?.dateTime ?? e.start?.date ?? null,
    end: e.end?.dateTime ?? e.end?.date ?? null,
    location: e.location ?? "",
    description: e.description ?? "",
    attendees: (e.attendees ?? []).map((a: any) => a.email).sort(),
    status: e.status ?? "confirmed",
  });
  const evBody = (p: Record<string, unknown>) => {
    const b: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) {
      if (k === "start" || k === "end") b[k] = typeof v === "string" && !v.includes("T") ? { date: v } : { dateTime: v };
      else if (k === "attendees") b.attendees = ((v as unknown[]) ?? []).map((email) => ({ email: String(email) }));
      else b[k] = v;
    }
    return b;
  };
  const event: RecordAdapter = {
    ...base(G_EVENT, "google_calendar"),
    async list(query, limit) {
      const from = new Date(Date.now() - 14 * 864e5).toISOString();
      const r = await call("GET", `${CAL}?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(from)}`);
      const rows: Row[] = ((r?.items ?? []) as any[]).map((e) => ({ id: e.id, label: G_EVENT.label(evFields(e)), fields: evFields(e) }));
      return rank(rows, query, limit);
    },
    async read(id) {
      const e = await call("GET", `${CAL}/${encodeURIComponent(id)}`);
      return e ? { label: G_EVENT.label(evFields(e)), fields: evFields(e) } : null;
    },
    async write(id, patch) {
      await call("PATCH", `${CAL}/${encodeURIComponent(id)}?sendUpdates=none`, evBody(patch));
    },
    async create(input, key) {
      const { status: _s, ...rest } = input;
      const r = await call("POST", `${CAL}?sendUpdates=none`, { ...evBody(rest), extendedProperties: { private: { rewindKey: key.slice(-64) } } });
      return r.id;
    },
    async findCreated(key) {
      const r = await call("GET", `${CAL}?privateExtendedProperty=${encodeURIComponent(`rewindKey=${key.slice(-64)}`)}&showDeleted=true`);
      return r?.items?.[0]?.id ?? null;
    },
    async remove(id) {
      await call("PATCH", `${CAL}/${encodeURIComponent(id)}?sendUpdates=none`, { status: "cancelled" });
    },
  };

  // Gmail
  const GM = "https://gmail.googleapis.com/gmail/v1/users/me";
  let labelsP: Promise<{ byId: Map<string, string>; byName: Map<string, string> }> | null = null;
  const labels = () =>
    (labelsP ??= call("GET", `${GM}/labels`).then((r) => {
      const byId = new Map<string, string>();
      const byName = new Map<string, string>();
      for (const l of r?.labels ?? []) {
        byId.set(l.id, l.type === "system" ? l.id : l.name);
        byName.set((l.type === "system" ? l.id : l.name).toLowerCase(), l.id);
      }
      return { byId, byName };
    }));
  const thFields = async (t: any): Promise<Record<string, unknown>> => {
    const { byId } = await labels();
    const msgs: any[] = t.messages ?? [];
    const ids = new Set<string>(msgs.flatMap((m) => m.labelIds ?? []));
    const first = msgs[0];
    return {
      subject: header(first, "Subject"),
      from: header(first, "From"),
      snippet: first?.snippet ?? "",
      date: header(msgs[msgs.length - 1], "Date"),
      labels: [...ids].filter((i) => i !== "TRASH").map((i) => byId.get(i) ?? i).sort(),
      trashed: ids.has("TRASH"),
    };
  };
  const getThread = (id: string) => call("GET", `${GM}/threads/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`);
  const thread: RecordAdapter = {
    ...base(G_THREAD, "gmail"),
    async list(query, limit) {
      const q = query?.trim() ? `&q=${encodeURIComponent(query)}` : "";
      const r = await call("GET", `${GM}/threads?maxResults=${Math.min(limit, 25)}${q}`);
      const out: Row[] = [];
      for (const t of r?.threads ?? []) {
        const full = await getThread(t.id);
        if (full) {
          const fields = await thFields(full);
          out.push({ id: t.id, label: G_THREAD.label(fields), fields });
        }
      }
      // Gmail's own search failed to match: fall back to recent threads ranked by words.
      if (!out.length && q) return thread.list(undefined, 25).then((rows) => rank(rows, query, limit));
      return out;
    },
    async read(id) {
      const t = await getThread(id);
      if (!t) return null;
      const fields = await thFields(t);
      return { label: G_THREAD.label(fields), fields };
    },
    async write(id, patch) {
      if (patch.trashed === true) await call("POST", `${GM}/threads/${encodeURIComponent(id)}/trash`);
      if (patch.trashed === false) await call("POST", `${GM}/threads/${encodeURIComponent(id)}/untrash`);
      if (Array.isArray(patch.labels)) {
        const { byName } = await labels();
        const cur = await thread.read(id);
        const want = new Set((patch.labels as unknown[]).map((l) => String(l)));
        const have = new Set((cur?.fields.labels as string[]) ?? []);
        const idOf = (n: string) => {
          const i = byName.get(n.toLowerCase());
          if (!i) throw new Error(`Gmail has no label "${n}"`);
          return i;
        };
        const add = [...want].filter((l) => !have.has(l)).map(idOf);
        const remove = [...have].filter((l) => !want.has(l)).map(idOf);
        if (add.length || remove.length) await call("POST", `${GM}/threads/${encodeURIComponent(id)}/modify`, { addLabelIds: add, removeLabelIds: remove });
      }
    },
  };

  const drFields = (d: any): Record<string, unknown> => ({
    to: addresses(header(d.message, "To")),
    subject: header(d.message, "Subject"),
    body: textBody(d.message?.payload).replace(/\r\n/g, "\n").replace(/\n$/, ""),
  });
  const draft: RecordAdapter = {
    ...base(G_DRAFT, "gmail"),
    async list(query, limit) {
      const r = await call("GET", `${GM}/drafts?maxResults=25`);
      const rows: Row[] = [];
      for (const d of r?.drafts ?? []) {
        const full = await call("GET", `${GM}/drafts/${d.id}?format=full`);
        if (full) rows.push({ id: d.id, label: G_DRAFT.label(drFields(full)), fields: drFields(full) });
      }
      return rank(rows, query, limit);
    },
    async read(id) {
      const d = await call("GET", `${GM}/drafts/${encodeURIComponent(id)}?format=full`);
      return d ? { label: G_DRAFT.label(drFields(d)), fields: drFields(d) } : null;
    },
    async write(id, patch) {
      const cur = await draft.read(id);
      if (!cur) throw new Error(`draft ${id} not found`);
      await call("PUT", `${GM}/drafts/${encodeURIComponent(id)}`, { message: { raw: b64url(rfc822({ ...cur.fields, ...patch })) } });
    },
    async create(input) {
      const r = await call("POST", `${GM}/drafts`, { message: { raw: b64url(rfc822(input)) } });
      return r.id;
    },
    async remove(id) {
      await call("DELETE", `${GM}/drafts/${encodeURIComponent(id)}`);
    },
  };

  // Sheets
  const SH = c.spreadsheetId ? `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(c.spreadsheetId)}` : "";
  const range: RecordAdapter = {
    ...base(G_RANGE, "sheets"),
    norm: (fld, v) => (fld === "values" ? trimValues(v) : v),
    async list() {
      const r = await call("GET", `${SH}?fields=sheets.properties`);
      return ((r?.sheets ?? []) as any[]).map((s) => {
        const p = s.properties;
        const a1 = `${p.title}!A1:${String.fromCharCode(64 + Math.min(p.gridProperties?.columnCount ?? 26, 26))}${Math.min(p.gridProperties?.rowCount ?? 100, 100)}`;
        return { id: a1, label: a1, fields: { range: a1, sheet: p.title, hint: "Read a smaller range by its address before writing it." } };
      });
    },
    async read(id) {
      const r = await call("GET", `${SH}/values/${encodeURIComponent(id)}?valueRenderOption=UNFORMATTED_VALUE`);
      if (!r) return null;
      return { label: id, fields: { range: id, values: trimValues(r.values ?? []) } };
    },
    async write(id, patch) {
      if (!Array.isArray(patch.values)) throw new Error("values must be rows of cells");
      await call("PUT", `${SH}/values/${encodeURIComponent(id)}?valueInputOption=RAW`, { range: id, majorDimension: "ROWS", values: padValues(patch.values as unknown[][], id) });
    },
  };

  // Drive
  const DR = "https://www.googleapis.com/drive/v3/files";
  const FIELDS = "id,name,parents,starred,trashed,mimeType";
  const folderName = new Map<string, string>();
  const nameOfFolder = async (id: string | undefined) => {
    if (!id) return "";
    if (!folderName.has(id)) {
      const r = await call("GET", `${DR}/${id}?fields=id,name`);
      folderName.set(id, r?.name === "My Drive" || !r ? "My Drive" : r.name);
    }
    return folderName.get(id)!;
  };
  const flFields = async (x: any): Promise<Record<string, unknown>> => ({
    name: x.name,
    folder: await nameOfFolder(x.parents?.[0]),
    starred: !!x.starred,
    trashed: !!x.trashed,
    type: String(x.mimeType ?? "").replace("application/vnd.google-apps.", "google-").replace(/^.*\//, ""),
  });
  const folderId = async (name: string) => {
    if (name === "My Drive") return (await call("GET", `${DR}/root?fields=id`)).id as string;
    const q = `mimeType='application/vnd.google-apps.folder' and name='${name.replace(/['\\]/g, "\\$&")}' and trashed=false`;
    const r = await call("GET", `${DR}?q=${encodeURIComponent(q)}&fields=files(id,name)`);
    const hit = r?.files?.[0];
    if (!hit) throw new Error(`No Drive folder named "${name}"`);
    return hit.id as string;
  };
  const file: RecordAdapter = {
    ...base(G_FILE, "drive"),
    async list(query, limit) {
      const ws = words(query);
      const q = ws.length ? ws.map((w) => `name contains '${w.replace(/['\\]/g, "\\$&")}'`).join(" or ") : "trashed=false";
      const r = await call("GET", `${DR}?q=${encodeURIComponent(q)}&pageSize=${Math.min(limit, 100)}&fields=files(${FIELDS})`);
      const rows: Row[] = [];
      for (const x of r?.files ?? []) {
        if (x.mimeType === "application/vnd.google-apps.folder") continue;
        const fields = await flFields(x);
        rows.push({ id: x.id, label: G_FILE.label(fields), fields });
      }
      return rank(rows, query, limit);
    },
    async read(id) {
      const x = await call("GET", `${DR}/${encodeURIComponent(id)}?fields=${FIELDS}`);
      if (!x) return null;
      const fields = await flFields(x);
      return { label: G_FILE.label(fields), fields };
    },
    async write(id, patch) {
      const body: Record<string, unknown> = {};
      let qs = "";
      if ("name" in patch) body.name = patch.name;
      if ("starred" in patch) body.starred = !!patch.starred;
      if ("trashed" in patch) body.trashed = !!patch.trashed;
      if ("folder" in patch) {
        const cur = await call("GET", `${DR}/${encodeURIComponent(id)}?fields=parents`);
        const to = await folderId(String(patch.folder));
        qs = `&addParents=${to}&removeParents=${(cur?.parents ?? []).join(",")}`;
      }
      await call("PATCH", `${DR}/${encodeURIComponent(id)}?fields=id${qs}`, body);
    },
  };

  const out: RecordAdapter[] = [event, thread, draft, file];
  if (c.spreadsheetId) out.push(range);
  return out;
}
