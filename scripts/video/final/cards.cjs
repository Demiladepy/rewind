// 1920x1080 title cards and per-shot backgrounds for the final videos.
const { chromium } = require('playwright');
const out = process.argv[2];
const base = `*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;font-family:Inter,-apple-system,sans-serif;color:#0b0b0c;
  background:radial-gradient(1200px 700px at 15% 10%,#e9eefc 0%,rgba(233,238,252,0) 60%),radial-gradient(1000px 700px at 90% 95%,#f3e9fb 0%,rgba(243,233,251,0) 60%),#f6f6f8;overflow:hidden}`;
const card = `${base} .c{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 200px}
  .k{font-size:24px;color:#6b6b72;letter-spacing:.14em;text-transform:uppercase;margin-bottom:28px;display:flex;align-items:center;gap:14px}
  .logo{width:44px;height:44px;border-radius:12px;background:#0b0b0c;color:#fff;display:grid;place-items:center;font-size:26px}
  h1{font-size:120px;margin:0 0 20px;letter-spacing:-0.04em;line-height:1} h2{font-size:72px;margin:0 0 34px;letter-spacing:-0.03em;line-height:1.08}
  p{font-size:34px;color:#55555c;margin:0 0 16px;line-height:1.45;max-width:1450px}
  blockquote{font-size:40px;line-height:1.45;border-left:6px solid #0b0b0c;margin:0 0 26px;padding-left:36px;max-width:1450px}
  table{font-size:34px;border-collapse:collapse} td,th{padding:20px 48px 20px 0;text-align:left;border-bottom:1px solid #e2e2e6} th{color:#8a8a92;font-weight:500;font-size:24px}
  .g{color:#0f7a51;font-weight:600}.r{color:#b42a1a;font-weight:600}
  .chips{display:flex;flex-wrap:wrap;gap:16px;max-width:1500px} .chip{font-size:32px;background:#fff;border:1px solid #e2e2e6;border-radius:999px;padding:12px 26px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
  .mono{font-family:ui-monospace,Menlo,monospace;font-size:32px;color:#0b0b0c}
  .steps{display:flex;gap:22px;margin-top:18px} .s{background:#fff;border:1px solid #e2e2e6;border-radius:20px;padding:24px 34px;font-size:34px;box-shadow:0 10px 30px rgba(20,20,40,.06)} .s b{display:block;font-size:22px;color:#8a8a92;font-weight:500;margin-bottom:6px}`;
const K = (t) => `<div class="k"><span class="logo">↺</span>${t}</div>`;
const cards = {
  s1: `${K('eve Builder Challenge')}<h1>Rewind</h1><h2>Agents make changes.<br>Rewind makes them undoable.</h2>`,
  s2: `${K('The problem')}<h2>An agent's session survives a crash.<br>The world it changed doesn't roll back.</h2><blockquote>“Recovery doesn't make external effects exactly-once. A call reported as interrupted may have taken effect, and the model can call the tool again.”</blockquote><p>eve docs · Execution model and durability</p>`,
  s3: `${K('Live, on production')}<h2>An eve agent on a real Linear team.</h2><p>Claude Sonnet 5.5 through AI Gateway. Every write goes through Rewind. The panel on the right is Rewind's journal.</p>`,
  s10: `${K('Checked, not claimed')}<h2>The same turns, with and without Rewind</h2><table><tr><th></th><th>Plain write tools</th><th>With Rewind</th></tr><tr><td>Undo a 5-change turn</td><td class="r">1 of 5 restored</td><td class="g">5 of 5 · workspace hash equal</td></tr><tr><td>Server killed after a write</td><td class="r">comment posted twice</td><td class="g">posted once</td></tr></table><p style="margin-top:34px">Real Linear · 310 claims in 18 runs re-checked by <span class="mono">pnpm reverify</span></p>`,
  s11: `${K('Built on eve')}<h2>Everywhere the agent works, undo works.</h2><div class="chips"><span class="chip">Slack threads</span><span class="chip">Linear Agent Sessions</span><span class="chip">GitHub comments</span><span class="chip">MCP</span><span class="chip">OpenAPI + MCP connections</span><span class="chip">Google · Notion · Vercel · SQL</span><span class="chip">Jev risk review</span><span class="chip">Undo preferences (memory)</span><span class="chip">Subagents + remote agents</span><span class="chip">Undo notices</span><span class="chip">Agent Runs traces</span><span class="chip">eve registry</span></div>`,
  end: `${K('github.com/Demiladepy/rewind')}<h1>Rewind</h1><h2>Agents make changes.<br>Rewind makes them undoable.</h2><p class="mono">rewind-sprint-ops.vercel.app/docs</p><p>Builder Challenge with @eve</p>`,
  l1: `${K('Rewind · life admin')}<h2>A personal assistant<br>you can say “undo” to.</h2><p>The same eve agent, on a calendar, an inbox, a budget sheet, files and notes.</p><div class="steps"><div class="s"><b>1</b>Show me first</div><div class="s"><b>2</b>Apply the plan</div><div class="s"><b>3</b>↺ Undo</div></div>`,
};
// Backgrounds for screen shots: a chapter label above a framed window (shadow drawn here).
const bg = (label, sub) => `${base} .chip{position:absolute;left:280px;top:74px;display:flex;align-items:center;gap:14px;font-size:28px;font-weight:600}
  .dot{width:14px;height:14px;border-radius:50%;background:#0b0b0c} .sub{font-weight:400;color:#6b6b72;margin-left:6px}
  .brand{position:absolute;right:280px;top:78px;font-size:22px;color:#6b6b72;display:flex;gap:10px;align-items:center}
  .logo{width:30px;height:30px;border-radius:8px;background:#0b0b0c;color:#fff;display:grid;place-items:center;font-size:17px}
  .win{position:absolute;left:280px;top:150px;width:1360px;height:850px;border-radius:18px;background:#fff;box-shadow:0 40px 90px rgba(20,20,45,.18),0 8px 24px rgba(20,20,45,.10)}
  </style><div class="chip"><span class="dot"></span>${label}<span class="sub">${sub}</span></div><div class="brand"><span class="logo">↺</span>Rewind · live on production</div><div class="win"></div>`;
const shots = {
  b_tabs: ['The demo', 'two tabs: Sprint board and Life admin'], b_ask: ['1 · Ask for a change', 'every write is journalled first'],
  b_review: ['2 · Reviewed', 'comments can notify people: Jev checks, a person approves'], b_verified: ['3 · Verified', 'read back from Linear'],
  b_undo: ['4 · Undo', 'one click, newest first, teammates’ edits are kept'], b_back: ['5 · Restored', 'statuses exact, comments deleted'],
  b_docs: ['Docs', 'rewind-sprint-ops.vercel.app/docs'],
  l_tab: ['Life admin', 'calendar · inbox · budget · files · notes (simulated)'], l_ask: ['A question', 'reading changes nothing'],
  l_plan: ['1 · Show me first', 'planned and journalled, nothing touched yet'], l_card: ['2 · The plan', 'every change on one card'],
  l_apply: ['3 · Applied', 'each change made and read back'], l_undo: ['4 · Undo', 'one click'], l_back: ['5 · Restored', 'dentist, newsletters and draft back'],
};
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const [k, html] of Object.entries(cards)) { await p.setContent(`<style>${card}</style><div class="c">${html}</div>`); await p.screenshot({ path: `${out}/${k}.png` }); }
  for (const [k, [l, s]] of Object.entries(shots)) { await p.setContent(`<style>${bg(l, s)}`); await p.screenshot({ path: `${out}/${k}.png` }); }
  await b.close();
})();
