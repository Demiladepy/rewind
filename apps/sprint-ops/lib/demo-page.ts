/**
 * The hosted demo: a chat with the agent on the left, the Rewind timeline for the same session on
 * the right. Static HTML; it talks to eve's own session API (/eve/v1/session) and renders every
 * value with textContent. Approvals and questions from the stream become buttons.
 */
export const DEMO_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rewind demo · sprint-ops</title>
<style>
  :root { --bg:#fafafa; --panel:#fff; --line:#eaeaea; --text:#171717; --muted:#6b6b6b; --accent:#0a72ef;
    --green:#1a7f37; --amber:#a15c00; --red:#c4271d; --radius:10px;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); height:100vh; display:flex; flex-direction:column; }
  header { display:flex; align-items:center; gap:12px; padding:12px 20px; border-bottom:1px solid var(--line); background:var(--panel); }
  header h1 { font-size:15px; margin:0; font-weight:600; }
  header .tag { font-size:12px; color:var(--muted); }
  header .spacer { flex:1; }
  header button { font:inherit; font-size:13px; border:1px solid var(--line); background:var(--panel); border-radius:8px; padding:6px 10px; cursor:pointer; }
  main { flex:1; display:grid; grid-template-columns: minmax(360px, 1fr) minmax(360px, 1fr); min-height:0; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; grid-template-rows: 1fr 45vh; } }
  #chat { display:flex; flex-direction:column; min-height:0; border-right:1px solid var(--line); }
  #log { flex:1; overflow-y:auto; padding:20px; display:flex; flex-direction:column; gap:12px; }
  .msg { max-width: 88%; padding:10px 14px; border-radius:var(--radius); line-height:1.45; font-size:14px; white-space:pre-wrap; word-wrap:break-word; }
  .user { align-self:flex-end; background:var(--text); color:#fff; }
  .agent { align-self:flex-start; background:var(--panel); border:1px solid var(--line); }
  .note { align-self:center; font-size:12px; color:var(--muted); }
  .call { align-self:flex-start; font-size:13px; display:flex; gap:8px; align-items:baseline; color:var(--muted); max-width:92%; }
  .call .name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; color:var(--text); }
  .badge { font-size:11px; border-radius:999px; padding:1px 8px; border:1px solid currentColor; white-space:nowrap; }
  .ok { color:var(--green); } .warn { color:var(--amber); } .bad { color:var(--red); } .muted { color:var(--muted); }
  .card { align-self:stretch; border:1px solid var(--amber); background:#fffaf0; border-radius:var(--radius); padding:12px 14px; font-size:14px; }
  .card .prompt { white-space:pre-wrap; margin-bottom:10px; }
  .card .opts { display:flex; gap:8px; flex-wrap:wrap; }
  .card button { font:inherit; font-size:13px; border-radius:8px; padding:6px 12px; cursor:pointer; border:1px solid var(--line); background:var(--panel); }
  .card button.primary { background:var(--text); color:#fff; border-color:var(--text); }
  .card.done { border-color:var(--line); background:var(--panel); opacity:.75; }
  #suggest { display:flex; gap:6px; flex-wrap:wrap; padding:0 20px 10px; }
  #suggest button { font:inherit; font-size:12px; border:1px solid var(--line); background:var(--panel); border-radius:999px; padding:5px 10px; cursor:pointer; color:var(--muted); }
  #suggest button:hover { color:var(--text); border-color:#ccc; }
  form { display:flex; gap:8px; padding:12px 20px 20px; border-top:1px solid var(--line); background:var(--panel); }
  textarea { flex:1; font:inherit; font-size:14px; resize:none; border:1px solid var(--line); border-radius:var(--radius); padding:10px 12px; height:64px; }
  form button { font:inherit; font-size:14px; border:0; background:var(--text); color:#fff; border-radius:var(--radius); padding:0 18px; cursor:pointer; }
  form button:disabled { opacity:.4; cursor:default; }
  iframe { width:100%; height:100%; border:0; background:var(--panel); }
  .status { font-size:12px; color:var(--muted); }
  .msg:empty { display:none; }
  .agent.md { white-space:normal; }
  .agent.md p { margin:0 0 8px; } .agent.md p:last-child { margin-bottom:0; }
  .agent.md ul { margin:0 0 8px; padding-left:20px; } .agent.md li { margin:2px 0; }
  .agent.md table { border-collapse:collapse; margin:4px 0 8px; font-size:13px; }
  .agent.md th, .agent.md td { border-bottom:1px solid var(--line); padding:4px 8px; text-align:left; vertical-align:top; }
  .agent.md th { font-weight:600; }
  .agent.md code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; background:#f3f3f3; border-radius:4px; padding:0 4px; }
  .intro { max-width:560px; margin:8px auto 0; font-size:14px; line-height:1.55; color:var(--text); }
  .intro h2 { font-size:20px; margin:0 0 10px; letter-spacing:-0.01em; }
  .intro ol { padding-left:20px; } .intro li { margin:6px 0; }
  .card .fields { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; color:var(--muted); margin:0 0 10px; white-space:pre-wrap; }
  .card .outcome { font-size:12px; color:var(--muted); margin-top:8px; }
</style>
</head>
<body>
<header>
  <h1>Rewind demo</h1>
  <span class="tag">an eve agent on a real Linear team · every change is journalled, checked and undoable</span>
  <span class="spacer"></span>
  <span class="status" id="status"></span>
  <button type="button" id="new">New conversation</button>
</header>
<main>
  <section id="chat" aria-label="Chat with the agent">
    <div id="log" aria-live="polite">
      <div class="intro" id="intro">
        <h2>Agents make changes. Rewind makes them undoable.</h2>
        <p>This agent manages a real Linear team (RWD). Every write goes through Rewind: the before-state is journalled first, the result is read back, and any change can be put back exactly, without overwriting a teammate's later edit.</p>
        <ol>
          <li><b>Ask for a change.</b> "Cancel every stale issue and leave a one-line comment on each saying why."</li>
          <li><b>Watch the timeline</b> on the right: each write, whether it can be undone, and what checked it.</li>
          <li><b>Say "Undo that."</b> Everything comes back; comments are deleted, and Rewind says what it cannot take back.</li>
        </ol>
        <p class="muted">Email is irreversible, so it always waits for your approval. Writes that can notify people are reviewed first.</p>
      </div>
    </div>
    <div id="suggest"></div>
    <form id="form">
      <textarea id="input" placeholder="Message the agent" aria-label="Message"></textarea>
      <button id="send" type="submit">Send</button>
    </form>
  </section>
  <iframe id="timeline" title="Rewind timeline" src="/eve/v1/rewind"></iframe>
</main>
<script>
(() => {
  const SUGGEST = [
    "Which issues are labelled stale?",
    "Cancel every stale issue and leave a one-line comment on each saying why.",
    "Undo that.",
    "What did you change, and can all of it be undone?",
    "Email the team lead a two-line sprint summary.",
  ];
  const $ = (id) => document.getElementById(id);
  const log = $("log"), input = $("input"), send = $("send");
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const add = (n) => { log.appendChild(n); scroll(); return n; };

  let sessionId = sessionStorage.getItem("rewind-demo-session");
  let cursor = 0, reading = false, busy = false;
  const seenLines = new Set(); // a reconnect can replay lines already shown
  const parts = new Map(), calls = new Map(), cards = new Map();

  function setBusy(b, text) { busy = b; send.disabled = b; $("status").textContent = text ?? (b ? "agent is working…" : "ready"); }
  function short(name) { return String(name).replace(/^rewind__linear_/, "").replace(/^rewind__/, ""); }

  for (const s of SUGGEST) { const b = el("button", null, s); b.type = "button"; b.onclick = () => { input.value = s; input.focus(); }; $("suggest").appendChild(b); }

  function showTimeline() { $("timeline").src = "/eve/v1/rewind" + (sessionId ? "?session=" + encodeURIComponent(sessionId) : ""); }

  async function api(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(res.status + ": " + text.slice(0, 200));
    return text ? JSON.parse(text) : {};
  }

  async function sendMessage(message) {
    const intro = document.getElementById("intro"); if (intro) intro.remove();
    add(el("div", "msg user", message));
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
    if (!n) { n = add(el("div", "msg agent md", "")); parts.set(id, n); }
    const text = final ? value : (raw.get(id) || "") + value;
    raw.set(id, text);
    if (final) finalized.add(id);
    n.innerHTML = md(text);
    scroll();
  }

  function callRow(d) {
    const row = el("div", "call");
    row.appendChild(el("span", "name", short(d.capability && d.capability.name)));
    const s = el("span", "muted", "running…");
    row.appendChild(s);
    calls.set(d.callId, { row, s, name: d.capability && d.capability.name });
    add(row);
  }

  function settleCall(d) {
    const c = calls.get(d.callId); if (!c) return;
    const o = d.output || {};
    c.s.textContent = "";
    if (d.outcome !== "completed") { c.s.className = "bad"; c.s.textContent = d.outcome || "failed"; return; }
    if (o.summary) {
      c.s.className = ""; c.s.textContent = o.summary + " ";
      const cls = o.class === "irreversible" ? "bad" : o.class === "compensable" ? "warn" : "ok";
      if (o.status) c.row.appendChild(el("span", "badge " + (o.status === "verified" ? "ok" : o.status === "drifted" ? "warn" : "muted"), o.status));
      if (o.class) c.row.appendChild(el("span", "badge " + cls, o.class));
    } else if (typeof o.undone === "number") {
      c.s.className = "ok";
      c.s.textContent = "undone " + o.undone + (o.keptLaterEdits ? ", kept " + o.keptLaterEdits + " later edit(s)" : "") + (o.notUndoable ? ", " + o.notUndoable + " cannot be undone" : "");
    } else { c.s.className = "muted"; c.s.textContent = "done"; }
    if (o.note) c.row.title = o.note;
  }

  function openCard(d) {
    const r = d.request || {};
    const card = el("div", "card");
    card.appendChild(el("div", "prompt", r.prompt || (r.kind === "approval" ? "Approve this action?" : "The agent is asking")));
    const sub = d.subject && d.subject.call;
    if (sub && sub.input && typeof sub.input === "object") {
      const lines = Object.entries(sub.input).map(([k, v]) => k + ": " + (typeof v === "string" ? v : JSON.stringify(v))).join("\\n");
      if (lines) card.appendChild(el("div", "fields", lines.length > 600 ? lines.slice(0, 600) + "…" : lines));
    }
    const opts = el("div", "opts");
    const options = (r.options && r.options.length) ? r.options : r.kind === "approval" ? [{ id: "approve", label: "Approve" }, { id: "deny", label: "Deny" }] : [];
    options.forEach((o, i) => { const b = el("button", i === 0 ? "primary" : null, o.label || o.id); b.type = "button"; b.onclick = () => { card.appendChild(el("div", "muted", "You chose: " + (o.label || o.id))); answer(d.interactionId, o.id, card); }; opts.appendChild(b); });
    card.appendChild(opts);
    cards.set(d.interactionId, card);
    add(card);
    setBusy(false, "waiting for you");
  }

  function fact(f) {
    const d = f.data || {};
    switch (f.type) {
      case "call.requested": if (d.capability && d.capability.kind === "tool") callRow(d); break;
      case "call.settled": settleCall(d); break;
      case "interaction.opened": openCard(d); break;
      case "interaction.settled": {
        const c = cards.get(d.interactionId);
        if (c) {
          c.classList.add("done");
          for (const b of c.querySelectorAll("button")) { b.disabled = true; b.classList.remove("primary"); }
          const how = ["answered", "responded", "accepted", "approved"].includes(d.outcome) ? null
            : d.outcome === "withdrawn" ? "Withdrawn: you sent a new message, so this call did not run."
            : d.outcome ? "Closed: " + d.outcome : null;
          if (how && !c.querySelector(".outcome")) c.appendChild(el("div", "outcome", how));
        }
        break;
      }
      case "turn.started": setBusy(true); break;
      case "turn.settled": setBusy(false); if (d.outcome && d.outcome !== "completed") add(el("div", "note bad", "Turn " + d.outcome)); $("timeline").contentWindow && $("timeline").contentWindow.location.reload(); break;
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
  $("new").onclick = () => { sessionStorage.removeItem("rewind-demo-session"); location.reload(); };

  if (sessionId) { showTimeline(); follow(); setBusy(false); }
})();
</script>
</body>
</html>`;
