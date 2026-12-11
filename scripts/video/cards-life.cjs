const { chromium } = require('playwright');
const out = process.argv[2];
const css = `body{margin:0;width:1440px;height:900px;display:flex;flex-direction:column;justify-content:center;padding:0 120px;box-sizing:border-box;font-family:Inter,-apple-system,"Segoe UI",sans-serif;background:#f7f7f8;color:#0b0b0c}
h1{font-size:80px;margin:0 0 18px;letter-spacing:-0.03em} h2{font-size:50px;margin:0 0 26px;letter-spacing:-0.02em;line-height:1.12}
p{font-size:28px;color:#555;margin:0 0 14px;line-height:1.4;max-width:1150px} .k{font-size:20px;color:#888;letter-spacing:.08em;text-transform:uppercase;margin-bottom:22px}
.mono{font-family:ui-monospace,Menlo,monospace;font-size:26px;color:#111} .steps{display:flex;gap:18px;margin-top:10px} .s{background:#fff;border:1px solid #e7e7ea;border-radius:16px;padding:20px 26px;font-size:26px} .s b{display:block;font-size:18px;color:#888;font-weight:500;margin-bottom:4px}`;
const cards = {
  l1: `<div class="k">Rewind · life admin</div><h2>A personal assistant<br>you can say “undo” to.</h2><p>The same eve agent, on a calendar, an inbox, a budget sheet, files and notes. Every change goes through Rewind.</p><div class="steps"><div class="s"><b>1</b>Show me first</div><div class="s"><b>2</b>Apply the plan</div><div class="s"><b>3</b>↺ Undo</div></div>`,
  l2: `<h1>Rewind</h1><h2>Agents make changes.<br>Rewind makes them undoable.</h2><p>The life-admin data in this demo is simulated; the same adapters work with Google Calendar, Gmail, Sheets and Drive, and Notion.</p><p class="mono">rewind-sprint-ops.vercel.app/docs</p>`,
};
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const [k, html] of Object.entries(cards)) { await p.setContent(`<style>${css}</style>${html}`); await p.screenshot({ path: `${out}/${k}.png` }); }
await b.close(); })();
