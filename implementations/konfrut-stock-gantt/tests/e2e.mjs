// End-to-end interaction test in a real browser (Playwright + Chromium).
// Run: npm run e2e   (starts the static server itself)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { server } = await import('../scripts/serve.mjs');
await new Promise((r) => server.listening ? r() : server.once('listening', r));
const url = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2000, height: 1100 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const text = (sel) => page.locator(sel).innerText();
const step = async (name, fn) => { await fn(); console.log(`✓ ${name}`); };
const BLK = '.blk[data-id="DEMO-SH-1001"]';
const ROW = '.g-row[data-pos="CILEK@DEMO-FA"]';

try {
  await page.goto(url);
  await page.waitForSelector(BLK);

  await step('DEMO data is clearly labelled', async () => {
    assert.match(await text('#src-badge'), /DEMO VERİ/);
  });

  const baseRisk = await text('#k-stop .v');
  await step('base plan: Çilek/Fabrika A safe, overall risk medium', async () => {
    assert.equal(baseRisk, 'Orta');
    assert.match(await text(`${ROW} .badge`), /güvende/);
    assert.equal(await page.locator(`${ROW} .g-stockout`).count(), 0);
  });

  await step('ACCEPTANCE: drag shipment +12 h → projection, critical warning and stop risk change instantly', async () => {
    const box = await page.locator(BLK).boundingBox();
    const pph = 46; // hourly scale
    const sx = box.x + 40; const sy = box.y + box.height / 2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 6 * pph, sy, { steps: 8 });
    // live preview while the button is still held
    await page.mouse.move(sx + 12 * pph, sy, { steps: 8 });
    await page.waitForTimeout(100);
    assert.match(await text('.g-guide span'), /\+12 sa/);
    assert.match(await text(`${ROW} .badge`), /Duruş riski/, 'row badge updates during drag');
    assert.equal(await text('#k-stop .v'), 'Yüksek', 'KPI updates during drag');
    await page.mouse.up();
    await page.waitForTimeout(100);
    assert.match(await text(`${BLK}`), /\+12 sa/);
    assert.equal(await page.locator(`${ROW} .g-stockout`).count(), 1, 'stock-out marker drawn');
    assert.match(await text('#alerts'), /Çilek · Fabrika A \(DEMO\):\s*stok .* tükeniyor/);
    assert.match(await text('#alerts'), /Başlangıç planına göre: duruş \+/);
    assert.equal(await text('#k-stop .v'), 'Yüksek');
    assert.match(await text('#scn-now'), /Manuel plan/);
    assert.match(await text('#toast'), /DEMO-SH-1001/);
    const stopHours = await page.evaluate(() => {
      const k = window.__kfGantt; return k.simulateWith(k.store.get()).byPosition.get('CILEK@DEMO-FA').stoppedHours;
    });
    assert.ok(stopHours > 2 && stopHours < 4, `stop hours ${stopHours}`);
  });

  await step('comparison table shows the manual plan with a stoppage', async () => {
    const manualCol = await page.locator('#compare thead th.on').innerText();
    assert.match(manualCol, /Manuel plan/);
    assert.match(await page.locator('#compare tbody tr').nth(0).locator('td.on').innerText(), /Yüksek/);
  });

  await step('undo restores the initial plan, redo re-applies', async () => {
    await page.click('#undo');
    assert.equal(await text('#k-stop .v'), baseRisk);
    assert.equal(await page.locator(`${ROW} .g-stockout`).count(), 0);
    await page.keyboard.press('Control+y');
    assert.equal(await text('#k-stop .v'), 'Yüksek');
  });

  await step('"Başlangıç planına dön" resets everything', async () => {
    await page.click('#reset');
    assert.equal(await text('#k-stop .v'), baseRisk);
    assert.match(await text('#scn-now'), /Mevcut plan/);
    assert.doesNotMatch(await text(BLK), /\+12 sa/);
    assert.ok(await page.locator('#reset').isDisabled());
  });

  await step('delay scenarios switch instantly', async () => {
    await page.click('.bar [data-scn="d12"]');
    assert.equal(await text('#k-stop .v'), 'Yüksek');
    await page.click('.bar [data-scn="base"]');
    assert.equal(await text('#k-stop .v'), baseRisk);
  });

  await step('click opens the detail panel with all shipment fields; ETA nudge works', async () => {
    await page.click(BLK);
    await page.waitForSelector('#drawer:not([hidden])');
    const d = await text('#drawer');
    for (const label of ['Shipment ID', 'Araç plakası', 'Tonaj', 'Çıkış zamanı', 'ETA (kaynak sistem)', 'Gerçek varış', 'Sevkiyat durumu']) assert.ok(d.includes(label), label);
    await page.click('[data-nudge="12"]');
    assert.equal(await text('#k-stop .v'), 'Yüksek');
    await page.click('#eta-reset');
    assert.equal(await text('#k-stop .v'), baseRisk);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#drawer', { state: 'hidden' });
  });

  await step('keyboard: arrow keys move a focused block', async () => {
    await page.focus(BLK);
    for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight');
    assert.match(await text(BLK), /\+12 sa/);
    assert.equal(await text('#k-stop .v'), 'Yüksek');
    await page.click('#reset');
  });

  await step('daily (24 h) view fits 3 days and blocks never overlap', async () => {
    await page.click('[data-view="daily"]');
    await page.waitForTimeout(150);
    const sw = await page.locator('.g-scroll').evaluate((e) => e.scrollWidth - e.clientWidth);
    assert.ok(sw <= 2, `no horizontal scroll needed, overflow ${sw}`);
    const overlaps = await page.evaluate(() => [...document.querySelectorAll('.g-row')].some((row) => {
      const r = [...row.querySelectorAll('.blk')].map((b) => b.getBoundingClientRect());
      return r.some((a, i) => r.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    }));
    assert.equal(overlaps, false);
    await page.click('[data-view="hourly"]');
  });

  await step('mobile width renders without page overflow', async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `page overflow ${over}px`);
  });

  assert.deepEqual(errors, [], 'no console/page errors');
  console.log('\nE2E OK');
} catch (err) {
  await page.screenshot({ path: 'e2e-failure.png', fullPage: true });
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
