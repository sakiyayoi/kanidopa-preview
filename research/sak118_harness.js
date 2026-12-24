// SAK-118 検証ハーネス：セーブ v4 移行／マイルストーン／昇格条件／ランキング送信／大物出現率／火力恒常
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');

function cut(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) throw new Error('start not found: ' + startMarker);
  const b = src.indexOf(endMarker, a);
  if (b < 0) throw new Error('end not found: ' + endMarker);
  return src.slice(a, b);
}

const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
global.window = { innerWidth: 390, addEventListener: () => {} };
global.location = { search: '' };
global.navigator = { userAgent: 'node' };
global.document = { getElementById: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add: () => {}, toggle: () => {} } }), body: { classList: { add: () => {}, remove: () => {}, toggle: () => {} } } };
global.requestAnimationFrame = () => {};
global.indexedDB = undefined;

let code = 'var run = null; var phase = "settle"; var sheetTab = "settle"; var lastSummary = null; var pendingAch = []; var crabs = []; var bossObj = null;\n';
code += cut('const UNITS', '// ================= 設定'); // 状態・コアモデル（注文式・大物出現率・火力恒常を含む）
code += cut('// ================= 保存', '// ================= 音'); // 保存・移行・マイルストーン
code += cut('/* ================= レイヤー通貨・火力恒常', '/* ================= S8 事務所'); // 昇格・ランキング・X共有
code += cut('/* 基本ラン時間', 'function runTNorm()');
code += cut('/* 大物の出現率表', 'function removeCrab'); // 出現率表と代表HP

eval(code + `
global.__api = { defaultState, defaultBoard, migrateV3toV4, migrateV2toV3, applyMilestones, milestoneDefs,
  promotionStatus, submitScore, flushRankingQueue, orderAchieved, orderTargetCount, orderTargetDopa, orderTargetChain,
  rollBigKind, permFireMult, tapDamage, dexBonusMult, prestigeStoneTotal, SAVE_KEY,
  setS: (s) => { S = s; }, getS: () => S };
`);

const A = global.__api;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('FAIL: ' + msg); } };
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + a + ', want ' + b + ')');

let S = null;
function freshState() { S = A.defaultState(); A.setS(S); return S; }

/* ---- 1. セーブ v4 の形 ---- */
freshState();
eq(S.v, 4, 'defaultState は v4');
eq(A.SAVE_KEY, 'kanidopa-session-save-v4', 'セーブキーは v4');
ok(S.layerInner && S.layerCurrency && S.rankByType && S.bestByLayer && S.gate && S.milestones && Array.isArray(S.bigCarry), 'v4 新規項目が揃う');

/* ---- 2. v3→v4 移行（SAK-116 §3.2。U-1=A／U-2=A／U-3=状態系のみ遡及） ---- */
const v3 = A.defaultState(); // v3 形の代用として形だけ借り、値を中盤プレイヤーに寄せる
v3.v = 3;
v3.money = 5000; v3.totalDopa = 400000; v3.totalHarvest = 5000; v3.scale = 4; v3.rank = 6;
v3.board.power = 3; v3.dex['boss'].found = true; v3.best = { dopa: 12345, day: 9 };
const v4 = A.migrateV3toV4(JSON.parse(JSON.stringify(v3)));
eq(v4.v, 4, '移行結果は v4');
eq(v4.layerInner.dopa, 400000, 'U-1/台帳分離：レイヤー内累計ドパ＝全体累計');
eq(v4.layerInner.harvest, 5000, 'レイヤー内累計収穫数＝全体累計');
eq(v4.layerInner.money, 0, 'U-1 候補A：レイヤー内累計出荷額は復元不能のため 0 から');
eq(v4.rankByType.count, 6, 'U-2 候補A：種別ランクは旧ランクをコピー');
eq(v4.rankByType.dopa, 6, 'U-2 候補A：ドパもコピー');
eq(v4.rankByType.chain, 6, 'U-2 候補A：連鎖もコピー');
eq(v4.gate['1'].maxBigDefeated, true, '質的ゲートは図鑑ボスから読み替え');
eq(v4.bestByLayer['1'].dopa, 12345, 'レイヤー別ベストへ移行');
eq(v4.layerCurrency.balance, 7, 'U-3 遡及：規模(1+1+2)＋最大級(3)＝7通貨。転生回数分は付与しない');
eq(v4.money, 5000, '円残高はそのまま');
const v4b = A.migrateV3toV4(JSON.parse(JSON.stringify(v3)));
eq(JSON.stringify(v4b.layerCurrency), JSON.stringify(v4.layerCurrency), '移行は純関数（同じ入力→同じ結果）');

/* ---- 3. マイルストーンの二重付与防止 ---- */
freshState();
S.scale = 5;
const g1 = A.applyMilestones(S);
eq(g1, 6, '規模段階2〜5で +6（1+1+2+2）');
eq(A.applyMilestones(S), 0, '2回目は付与しない');
eq(S.layerCurrency.balance, 6, '残高は +6 のまま');

/* ---- 4. 昇格条件（主条件＋質的ゲート＋完走率70%） ---- */
freshState();
S.layerInner.money = 5894000;
S.gate = { '1': { maxBigDefeated: true } };
eq(A.promotionStatus().ready, false, '完走率が足りなければ昇格できない');
Object.keys(S.board).forEach((id) => { S.board[id] = 10; });
S.board.shelf = 1; S.board.beckon = 1; // max が小さいノードは実 max に合わせる（boardTotals は NODES の max で数える）
const st = A.promotionStatus();
ok(st.rate >= 0.7, '完走率70%以上');
eq(st.ready, true, '3条件が揃えば昇格可能');
freshState();
eq(A.promotionStatus().ready, false, '初期状態では昇格できない');

/* ---- 5. ランキング送信（#27／#28：オプトイン＋ベスト更新時のみ＋部門別） ---- */
freshState();
A.submitScore(5000, 3);
eq(S.ranking.queue.length, 0, 'オプトイン前は送信しない（キューにも入らない）');
S.ranking.optedIn = true; S.ranking.displayName = 'テスト養殖家';
A.submitScore(5000, 3);
eq(S.ranking.queue.length, 1, 'オプトイン後はキューに入る');
const e = S.ranking.queue[0];
eq(e.board, 'layer-1', '部門はレイヤー');
eq(e.score, 5000, 'スコアはラン内ドパ（整数）');
eq(e.gameId, 'kanidopa', 'gameId');
ok(e.playerId && e.playerId.indexOf('p-') === 0, 'playerId は端末内生成');
ok(e.components.private.scale === 1 && Object.keys(e.components.public).length === 0, '規模段階は private（掲載しない）');
A.submitScore(5000, 3);
eq(S.ranking.queue.length, 1, '同じ runId は冪等（重複しない）');
(async () => {
  let sent = 0;
  global.window.__kdRanking.setTransport(async () => { sent++; return { ok: true }; });
  await A.flushRankingQueue();
  eq(sent, 1, 'モック transport で送信できる');
  eq(S.ranking.queue.length, 0, '送信成功でキューが空になる');

  /* ---- 6. 注文の達成判定（種別ごと） ---- */
  ok(A.orderAchieved({ type: 'count', target: 10 }, { poppedRun: 10, maxChain: 0 }, 0), '匹数：収穫数で判定');
  ok(!A.orderAchieved({ type: 'count', target: 10 }, { poppedRun: 9, maxChain: 0 }, 99999), '匹数：ドパでは達成にならない');
  ok(A.orderAchieved({ type: 'dopa', target: 100 }, { poppedRun: 0, maxChain: 0 }, 100), 'ドパ：ラン内ドパで判定');
  ok(A.orderAchieved({ type: 'chain', target: 12 }, { poppedRun: 0, maxChain: 12 }, 0), '連鎖：最大連鎖で判定');
  ok(!A.orderAchieved({ type: 'chain', target: 12 }, { poppedRun: 99, maxChain: 11 }, 0), '連鎖：匹数では達成にならない');

  /* ---- 7. 大物の出現率（段階1では最大級は出ない） ---- */
  freshState(); S.scale = 1;
  let maxSeen = 0;
  for (let i = 0; i < 2000; i++) { if (A.rollBigKind() === 'max') maxSeen++; }
  eq(maxSeen, 0, 'レイヤー1・段階1では最大級は出現しない（率0%）');
  freshState(); S.scale = 5;
  let bigSeen = 0;
  for (let i = 0; i < 2000; i++) { if (A.rollBigKind()) bigSeen++; }
  ok(bigSeen > 20 && bigSeen < 300, '段階5では大物が出現率どおり出る（実測 ' + bigSeen + '/2000、期待約100）');

  /* ---- 8. 火力恒常 F＝1＋1.0×Lv ---- */
  freshState();
  eq(A.permFireMult(), 1, 'Lv0 では F=1');
  S.permFireLv = 8;
  eq(A.permFireMult(), 9, 'Lv8 では F=9（SAK-104 確定値）');
  closeTap();
  function closeTap() {
    const d = A.tapDamage(); // 握力0・石0・火力軸未完成 → (1)×1×9
    eq(d, 9, 'タップダメージに F が乗る');
  }

  /* ---- 9. 図鑑ボーナスの上限（+20%） ---- */
  freshState();
  Object.keys(S.dex).forEach((k) => { S.dex[k].found = true; });
  eq(A.dexBonusMult(), 1.2, '全20件発見でも通常単価の上限 +20%');

  /* ---- 10. 転生石の算定は layerInner.dopa が正 ---- */
  freshState();
  S.totalDopa = 900000; S.layerInner.dopa = 100000;
  eq(A.prestigeStoneTotal(), 1, '全体累計ではなくレイヤー内累計で算定する');

  console.log('\nPASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
