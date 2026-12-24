// SAK-94 条件E（ペース調整）検証ハーネス：game.js の実コードから定義と関数を切り出して評価し、
// ラン時間の段階制・注文基礎値・補充間隔の段階倍率が SAK-94 の確定値と一致するか照合する
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');

function cut(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) throw new Error('start not found: ' + startMarker);
  const b = src.indexOf(endMarker, a);
  if (b < 0) throw new Error('end not found: ' + endMarker);
  return src.slice(a, b);
}

// スタブ（DOM・保存まわりは使わない）
const store = {};
global.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
global.window = { innerWidth: 390, addEventListener: () => {} };
global.location = { search: '' };
global.navigator = { userAgent: 'node' };
global.document = { getElementById: () => null, querySelectorAll: () => [] };
global.requestAnimationFrame = () => {};

let code = 'var run = null; // ラン状態は未使用（refillIntervalFor の参照先だけ用意）\n';
code += 'var KD_FAST = false; // runDuration の参照先（通常プレイ相当）\n';
code += cut('function fmt(', '// ================= 設定'); // コアモデル（orderTarget・nodeLv・defaultState）
code += cut('/* 基本ラン時間', 'function runTNorm()'); // ラン時間の段階制
code += cut('/* ================= スポーンディレクター', '/* POP（湧き）演出'); // REFILL定数・refillIntervalFor
code += cut('function effectParts(', '/* 配置（§4.7 S5）'); // 表示計算（effectParts・derivedStats）

eval(code + `
global.__api = { RUN_BASE_BY_STAGE, REFILL_STAGE_MULT, REFILL_BASE, REFILL_FLOOR,
  runBaseDuration, runDuration, orderTargetCount, orderTargetDopa, orderTargetChain, overallRank, refillStageMult, refillIntervalFor, refillInterval,
  effectParts, derivedStats, nodeLv, defaultState,
  setS: (s) => { S = s; }, getS: () => S };
`);

const A = global.__api;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('FAIL: ' + msg); } };
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + a + ', want ' + b + ')');
const close = (a, b, msg) => ok(Math.abs(a - b) < 1e-9, msg + ' (got ' + a + ', want ' + b + ')');

let S = null;
function freshState() { S = A.defaultState(); A.setS(S); return S; }

/* ---- 1. ラン時間：段階別 20／25／30／35／40秒（§1.3・SAK-94 §5.1） ---- */
eq(A.RUN_BASE_BY_STAGE.join('/'), '20/25/30/35/40', '基本ラン時間テーブル');
for (let st = 1; st <= 5; st++) {
  freshState(); S.scale = st;
  eq(A.runBaseDuration(), [20, 25, 30, 35, 40][st - 1], '段階' + st + ' の基本ラン時間');
  eq(A.runDuration(), [20, 25, 30, 35, 40][st - 1], '段階' + st + ' のラン時間（営業時間Lv0）');
}
// 営業時間ノードは段階の基本時間に +2秒／Lv（段階5・Lv5 で上限50秒＝現行と一致）
freshState(); S.scale = 5; S.board.hours = 5;
eq(A.runDuration(), 50, '段階5・営業時間Lv5 で 50秒');
freshState(); S.scale = 1; S.board.hours = 5;
eq(A.runDuration(), 30, '段階1・営業時間Lv5 で 30秒');
freshState(); S.scale = 3; S.board.hours = 2;
eq(A.runDuration(), 34, '段階3・営業時間Lv2 で 34秒');

/* ---- 2. 注文3種の統合式（SAK-116 §5。種別ランク分離 B＋B2＋SAK-100／106 確定値） ---- */
// 匹数：round(原基礎値×時間比) ＋ round(1.5×(匹数ランク−1)) → ランク1で 13／28／60／137／175
for (let st = 1; st <= 5; st++) {
  freshState(); S.scale = st;
  eq(A.orderTargetCount(), [13, 28, 60, 137, 175][st - 1], '段階' + st + '・匹数ランク1 の匹数注文');
}
freshState(); S.scale = 2; S.rankByType.count = 6;
eq(A.orderTargetCount(), 28 + 8, '匹数ランク加算は round(1.5×(ランク−1))（ランク6で +8）');
// ドパ：原基礎値×時間比×段階スケール×(1＋0.04×(ランク−1))、丸めは最後に1回
freshState(); S.scale = 1;
eq(A.orderTargetDopa(), 44, '段階1・ドパランク1 のドパ注文（110×0.5×0.8）');
freshState(); S.scale = 5;
eq(A.orderTargetDopa(), 414000, '段階5・ドパランク1 のドパ注文（180000×1.0×2.3）');
freshState(); S.scale = 4; S.rankByType.dopa = 11;
eq(A.orderTargetDopa(), Math.round(42000 * 0.875 * 1.05 * 1.4), '段階4・ドパランク11 のドパ注文');
// 連鎖：max(3, round(min(10＋floor(ランク÷3), 21) × 段階倍率（sim系）))
freshState(); S.scale = 1;
eq(A.orderTargetChain(), 6, '段階1・連鎖ランク1 の連鎖注文（10×0.6）');
freshState(); S.scale = 4; S.rankByType.chain = 7;
eq(A.orderTargetChain(), 15, '段階4・連鎖ランク7 の連鎖注文（12×1.25）');
// 全体ゲートは3種ランクの最大値
freshState(); S.rankByType = { count: 2, dopa: 5, chain: 3 };
eq(A.overallRank(), 5, '全体ゲート＝種別ランクの最大値');

/* ---- 3. 補充間隔の段階倍率：×0.75／0.875／1／1／1（§3.2・SAK-94 §5.3） ---- */
eq(A.REFILL_STAGE_MULT.join('/'), '0.75/0.875/1/1/1', '補充の段階倍率テーブル');
const expectIv = [2.7, 3.15, 3.6, 3.6, 3.6];
for (let st = 1; st <= 5; st++) {
  freshState(); S.scale = st;
  close(A.refillIntervalFor('center'), expectIv[st - 1], '段階' + st + ' の補充実効間隔（補正なし）');
  close(A.refillInterval(), expectIv[st - 1], '段階' + st + ' の refillInterval');
}
// 適用順：段階倍率 → 湧き水の短縮 → 下限（SAK-94 §5.3）
freshState(); S.scale = 1; S.board.spring = 3; S.place.spring = 'center';
close(A.refillIntervalFor('center'), 3.6 * 0.75 * (1 - 0.05 * 3), '段階1・湧き水Lv3中央：倍率→短縮の順');
freshState(); S.scale = 1; S.board.spring = 10; S.place.spring = 'center';
close(A.refillIntervalFor('center'), 2.1, '段階1・湧き水Lv10でも下限2.1秒が倍率の後に効く');
freshState(); S.scale = 2; S.board.spring = 10; S.place.spring = 'center';
close(A.refillIntervalFor('center'), 2.1, '段階2・湧き水Lv10でも下限2.1秒');

/* ---- 4. 表示の追随：ボード実効値とノード説明が段階別の秒数になる ---- */
for (let st = 1; st <= 5; st++) {
  freshState(); S.scale = st;
  const stats = {};
  A.derivedStats(S.board).forEach((s) => { stats[s.key] = s.text; });
  eq(stats.runtime, [20, 25, 30, 35, 40][st - 1] + '秒', '段階' + st + ' の実効値「営業時間」');
  eq(stats.refill, expectIv[st - 1].toFixed(1) + '秒', '段階' + st + ' の実効値「補充間隔」');
  eq(A.effectParts('hours', 0).value, [20, 25, 30, 35, 40][st - 1] + '秒', '段階' + st + ' の営業時間ノード説明');
}
freshState(); S.scale = 4; S.board.hours = 3;
eq(A.effectParts('hours', 3).value, (35 + 2 * 3) + '秒', '段階4・営業時間Lv3 のノード説明は 41秒');

console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
