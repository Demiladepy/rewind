/** The timeline page. Static HTML; it reads /eve/v1/rewind/entries and renders with textContent. */
export const TIMELINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rewind · Timeline</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #fff; --fg: #0a0a0a; --muted: #666; --faint: #8f8f8f; --line: #eaeaea; --chip: #f5f5f5;
    --accent: #0062d1; --accent-bg: #eef5ff; --warn-line: #0a0a0a;
    --sans: "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    --mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0a0a0a; --fg: #ededed; --muted: #a1a1a1; --faint: #7c7c7c; --line: #242424; --chip: #161616;
      --accent: #52a8ff; --accent-bg: #0b1a2c; --warn-line: #ededed; }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.5 var(--sans); -webkit-font-smoothing: antialiased; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 40px 24px 80px; }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; flex-wrap: wrap; padding-bottom: 24px; border-bottom: 1px solid var(--line); }
  h1 { font-size: 28px; font-weight: 600; letter-spacing: -0.03em; margin: 0 0 4px; display: flex; align-items: center; gap: 10px; }
  h1 .mark { font-family: var(--mono); font-weight: 500; font-size: 22px; }
  .tag { color: var(--muted); margin: 0; }
  .meta { display: flex; align-items: center; gap: 12px; font-family: var(--mono); font-size: 12px; color: var(--muted); }
  .live { display: inline-flex; align-items: center; gap: 6px; }
  .live i { width: 7px; height: 7px; border-radius: 50%; background: var(--fg); display: inline-block; }
  .live.stale i { background: var(--faint); }
  .chip { border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; background: var(--chip); color: var(--fg); }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-bottom: 1px solid var(--line); }
  .stat { padding: 20px 0 20px 0; }
  .stat + .stat { padding-left: 20px; border-left: 1px solid var(--line); }
  .stat b { display: block; font-size: 28px; font-weight: 600; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
  .stat span { color: var(--muted); font-size: 13px; }
  .stat.accent b { color: var(--accent); }
  .bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 28px 0 8px; flex-wrap: wrap; }
  .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .seg a { padding: 6px 12px; color: var(--muted); text-decoration: none; font-size: 13px; }
  .seg a[aria-current="true"] { background: var(--fg); color: var(--bg); }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .turn { margin-top: 28px; }
  .turn h2 { font-family: var(--mono); font-weight: 500; font-size: 12px; color: var(--muted); margin: 0 0 6px; letter-spacing: 0; display: flex; gap: 10px; }
  ol { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
  li.row { display: grid; grid-template-columns: 76px 78px minmax(0, 1fr) auto; gap: 14px; align-items: baseline; padding: 12px 0; border-bottom: 1px solid var(--line); }
  li.row.undo { grid-template-columns: 76px 78px minmax(0, 1fr) auto; background: linear-gradient(90deg, var(--accent-bg), transparent 70%); }
  .time { font-family: var(--mono); font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .target { font-family: var(--mono); font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .review { display: inline-block; font-family: var(--mono); font-size: 11px; color: var(--muted); border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; margin-right: 6px; }
  .review.caution { color: var(--fg); border-color: var(--warn-line); }
  .recovered { display: inline-block; font-family: var(--mono); font-size: 11px; color: var(--fg); border: 1px dashed var(--warn-line); border-radius: 4px; padding: 0 6px; margin-right: 6px; }
  .what { min-width: 0; }
  .summary { overflow-wrap: anywhere; }
  .rewound .summary { color: var(--muted); text-decoration: line-through; text-decoration-color: var(--accent); text-decoration-thickness: 1.5px; }
  .undo .summary { color: var(--accent); }
  .note { font-family: var(--mono); font-size: 12px; color: var(--muted); margin-top: 3px; overflow-wrap: anywhere; }
  .right { display: flex; gap: 8px; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
  .cls { font-size: 11px; font-family: var(--mono); color: var(--muted); border: 1px solid var(--line); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
  .cls.irreversible { background: var(--fg); color: var(--bg); border-color: var(--fg); }
  .st { font-size: 12px; font-weight: 500; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px; }
  .st::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .st.verified { color: var(--fg); }
  .st.rewound { color: var(--accent); }
  .st.drifted, .st.unknown, .st.rewind_conflict { color: var(--fg); border: 1px dashed var(--warn-line); border-radius: 4px; padding: 0 6px; }
  .st.not_applied, .st.rewind_skipped, .st.intent { color: var(--muted); }
  .st.intent::before { animation: pulse 1s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .2; } }
  .empty { padding: 56px 0; text-align: center; color: var(--muted); border-bottom: 1px solid var(--line); }
  .empty b { display: block; color: var(--fg); font-weight: 500; margin-bottom: 4px; }
  section.ext { margin-top: 40px; }
  section.ext h3, footer h3 { font-size: 13px; font-weight: 600; margin: 0 0 8px; }
  section.ext p { color: var(--muted); margin: 0 0 8px; }
  footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
  footer ul { margin: 0; padding-left: 18px; }
  .err { margin-top: 16px; font-family: var(--mono); font-size: 12px; border: 1px dashed var(--warn-line); padding: 8px 12px; border-radius: 6px; display: none; }
  @media (max-width: 720px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stat:nth-child(3) { padding-left: 0; border-left: 0; }
    li.row, li.row.undo { grid-template-columns: 64px minmax(0, 1fr); }
    li.row .target { grid-column: 1; }
    li.row .what { grid-column: 2; grid-row: 1 / span 2; }
    li.row .right { grid-column: 2; justify-content: flex-start; }
  }
  /* Inside the demo page (?embed=1): no page title, limits or legend; one compact row of numbers. */
  body.embed .wrap { padding: 14px 18px 40px; max-width: none; }
  body.embed header { padding-bottom: 10px; align-items: center; }
  body.embed header h1 { font-size: 15px; margin: 0; }
  body.embed header h1 .mark { font-size: 14px; }
  body.embed .tag, body.embed footer, body.embed .legend { display: none; }
  body.embed .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  body.embed .stat { padding: 10px 0; }
  body.embed .stat + .stat { padding-left: 12px; border-left: 1px solid var(--line); }
  body.embed .stat:nth-child(3) { padding-left: 12px; border-left: 1px solid var(--line); }
  body.embed .stat b { font-size: 20px; }
  body.embed .stat span { font-size: 11px; }
  @media (prefers-reduced-motion: reduce) { .st.intent::before { animation: none; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1><span class="mark" aria-hidden="true">⟲</span>Rewind</h1>
      <p class="tag">Every change the agent made, and whether it can be undone.</p>
    </div>
    <div class="meta">
      <span class="chip" id="source">…</span>
      <span class="live" id="live"><i></i><span id="updated">connecting</span></span>
    </div>
  </header>

  <div class="stats" aria-live="polite">
    <div class="stat"><b id="s-changes">0</b><span>changes journalled</span></div>
    <div class="stat accent"><b id="s-rewound">0</b><span>rewound</span></div>
    <div class="stat"><b id="s-irrev">0</b><span>cannot be undone</span></div>
    <div class="stat"><b id="s-attn">0</b><span>need attention</span></div>
  </div>

  <div class="bar">
    <nav class="seg" aria-label="Scope">
      <a href="?" id="scope-all">All sessions</a>
      <a href="#" id="scope-session" hidden>This session</a>
    </nav>
    <div class="legend">
      <span><b>Reversible</b>: restored exactly</span>
      <span><b>Compensable</b>: removed, traces remain</span>
      <span><b>Irreversible</b>: needs a person, cannot be undone</span>
    </div>
  </div>

  <div id="err" class="err" role="alert"></div>
  <div id="timeline"></div>

  <section class="ext" id="ext" hidden>
    <h3>Outside Rewind</h3>
    <p>Calls to tools Rewind has no adapter for. Each needed a person's approval, and Rewind cannot undo them.</p>
    <ol id="ext-list"></ol>
  </section>

  <footer>
    <h3>Limits</h3>
    <ul>
      <li>Rewind restores state, not attention: people notified of a change were notified, and will be notified again by the undo.</li>
      <li>Only tools with a Rewind adapter are undoable. Everything else needs a person's approval first.</li>
      <li>Email cannot be recalled. Rewind shows exactly what was sent.</li>
    </ul>
  </footer>
</div>
<script>
(() => {
  const STATUS = {
    intent: "In flight", verified: "Verified", drifted: "Drifted", unknown: "Unknown", not_applied: "Never landed",
    rewound: "Rewound", rewind_conflict: "Conflict", rewind_skipped: "Kept later edit",
  };
  const CLASS = { reversible: "Reversible", compensable: "Compensable", irreversible: "Irreversible" };
  const params = new URLSearchParams(location.search);
  const session = params.get("session");
  const embed = params.get("embed") === "1";
  if (embed) document.body.classList.add("embed");
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const day = (iso) => new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  if (embed) document.getElementById("scope-all").href = "?embed=1";
  if (session) {
    const a = document.getElementById("scope-session");
    a.hidden = false; a.href = "?session=" + encodeURIComponent(session) + (embed ? "&embed=1" : ""); a.setAttribute("aria-current", "true");
    a.textContent = "This conversation";
  } else document.getElementById("scope-all").setAttribute("aria-current", "true");

  let last = "";
  function render(data) {
    const json = JSON.stringify(data.entries) + JSON.stringify(data.external);
    document.getElementById("source").textContent = data.source === "simulator" ? "Simulated Linear" : "Linear";
    document.getElementById("updated").textContent = "updated " + time(data.generatedAt);
    document.getElementById("live").classList.remove("stale");
    if (json === last) return;
    last = json;
    const originals = data.entries.filter((e) => !e.undoOf);
    document.getElementById("s-changes").textContent = originals.length;
    document.getElementById("s-rewound").textContent = originals.filter((e) => e.status === "rewound").length;
    document.getElementById("s-irrev").textContent = originals.filter((e) => e.class === "irreversible").length + data.external.length;
    document.getElementById("s-attn").textContent = originals.filter((e) => ["drifted", "unknown", "rewind_conflict", "intent"].includes(e.status)).length;

    const root = document.getElementById("timeline");
    root.replaceChildren();
    if (data.entries.length === 0) {
      const empty = el("div", "empty");
      empty.append(el("b", null, "No changes yet."), document.createTextNode("Changes the agent makes appear here as they happen."));
      root.append(empty);
    }
    const byId = new Map(data.entries.map((e) => [e.entryId, e]));
    let group = null, key = null;
    for (const e of data.entries) {
      const k = e.sessionId + "/" + e.turnId;
      if (k !== key) {
        key = k;
        const t = el("section", "turn");
        const h = el("h2");
        h.append(el("span", null, day(e.at)), el("span", null, "session …" + e.sessionId.slice(-6)), el("span", null, "turn " + (e.turnId.length > 12 ? "…" + e.turnId.slice(-6) : e.turnId)));
        group = el("ol");
        t.append(h, group);
        root.append(t);
      }
      const li = el("li", "row" + (e.undoOf ? " undo" : "") + (e.status === "rewound" ? " rewound" : ""));
      const target = el("span", "target", e.kind === "email" ? "email" : e.target);
      target.title = e.target;
      li.append(el("span", "time", time(e.at)), target);
      const what = el("div", "what");
      const of = e.undoOf ? byId.get(e.undoOf) : null;
      what.append(el("div", "summary", e.undoOf ? "↺ " + e.summary.replace(/^undo: /, "Undo: ") : e.summary));
      const notes = [];
      if (e.note) notes.push(e.note);
      if (of) notes.push("Reverses the change at " + time(of.at) + ".");
      const recovered = e.recovered === "recovery" || e.recovered === "retry";
      const rv = e.review;
      if (notes.length || recovered || rv) {
        const note = el("div", "note", notes.join(" "));
        if (rv) {
          const who = rv.model === "typesafe-ai/jev" ? "Jev" : rv.model;
          const p = typeof rv.pClear === "number" ? " " + Math.round(rv.pClear * 100) + "%" : "";
          const why = rv.reason === "over-limit" ? "past the turn's limit" : "may notify people";
          const tag = el("span", "review " + rv.verdict, rv.verdict === "clear" ? who + ": clear" + p + " (" + why + ")" : who + ": caution, a person was asked (" + why + ")");
          if (rv.error) tag.title = rv.error;
          note.prepend(tag);
        }
        if (recovered) note.prepend(el("span", "recovered", "recovered after a restart"));
        what.append(note);
      }
      const right = el("div", "right");
      if (!e.undoOf) right.append(el("span", "cls " + e.class, CLASS[e.class] || e.class));
      right.append(el("span", "st " + e.status, STATUS[e.status] || e.status));
      li.append(what, right);
      group.append(li);
    }
    const ext = document.getElementById("ext");
    const list = document.getElementById("ext-list");
    list.replaceChildren();
    ext.hidden = data.external.length === 0;
    for (const c of data.external) {
      const li = el("li", "row");
      li.append(el("span", "time", time(c.createdAt)), el("span", "target", c.tool.split("__")[0]), el("div", "what", c.tool),
        Object.assign(el("div", "right"), {}));
      li.lastChild.append(el("span", "cls irreversible", "No undo"), el("span", "st " + (c.outcome === "completed" ? "verified" : "not_applied"),
        c.clearedBy === "person" ? "Approved by a person" : (c.outcome || "")));
      list.append(li);
    }
  }

  async function tick() {
    try {
      const url = "/eve/v1/rewind/entries" + (session ? "?session=" + encodeURIComponent(session) : "");
      const res = await fetch(url, { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error(res.status + " " + (await res.text()));
      render(await res.json());
      document.getElementById("err").style.display = "none";
    } catch (err) {
      document.getElementById("live").classList.add("stale");
      const box = document.getElementById("err");
      box.textContent = "Could not load the journal: " + err.message;
      box.style.display = "block";
    }
  }
  tick();
  setInterval(() => { if (!document.hidden) tick(); }, 1500);
})();
</script>
</body>
</html>
`;
