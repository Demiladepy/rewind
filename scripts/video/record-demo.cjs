// Records one scenario of the new demo page on production. node record2.cjs <dir> <sprint|life>
const { chromium } = require('playwright');
const [dir, which] = process.argv.slice(2);
const marks = []; const t0 = Date.now(); const mark = (m) => { marks.push({ t: +((Date.now() - t0) / 1000).toFixed(1), m }); console.log(((Date.now() - t0) / 1000).toFixed(1), m); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: dir + '/rec-' + which, size: { width: 1440, height: 900 } }, httpCredentials: { username: process.env.SPRINT_OPS_USER, password: process.env.SPRINT_OPS_PASSWORD } });
  const p = await ctx.newPage();
  await p.goto('https://rewind-sprint-ops.vercel.app/demo', { waitUntil: 'networkidle' });
  await p.evaluate(() => sessionStorage.clear()); await p.reload({ waitUntil: 'networkidle' });
  if (which === 'life') { await p.waitForTimeout(1500); await p.click('button[data-scenario=life]'); }
  mark('intro'); await p.waitForTimeout(5000);
  const wait = async (approve) => {
    for (let i = 0; i < 150; i++) {
      await p.waitForTimeout(1000);
      const card = await p.$('.card:not(.done) button.primary:not([disabled])');
      if (card) { mark('card'); await p.waitForTimeout(approve ? 4000 : 2500); await card.click(); mark('clicked'); continue; }
      const st = await p.textContent('#status span');
      if (st === 'ready' && i > 3) break;
    }
    mark('settled'); await p.waitForTimeout(4000);
  };
  const say = async (text, approve) => { await p.click('textarea'); await p.keyboard.type(text, { delay: 28 }); mark('typed ' + text.slice(0, 40)); await p.waitForTimeout(500); await p.click('#send'); await wait(approve); };
  if (which === 'life') {
    await say("What's on my calendar this week?");
    await say('Show me first: move my dentist to Thursday, same time, archive the two newsletters, and draft a reply to Ada saying Wednesday 11:00 works.', true);
  } else {
    await say('Cancel every stale issue and leave a one-line comment on each saying why.');
  }
  await p.waitForTimeout(2000);
  if (await p.isVisible('#undobar')) { mark('undo bar'); await p.waitForTimeout(2500); await p.click('#undobtn'); mark('undo clicked'); await wait(); }
  else mark('NO UNDO BAR');
  await p.waitForTimeout(3000); mark('end');
  await ctx.close(); await b.close();
  require('fs').writeFileSync(dir + '/marks-' + which + '.json', JSON.stringify(marks, null, 1));
})();
