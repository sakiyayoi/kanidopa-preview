// I-8 検証ハーネス：game.js の実コードから定義と関数を切り出して評価し、
// §3.7 の価格表・効果式、軸完成・相乗、図鑑の○発計算を仕様と照合する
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

let code = 'var run = null; // ラン状態はこのハーネスでは未使用（refillInterval の参照先だけ用意）\n';
code += cut('function fmt(', '// ================= 設定'); // 数値表示・状態・コアモデル（式の本体）
code += cut('/* ================= スポーンディレクター', '/* POP（湧き）演出'); // REFILL定数・groupSize・refillInterval
code += cut('/* 基本ラン時間', 'function runTNorm()'); // ラン時間の段階制（SAK-94 条件E。derivedStats／effectParts が runBaseDuration を参照する）
code += cut('function effectParts(', '/* 配置（§4.7 S5）'); // S4/S6 の表示計算（effectParts・derivedStats・axisSummary・dexHits）。終端マーカーは I-11 の S5 本式化で §6.5→§4.7 に読み替え

eval(code + `
global.__api = { SPECIES, SIZE_TIERS, SCALE_STAGES, AXES, NODES, NODE_BY_ID, NODE_EDGES, SYNERGIES,
  synergyActive, nodeCost, nodeLv, nodeUnlocked, effectParts, derivedStats, axisSummary,
  tapDamage, explosionDamage, chainRadius, sizeRates, orderBonusMult, dexBonusMult, dexHits, dexDiscoveredCount,
  crabStats, bossMaxHp, critChance, fireMult, groupSize, refillInterval, defaultState,
  setS: (s) => { S = s; }, getS: () => S };
`);

const A = global.__api;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('FAIL: ' + msg); } };
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + a + ', want ' + b + ')');
const close = (a, b, msg) => ok(Math.abs(a - b) < 1e-9, msg + ' (got ' + a + ', want ' + b + ')');

let S = null;
function freshState() {
  S = A.defaultState();
  A.setS(S);
  return S;
}
freshState();

/* ---- 1. ノード18点・軸・価格総計（§3.7） ---- */
eq(A.NODES.length, 18, 'ノードは18点');
eq(new Set(A.NODES.map((n) => n.id)).size, 18, 'ノードIDは重複なし');
const EXPECT_AXIS = {
  growth: ['spring', 'prep', 'hours', 'beckon', 'lure'],
  power: ['power', 'radius', 'crit', 'auto', 'powder'],
  efficiency: ['fever', 'gold', 'nest', 'regular'],
  collection: ['appraise', 'newsign', 'boss', 'shelf'],
};
for (const [axis, ids] of Object.entries(EXPECT_AXIS)) {
  const got = A.NODES.filter((n) => n.axis === axis).map((n) => n.id).sort().join(',');
  eq(got, ids.slice().sort().join(','), axis + ' 軸のノード構成');
}
// 価格：ceil(base × 1.50^Lv) × 100 の総和が §3.7 の総コスト 2,947,000 円
let total = 0;
for (const n of A.NODES) {
  const before = S.board[n.id] || 0;
  for (let lv = 0; lv < n.max; lv++) { S.board[n.id] = lv; total += A.nodeCost(n); }
  S.board[n.id] = before;
}
eq(total, 2947000, 'ノード総コスト');
// 個別スポットチェック（§3.7 の表と手計算で照合済みの値）
const spots = { power: [500, 800, 1200], spring: [2700, 4100, 6100], shelf: [6600], beckon: [5800], regular: [7200, 10800] };
for (const [id, costs] of Object.entries(spots)) {
  const n = A.NODE_BY_ID[id];
  costs.forEach((c, lv) => { S.board[id] = lv; eq(A.nodeCost(n), c, id + ' Lv' + lv + ' の価格'); });
  S.board[id] = 0;
}
// 配置フラグは nest／spring のみ（§3.7）
eq(A.NODES.filter((n) => n.place).map((n) => n.id).sort().join(','), 'nest,spring', '配置対象は2種');
// 盤面座標は重ならない（52px 丸札が盤面 358×400 で重ならない距離）
for (let i = 0; i < A.NODES.length; i++) for (let j = i + 1; j < A.NODES.length; j++) {
  const a = A.NODES[i].pos, b = A.NODES[j].pos;
  const dx = (a[0] - b[0]) / 100 * 358, dy = (a[1] - b[1]) / 100 * 400;
  ok(Math.hypot(dx, dy) >= 54, '盤面で重なるノード: ' + A.NODES[i].id + ' × ' + A.NODES[j].id + ' (' + Math.hypot(dx, dy).toFixed(0) + 'px)');
}

/* ---- 2. 解禁条件 ---- */
freshState();
eq(A.nodeUnlocked(A.NODE_BY_ID.power), true, 'power は無条件');
eq(A.nodeUnlocked(A.NODE_BY_ID.spring), false, 'spring は auto Lv1 前はロック');
S.board.auto = 1; eq(A.nodeUnlocked(A.NODE_BY_ID.spring), true, 'auto Lv1 で spring 解禁');
eq(A.nodeUnlocked(A.NODE_BY_ID.regular), false, 'regular はランク5前はロック');
S.rank = 5; eq(A.nodeUnlocked(A.NODE_BY_ID.regular), true, 'ランク5で regular 解禁');
eq(A.nodeUnlocked(A.NODE_BY_ID.shelf), false, 'shelf は図鑑10前はロック');
['hime', 'aka', 'mikan', 'beni', 'numa'].forEach((sp) => { S.dex[sp + ':normal'] = { found: true, count: 1, maxCm: 1 }; S.dex[sp + ':big'] = { found: true, count: 1, maxCm: 1 }; });
eq(A.dexDiscoveredCount(), 10, '図鑑10エントリーの数え方');
eq(A.nodeUnlocked(A.NODE_BY_ID.shelf), true, '図鑑10で shelf 解禁');

/* ---- 3. 効果式と実効値（§3.3・§3.7） ---- */
freshState();
close(A.tapDamage(), 1, '素のタップ火力は1');
S.board.power = 3; close(A.tapDamage(), 7, '握力Lv3で火力7');
S.stones = 4; close(A.fireMult(), 2, '転生石4で火力倍率×2');
close(A.tapDamage(), 14, '握力Lv3×転生石4で火力14');
// R2 火力軸完成 ×1.1（タップに乗り、爆発・自動へ連動）
S.board = { power: 1, radius: 1, crit: 1, auto: 1, powder: 1 };
S.stones = 0;
close(A.tapDamage(), 3 * 1.1, '火力軸完成でタップ ×1.1');
// R1 火薬庫 ×1.25
close(A.explosionDamage(), 3 * 1.1 * 1.25 * 1.25, '爆発＝タップ×(1+0.25×粉Lv)×火薬庫1.25');
S.board.powder = 0;
close(A.explosionDamage(), 3, '粉Lv0では爆発＝タップ（相乗も軸完成も消える）');
// R1 満ち潮：連鎖半径 +0.20
freshState();
close(A.chainRadius(), 2.1, '素の連鎖半径2.1');
S.board.radius = 2; close(A.chainRadius(), 2.8, '半径Lv2で2.8');
S.board.spring = 1; close(A.chainRadius(), 3.0, '満ち潮で+0.20');
// R2 効率軸完成：注文ボーナス +0.1（上限 2.1）
freshState();
close(A.orderBonusMult(), 1.5, '素の注文ボーナス1.5');
S.board = { fever: 1, gold: 1, nest: 1, regular: 5 };
close(A.orderBonusMult(), 2.1, '常連Lv5＋効率軸完成＝2.1（上限）');
S.board.regular = 1; close(A.orderBonusMult(), 1.7, '常連Lv1＋効率軸完成＝1.7');
// R2 収集軸完成：図鑑ボーナス単価 1.5%。棚で 2%
freshState();
S.dex['hime:normal'] = { found: true, count: 1, maxCm: 1 };
close(A.dexBonusMult(), 1.01, '発見1件で+1%');
S.board = { appraise: 1, newsign: 1, boss: 1 };
close(A.dexBonusMult(), 1.01, '収集軸未完成（棚なし）では単価1%のまま');
S.board.shelf = 1; close(A.dexBonusMult(), 1.02, '棚所持で単価2%');
// R2 増殖軸完成：群れサイズ +1
freshState();
S.scale = 1;
const g0 = A.groupSize();
S.board = { spring: 1, prep: 1, hours: 1, beckon: 1, lure: 1 };
const g1 = A.groupSize();
ok(g1 >= g0 + 1 || g0 >= 4, '増殖軸完成で群れサイズ+1（乱数範囲の確認）');
// 目利きの勘：特大 +1%
freshState();
S.scale = 5;
const r0 = A.sizeRates();
S.board.appraise = 1;
const r1 = A.sizeRates();
close(r1.huge - r0.huge, 0.01, '目利きLv1で特大+1%');
S.board.newsign = 1;
const r2 = A.sizeRates();
close(r2.huge - r1.huge, 0.01, '目利きの勘で特大さらに+1%');
// 補充間隔：基礎 3.6 秒（SAK-90）に SAK-94 条件E の段階倍率（段階1 ×0.75）。下限 2.1 秒
freshState();
close(A.refillInterval(), 2.7, '補充間隔は段階1で 3.6×0.75＝2.7秒（SAK-94 条件E）');
S.board.spring = 10; S.place.spring = 'center';
close(A.refillInterval(), 2.1, '湧き水Lv10・浜の真ん中で下限2.1秒');

/* ---- 4. derivedStats が実ゲーム式と一致する（パネルの前→後の正しさ） ---- */
freshState();
S.board = { power: 2, radius: 1, spring: 1, appraise: 1, newsign: 1, fever: 2, regular: 1, boss: 3 };
S.scale = 3; S.stones = 2;
S.dex['aka:normal'] = { found: true, count: 5, maxCm: 3 };
const st = {};
A.derivedStats(S.board).forEach((s) => { st[s.key] = s.text; });
eq(st.tap, String(Math.round(A.tapDamage() * 10) / 10).replace(/\.0$/, ''), 'パネルのタップ火力が実式と一致');
ok(st.radius === A.chainRadius().toFixed(1), 'パネルの連鎖半径が実式と一致');
ok(st.orderbonus === '×' + (Math.round(A.orderBonusMult() * 100) / 100), 'パネルの注文ボーナスが実式と一致');
// 軸サマリー帯に4軸ぶんの主値・副値がある
const sum = A.axisSummary(S.board);
for (const a of A.AXES) ok(sum[a.id] && sum[a.id].main && sum[a.id].sub, a.id + ' のサマリーがある');
// 購入の前→後：仮盤面で差分が出る（power Lv2→3 でタップが上がる）
const after = Object.assign({}, S.board); after.power = 3;
const dB = {}, dA = {};
A.derivedStats(S.board).forEach((s) => { dB[s.key] = s.text; });
A.derivedStats(after).forEach((s) => { dA[s.key] = s.text; });
ok(dB.tap !== dA.tap, '握力購入でタップ火力の前→後が出る');
ok(dB.explosion !== dA.explosion, '握力購入で爆発も連動して変わる（相乗の見せ方の根拠）');

/* ---- 5. 図鑑の ○発計算（§3.5） ---- */
freshState();
eq(A.dexHits(A.crabStats('hime', 'normal', 1).hp, false), 1, 'ヒメ通常は1発');
S.board.power = 4; // 火力 9
const akaBigHp = A.crabStats('aka', 'big', 1).hp;
eq(A.dexHits(akaBigHp, false), Math.ceil(akaBigHp / (9 * (1 + A.critChance() * 4))), 'アカ大の発数が火力式と一致');
// ボスは対策班込み
S.board.boss = 2;
eq(A.dexHits(A.bossMaxHp(), true), Math.ceil(A.bossMaxHp() / (9 * (1 + A.critChance() * 4) * 3)), 'ボスの発数は対策班×3込み');
// effectParts のスポットチェック（§3.7 の式）
eq(A.effectParts('prep', 3).value, '開店から 3秒間、キープ先行', '仕込みの表示は §3.7 の式どおり');
eq(A.effectParts('shelf', 1).value, '+2%／エントリー', '棚の表示');
eq(A.effectParts('beckon', 0).value, '止まる', '呼び込みLv0の表示');

console.log('\nPASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
