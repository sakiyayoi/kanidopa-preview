// SAK-118 QA：実ブラウザ（headless Chromium 390x844）で対照ラン＋全画面＋移行を確認する
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/hatch/workspace/kani-ab-shots/tool/');
const { chromium } = require('playwright-core');

const OUT = '/home/hatch/workspace/kanidopa-3d/evidence/sak118-qa-20261224';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:8901/proto-density/';
const errors = [];
const log = (...a) => console.log(...a);


const VENDOR = {
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js': '/tmp/kd-vendor/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js': '/tmp/kd-vendor/GLTFLoader.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js': '/tmp/kd-vendor/BufferGeometryUtils.js',
};
async function offlineRoutes(ctx) {
  await ctx.route('**/*', async (route) => {
    const url = route.request().url();
    if (VENDOR[url]) return route.fulfill({ path: VENDOR[url], contentType: 'text/javascript' });
    if (url.startsWith('https://fonts.g')) return route.fulfill({ body: '', contentType: 'text/css' });
    if (url.startsWith('http://127.0.0.1')) return route.continue();
    return route.abort();
  });
}

const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});

async function newPage(extraInit) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await offlineRoutes(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (extraInit) await page.addInitScript(extraInit);
  return { ctx, page };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tapField(page, times, spreadMs) {
  for (let i = 0; i < times; i++) {
    const x = 40 + Math.random() * 310;
    const y = 260 + Math.random() * 380;
    await page.mouse.click(x, y);
    await sleep(spreadMs);
  }
}
async function waitSettle(page, minRuns, timeoutMs = 240000) {
  await page.waitForFunction((n) => {
    const s = JSON.parse(localStorage.getItem('kanidopa-session-save-v4') || 'null');
    const el = document.getElementById('settlement');
    return s && s.runCount >= n && el && el.textContent.includes('出荷額')
      && !document.getElementById('sheet').classList.contains('hidden');
  }, minRuns, { timeout: timeoutMs });
}

/* ========== 本編：新規セーブで対照ラン ========== */
{
  const { ctx, page } = await newPage();
  await page.goto(BASE + '?fast=1&debug=1', { waitUntil: 'networkidle' });
  await sleep(3500);
  await page.screenshot({ path: OUT + '/01_title.png' });
  const save0 = await page.evaluate(() => localStorage.getItem('kanidopa-session-save-v4'));
  log('v4 save exists at title:', !!save0);

  // Run A（推奨どおり：叩いて収穫し、買えるノードを買う）
  await page.click('#btn-title-start');
  await sleep(600);
  await page.screenshot({ path: OUT + '/02_runA_start.png' });
  const orderPill = await page.textContent('#order-pill');
  log('Run A order pill:', orderPill);
  await tapField(page, 18, 120);
  await page.screenshot({ path: OUT + '/03_runA_tap.png' });
  await waitSettle(page, 1);
  await sleep(400);
  await page.screenshot({ path: OUT + '/04_settleA.png' });
  const settleA = await page.textContent('#settlement');
  log('Run A settle head:', settleA.slice(0, 120).replace(/\s+/g, ' '));
  const stateA = await page.evaluate(() => JSON.parse(localStorage.getItem('kanidopa-session-save-v4')));
  log('Run A: money=', stateA.money, 'layerInner=', JSON.stringify(stateA.layerInner), 'bestByLayer=', JSON.stringify(stateA.bestByLayer), 'rankByType=', JSON.stringify(stateA.rankByType));

  // ボード：ノードを買う（買えるものがあれば）
  await page.click('#btn-to-board');
  await sleep(700);
  await page.screenshot({ path: OUT + '/05_board.png' });
  const buyBtn = page.locator('.panel-buy:not([disabled])').first();
  if (await buyBtn.count()) {
    await buyBtn.click();
    await sleep(400);
    log('bought a node from board');
  } else {
    // 選択中ノードが高ければ、安いノード（握力）を選んで買う
    await page.evaluate(() => { window.scrollTo(0, 0); });
    log('no affordable node for selected; board state only');
  }
  await page.screenshot({ path: OUT + '/06_board_after.png' });
  const stateB = await page.evaluate(() => JSON.parse(localStorage.getItem('kanidopa-session-save-v4')));
  log('board levels after buy:', JSON.stringify(stateB.board));

  // Run B（買わない・変えない＋叩かない：数字が伸びない側の証拠）
  await page.click('#btn-start-run2');
  await sleep(300);
  await waitSettle(page, 2);
  await sleep(300);
  await page.screenshot({ path: OUT + '/07_settleB.png' });
  const settleB = await page.textContent('#settlement');
  log('Run B settle head:', settleB.slice(0, 120).replace(/\s+/g, ' '));

  // 事務所（レイヤー通貨・昇格）とランキング
  await page.evaluate(() => document.querySelector('.sheet-tab[data-tab=\"office\"]').click());
  await sleep(500);
  await page.screenshot({ path: OUT + '/08_office.png' });
  const office = await page.textContent('#office-layer');
  log('office layer block:', office.slice(0, 100).replace(/\s+/g, ' '));
  const promote = await page.textContent('#promote-area');
  log('promote area:', promote.slice(0, 110).replace(/\s+/g, ' '));
  await page.evaluate(() => document.querySelector('.sheet-tab[data-tab=\"rank\"]').click());
  await sleep(400);
  await page.screenshot({ path: OUT + '/09_ranking_before.png' });
  await page.click('#btn-rank-optin');
  await sleep(400);
  await page.screenshot({ path: OUT + '/10_ranking_after.png' });
  const stateC = await page.evaluate(() => JSON.parse(localStorage.getItem('kanidopa-session-save-v4')));
  log('ranking optedIn=', stateC.ranking.optedIn, 'displayName=', stateC.ranking.displayName, 'queue=', stateC.ranking.queue.length);

  // 図鑑・実績タブも開く（JS例外の確認）
  await page.evaluate(() => document.querySelector('.sheet-tab[data-tab=\"dex\"]').click());
  await sleep(300);
  await page.screenshot({ path: OUT + '/11_dex.png' });
  await page.evaluate(() => document.querySelector('.sheet-tab[data-tab=\"ach\"]').click());
  await sleep(300);
  await ctx.close();
}

/* ========== Recovery：ラン中に閉じて開き直す（異常終了の復旧） ========== */
{
  const { ctx, page } = await newPage();
  await page.goto(BASE + '?fast=1', { waitUntil: 'networkidle' });
  await sleep(2500);
  await page.click('#btn-title-start');
  await sleep(1500);
  await tapField(page, 5, 120);
  await page.reload({ waitUntil: 'networkidle' }); // 精算前に閉じたのと同じ状態
  await sleep(3000);
  await page.screenshot({ path: OUT + '/12_recovery_title.png' });
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem('kanidopa-session-save-v4')));
  log('Recovery: lastRun after reload =', JSON.stringify(st.lastRun), '(interrupted は起動時に消化され null になる)');
  await page.click('#btn-title-start');
  await waitSettle(page, 2);
  log('Recovery: after interrupted start, a normal run settles OK');
  await ctx.close();
}

/* ========== 移行：v3 セーブからの起動 ========== */
{
  const v3fixture = {
    v: 3, money: 5000, board: { power: 3 }, place: { spring: 'center', nest: 'center' },
    placeUnlocked: { spring: false, nest: false }, rank: 6, runCount: 30, dopa: 0,
    totalDopa: 400000, totalHarvest: 5000, scale: 4, dex: undefined, stones: 1, ach: {},
    feverCount: 0, lastBossWinAt: 0, best: { dopa: 12345, day: 9 }, lastRun: null,
    orderHist: [], recoHist: [], dexUnseen: [], newSpeciesReserve: [], flags: {}, lastSeen: Date.now(),
  };
  // 図鑑は実物の形（20キー）を組み立てる
  const species = ['hime', 'aka', 'mikan', 'beni', 'numa', 'murasaki'];
  const tiers = ['normal', 'big', 'huge'];
  v3fixture.dex = {};
  species.forEach((s) => tiers.forEach((t) => { v3fixture.dex[s + ':' + t] = { found: false, count: 0, maxCm: 0 }; }));
  v3fixture.dex.gold = { found: false, count: 0, maxCm: 0 };
  v3fixture.dex.boss = { found: true, count: 1, maxCm: 0 };
  const init = `localStorage.setItem('kanidopa-session-save-v3', ${JSON.stringify(JSON.stringify(v3fixture))});`;
  const { ctx, page } = await newPage(init);
  await page.goto(BASE + '?fast=1', { waitUntil: 'networkidle' });
  await sleep(2500);
  const mig = await page.evaluate(() => ({
    v4: JSON.parse(localStorage.getItem('kanidopa-session-save-v4') || 'null'),
    backup: !!localStorage.getItem('kanidopa-session-save-v3-backup'),
    v3kept: !!localStorage.getItem('kanidopa-session-save-v3'),
  }));
  log('Migration: v4 created =', !!mig.v4, '/ backup =', mig.backup, '/ v3 kept =', mig.v3kept);
  if (mig.v4) log('Migration: layerInner=', JSON.stringify(mig.v4.layerInner), 'currency=', JSON.stringify(mig.v4.layerCurrency), 'gate=', JSON.stringify(mig.v4.gate), 'rankByType=', JSON.stringify(mig.v4.rankByType));
  await page.screenshot({ path: OUT + '/13_migrated_title.png' });
  await ctx.close();
}

await browser.close();
log('JS errors collected:', errors.length);
errors.slice(0, 10).forEach((e) => log('  ERR', e));
fs.writeFileSync(OUT + '/qa-log.txt', 'errors=' + errors.length + '\n' + errors.join('\n'));
