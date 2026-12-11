const { chromium } = require('playwright');
const dir = process.argv[2];
const marks = []; const t0 = Date.now(); const mark = (m) => { marks.push({ t: (Date.now() - t0) / 1000, m }); console.log(((Date.now() - t0) / 1000).toFixed(1), m); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: dir + '/rec', size: { width: 1440, height: 900 } }, httpCredentials: { username: process.env.SPRINT_OPS_USER, password: process.env.SPRINT_OPS_PASSWORD } });
  const p = await ctx.newPage();
  await p.goto('https://rewind-sprint-ops.vercel.app/demo', { waitUntil: 'networkidle' });
  mark('demo open'); await p.waitForTimeout(4000);
  const turn = async (text) => {
    await p.click('textarea'); await p.keyboard.type(text, { delay: 35 }); mark('typed: ' + text); await p.waitForTimeout(600);
    await p.click('text=Send');
    let approved = 0;
    for (let i = 0; i < 120; i++) {
      await p.waitForTimeout(1000);
      const card = await p.$('.card:not(.done) button.primary:not([disabled])');
      if (card && approved < 3) { mark('approval card'); await p.waitForTimeout(2500); await card.click(); approved++; mark('clicked approve'); continue; }
      const st = await p.textContent('#status');
      if (st === 'ready' && i > 3) break;
    }
    mark('turn done'); await p.waitForTimeout(3500);
  };
  await turn('Cancel every stale issue and leave a one-line comment on each saying why.');
  await p.evaluate(() => { const f = document.getElementById('timeline'); f.contentWindow && f.contentWindow.scrollTo(0, 0); });
  await p.waitForTimeout(3000); mark('look at timeline');
  await turn('Undo that.');
  await p.waitForTimeout(4000); mark('end demo');
  // docs page
  await p.goto('https://rewind-sprint-ops.vercel.app/docs', { waitUntil: 'networkidle' }); mark('docs');
  await p.waitForTimeout(2500);
  for (let y = 0; y < 3600; y += 12) { await p.evaluate((yy) => window.scrollTo(0, yy), y); await p.waitForTimeout(16); }
  await p.waitForTimeout(1500); mark('docs end');
  await ctx.close(); await b.close();
  require('fs').writeFileSync(dir + '/marks.json', JSON.stringify(marks, null, 1));
})();
