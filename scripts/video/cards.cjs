const { chromium } = require('playwright');
const out = process.argv[2];
const css = `body{margin:0;width:1440px;height:900px;display:flex;flex-direction:column;justify-content:center;padding:0 120px;box-sizing:border-box;font-family:Inter,-apple-system,"Segoe UI",sans-serif;background:#fafafa;color:#111}
h1{font-size:84px;margin:0 0 18px;letter-spacing:-0.03em} h2{font-size:52px;margin:0 0 26px;letter-spacing:-0.02em;line-height:1.12}
p{font-size:28px;color:#555;margin:0 0 14px;line-height:1.4;max-width:1150px} .k{font-size:20px;color:#888;letter-spacing:.08em;text-transform:uppercase;margin-bottom:22px}
blockquote{font-size:30px;line-height:1.45;border-left:4px solid #111;margin:0 0 22px;padding-left:28px;color:#222;max-width:1100px}
table{font-size:26px;border-collapse:collapse;margin-top:6px} td,th{padding:14px 28px 14px 0;text-align:left;border-bottom:1px solid #e5e5e5} th{color:#888;font-weight:500;font-size:20px}
.g{color:#0a7d33;font-weight:600}.r{color:#c0392b;font-weight:600} .chips{display:flex;flex-wrap:wrap;gap:14px;max-width:1150px} .chip{font-size:26px;border:1px solid #ddd;background:#fff;border-radius:999px;padding:10px 22px}
.mono{font-family:ui-monospace,Menlo,monospace;font-size:26px;color:#111}`;
const cards = {
  c1: `<div class="k">eve Builder Challenge</div><h1>Rewind</h1><h2>Agents make changes.<br>Rewind makes them undoable.</h2><p>An eve extension: journal every write before it happens, undo it exactly, keep people's edits, and never repeat a write after a crash.</p>`,
  c2: `<div class="k">The problem</div><h2>An agent's session survives a crash.<br>The world it changed does not roll back.</h2><blockquote>"Recovery doesn't make external effects exactly-once. A call reported as interrupted may have taken effect, and the model can call the tool again."</blockquote><p>eve docs, Execution model and durability</p>`,
  c3: `<div class="k">Live, on production</div><h2>An eve agent on a real Linear team.</h2><p>Claude Sonnet 5.5 through AI Gateway. Every write goes through Rewind. The timeline on the right is Rewind's journal.</p>`,
  c4: `<div class="k">Checked, not claimed</div><h2>The same turns, with and without Rewind</h2><table><tr><th></th><th>Plain write tools</th><th>With Rewind</th></tr><tr><td>Undo a 5-change turn</td><td class="r">1 of 5 restored</td><td class="g">5 of 5, workspace hash equal</td></tr><tr><td>Server killed after a write</td><td class="r">comment posted twice</td><td class="g">posted once</td></tr></table><p style="margin-top:26px">Real Linear. 310 claims in 18 runs re-checked by <span class="mono">pnpm reverify</span>.</p>`,
  c5: `<div class="k">Built on eve</div><h2>Everywhere the agent works, undo works.</h2><div class="chips"><span class="chip">Slack threads</span><span class="chip">Linear Agent Sessions</span><span class="chip">GitHub comments</span><span class="chip">MCP</span><span class="chip">OpenAPI + MCP connections</span><span class="chip">Google · Notion · Vercel · SQL</span><span class="chip">Jev risk review</span><span class="chip">Undo preferences (memory)</span><span class="chip">Subagents + remote agents</span><span class="chip">Undo notices (Slack + email)</span><span class="chip">Agent Runs traces</span></div>`,
  c6: `<h1>Rewind</h1><h2>Agents make changes.<br>Rewind makes them undoable.</h2><p class="mono">github.com/Demiladepy/rewind</p><p class="mono">rewind-sprint-ops.vercel.app/docs</p><p style="margin-top:24px">Builder Challenge with @eve</p>`,
};
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const [k, html] of Object.entries(cards)) { await p.setContent(`<style>${css}</style>${html}`); await p.screenshot({ path: `${out}/${k}.png` }); }
await b.close(); })();
