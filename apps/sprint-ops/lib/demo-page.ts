/**
 * The hosted demo page (GET /demo): chat beside the Rewind journal, with a Sprint board and a
 * Life admin scenario. Generated from demo-page.html by build-demo-page.mjs: edit the HTML, then
 * run `node lib/build-demo-page.mjs`.
 */
export const DEMO_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rewind · live demo</title>
<style>
  :root { --bg:#f7f7f8; --panel:#fff; --text:#0b0b0c; --muted:#6b6b72; --faint:#a3a3aa; --line:#e7e7ea; --soft:#f1f1f3;
    --green:#11875a; --green-bg:#e9f7f0; --amber:#a35c00; --amber-bg:#fff5e6; --red:#c2321f; --red-bg:#fdecea; --blue:#0a62d6; --radius:12px;
    --sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; --mono: ui-monospace, SFMono-Regular, Menlo, monospace; }
  * { box-sizing:border-box; }
  html, body { height:100%; }
  body { margin:0; font:14px/1.5 var(--sans); color:var(--text); background:var(--bg); display:flex; flex-direction:column; -webkit-font-smoothing:antialiased; }
  button { font:inherit; cursor:pointer; }
  a { color:inherit; }

  /* Header */
  header { display:flex; align-items:center; gap:16px; padding:10px 18px; background:var(--panel); border-bottom:1px solid var(--line); }
  .brand { display:flex; align-items:center; gap:10px; text-decoration:none; }
  .logo { width:28px; height:28px; border-radius:8px; background:var(--text); color:#fff; display:grid; place-items:center; font-size:16px; font-weight:600; }
  .brand b { font-size:15px; letter-spacing:-0.01em; }
  .brand span { font-size:12px; color:var(--muted); border:1px solid var(--line); border-radius:999px; padding:1px 8px; }
  .tabs { display:flex; background:var(--soft); border-radius:10px; padding:3px; margin-left:8px; }
  .tabs button { border:0; background:transparent; color:var(--muted); padding:6px 12px; border-radius:8px; font-size:13px; }
  .tabs button[aria-pressed="true"] { background:var(--panel); color:var(--text); box-shadow:0 1px 2px rgba(0,0,0,.08); }
  .spacer { flex:1; }
  .links { display:flex; gap:14px; font-size:13px; color:var(--muted); }
  .links a { text-decoration:none; } .links a:hover { color:var(--text); }
  .pill { font-size:12px; color:var(--muted); display:inline-flex; align-items:center; gap:6px; min-width:84px; justify-content:flex-end; }
  .pill i { width:7px; height:7px; border-radius:50%; background:var(--faint); }
  .pill.busy i { background:var(--blue); animation:pulse 1s infinite ease-in-out; }
  .pill.wait i { background:var(--amber); }
  @keyframes pulse { 50% { opacity:.3; } }
  .ghost { border:1px solid var(--line); background:var(--panel); border-radius:8px; padding:6px 10px; font-size:13px; }

  /* Layout */
  main { flex:1; display:grid; grid-template-columns:minmax(380px, 1.25fr) minmax(340px, 1fr); min-height:0; }
  #chat { display:flex; flex-direction:column; min-height:0; }
  #log { flex:1; overflow-y:auto; padding:24px 28px 12px; display:flex; flex-direction:column; gap:14px; }
  aside { display:flex; flex-direction:column; min-height:0; border-left:1px solid var(--line); background:var(--panel); }
  aside .head { display:flex; align-items:center; justify-content:space-between; padding:10px 16px; border-bottom:1px solid var(--line); font-size:13px; }
  aside .head b { font-weight:600; } aside .head a { color:var(--muted); text-decoration:none; font-size:12px; }
  iframe { flex:1; width:100%; border:0; background:var(--panel); }
  @media (max-width: 980px) { main { grid-template-columns:1fr; grid-template-rows:1fr 42vh; } aside { border-left:0; border-top:1px solid var(--line); } .links { display:none; } }
  @media (max-width: 640px) { .tabs button { padding:6px 8px; } .brand span { display:none; } #log { padding:16px; } }

  /* Intro */
  .intro { max-width:620px; margin:12px auto 0; }
  .intro h2 { font-size:24px; line-height:1.2; letter-spacing:-0.02em; margin:0 0 10px; }
  .intro p { color:var(--muted); margin:0 0 16px; font-size:15px; }
  .steps { display:grid; gap:8px; margin:0 0 16px; padding:0; list-style:none; counter-reset:s; }
  .steps li { background:var(--panel); border:1px solid var(--line); border-radius:var(--radius); padding:10px 14px 10px 44px; position:relative; }
  .steps li::before { counter-increment:s; content:counter(s); position:absolute; left:14px; top:10px; width:20px; height:20px; border-radius:50%; background:var(--soft); font-size:12px; display:grid; place-items:center; color:var(--muted); }
  .steps li b { display:block; }
  .steps li span { color:var(--muted); }
  .facts { display:flex; flex-wrap:wrap; gap:8px; font-size:12px; color:var(--muted); }
  .facts span { border:1px solid var(--line); border-radius:999px; padding:3px 10px; background:var(--panel); }

  /* Messages */
  .user { align-self:flex-end; max-width:80%; background:var(--text); color:#fff; padding:10px 14px; border-radius:14px 14px 4px 14px; white-space:pre-wrap; }
  .agent { align-self:flex-start; max-width:92%; }
  .who { font-size:11px; color:var(--faint); text-transform:uppercase; letter-spacing:.06em; margin:0 0 4px; }
  .md { background:var(--panel); border:1px solid var(--line); border-radius:4px 14px 14px 14px; padding:12px 16px; }
  .md:empty { display:none; }
  .md p { margin:0 0 8px; } .md p:last-child { margin-bottom:0; }
  .md ul { margin:0 0 8px; padding-left:20px; } .md li { margin:2px 0; }
  .md code { font-family:var(--mono); font-size:12px; background:var(--soft); border-radius:4px; padding:0 4px; }
  .md table { border-collapse:collapse; margin:4px 0 8px; font-size:13px; }
  .md th, .md td { border-bottom:1px solid var(--line); padding:5px 10px 5px 0; text-align:left; vertical-align:top; }
  .note { align-self:center; font-size:12px; color:var(--muted); }
  .note.bad { color:var(--red); }

  /* Activity: what the agent did, in words */
  .acts { align-self:stretch; background:var(--panel); border:1px solid var(--line); border-radius:var(--radius); overflow:hidden; }
  .acts .title { display:flex; justify-content:space-between; padding:8px 14px; font-size:12px; color:var(--muted); background:var(--soft); }
  .act { display:grid; grid-template-columns:18px 1fr auto; gap:10px; align-items:start; padding:8px 14px; border-top:1px solid var(--line); font-size:13px; }
  .act:first-of-type { border-top:0; }
  .act .dot { width:8px; height:8px; border-radius:50%; margin-top:6px; background:var(--faint); justify-self:center; }
  .act.running .dot { background:var(--blue); animation:pulse 1s infinite; }
  .act.read { color:var(--muted); }
  .act.read .what b { font-weight:500; }
  .act .what b { font-weight:600; margin-right:6px; }
  .act .tags { display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
  .tag { font-size:11px; border-radius:6px; padding:1px 7px; white-space:nowrap; }
  .t-undo { color:var(--green); background:var(--green-bg); }
  .t-remove { color:var(--amber); background:var(--amber-bg); }
  .t-perm, .t-bad { color:var(--red); background:var(--red-bg); }
  .t-ok { color:var(--muted); background:var(--soft); }
  .act.reversible .dot, .act.restore .dot { background:var(--green); }
  .act.compensable .dot { background:var(--amber); }
  .act.irreversible .dot, .act.failed .dot { background:var(--red); }

  /* Approval and question cards */
  .card { align-self:stretch; border:1px solid #f0c98a; background:var(--amber-bg); border-radius:var(--radius); padding:12px 14px; }
  .card .k { font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:var(--amber); margin-bottom:4px; }
  .card .prompt { font-weight:600; white-space:pre-wrap; margin-bottom:8px; }
  .card dl { display:grid; grid-template-columns:auto 1fr; gap:2px 12px; margin:0 0 10px; font-size:12px; }
  .card dt { color:var(--muted); } .card dd { margin:0; font-family:var(--mono); word-break:break-word; }
  .card .opts { display:flex; gap:8px; flex-wrap:wrap; }
  .card button { border-radius:8px; padding:6px 14px; border:1px solid var(--line); background:var(--panel); }
  .card button.primary { background:var(--text); color:#fff; border-color:var(--text); }
  .card.done { background:var(--panel); border-color:var(--line); padding:8px 14px; }
  .card.done .k, .card.done dl, .card.done .opts { display:none; }
  .card.done .prompt { font-weight:400; color:var(--muted); margin:0; }
  .card .outcome { font-size:12px; color:var(--muted); }

  /* Bottom: undo bar, suggestions, composer */
  .bottom { padding:10px 28px 18px; }
  #undobar { display:none; align-items:center; gap:12px; justify-content:space-between; background:var(--text); color:#fff; border-radius:var(--radius); padding:10px 12px 10px 16px; margin-bottom:10px; }
  #undobar.show { display:flex; }
  #undobar span { font-size:13px; }
  #undobar button { border:0; border-radius:8px; padding:7px 14px; background:#fff; color:var(--text); font-weight:600; }
  #suggest { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px; }
  #suggest button { border:1px solid var(--line); background:var(--panel); border-radius:999px; padding:5px 12px; font-size:12px; color:var(--muted); text-align:left; }
  #suggest button:hover { color:var(--text); border-color:#cfcfd4; }
  form { display:flex; align-items:flex-end; gap:8px; background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:8px 8px 8px 14px; box-shadow:0 1px 2px rgba(0,0,0,.04); }
  form:focus-within { border-color:#c9c9cf; }
  textarea { flex:1; font:inherit; resize:none; border:0; outline:0; padding:6px 0; height:44px; max-height:160px; background:transparent; }
  #send { border:0; background:var(--text); color:#fff; border-radius:10px; padding:9px 16px; }
  #send:disabled { opacity:.35; cursor:default; }
  .hint { font-size:11px; color:var(--faint); margin-top:6px; text-align:center; }
</style>
</head>
<body>
<header>
  <a class="brand" href="/docs" title="Rewind docs"><span class="logo" aria-hidden="true">↺</span><b>Rewind</b><span>live demo</span></a>
  <nav class="tabs" aria-label="Scenario">
    <button type="button" data-scenario="sprint" aria-pressed="true">Sprint board · Linear</button>
    <button type="button" data-scenario="life" aria-pressed="false">Life admin · calendar &amp; inbox</button>
  </nav>
  <span class="spacer"></span>
  <nav class="links"><a href="/docs" target="_blank" rel="noopener">Docs</a><a href="https://github.com/Demiladepy/rewind" target="_blank" rel="noopener">GitHub</a></nav>
  <span class="pill" id="status"><i></i><span>ready</span></span>
  <button type="button" class="ghost" id="new">New conversation</button>
</header>
<main>
  <section id="chat" aria-label="Chat with the agent">
    <div id="log" aria-live="polite"></div>
    <div class="bottom">
      <div id="undobar" role="status"><span id="undotext"></span><button type="button" id="undobtn">↺ Undo</button></div>
      <div id="suggest"></div>
      <form id="form">
        <textarea id="input" placeholder="Ask the agent to change something…" aria-label="Message"></textarea>
        <button id="send" type="submit">Send</button>
      </form>
      <div class="hint">Enter to send · Shift+Enter for a new line</div>
    </div>
  </section>
  <aside aria-label="Rewind journal">
    <div class="head"><b>Journal</b><a id="tl-open" href="/eve/v1/rewind" target="_blank" rel="noopener">open full timeline ↗</a></div>
    <iframe id="timeline" title="Rewind timeline" src="/eve/v1/rewind?embed=1"></iframe>
  </aside>
</main>
<script>
(() => {
  const SCENARIOS = {
    sprint: {
      title: "An agent on a real Linear team. Every change it makes can be undone.",
      lead: "Each write goes through Rewind: it records what was there first, makes the change, then reads it back. Undo puts it back exactly, and never overwrites a teammate who edited after the agent.",
      steps: [
        ["Ask for a change", "“Cancel every stale issue and leave a one-line comment on each saying why.”"],
        ["Watch the journal", "Each change appears on the right, with whether it can be undone."],
        ["Press ↺ Undo", "Statuses come back exactly; comments are deleted."],
      ],
      facts: ["Linear team RWD (real)", "Claude Sonnet 5.5", "email always asks first", "comments are reviewed by Jev"],
      suggest: [
        "Which issues are labelled stale?",
        "Cancel every stale issue and leave a one-line comment on each saying why.",
        "Raise the priority of every bug to High.",
        "What did you change, and can all of it be undone?",
        "Email the team lead a two-line sprint summary.",
      ],
    },
    life: {
      title: "A personal assistant you can say “undo” to.",
      lead: "The same agent manages a calendar, an inbox, a budget sheet, files and notes (a simulated account). Ask it to show you first, apply the plan in one click, and undo all of it later.",
      steps: [
        ["Ask it to plan first", "“Show me first: move my dentist to Thursday, same time, archive the two newsletters, and draft a reply to Ada saying Wednesday 11:00 works.”"],
        ["Apply the plan", "One card with every change; nothing happens until you press Apply."],
        ["Press ↺ Undo", "The dentist moves back, the newsletters return, the draft is deleted."],
      ],
      facts: ["calendar, inbox, sheet, files, notes", "deletes go to a trash", "preview before apply"],
      suggest: [
        "What's on my calendar this week?",
        "Show me first: move my dentist to Thursday, same time, archive the two newsletters, and draft a reply to Ada saying Wednesday 11:00 works.",
        "Raise the planned Transport budget to 55,000.",
        "Rename scan_0042.pdf to receipt-december.pdf.",
        "What did you change today, and what can't be undone?",
      ],
    },
  };
  const VERB = {
    linear_set_status: "Status", linear_set_priority: "Priority", linear_set_labels: "Labels", linear_set_assignee: "Assignee",
    linear_comment: "Comment", linear_create_issue: "New issue", send_email: "Email", update_record: "Updated", create_record: "Created",
    delete_record: "Deleted", find_records: "Looked up", get_record: "Opened", linear_search_issues: "Searched issues", linear_get_issue: "Read issue",
    linear_workspace: "Read the workspace", history: "Read the journal", undo: "Undo", preview_start: "Preview on", preview_apply: "Applied the plan",
    preview_discard: "Discarded the plan", explainer: "Explainer", research: "Research subagent", partner: "Partner agent",
    remember: "Saved a rule", list: "Read your rules", forget: "Removed a rule",
  };
  const $ = (id) => document.getElementById(id);
  const log = $("log"), input = $("input"), send = $("send");
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const add = (n) => { log.appendChild(n); scroll(); return n; };

  let scenario = sessionStorage.getItem("rewind-demo-scenario") || "sprint";
  let sessionId = sessionStorage.getItem("rewind-demo-session");
  let cursor = 0, reading = false, busy = false;
  const seenLines = new Set(); // a reconnect can replay lines already shown
  const parts = new Map(), calls = new Map(), cards = new Map();
  let acts = null; // the activity list of the current turn
  let undoable = 0, sawUndo = false; // what the current turn changed

  function setBusy(b, text, kind) {
    busy = b; send.disabled = b;
    const pill = $("status"); pill.className = "pill" + (b ? " busy" : kind ? " " + kind : "");
    pill.querySelector("span").textContent = text || (b ? "working…" : "ready");
  }
  const bare = (name) => { const s = String(name || ""); const i = s.lastIndexOf("__"); return i >= 0 ? s.slice(i + 2) : s; };

  function renderScenario() {
    for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-pressed", String(b.dataset.scenario === scenario));
    const sc = SCENARIOS[scenario];
    const box = $("suggest"); box.textContent = "";
    for (const s of sc.suggest) { const b = el("button", null, s); b.type = "button"; b.onclick = () => { input.value = s; input.focus(); }; box.appendChild(b); }
    const old = $("intro"); if (old) old.remove();
    if (!sessionId) {
      const intro = el("div", "intro"); intro.id = "intro";
      intro.appendChild(el("h2", null, sc.title));
      intro.appendChild(el("p", null, sc.lead));
      const ol = el("ol", "steps");
      for (const [h, t] of sc.steps) { const li = el("li"); li.appendChild(el("b", null, h)); li.appendChild(el("span", null, t)); ol.appendChild(li); }
      intro.appendChild(ol);
      const f = el("div", "facts"); for (const x of sc.facts) f.appendChild(el("span", null, x)); intro.appendChild(f);
      log.prepend(intro);
    }
  }
  for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => { scenario = b.dataset.scenario; sessionStorage.setItem("rewind-demo-scenario", scenario); renderScenario(); };

  function showTimeline() {
    // Before the first message, a session no change belongs to: the journal starts empty.
    const id = sessionId || "not-started";
    $("timeline").src = "/eve/v1/rewind?session=" + encodeURIComponent(id) + "&embed=1";
    $("tl-open").href = "/eve/v1/rewind" + (sessionId ? "?session=" + encodeURIComponent(sessionId) : "");
  }

  async function api(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(res.status + ": " + text.slice(0, 200));
    return text ? JSON.parse(text) : {};
  }

  function hideUndo() { $("undobar").classList.remove("show"); }
  async function sendMessage(message) {
    const intro = $("intro"); if (intro) intro.remove();
    hideUndo();
    add(el("div", "user", message));
    acts = null; undoable = 0; sawUndo = false;
    setBusy(true);
    try {
      if (!sessionId) {
        sessionId = (await api("/eve/v1/session", { message })).sessionId;
        sessionStorage.setItem("rewind-demo-session", sessionId);
        showTimeline();
        follow();
      } else await api("/eve/v1/session/" + encodeURIComponent(sessionId), { message });
    } catch (e) { add(el("div", "note bad", "Could not send: " + e.message)); setBusy(false); }
  }

  async function answer(interactionId, optionId, card) {
    for (const b of card.querySelectorAll("button")) b.disabled = true;
    try { await api("/eve/v1/session/" + encodeURIComponent(sessionId), { answers: [{ interactionId, optionId }] }); setBusy(true); }
    catch (e) { add(el("div", "note bad", "Could not answer: " + e.message)); for (const b of card.querySelectorAll("button")) b.disabled = false; }
  }

  // Markdown, safely: escape everything, then a few inline and block rules.
  const finalized = new Set();
  const raw = new Map();
  function esc(t) { return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function inline(t) { return esc(t).replace(/\\*\\*([^*]+)\\*\\*/g, "<b>$1</b>").replace(/\\x60([^\\x60]+)\\x60/g, "<code>$1</code>"); }
  function md(text) {
    const out = []; let list = null; let table = null;
    const flushTable = () => { if (!table) return; const [head, ...rows] = table; out.push("<table><thead><tr>" + head.map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" + rows.map((r) => "<tr>" + r.map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>"); table = null; };
    for (const line of text.split("\\n")) {
      if (/^\\s*\\|.*\\|\\s*$/.test(line)) {
        if (/^\\s*\\|[\\s:|-]+\\|\\s*$/.test(line)) continue;
        if (list) { out.push("<ul>" + list.join("") + "</ul>"); list = null; }
        (table = table || []).push(line.trim().slice(1, -1).split("|").map((c) => c.trim()));
        continue;
      }
      flushTable();
      const li = line.match(/^\\s*[-*]\\s+(.*)$/);
      if (li) { if (!list) { list = []; } list.push("<li>" + inline(li[1]) + "</li>"); continue; }
      if (list) { out.push("<ul>" + list.join("") + "</ul>"); list = null; }
      if (line.trim()) out.push("<p>" + inline(line.replace(/^#+\\s*/, "")) + "</p>");
    }
    if (list) out.push("<ul>" + list.join("") + "</ul>");
    flushTable();
    return out.join("");
  }
  function textPart(id, value, final) {
    if (finalized.has(id)) return; // a replayed delta after the final text
    if (!value && !raw.has(id)) return;
    let n = parts.get(id);
    if (!n) {
      const wrap = add(el("div", "agent")); wrap.appendChild(el("div", "who", "Agent"));
      n = wrap.appendChild(el("div", "md")); parts.set(id, n);
      acts = null; // later activity starts a new group below this reply
    }
    const text = final ? value : (raw.get(id) || "") + value;
    raw.set(id, text);
    if (final) finalized.add(id);
    n.innerHTML = md(text);
    scroll();
  }

  function group() {
    if (acts) return acts;
    const box = add(el("div", "acts"));
    const t = el("div", "title"); t.appendChild(el("span", null, "What the agent did")); const c = el("span", null, ""); t.appendChild(c);
    box.appendChild(t);
    acts = { box, count: c, n: 0 };
    return acts;
  }
  function callRow(d) {
    const name = d.capability && d.capability.name;
    const g = group();
    const row = el("div", "act running");
    row.appendChild(el("span", "dot"));
    const what = el("span", "what"); what.appendChild(el("b", null, VERB[bare(name)] || bare(name).replace(/_/g, " ")));
    const s = el("span", null, "working…"); what.appendChild(s);
    row.appendChild(what);
    const tags = el("span", "tags"); row.appendChild(tags);
    g.box.appendChild(row); g.n += 1; g.count.textContent = g.n + (g.n === 1 ? " step" : " steps");
    calls.set(d.callId, { row, s, tags, name, input: d.input });
    scroll();
  }
  function tag(box, cls, text) { box.appendChild(el("span", "tag " + cls, text)); }
  function settleCall(d) {
    const c = calls.get(d.callId); if (!c) return;
    const o = d.output || {};
    c.row.classList.remove("running");
    if (d.outcome !== "completed") {
      c.row.classList.add("failed");
      c.s.textContent = d.outcome === "rejected" ? "not run" : (d.outcome || "failed");
      tag(c.tags, "t-bad", d.outcome === "rejected" ? "denied" : "failed");
      return;
    }
    if (o.summary) {
      c.s.textContent = o.summary;
      if (o.class) c.row.classList.add(o.class);
      if (o.class === "reversible") tag(c.tags, "t-undo", "undoable");
      else if (o.class === "compensable") tag(c.tags, "t-remove", "removable");
      else if (o.class === "irreversible") tag(c.tags, "t-perm", "permanent");
      if (o.status) tag(c.tags, o.status === "verified" ? "t-ok" : o.status === "drifted" ? "t-remove" : "t-ok", o.status === "verified" ? "✓ verified" : o.status);
      if ((o.class === "reversible" || o.class === "compensable") && (o.status === "verified" || o.status === "drifted")) undoable += 1;
    } else if (typeof o.undone === "number") {
      sawUndo = true;
      c.row.classList.add("restore");
      c.s.textContent = o.undone + (o.undone === 1 ? " change put back" : " changes put back") + (o.keptLaterEdits ? ", kept " + o.keptLaterEdits + " later edit(s)" : "") + (o.notUndoable ? ", " + o.notUndoable + " can't be undone" : "");
      tag(c.tags, "t-undo", "↺ undone");
    } else if (typeof o.applied === "number") {
      c.row.classList.add(o.applied ? "reversible" : "read");
      c.s.textContent = o.applied ? o.applied + (o.applied === 1 ? " change applied" : " changes applied") + (o.notApplied ? ", " + o.notApplied + " not applied" : "") : (o.message || "nothing applied");
      if (o.applied) { tag(c.tags, "t-undo", "undoable"); undoable += o.applied; }
    } else {
      c.row.classList.add("read");
      c.s.textContent = "";
    }
    if (o.note) c.row.title = o.note;
  }

  function openCard(d) {
    const r = d.request || {};
    const card = el("div", "card");
    card.appendChild(el("div", "k", r.kind === "approval" ? "Needs your approval" : "The agent is asking"));
    card.appendChild(el("div", "prompt", r.prompt || (r.kind === "approval" ? "Approve this action?" : "")));
    // The approval names its call (subject.callId); the input is on that call's call.requested.
    const sub = d.subject || {};
    const cid = sub.callId || (sub.call && sub.call.callId);
    const input = (sub.call && sub.call.input) || (cid && calls.get(cid) && calls.get(cid).input);
    if (input && typeof input === "object") {
      const dl = el("dl");
      for (const [k, v] of Object.entries(input).slice(0, 8)) {
        const val = typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x !== "object") ? v.join(", ") : JSON.stringify(v);
        dl.appendChild(el("dt", null, k)); dl.appendChild(el("dd", null, val.length > 240 ? val.slice(0, 240) + "…" : val));
      }
      card.appendChild(dl);
    }
    const opts = el("div", "opts");
    const options = (r.options && r.options.length) ? r.options : r.kind === "approval" ? [{ id: "approve", label: "Approve" }, { id: "deny", label: "Deny" }] : [];
    options.forEach((o, i) => { const b = el("button", i === 0 ? "primary" : null, o.label || o.id); b.type = "button"; b.onclick = () => { card.dataset.choice = o.label || o.id; answer(d.interactionId, o.id, card); }; opts.appendChild(b); });
    card.appendChild(opts);
    cards.set(d.interactionId, card);
    add(card);
    acts = null;
    setBusy(false, "waiting for you", "wait");
  }
  function settleCard(d) {
    const c = cards.get(d.interactionId); if (!c) return;
    c.classList.add("done");
    for (const b of c.querySelectorAll("button")) b.disabled = true;
    const p = c.querySelector(".prompt");
    const answered = ["answered", "responded", "accepted", "approved"].includes(d.outcome);
    const how = c.dataset.choice ? "You chose " + c.dataset.choice + "." : answered ? "Answered." : d.outcome === "withdrawn" ? "Withdrawn: you sent a new message, so it did not run." : "Closed (" + d.outcome + ").";
    p.textContent = (p.textContent.replace(/\\?$/, "") || "Request") + " — " + how;
  }

  function turnSettled(d) {
    setBusy(false);
    if (d.outcome && d.outcome !== "completed") add(el("div", "note bad", "The turn ended: " + d.outcome));
    const f = $("timeline"); if (f.contentWindow) f.contentWindow.location.reload();
    if (undoable > 0 && !sawUndo) {
      $("undotext").textContent = undoable + (undoable === 1 ? " change" : " changes") + " in that turn can be undone.";
      $("undobar").classList.add("show");
    }
    acts = null;
  }

  function fact(f) {
    const d = f.data || {};
    switch (f.type) {
      case "call.requested": if (d.capability && d.capability.kind === "tool") callRow(d); break;
      case "call.settled": settleCall(d); break;
      case "interaction.opened": openCard(d); break;
      case "interaction.settled": settleCard(d); break;
      case "turn.started": setBusy(true); break;
      case "turn.settled": turnSettled(d); break;
      case "model.settled": if (d.outcome === "failed" && d.error) add(el("div", "note bad", "Model call failed: " + d.error.message)); break;
      case "delivery.consumed": break;
      default:
        if (d.kind === "text" && d.phase === "reply" && typeof d.value === "string") textPart(d.partId, d.value, true);
    }
  }

  async function follow() {
    if (reading || !sessionId) return;
    reading = true;
    for (;;) {
      try {
        const res = await fetch("/eve/v1/session/" + encodeURIComponent(sessionId) + "/stream?startIndex=" + cursor);
        if (res.status === 410 || res.status === 404) { add(el("div", "note", "This conversation has ended. Start a new one.")); sessionStorage.removeItem("rewind-demo-session"); break; }
        if (!res.ok) throw new Error(String(res.status));
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ""; let ended = false;
        for (;;) {
          const { value, done } = await reader.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line) continue;
            const rec = JSON.parse(line);
            if (rec.$eve === "stream.ended") ended = true;
            if (rec.progress && rec.progress.data && typeof rec.progress.data.delta === "string" && rec.progress.data.partId) textPart(rec.progress.data.partId, rec.progress.data.delta, false);
            if (Array.isArray(rec.facts) && !seenLines.has(line)) { seenLines.add(line); cursor += 1; for (const f of rec.facts) fact(f); }
          }
        }
        if (ended) break;
      } catch (e) { await new Promise((r) => setTimeout(r, 1500)); }
    }
    reading = false;
  }

  $("form").addEventListener("submit", (e) => { e.preventDefault(); const m = input.value.trim(); if (!m || busy) return; input.value = ""; sendMessage(m); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("form").requestSubmit(); } });
  $("undobtn").onclick = () => { if (!busy) sendMessage("Undo that."); };
  $("new").onclick = () => { sessionStorage.removeItem("rewind-demo-session"); location.reload(); };

  renderScenario();
  showTimeline();
  if (sessionId) { follow(); setBusy(false); }
})();
</script>
</body>
</html>
`;
