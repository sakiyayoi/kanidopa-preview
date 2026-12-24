// I-11 検証ハーネス：game.js の実コードから定義と関数を切り出して評価し、
// S2 結果札（規模）／S5 配置の効果比較／S9 のれん分け（§3.9・§5.3）を仕様と照合する。
// あわせて S8 の入口条件（転生石の増分）と、記録リセットが確認なしに走らないことを確認する
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');

function cut(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) throw new Error('start not found: ' + startMarker);
  const b = src.indexOf(endMarker, a);
  if (b < 0) throw new Error('end not found: ' + endMarker);
  return src.slice(a, b);
}

// スタブ（localStorage・フェイクDOM）
const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
global.window = { innerWidth: 390, addEventListener: () => {} };
global.location = { search: '' };
global.navigator = { userAgent: 'node' };
const els = {};
function fakeEl(id) {
  if (els[id]) return els[id];
  const el = {
    id, innerHTML: '', textContent: '', value: '', disabled: false, dataset: {}, style: {},
    classList: {
      _set: new Set(),
      add(...cs) { cs.forEach((c) => this._set.add(c)); },
      remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
      toggle(c, force) { const on = force === undefined ? !this._set.has(c) : !!force; if (on) this._set.add(c); else this._set.delete(c); return on; },
      contains(c) { return this._set.has(c); },
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    appendChild: () => {},
    setAttribute: () => {},
  };
  els[id] = el;
  return el;
}
global.document = {
  getElementById: (id) => fakeEl(id),
  querySelectorAll: () => [],
  createElement: () => fakeEl('anon-' + Math.random()),
  body: fakeEl('body'),
};
global.requestAnimationFrame = () => {};

let code = '';
// 前置き：切り出し範囲の外にある状態変数と、描画・保存のスタブ
code += `
var run = null;
var phase = 'settle';
var sheetTab = 'settle';
var lastSummary = null;
var pendingAch = [];
var crabs = [];
var crabProto = null;
var crabLoadFailed = false;
var __saveCalls = 0;
var saveGame = () => { __saveCalls++; };
var setSaveState = () => {};
var renderBoard = () => {};
var renderPlacement = () => {};
var renderAchievements = () => {};
var renderDex = () => {};
var refreshDexBadge = () => {};
var updateUI = () => {};
function nowSec() { return performance.now() / 1000; }
const SAVE_KEY = 'kanidopa-session-save-v4';
const V3_SAVE_KEY = 'kanidopa-session-save-v3';
const V3_BACKUP_KEY = 'kanidopa-session-save-v3-backup';
const V2_SAVE_KEY = 'kanidopa-session-save-v2';
const V2_BACKUP_KEY = 'kanidopa-session-save-v2-backup';
var applyMilestones = () => 0;
var renderLayerShop = () => {}; // SAK-118：事務所のレイヤー表示はこのハーネスの対象外
var renderPromoteArea = () => {}; // SAK-118：マイルストーン付与はこのハーネスの対象外（別途 sak118 ハーネスで検証）
`;
code += cut('const UNITS', '// ================= 設定'); // コアモデル（転生石の式・配置で変わる式を含む）
code += cut('/* ================= スポーンディレクター', '/* POP（湧き）演出'); // 補充間隔・シート遷移・タイトル
code += cut('const PRIO = {', '/* ---------- フローティング数字'); // 専用画面（S2）と規模札の出し分け
code += cut('const ACHIEVEMENTS = [', 'function renderAchievements()'); // 実績の承認
code += cut('const PLACE_DEFS = [', 'function renderPlacement()'); // S5 配置の効果比較
code += cut('/* ================= S8 事務所／S9 のれん分け確認', '// ================= 入力'); // S8／S9
code += cut('function wipeGame()', '// ================= 音'); // 記録の全消去

eval(code + `
global.__api = { defaultState, defaultBoard, prestigeStoneTotal, prestigeGain, prestigeMult, fireMult,
  refillIntervalFor, refillInterval, goldChanceFor, goldLifeFor, goldChance, goldLife, chainRadius,
  placeEffectLines, PLACE_DEFS, showEventScreen, dismissEventScreen, eventActive, showScaleCard, SCALE_CARD_SUB,
  doPrestige, wipeGame, nodeLv,
  setS: (s) => { S = s; }, getS: () => S,
  getPendingScaleCard: () => pendingScaleCard, setPendingScaleCard: (v) => { pendingScaleCard = v; },
  getSaveCalls: () => __saveCalls };
`);

const A = global.__api;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('FAIL: ' + msg); } };
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + a + ', want ' + b + ')');
const close = (a, b, msg) => ok(Math.abs(a - b) < 1e-9, msg + ' (got ' + a + ', want ' + b + ')');

let S = null;
function freshState() { S = A.defaultState(); A.setS(S); return S; }

/* ---- 1. 転生石の算定（§3.9）：floor( sqrt( 累計ドパ ÷ 100,000 ) ) ---- */
freshState();
const stoneCases = [[0, 0], [99999, 0], [100000, 1], [399999, 1], [400000, 2], [899999, 2], [900000, 3], [1000000, 3], [2500000, 5]];
stoneCases.forEach(([dopa, want]) => { S.totalDopa = dopa; S.layerInner.dopa = dopa; eq(A.prestigeStoneTotal(), want, '転生石の総数（レイヤー内累計ドパ ' + dopa + '。算定基礎は台帳分離で layerInner へ）'); });
// 増分（実行条件と受け取り数）：保有石を引いた分だけ
S.totalDopa = 400000; S.layerInner.dopa = 400000; S.stones = 1; eq(A.prestigeGain(), 1, '増分（保有1・式の値2）');
S.stones = 2; eq(A.prestigeGain(), 0, '増分（保有2・式の値2）');
S.stones = 0; S.totalDopa = 100000; S.layerInner.dopa = 100000; eq(A.prestigeGain(), 1, '増分（保有0・式の値1）');
S.totalDopa = 99999; S.layerInner.dopa = 99999; eq(A.prestigeGain(), 0, '増分（式の値0）');

/* ---- 2. S5 配置の効果比較（§4.7）：置き場所で変わる数字が実式と一致する ---- */
freshState();
S.board.spring = 3;
close(A.refillIntervalFor('center'), 3.6 * 0.75 * (1 - 0.05 * 3), '湧き水・中央の補充間隔（段階1倍率×0.75込み・SAK-94 条件E）');
close(A.refillIntervalFor('left'), 3.6 * 0.75 * (1 - 0.025 * 3), '湧き水・左の補充間隔（短縮は半分・段階1倍率×0.75込み）');
S.place.spring = 'left';
close(A.refillInterval(), A.refillIntervalFor('left'), 'refillInterval は現在の置き場所で計算する');
S.board.nest = 2; S.board.gold = 0;
close(A.goldLifeFor('center'), 16, '巣・中央の金カニ寿命（13＋1.5×2）');
close(A.goldLifeFor('right'), 14.5, '巣・右の金カニ寿命（13＋0.75×2）');
close(A.goldChanceFor('center'), 0.02, '巣・中央の金カニ出現率');
close(A.goldChanceFor('right'), 0.024, '巣・右の金カニ出現率（+0.4%）');
S.place.nest = 'right';
close(A.goldChance(), A.goldChanceFor('right'), 'goldChance は現在の置き場所で計算する');
close(A.goldLife(), A.goldLifeFor('right'), 'goldLife は現在の置き場所で計算する');
// 効果比較の行：春（湧き水）は2行、中央と左右で数字が変わる
const springCenter = A.placeEffectLines('spring', 'center');
const springLeft = A.placeEffectLines('spring', 'left');
eq(springCenter.length, 2, '湧き水の効果比較は2行');
eq(springCenter[0].text, A.refillIntervalFor('center').toFixed(1) + '秒', '効果比較（補充間隔・中央）');
eq(springLeft[0].text, A.refillIntervalFor('left').toFixed(1) + '秒', '効果比較（補充間隔・左）');
ok(springCenter[1].text !== springLeft[1].text, '効果比較（連鎖半径）は中央と左右で変わる');
const nestCenter = A.placeEffectLines('nest', 'center');
eq(nestCenter[0].text, '2%', '効果比較（金カニ出現率・中央）');
eq(nestCenter[1].text, '16秒', '効果比較（金カニ寿命・中央）');
eq(A.PLACE_DEFS.length, 2, '配置対象は2種（湧き水・巣）');

/* ---- 3. 記録リセット：消去範囲（§5.2）と、確認なしに走らないこと ---- */
store['kanidopa-session-save-v4'] = 'w';
store['kanidopa-session-save-v3'] = 'x';
store['kanidopa-session-save-v3-backup'] = 'x2';
store['kanidopa-session-save-v2'] = 'y';
store['kanidopa-session-save-v2-backup'] = 'z';
A.wipeGame();
eq(store['kanidopa-session-save-v4'], undefined, '全消去で v4 が消える');
eq(store['kanidopa-session-save-v3'], undefined, '全消去で v3 が消える');
eq(store['kanidopa-session-save-v3-backup'], undefined, '全消去で v3 バックアップが消える');
eq(store['kanidopa-session-save-v2'], undefined, '全消去で v2 が消える（残ると移行で復活するため）');
eq(store['kanidopa-session-save-v2-backup'], undefined, '全消去でバックアップが消える');
// ボタンの配線：2回押しの武装（確認）を経て初めて wipeGame が呼ばれる構造か、実ソースで確認する
const wipeBtnAt = src.indexOf("getElementById('btn-wipe')");
ok(wipeBtnAt >= 0, 'btn-wipe の配線が存在する');
const wipeHandler = src.slice(wipeBtnAt, wipeBtnAt + 700);
ok(wipeHandler.indexOf('wipeArmed') >= 0 && wipeHandler.indexOf('wipeArmed') < wipeHandler.indexOf('wipeGame()'),
  '記録リセットは武装（確認）の分岐を経てから wipeGame を呼ぶ');
ok(wipeHandler.indexOf('本当に消しますか') >= 0, '記録リセットの確認文が出る');

/* ---- 4. S9 のれん分けの実行（§3.9・§5.3）：リセット範囲と永続項目の保持 ---- */
freshState();
S.totalDopa = 400000; S.layerInner.dopa = 400000; S.stones = 1;
S.money = 12345; S.rank = 7;
S.scale = 4; S.totalHarvest = 5000; S.runCount = 30;
S.board.power = 3; S.board.spring = 2;
S.place.spring = 'left'; S.placeUnlocked.spring = true;
S.dex['aka:normal'].found = true; S.dex['aka:normal'].count = 50;
const dexBefore = JSON.stringify(S.dex);
const savesBefore = A.getSaveCalls();
A.doPrestige();
eq(S.stones, 2, 'のれん分け：保有石は式の値に更新される');
eq(S.money, 0, 'のれん分け：お金はリセット');
eq(S.rank, 1, 'のれん分け：祭りランクはリセット');
ok(Object.keys(S.board).every((id) => S.board[id] === 0), 'のれん分け：全ノードLvが0に戻る');
eq(S.scale, 4, 'のれん分け：規模段階は残る（決定3）');
eq(JSON.stringify(S.dex), dexBefore, 'のれん分け：図鑑は残る（決定3）');
eq(S.totalHarvest, 5000, 'のれん分け：累計収穫数は残る');
eq(S.totalDopa, 400000, 'のれん分け：累計ドパは残る');
eq(S.runCount, 30, 'のれん分け：営業日数は残る');
eq(S.placeUnlocked.spring, true, 'のれん分け：配置の解放状態は残る');
eq(S.place.spring, 'left', 'のれん分け：配置そのものは保持される');
eq(S.ach.reb1, true, 'のれん分け：実績「生まれ直したカニ」が立つ');
ok(A.getSaveCalls() > savesBefore, 'のれん分け：実行後に保存される');
eq(els['event-title'].textContent, 'のれん分けしました', 'のれん分け結果は S2 結果札で出す');
eq(els['event-main'].textContent, '転生石 +1', '結果札の主数字は受け取った石の増分');
ok(els['event-sub'].textContent.indexOf('永久倍率 ×1.25 → ×1.5') >= 0, '結果札に永久倍率の前→後（×1.25 → ×1.5）');
ok(els['event-sub'].textContent.indexOf('火力倍率') >= 0, '結果札に火力倍率も併記する（§3.9）');
// 前提に届いていない時は実行されない（増分0では何も起きない）
S.money = 777;
A.doPrestige();
eq(S.money, 777, '増分0ではのれん分けは実行されない');
eq(S.stones, 2, '増分0では石も変わらない');

/* ---- 5. S2 結果札：0.8秒ガードと自動消去時の遷移（§4.4） ---- */
async function eventTests() {
  let cbCount = 0;
  A.showEventScreen('テスト', '主数字', '副文', () => { cbCount++; });
  eq(els['event-title'].textContent, 'テスト', '結果札の見出しが入る');
  ok(A.eventActive(), '結果札が表示中になる');
  A.dismissEventScreen(); // 表示直後（0.8秒未満）は消せない
  eq(cbCount, 0, '0.8秒未満ではタップで消えず、遷移も起きない');
  ok(A.eventActive(), '0.8秒未満では結果札は出たまま');
  await new Promise((r) => setTimeout(r, 2400)); // 2.2秒の自動消去を待つ
  eq(cbCount, 1, '自動消去の瞬間に遷移コールバックが1回だけ呼ばれる');
  ok(!A.eventActive(), '自動消去後は表示中でない');
  A.dismissEventScreen();
  eq(cbCount, 1, '消去後のタップで遷移が二重に起きない');

  // 規模段階の上昇：pending を立てて showScaleCard を呼ぶと札が出て、消えたら次の遷移へ進む
  let nextCount = 0;
  A.setPendingScaleCard({ stage: 3, name: '養殖場' });
  A.showScaleCard(() => { nextCount++; });
  eq(els['event-title'].textContent, '規模が上がりました', '規模の結果札の見出し');
  eq(els['event-main'].textContent, '養殖場', '規模の結果札の主表示は新しい段階名');
  ok((A.SCALE_CARD_SUB[3] || '').indexOf('桟橋') >= 0, '段階3の予告文（柵・浮きの列・桟橋）');
  eq(A.getPendingScaleCard(), null, '規模札を出したら pending は消費される');
  eq(nextCount, 0, '規模札が出ている間は次の遷移へ進まない');
  await new Promise((r) => setTimeout(r, 2400));
  eq(nextCount, 1, '規模札が消えたら次の遷移へ進む');
  // pending が無い時は即座に次へ進む
  let immediate = 0;
  A.showScaleCard(() => { immediate++; });
  eq(immediate, 1, '規模札が無ければ遷移は即座に起きる');
  [2, 3, 4, 5].forEach((st) => ok(typeof A.SCALE_CARD_SUB[st] === 'string' && A.SCALE_CARD_SUB[st].length > 0, '段階' + st + 'の予告文がある'));

  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
}
eventTests();
