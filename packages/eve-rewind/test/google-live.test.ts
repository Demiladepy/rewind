/**
 * Live: Rewind's record engine against a real Google account. Opt-in: set GOOGLE_CLIENT_ID,
 * GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN (scopes: calendar.events, gmail.modify,
 * spreadsheets, drive). Run with NODE_USE_ENV_PROXY=1 behind a proxy.
 *
 * Every test works only on things it creates (titled "Rewind test …"), and trashes them at the end.
 * It never reads or changes anything else in the account.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeAll } from "../extension/lib/db.ts";
import { byId } from "../extension/lib/journal.ts";
import { createRecordOf, deleteRecord, getRecord, updateRecord } from "../extension/lib/record-tools.ts";
import { adapterKey } from "../extension/lib/records.ts";
import { undoEntry } from "../extension/lib/undo.ts";
import { googleAdapters } from "../extension/lib/google.ts";
import type { Deps } from "../extension/lib/types.ts";
import { callRef, freshDeps } from "./helpers.ts";

const env = process.env;
const skip = !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN ? "set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN" : false;
const run = new Date().toISOString().slice(0, 16);

let access = "";
const g = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${access}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${url} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
};

let d: Deps;
const made = { events: [] as string[], files: [] as string[], threads: [] as string[], drafts: [] as string[] };
let sheetId = "";
let folderA = "";
let folderB = "";

before(async () => {
  if (skip) return;
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: env.GOOGLE_REFRESH_TOKEN!, grant_type: "refresh_token" }),
  }).then((r) => r.json() as Promise<any>);
  access = tok.access_token;
  // A spreadsheet, two folders and a file, all made for this run.
  const sheet = await g("POST", "https://sheets.googleapis.com/v4/spreadsheets", { properties: { title: `Rewind test budget ${run}` }, sheets: [{ properties: { title: "Budget" } }] });
  sheetId = sheet.spreadsheetId;
  made.files.push(sheetId);
  await g("PUT", `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Budget!A1:C4?valueInputOption=RAW`, {
    values: [["Item", "Planned", "Spent"], ["Rent", 350000, 350000], ["Food", 120000, 96500], ["Transport", 40000, 51200]],
  });
  const folder = (name: string) => g("POST", "https://www.googleapis.com/drive/v3/files", { name, mimeType: "application/vnd.google-apps.folder" }).then((x) => x.id as string);
  folderA = await folder(`Rewind test downloads ${run}`);
  folderB = await folder(`Rewind test receipts ${run}`);
  made.files.push(folderA, folderB);
  const base = await freshDeps();
  d = { ...base, records: new Map(googleAdapters({ clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, refreshToken: env.GOOGLE_REFRESH_TOKEN!, spreadsheetId: sheetId }).map((a) => [adapterKey(a.system, a.kind), a])) };
});

after(async () => {
  if (!skip) {
    for (const id of made.events) await g("DELETE", `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}?sendUpdates=none`).catch(() => {});
    for (const id of made.files) await g("PATCH", `https://www.googleapis.com/drive/v3/files/${id}`, { trashed: true }).catch(() => {});
    for (const id of made.threads) await g("POST", `https://gmail.googleapis.com/gmail/v1/users/me/threads/${id}/trash`).catch(() => {});
    for (const id of made.drafts) await g("DELETE", `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${id}`).catch(() => {});
  }
  await closeAll();
});

test("google calendar: create, move, cancel; each undone; a later edit is kept", { skip }, async () => {
  const c = await createRecordOf(d, callRef(`gc-${run}-1`), "rewind__create_record", "google_calendar/event", {
    summary: `Rewind test dentist ${run}`,
    start: "2026-12-22T15:00:00+01:00",
    end: "2026-12-22T16:00:00+01:00",
  });
  assert.equal(c.status, "verified", c.note);
  const id = (await byId(d.db, c.entryId!))!.targetId;
  made.events.push(id);

  // The live API answers in the calendar's own time zone; Rewind compares instants.
  const move = await updateRecord(d, callRef(`gc-${run}-2`), "rewind__update_record", "google_calendar/event", id, { start: "2026-12-24T14:00:00Z", end: "2026-12-24T15:00:00Z" });
  assert.equal(move.status, "verified", move.note);
  const cancel = await deleteRecord(d, callRef(`gc-${run}-3`), "rewind__delete_record", "google_calendar/event", id);
  assert.equal(cancel.status, "verified", cancel.note);
  assert.equal((await g("GET", `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`)).status, "cancelled");

  for (const e of [cancel, move]) assert.equal((await undoEntry(d, callRef(`gc-${run}-4`), e.entryId!)).result, "rewound");
  const back = await g("GET", `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`);
  assert.equal(back.status, "confirmed");
  assert.equal(new Date(back.start.dateTime).toISOString(), "2026-12-22T14:00:00.000Z");

  const again = await updateRecord(d, callRef(`gc-${run}-5`), "rewind__update_record", "google_calendar/event", id, { location: "Smile Clinic" });
  await g("PATCH", `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}?sendUpdates=none`, { location: "Smile Clinic, room 4" });
  assert.equal((await undoEntry(d, callRef(`gc-${run}-6`), again.entryId!)).result, "conflict");
  assert.equal((await getRecord(d, "google_calendar/event", id)).fields.location, "Smile Clinic, room 4");
});

test("gmail: archive and trash a thread, undo both; a draft is removed on undo", { skip }, async () => {
  const raw = Buffer.from(
    [`From: "Weekly deals" <deals@example.com>`, `To: me@example.com`, `Subject: Rewind test newsletter ${run}`, "Content-Type: text/plain; charset=UTF-8", "", "40% off this weekend."].join("\r\n"),
  ).toString("base64url");
  const msg = await g("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages?internalDateSource=dateHeader", { raw, labelIds: ["INBOX", "UNREAD"] });
  const tid = msg.threadId as string;
  made.threads.push(tid);

  const arch = await updateRecord(d, callRef(`gm-${run}-1`), "rewind__update_record", "gmail/thread", tid, { labels: ["UNREAD"] });
  assert.equal(arch.status, "verified", arch.note);
  const trash = await deleteRecord(d, callRef(`gm-${run}-2`), "rewind__delete_record", "gmail/thread", tid);
  assert.equal(trash.status, "verified", trash.note);
  for (const e of [trash, arch]) assert.equal((await undoEntry(d, callRef(`gm-${run}-3`), e.entryId!)).result, "rewound");
  const back = (await getRecord(d, "gmail/thread", tid)).fields;
  assert.deepEqual([back.labels, back.trashed], [["INBOX", "UNREAD"], false]);

  const dr = await createRecordOf(d, callRef(`gm-${run}-4`), "rewind__create_record", "gmail/draft", { to: ["ada@example.com"], subject: `Rewind test reply ${run}`, body: "Wednesday 11:00 works." });
  assert.equal(dr.status, "verified", dr.note);
  const did = (await byId(d.db, dr.entryId!))!.targetId;
  made.drafts.push(did);
  assert.equal((await getRecord(d, "gmail/draft", did)).fields.body, "Wednesday 11:00 works.");
  assert.equal((await undoEntry(d, callRef(`gm-${run}-5`), dr.entryId!)).result, "rewound");
  await assert.rejects(g("GET", `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${did}`), /404/);
});

test("sheets: an edit is undone cell for cell, including cells it filled in", { skip }, async () => {
  const id = "Budget!A1:C5";
  const before = (await getRecord(d, "sheets/range", id)).fields.values;
  const w = await updateRecord(d, callRef(`gs-${run}-1`), "rewind__update_record", "sheets/range", id, {
    values: [["Item", "Planned", "Spent"], ["Rent", 350000, 350000], ["Food", 120000, 96500], ["Transport", 40000, 40000], ["Savings", 100000, 0]],
  });
  assert.equal(w.status, "verified", w.note);
  assert.equal((await undoEntry(d, callRef(`gs-${run}-2`), w.entryId!)).result, "rewound");
  const now = await g("GET", `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(id)}?valueRenderOption=UNFORMATTED_VALUE`);
  assert.deepEqual(now.values, before, "the added Savings row is cleared again");
});

test("drive: rename, move and trash a file; each undone", { skip }, async () => {
  const f = await g("POST", "https://www.googleapis.com/drive/v3/files", { name: `scan_0042 ${run}.txt`, mimeType: "text/plain", parents: [folderA] });
  made.files.push(f.id);
  const rename = await updateRecord(d, callRef(`gd-${run}-1`), "rewind__update_record", "drive/file", f.id, { name: `Rent receipt Dec 2026 ${run}.txt` });
  const move = await updateRecord(d, callRef(`gd-${run}-2`), "rewind__update_record", "drive/file", f.id, { folder: `Rewind test receipts ${run}` });
  const trash = await deleteRecord(d, callRef(`gd-${run}-3`), "rewind__delete_record", "drive/file", f.id);
  for (const e of [rename, move, trash]) assert.equal(e.status, "verified", e.note);
  for (const e of [trash, move, rename]) assert.equal((await undoEntry(d, callRef(`gd-${run}-4`), e.entryId!)).result, "rewound");
  const back = await g("GET", `https://www.googleapis.com/drive/v3/files/${f.id}?fields=name,parents,trashed`);
  assert.deepEqual([back.name, back.parents, back.trashed], [`scan_0042 ${run}.txt`, [folderA], false]);
});
