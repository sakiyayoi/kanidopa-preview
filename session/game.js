import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
/* ===== 密度 実機試作バリアント（proto-density／2026-12-21）=====
   本人決定（2026-12-21「18匹・3帯の密度感で実機試作へ進めて」）を受けた
   実機判定用の試作。本採用の実装ではない（リブート着手順 第5順位のまま）。
   本流 session/ には一切触れていない（コピー＋下記の差分だけ）。
   差分は密度まわりだけ：同居上限 11→18（低負荷 8→13）／キープの比例引き上げ／
   湧き地点の3帯分散（SAK-113 §2ドラフト）／5匹以上の群れの2波出現（SAK-113 §3ドラフト）。
   補充間隔・群れサイズ・価格・換算式などの経済数値は一切変更していない。
   R3（2026-12-23）：本人の指摘「文字潰れてるしデザインと手触りが微妙」を受け、
   リブートのデザイン作業（SAK-109 §3.10／SAK-110／SAK-111）を遊べる試作へ初めて適用した。
   光源の左上固定・甲羅のツヤ（roughness＋環境マップ）・濡れ砂の帯・砂海の質感・
   大物級の光だまり（以上は SAK-111 で再現可能側の要素だけ）と、手触り（ヒットの潰れ・
   フラッシュ減衰・着弾リング）と、文字の下限引き上げ（style.css）。経済・数値は無変更。
   詳細は research/SAK-117-design-application-20261223.md。
   密度まわりの詳細と根拠は proto-density/README.md と research/SAK-114-proto-density.md。
   SAK-118（2026-12-24 完成実装）：この系統を完成版の正として本流 session へ取り込んだ。
   セーブ v4（台帳分離・レイヤー・レイヤー通貨・火力恒常・質的変化・大物持続・
   レイヤー別ベスト）／注文3種（種別ランク分離・B＋B2 統合式）／ボス廃止→大物個体／
   ランキング接続（モック分離）／X共有（無効化状態で出荷可能）を実装。
   未決の裁定記録は research/SAK-118-completion-20261224.md。 */

const KD_BUILD = 'SAK-118-complete-v4';
/* カニドパ！ 独立版 v3
   設計正本：DESIGN_SPEC.md。カニは本物の3Dモデル（assets/crab.glb、
   vinish.dev「Crab」CC BY 4.0、Idle／Walk／Snap のアニメーション付き）を使う。
   破壊連鎖インクリメンタル。カニが経済を回しています。本当です。 */

// ================= 数値表示 =================
const UNITS = ['', '万', '億', '兆', '京', '垓', '秭', '穣', '溝', '澗', '正', '載', '極'];
function fmt(n) {
  if (!isFinite(n)) return '∞（カニでも数えきれません）';
  if (n < 0) return '-' + fmt(-n);
  if (n < 10000) return String(Math.floor(n));
  const e = Math.floor(Math.log10(n));
  const tier = Math.floor(e / 4);
  if (tier < UNITS.length) {
    const v = n / Math.pow(10, tier * 4);
    return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + UNITS[tier];
  }
  const mant = n / Math.pow(10, e);
  return mant.toFixed(2) + 'e' + e;
}
function fmtInt(n) { return fmt(n); }
// 効果量の実数表示用：1万未満の小数を潰さない（fmtは整数化してしまうため、§3の実数表示はこちら）
function fmtVal(n) {
  if (!isFinite(n)) return fmt(n);
  if (Math.abs(n) < 10000) {
    if (Number.isInteger(n)) return String(n);
    return String(parseFloat(n.toFixed(2)));
  }
  return fmt(n);
}

// 決定的乱数（個体差のシード用）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ================= 状態 =================
/* 屋台ボードのノード全18点（SAK-82 §3.7・I-8 で全点定義）。
   価格 base は YP建て解放価格で、円単価は nodeCost が ×100 して出す（§2.3）。
   単価表・総コスト 2,947,000円は §3.7 の確定値と一致する（ハーネスで照合）。
   axis は所属軸、pict は U7 ピクトのファイル名、pos は盤面（358×400）上の位置％、
   zone は盤面ゾーン（§4.6：増殖＝水際・浜／火力＝作業場／効率＝屋台／収集＝図鑑棚）
   I-17：密集ペア（spring／lure／regular／gold／nest／power）の pos を数%ずらし、
   最小中心距離 55.1→62.9px（丸札の縁の間隔 3.1→10.9px）を確保した。ゾーン名札との重なりも解消 */
const AXES = [
  { id: 'growth',     name: '増殖', u6: 'U6_growth.png',     u10: 'U10_growth.png',     u11: 'U11_waterside.png', zoneName: '水際' },
  { id: 'power',      name: '火力', u6: 'U6_power.png',      u10: 'U10_power.png',      u11: 'U11_workyard.png',  zoneName: '作業場' },
  { id: 'efficiency', name: '効率', u6: 'U6_efficiency.png', u10: 'U10_efficiency.png', u11: 'U11_stall.png',     zoneName: '屋台' },
  { id: 'collection', name: '収集', u6: 'U6_collection.png', u10: 'U10_collection.png', u11: 'U11_archive.png',   zoneName: '図鑑棚' },
];
const AXIS_BY_ID = {};
AXES.forEach((a) => { AXIS_BY_ID[a.id] = a; });
/* 精算の軸タグ用：軸名（§3.4 の帰属表の表記）→ U10 軸アイコン */
const AXIS_ICON_BY_NAME = { '増殖': 'U10_growth.png', '火力': 'U10_power.png', '効率': 'U10_efficiency.png', '収集': 'U10_collection.png' };
const NODES = [
  // 増殖軸（5ノード）
  { id: 'spring',  axis: 'growth', name: 'カニの湧き水', short: '湧き水',     base: 27, max: 10, unlock: null, /* 【試作パラメータ SAK-115】湧き水を初期解放（本流の確定値は { id: 'auto', lv: 1 }） */ pict: 'U7_spring.png',      pos: [11, 40], place: true,  desc: '浜の湧き水。カニの出てくる勢いが増す。水源はカニです。' },
  { id: 'prep',    axis: 'growth', name: '開店前の仕込み', short: '仕込み',   base: 32, max: 5,  unlock: { id: 'spring', lv: 1 },  pict: 'U7_prep.png',        pos: [24, 54], desc: '開店前に仕込む。開店直後の出足が良くなる。仕込みはカニです。' },
  { id: 'hours',   axis: 'growth', name: '営業時間の延長', short: '営業時間',   base: 45, max: 5,  unlock: { id: 'fever', lv: 1 },  pict: 'U7_hours.png',       pos: [28, 34], desc: '営業時間を延ばす。閉店時刻はカニの会議で決まります。' },
  { id: 'beckon',  axis: 'growth', name: '呼び込みの声', short: '呼び込み',     base: 58, max: 1,  unlock: { id: 'boss', lv: 1 },    pict: 'U7_beckon.png',      pos: [15, 82], desc: '閉店間際にも声をかける。ラストオーダー中もカニが湧き続ける。声の主はカニです。' },
  { id: 'lure',    axis: 'growth', name: '群れの呼び水', short: '呼び水',     base: 40, max: 3,  unlock: { id: 'spring', lv: 1 },  pict: 'U7_group_wave.png',  pos: [9, 64], desc: '群れを呼ぶ水。1群れの匹数が増える。呼び水もカニです。' },
  // 火力軸（5ノード）
  { id: 'power',   axis: 'power',  name: 'ハサミの握力', short: '握力',     base: 5,  max: 10, unlock: null,                     pict: 'U7_grip.png',        pos: [91, 34], desc: 'タップ1回のダメージが増える。カニは毎日握力トレーニングをしています。' },
  { id: 'radius',  axis: 'power',  name: '爆発の巻き込み範囲', short: '爆発範囲', base: 14, max: 10, unlock: null,                   pict: 'U7_range.png',       pos: [74, 38], desc: '連鎖の半径が広がる。近所のカニも他人事ではありません。' },
  { id: 'crit',    axis: 'power',  name: '会心のハサミ', short: '会心',     base: 22, max: 10, unlock: { id: 'power', lv: 1 },  pict: 'U7_critical.png',    pos: [88, 54], desc: 'たまに会心の一撃。カニなりに狙っています。' },
  { id: 'auto',    axis: 'power',  name: '自動カニ砲', short: '自動砲',       base: 36, max: 10, unlock: { id: 'radius', lv: 1 }, pict: 'U7_auto.png',        pos: [72, 62], desc: 'カニが勝手に働く。ただし手動の35%の本気度です。' },
  { id: 'powder',  axis: 'power',  name: '連鎖火薬', short: '火薬',         base: 48, max: 5,  unlock: { id: 'radius', lv: 1 }, pict: 'U7_powder.png',      pos: [87, 80], desc: '爆発のダメージが増える。火薬の管理はカニです。' },
  // 効率軸（4ノード）
  { id: 'fever',   axis: 'efficiency', name: '会議の進行係', short: '進行係',   base: 18, max: 10, unlock: null,                    pict: 'U7_marshal.png',     pos: [50, 16], desc: 'フィーバー会議の倍率と時間が伸びる。進行はカニです。' },
  { id: 'gold',    axis: 'efficiency', name: '金カニ目撃情報', short: '目撃情報', base: 45, max: 10, unlock: { id: 'fever', lv: 1 }, pict: 'U7_sighting.png',    pos: [67, 22], desc: '金カニが出やすくなる。情報源はカニです。' },
  { id: 'nest',    axis: 'efficiency', name: '金カニの巣', short: '金の巣',     base: 63, max: 5,  unlock: { id: 'gold', lv: 1 },  pict: 'U7_nest.png',        pos: [84, 17], place: true, desc: '金カニの巣。金カニが長く滞在する。巣の管理はカニです。' },
  { id: 'regular', axis: 'efficiency', name: '常連の注文', short: '常連',     base: 72, max: 5,  unlock: { rank: 5 },             pict: 'U7_regular.png',     pos: [26, 15], desc: '常連の注文。注文達成のご褒美が増える。常連はカニです。' },
  // 収集軸（4ノード）
  { id: 'appraise', axis: 'collection', name: '目利きの目', short: '目利き',   base: 38, max: 5,  unlock: null,                      pict: 'U7_appraise.png',    pos: [42, 56], desc: '大きなカニを見分ける目。大・特大が出やすくなる。目はカニです。' },
  { id: 'newsign',  axis: 'collection', name: '新種の気配', short: '気配',   base: 30, max: 3,  unlock: { id: 'appraise', lv: 1 }, pict: 'U7_newsign.png',    pos: [55, 70], desc: 'まだ見ぬカニの気配。未発見の種類が出やすくなる。気配もカニです。' },
  { id: 'boss',     axis: 'collection', name: '偉いカニ対策班', short: '対策班', base: 54, max: 10, unlock: { id: 'crit', lv: 1 },   pict: 'U7_counter_boss.png', pos: [66, 84], desc: 'ボスカニへの効きが良くなる。班員は全員カニです。' },
  { id: 'shelf',    axis: 'collection', name: '図鑑の棚', short: '図鑑棚',     base: 66, max: 1,  unlock: { dex: 10 },               pict: 'U7_shelf.png',       pos: [40, 84], desc: '図鑑を置く棚。図鑑ボーナスの単価が上がる。棚の組立はカニです。' },
];
const NODE_BY_ID = {};
NODES.forEach((n) => { NODE_BY_ID[n.id] = n; });
/* 盤面の線（§4.6）：軸内紐＝U9_rope／軸間前提線＝U9_path（道）／相乗線＝U9_synergy（朱の二重線＋結び目） */
const NODE_EDGES = [
  { from: 'power', to: 'crit', type: 'rope' }, { from: 'radius', to: 'auto', type: 'rope' },
  { from: 'radius', to: 'powder', type: 'rope' }, { from: 'auto', to: 'spring', type: 'path' },
  { from: 'spring', to: 'prep', type: 'rope' }, { from: 'spring', to: 'lure', type: 'rope' },
  { from: 'fever', to: 'hours', type: 'path' }, { from: 'fever', to: 'gold', type: 'rope' },
  { from: 'gold', to: 'nest', type: 'rope' }, { from: 'crit', to: 'boss', type: 'path' },
  { from: 'appraise', to: 'newsign', type: 'rope' }, { from: 'boss', to: 'beckon', type: 'path' },
];
/* R1 結び目相乗（§3.7）：両端 Lv.1+ で点灯する */
const SYNERGIES = [
  { a: 'spring', b: 'radius', name: '満ち潮', desc: '連鎖半径 +0.20' },
  { a: 'power', b: 'powder', name: '火薬庫', desc: '爆発ダメージ ×1.25' },
  { a: 'appraise', b: 'newsign', name: '目利きの勘', desc: '特大の出現率 +1%' },
];
function synergyActive(s, board) {
  const b = board || (S ? activeBoard() : {});
  return (b[s.a] || 0) >= 1 && (b[s.b] || 0) >= 1;
}
/* 全18ノードのセーブID（SAK-82 §5.1。I-2 で確定）。
   現行12ノードに加え、新規6ノード（beckon＝呼び込みの声／lure＝群れの呼び水／
   powder＝連鎖火薬／appraise＝目利きの目／newsign＝新種の気配／shelf＝図鑑の棚）は
   セーブ上の器だけをここで持ち、定義・効果・購入UIは I-8（ノードボード）で実装する */
const ALL_NODE_IDS = ['power', 'radius', 'crit', 'auto', 'boss', 'spring', 'prep', 'fever', 'gold', 'nest', 'hours', 'regular',
  'beckon', 'lure', 'powder', 'appraise', 'newsign', 'shelf'];

/* ================= コアモデル（SAK-82 §3.1・§3.6。I-3） =================
   種類×大きさ×規模段階のデータ定義と、個体HP・個体価値の確定式。
   大原則「硬さ＝値段」：通常種・通常の大きさでは基礎価値＝基礎HP */
const SPECIES = [
  { id: 'hime',     name: 'ヒメガニ',     hp: 1,  tint: 0xffe3b3, size: 0.85, speed: 1.35, stage: 1 }, // size は SAK-88 §4.2 で 0.7→0.85（最小種でも画面幅の10%を割らないため）
  { id: 'aka',      name: 'アカガニ',     hp: 2,  tint: 0xffffff, size: 1.0,  speed: 1.0,  stage: 1 },
  { id: 'mikan',    name: 'ミカンガニ',   hp: 4,  tint: 0xf2a65a, size: 1.0,  speed: 1.0,  stage: 2 },
  { id: 'beni',     name: 'ベニガニ',     hp: 6,  tint: 0xd96b4f, size: 1.05, speed: 0.85, stage: 3 },
  { id: 'numa',     name: 'ヌマガニ',     hp: 9,  tint: 0xb8543f, size: 1.1,  speed: 0.7,  stage: 4 },
  { id: 'murasaki', name: 'ムラサキガニ', hp: 13, tint: 0x9c4a5a, size: 1.15, speed: 0.7,  stage: 5 },
];
const SPECIES_BY_ID = {};
SPECIES.forEach((s) => { SPECIES_BY_ID[s.id] = s; });
const GOLD_DEF = { id: 'gold', name: '金カニ', hp: 3, tint: 0xffc23d, size: 1.0, speed: 1.0, stage: 1 };
const BOSS_DEF = { id: 'boss', name: '偉いカニ', hp: 0, tint: 0xa03a2c, size: 1.0, speed: 0.5, stage: 1 };
/* 種類の出現ミックス（規模段階ごとの重み％。§3.1 確定値） */
const SPECIES_MIX = {
  1: { hime: 55, aka: 45 },
  2: { hime: 40, aka: 38, mikan: 22 },
  3: { hime: 30, aka: 30, mikan: 20, beni: 20 },
  4: { hime: 22, aka: 24, mikan: 16, beni: 18, numa: 20 },
  5: { hime: 15, aka: 18, mikan: 13, beni: 16, numa: 20, murasaki: 18 },
};
/* 大きさ段階（§3.1）：価値倍率がHP倍率を少し上回るのは意図的 */
const SIZE_TIERS = [
  { id: 'normal', name: '',       scale: 1.0, hpMult: 1,  valMult: 1 },
  { id: 'big',    name: '大',     scale: 1.4, hpMult: 4,  valMult: 5 },
  { id: 'huge',   name: '特大',   scale: 1.8, hpMult: 10, valMult: 13 },
];
const TIER_BY_ID = {};
SIZE_TIERS.forEach((t) => { TIER_BY_ID[t.id] = t; });
/* 規模段階（§3.6）：解放条件は累計収穫数。転生でも消えない（決定3）。
   group／keep は §3.2 の群れサイズと最低キープ（I-4 のスポーンディレクターが使う）。
   group／keep の値は SAK-88 §4.4 の新表（カニ大型化に合わせた密度引き下げ）で、
   経済の再検は SAK-90（補充3.6秒とのセットで確定）。
   keep は 2026-12-19 の再大型化（17%）に合わせ同居上限 11 と整合する範囲へ引き下げ */
const SCALE_STAGES = [
  { name: '浜の片隅',     threshold: 0,     mult: 1.0, group: [3, 4],  keep: [5, 7] },
  { name: '小さな養殖場', threshold: 240,   mult: 1.6, group: [4, 5],  keep: [6, 9] },
  { name: '養殖場',       threshold: 1100,  mult: 2.5, group: [4, 6],  keep: [7, 10] },
  { name: '大きな養殖場', threshold: 4600,  mult: 3.8, group: [5, 6],  keep: [8, 10] },
  { name: 'カニ水産',     threshold: 14000, mult: 5.5, group: [5, 7],  keep: [9, 11] },
];
const PRICE_COEF = 1.0; // 値段係数（§2.5：経済の唯一の調整ノブ。初期値1.0、調整幅0.8〜2.0）
function scaleStageFor(totalHarvest) {
  let st = 1;
  SCALE_STAGES.forEach((s, i) => { if (totalHarvest >= s.threshold) st = i + 1; });
  return st;
}
function stageDef(stage) { return SCALE_STAGES[Math.max(1, Math.min(5, stage || 1)) - 1]; }
/* 大きさ段階の出現率（§3.1）：大は段階2で5%・以降+5%ずつ、特大は段階4で3%・段階5で6%。
   目利きの目（appraise）の加算と R1 相乗「目利きの勘」もここに含める */
function sizeRates() {
  const stage = S ? S.scale : 1;
  let big = stage >= 2 ? 0.05 * (stage - 1) : 0;
  let huge = stage >= 5 ? 0.06 : stage >= 4 ? 0.03 : 0;
  big += 0.02 * nodeLv('appraise');
  huge += 0.01 * nodeLv('appraise');
  if (nodeLv('appraise') >= 1 && nodeLv('newsign') >= 1) huge += 0.01; // R1 目利きの勘
  return { big, huge };
}
function rollSizeTier() {
  const r = sizeRates();
  const x = Math.random();
  if (x < r.huge) return TIER_BY_ID.huge;
  if (x < r.huge + r.big) return TIER_BY_ID.big;
  return TIER_BY_ID.normal;
}
/* 種類を引く（§3.1 ミックス）。新種の気配（newsign）所持時は、未発見エントリーに
   該当する種類のウェイトを ×(1＋Lv) する（§3.7） */
function pickSpeciesId() {
  const mix = SPECIES_MIX[S.scale] || SPECIES_MIX[1];
  const signLv = nodeLv('newsign');
  let total = 0;
  const weights = Object.keys(mix).map((id) => {
    let w = mix[id];
    if (signLv > 0 && S.dex && S.dex[id + ':normal'] && !S.dex[id + ':normal'].found) w *= (1 + signLv);
    total += w;
    return { id, w };
  });
  let x = Math.random() * total;
  for (const e of weights) { x -= e.w; if (x <= 0) return e.id; }
  return weights[weights.length - 1].id;
}
/* 個体HP・個体価値・甲幅の確定式（§3.1）。
   甲幅：基準スケール1.0＝12cm、段階倍率と個体差を掛けた実数 */
function crabStats(speciesId, tierId, stage, variation) {
  const sp = SPECIES_BY_ID[speciesId];
  const tier = TIER_BY_ID[tierId] || TIER_BY_ID.normal;
  const mult = stageDef(stage).mult;
  return {
    hp: Math.round(sp.hp * mult * tier.hpMult),
    value: sp.hp * mult * tier.valMult * PRICE_COEF,
    cm: Math.round(12 * tier.scale * (variation || 1) * 10) / 10,
  };
}
/* 図鑑（§3.5・§5.1）：エントリーは 種類×大きさ18 ＋ 金 ＋ ボス ＝ 20 */
function dexKey(speciesId, tierId) {
  if (speciesId === 'gold' || speciesId === 'boss') return speciesId;
  return speciesId + ':' + (tierId || 'normal');
}
function defaultDex() {
  const dex = {};
  SPECIES.forEach((sp) => { SIZE_TIERS.forEach((t) => { dex[dexKey(sp.id, t.id)] = { found: false, count: 0, maxCm: 0 }; }); });
  dex.gold = { found: false, count: 0, maxCm: 0 };
  dex.boss = { found: false, count: 0, maxCm: 0 };
  return dex;
}
function dexDiscoveredCount() {
  if (!S || !S.dex) return 0;
  return Object.keys(S.dex).filter((k) => S.dex[k].found).length;
}
/* 図鑑キーの表示名（精算の発見承認・最大個体の表記用）。大きさ段階は通常以外だけ併記する */
function dexLabel(key) {
  if (key === 'gold') return '金カニ';
  if (key === 'boss') return '偉いカニ';
  const parts = key.split(':');
  const sp = SPECIES_BY_ID[parts[0]];
  const tier = TIER_BY_ID[parts[1]];
  return (sp ? sp.name : key) + (tier && tier.id !== 'normal' ? '（' + tier.name + '）' : '');
}
/* 軸完成の判定（R2・§3.7）：同軸の全ノード Lv.1+ で軸完成ボーナスが点く。
   board を渡せば任意の盤面（購入前の仮盤面など）でも判定できる */
function axisCompleteB(board, axisId) {
  return NODES.filter((n) => n.axis === axisId).every((n) => (board[n.id] || 0) >= 1);
}
function axisComplete(axisId) { return S ? axisCompleteB(activeBoard(), axisId) : false; }
/* 収集軸の完成判定（R2・§3.7）：収集軸の全ノード Lv.1+ で図鑑ボーナスの単価が +1.5% になる */
function axisCompleteCollect() { return axisComplete('collection'); }
/* 図鑑ボーナス倍率（§3.5）：単価は通常+1%／R2収集軸完成+1.5%／図鑑の棚+2%（重なれば大きい方） */
function dexBonusMult() {
  let per = 0.01;
  if (axisCompleteCollect()) per = 0.015;
  if (nodeLv('shelf') >= 1) per = 0.02;
  /* 上限の明示化（SAK-82 §3.5・SAK-116 §2.4）：通常 +20%／収集軸完成 +30%／棚 +40%。
     新種でエントリー総数が増えても設計上限を超えない形にする */
  const cap = per >= 0.02 ? 0.40 : per >= 0.015 ? 0.30 : 0.20;
  return 1 + Math.min(per * dexDiscoveredCount(), cap);
}
function speciesHarvestCount(speciesId) {
  if (!S || !S.dex) return 0;
  return SIZE_TIERS.reduce((sum, t) => sum + ((S.dex[dexKey(speciesId, t.id)] || {}).count || 0), 0);
}
/* 目利き倍率（§3.3）：その種類の累計収穫100匹到達で 1.1 */
function mekiMult(speciesId) { return speciesHarvestCount(speciesId) >= 100 ? 1.1 : 1.0; }
/* 賑わい倍率（§3.3・R3）：全ノード購入総Lv 10ごとに +1%（最大 +10%） */
function nigiwaiMult() {
  if (!S) return 1;
  const totalLv = ALL_NODE_IDS.reduce((sum, id) => sum + (activeBoard()[id] || 0), 0);
  return 1 + Math.min(0.10, 0.01 * Math.floor(totalLv / 10));
}

let S = null;
function defaultBoard() {
  const b = {};
  ALL_NODE_IDS.forEach((id) => { b[id] = 0; });
  return b;
}
function defaultState() {
  return {
    v: 4,
    /* ---- セーブ v4（SAK-116 §2）：レイヤー構造の差分6群 ---- */
    layer: 1,                 // 現在のレイヤー（実装範囲は 1〜2。3は設計のみ）
    layerInner: { dopa: 0, harvest: 0, money: 0, prestigeCount: 0 }, // レイヤー内累計（算定用・昇格でリセット）
    layerCurrency: { balance: 0, totalEarned: 0 }, // レイヤー通貨（消えない。正式名は未定のため表示名と分離）
    permFireLv: 0,            // 火力恒常 Lv（F = 1 + 1.0×Lv。価格 2通貨／Lv・上限なし）
    qualitative: { chainSpread: false, settleCarry: false }, // 質的変化2系統（連鎖の伝播 3通貨／精算の換算・繰越形 4通貨）
    carryDopa: 0,             // 精算の換算（繰越形）で持ち越すドパ端数
    rankByType: { count: 1, dopa: 1, chain: 1 }, // 注文種別ランク（S.rank は全体ゲート用の最大値として同期）
    bestByLayer: {},          // レイヤー部門別の最高ラン内ドパ { '1': {dopa, day} }
    gate: {},                 // レイヤーごとの質的ゲート { '1': { maxBigDefeated } }
    milestones: {},           // レイヤー通貨マイルストーンの獲得済み記録（二重付与防止）
    bigCarry: [],             // 倒しきれなかった大物のラン跨ぎ持続 [{speciesId, bigKind, tierId, hpLeft, maxHp, cm}]
    archive: {},              // 卒業したレイヤーの記録（閲覧用）
    board2: null,             // レイヤー2盤面（第2ボード。軸未決のため L1 盤面×価格3倍の仮置きデータ。生成は ensureBoard2）
    ranking: { optedIn: false, displayName: '', playerId: '', queue: [] }, // ランキング参加（#28：オプトイン＋匿名仮名）
    money: 0,         // 円残高（永続通貨。表示名「出荷額」、残高ラベル「お金」。§2.1）
    board: defaultBoard(),
    place: { spring: 'center', nest: 'center' }, // 配置（§3.7）：'left'|'center'|'right'
    placeUnlocked: { spring: false, nest: false }, // 配置の解放状態（のれん分け後も残る。§5.1）
    rank: 1,          // 祭りランク（注文達成でだけ +1、§3.8）
    runCount: 0,      // 営業日数
    dopa: 0,          // ラン内ドパ（ラン開始で0。精算を通らない稼ぎは持ち帰れない、§3.10）
    totalDopa: 0,     // 累計ドパ（転生石の算定基礎。精算で確定する）
    totalHarvest: 0,  // 累計収穫数（規模段階の解放条件。精算で確定する）
    scale: 1,         // 規模段階（1〜5。§3.6）
    dex: defaultDex(), // 図鑑（§3.5・§5.1）
    stones: 0,
    ach: {},
    feverCount: 0,    // フィーバー累計回数（ティッカーの状態ゲート用）
    lastBossWinAt: 0, // 直近のボス撃破時刻（ティッカーの状態ゲート用）
    best: null,       // ラン内ドパの自己ベスト {dopa, day}
    lastRun: null,    // 異常終了の復旧用（§3.10）：ラン中は {interrupted:true, day}、精算済みは {settled:true,...}
    orderHist: [],    // 注文の直近履歴（同種3連続の禁止判定用。§5.1）
    recoHist: [],     // 本日のおすすめの直近履歴（§5.1）
    dexUnseen: [],    // 図鑑の未閲覧の発見（§5.1）
    newSpeciesReserve: [], // 新種の初登場を次のランの1群れ目に混ぜる予約（§3.6・§5.1）
    flags: {},        // 表示済みフラグ（初回の遊び方・移行の案内。§5.1）
    lastSeen: Date.now(),
  };
}
/* 盤面はレイヤーで切り替える：レイヤー1＝S.board／レイヤー2＝S.board2（第2ボード）。
   第2ボードの軸・配分は本人の判断待ち（SAK-107）のため、データ駆動の仮置きとして
   レイヤー1と同ノード・価格×3（総額枠 8,841,000円相当。SAK-106 確定）で生成する。
   軸が決まれば NODES2 のデータ差し替えだけで済む形にしてある */
function ensureBoard2() {
  if (!S.board2) { const b = {}; ALL_NODE_IDS.forEach((id) => { b[id] = 0; }); S.board2 = b; }
  return S.board2;
}
function activeBoard() { return (S && S.layer >= 2) ? ensureBoard2() : S.board; }
function boardPriceMult() { return S && S.layer >= 2 ? 3 : 1; } // 第2ボード価格列＝レイヤー1価格×3（SAK-106 確定）
function nodeLv(id) { return activeBoard()[id] || 0; }
function nodeUnlocked(n) {
  if (!n.unlock) return true;
  if (n.unlock.rank) return S.rank >= n.unlock.rank;
  if (n.unlock.dex) return dexDiscoveredCount() >= n.unlock.dex;
  return nodeLv(n.unlock.id) >= n.unlock.lv;
}
/* 単価（円）：YP建て単価 ceil(解放価格 × 1.50^(Lv-1)) を切り上げてから ×100 する（§3.7・§2.3） */
function nodeCost(n) { return Math.ceil(n.base * Math.pow(1.50, nodeLv(n.id))) * 100 * boardPriceMult(); }
function prestigeMult() { return 1 + S.stones * 0.25; } // 永久倍率（価値側。§3.9）
function fireMult() { return 1 + S.stones * 0.25; }     // 火力倍率（§3.3・§3.9。SAK-87：転生石を火力にも効かせる）
/* 転生石の算定（§3.9）：式の値＝保有すべき石の総数。のれん分けの実行条件は増分が1以上で、
   実行時に受け取るのは増分、保有石は式の値に更新される（SAK-86 B4 の取得規則） */
function prestigeStoneTotal() { return Math.floor(Math.sqrt((S ? (S.layerInner ? S.layerInner.dopa : S.totalDopa) : 0) / 100000)); } // 算定基礎はレイヤー内累計ドパ（SAK-101 §1.1）
function prestigeGain() { return S ? Math.max(0, prestigeStoneTotal() - S.stones) : 0; }
/* タップダメージ（§3.3）：(1＋2×握力Lv)×火力倍率。R2 火力軸完成で全ダメージ +10% が
   ここに乗り、爆発・自動はタップダメージ経由で連動する（§3.7） */
function permFireMult() { return 1 + 1.0 * ((S && S.permFireLv) || 0); } // 火力恒常 F（SAK-104 §6.1 確定値）
function tapDamage() {
  let d = (1 + nodeLv('power') * 2) * fireMult() * permFireMult();
  if (axisComplete('power')) d *= 1.1;
  return d;
}
/* 爆発ダメージ（§3.3）：タップダメージ ×(1＋0.25×連鎖火薬Lv)。
   R1 相乗「火薬庫」（握力×連鎖火薬）点灯時は別枠で ×1.25（§3.7） */
function explosionDamage() {
  let d = tapDamage() * (1 + 0.25 * nodeLv('powder'));
  if (nodeLv('power') >= 1 && nodeLv('powder') >= 1) d *= 1.25;
  return d;
}
function chainRadius() {
  let r = 2.1 + nodeLv('radius') * 0.35;
  if (nodeLv('spring') >= 1 && nodeLv('radius') >= 1) r += 0.20; // R1 結び目相乗「満ち潮」（§3.7）
  return r;
}
function chainRadiusFor(crab) {
  let r = chainRadius();
  // 配置（§3.7）：湧き水を左右に置くと、その側に湧いたカニの連鎖半径 +0.3
  if (crab && nodeLv('spring') >= 1 && S.place.spring !== 'center' && crab.side === S.place.spring) r += 0.3;
  return r;
}
function critChance() {
  let c = Math.min(0.05 + nodeLv('crit') * 0.03, 0.5);
  if (run && run.daily === 'kaishin') c = Math.min(c * 2, 1); // 本日のおすすめ「会心日和」：会心率 ×2（§3.8）
  return c;
}
function critMult() { return 5; }
function autoDamagePerSec() { return nodeLv('auto') * tapDamage() * 0.35; } // 自動DPS（§3.3）
/* 金カニ出現率（§3.8・§3.7）。place を差し替えて計算できる形にし、S5 配置の効果比較（前→後）でも使う */
function goldChanceFor(place) {
  let c = 0.02 + nodeLv('gold') * 0.008;
  if (nodeLv('nest') >= 1 && place !== 'center') c += 0.004; // 配置（§3.7）：両端は出現率 +0.4%
  if (run && run.daily === 'kani') c += 0.02; // 本日のおすすめ「金カニ日和」：出現率 +2%（§3.8）
  return c;
}
function goldChance() { return goldChanceFor(S.place.nest); }
/* 金カニ寿命（§3.8・§3.7）。同上 */
function goldLifeFor(place) {
  let life = 13;
  if (nodeLv('nest') >= 1) life += (place === 'center' ? 1.5 : 0.75) * nodeLv('nest'); // 配置（§3.7）：中央は素直、両端は半分
  return life;
}
function goldLife() { return goldLifeFor(S.place.nest); }
function feverMultBase() { return 3 + nodeLv('fever') * 0.5; }
function feverDuration() { return 10 + nodeLv('fever') * 1.5; }
/* フィーバー発動の連鎖数（§3.3。SAK-85 で 25→20）。
   本日のおすすめ「会議日和」の日は 15（§3.8。I-5 で接続） */
function feverChainNeed() { return (run && run.daily === 'kaigi') ? 15 : 20; }
/* 注文ボーナス（§2.2）：1.5 ＋ 0.1×常連Lv ＋（R2 効率軸完成時 0.1）。上限 ×2.1 */
function orderBonusMult() {
  let m = 1.5 + 0.1 * nodeLv('regular');
  if (axisComplete('efficiency')) m += 0.1;
  return Math.min(m, 2.1);
}
/* ================= 注文3種（SAK-116 §5。種別ランク分離 B＋再アンカー B2＋SAK-100／106 確定値） =================
   ランクは種別ごとに持ち、全体ゲート（連鎖注文の出現・regular 解放）は3種の最大値。
   S.rank は全体ゲートと同期させる（旧来の参照箇所・表示との互換のため） */
function overallRank() {
  const r = (S && S.rankByType) || { count: 1, dopa: 1, chain: 1 };
  return Math.max(r.count || 1, r.dopa || 1, r.chain || 1);
}
function syncRank() { if (S) S.rank = overallRank(); }
const ORDER_TIME_RATIO = [0.5, 0.625, 0.75, 0.875, 1.0]; // SAK-94 条件E の時間比
function orderStageIdx() { return Math.max(1, Math.min(5, S.scale)) - 1; }
/* 匹数注文（SAK-116 §5.2）：round(原基礎値×時間比) ＋ round(1.5×(匹数ランク−1)) */
function orderTargetCount() {
  const base = [26, 44, 80, 157, 175][orderStageIdx()];
  return Math.round(base * ORDER_TIME_RATIO[orderStageIdx()]) + Math.round(1.5 * ((S.rankByType.count || 1) - 1));
}
/* ドパ注文（SAK-116 §5.3 統合式＝sim の計測式そのまま）：原基礎値×時間比×段階スケール×(1＋0.04×(ランク−1))、丸めは最後に1回 */
const ORDER_DOPA_SCALE = [0.8, 0.35, 0.5, 1.05, 2.3];
function orderTargetDopa() {
  const base = [110, 1050, 6500, 42000, 180000][orderStageIdx()];
  return Math.round(base * ORDER_TIME_RATIO[orderStageIdx()] * ORDER_DOPA_SCALE[orderStageIdx()] * (1 + 0.04 * ((S.rankByType.dopa || 1) - 1)));
}
/* 連鎖注文（SAK-116 §5.4）：max(3, round(min(10＋floor(連鎖ランク÷3), 21) × 段階倍率))。
   段階倍率は計測の土台である sim 系を実装の正とする（U-5 の裁定。SAK-82 本文系へは書き戻し注記） */
const ORDER_CHAIN_STAGE_MULT = [0.6, 0.5, 0.85, 1.25, 1.5];
function orderTargetChain() {
  const inner = Math.min(10 + Math.floor((S.rankByType.chain || 1) / 3), 21);
  return Math.max(3, Math.round(inner * ORDER_CHAIN_STAGE_MULT[orderStageIdx()]));
}
function orderTargetFor(type) {
  return type === 'dopa' ? orderTargetDopa() : type === 'chain' ? orderTargetChain() : orderTargetCount();
}
/* 注文の抽選（SAK-116 §5.5）：種別→目標の順に決める。同種3連続は候補から外す。
   連鎖注文は全体ゲート4以上でのみ抽選される（SAK-99 §1.1） */
function drawOrder() {
  let pool = ['count', 'dopa'];
  if (overallRank() >= 4) pool.push('chain');
  const hist = S.orderHist || [];
  const n = hist.length;
  if (n >= 2 && hist[n - 1] === hist[n - 2]) pool = pool.filter((t) => t !== hist[n - 1]);
  if (!pool.length) pool = ['count'];
  const type = pool[Math.floor(Math.random() * pool.length)];
  S.orderHist = hist.concat(type).slice(-8);
  return { type, target: orderTargetFor(type) };
}
function orderLabel(order) {
  if (!order) return '';
  if (order.type === 'dopa') return 'ドパ ' + fmtInt(order.target) + 'ドパ分';
  if (order.type === 'chain') return '最大 ' + fmtInt(order.target) + '連鎖';
  return 'カニ ' + fmtInt(order.target) + '匹分';
}
function orderProgressText(order, r) {
  if (!order || !r) return '';
  if (order.type === 'dopa') return 'あと' + fmtInt(Math.max(0, order.target - Math.floor(runTotalDopa()))) + 'ドパ';
  if (order.type === 'chain') return '最大 ' + fmtInt(r.maxChain) + '連鎖／目標 ' + fmtInt(order.target);
  return 'あと' + fmtInt(Math.max(0, order.target - r.poppedRun)) + '匹';
}
function orderAchieved(order, r, totalDopa) {
  if (!order || !r) return false;
  if (order.type === 'dopa') return totalDopa >= order.target;
  if (order.type === 'chain') return r.maxChain >= order.target;
  return r.poppedRun >= order.target;
}

/* 本日のおすすめ（§3.8。I-5）：ランごとに1つ、4種から抽選する。
   同じ種類は2連続まで（直近2回が同種なら、その種類を候補から外す）。
   履歴は S.recoHist（§5.1）に残す。効果の接続先：
   会心日和＝会心率×2（critChance）／金カニ日和＝金カニ出現率+2%（goldChance）／
   会議日和＝フィーバー必要連鎖15（feverChainNeed）／豊漁＝補充間隔×0.8（refillInterval） */
const DAILY_TYPES = [
  { id: 'kaishin', name: '会心日和', effect: '会心率 ×2' },
  { id: 'kani',    name: '金カニ日和', effect: '金カニ出現率 +2%' },
  { id: 'kaigi',   name: '会議日和', effect: 'フィーバー必要連鎖 20 → 15' },
  { id: 'houjou',  name: '豊漁', effect: '補充チェック間隔 ×0.8' },
];
const DAILY_BY_ID = {};
DAILY_TYPES.forEach((d) => { DAILY_BY_ID[d.id] = d; });
function drawDaily() {
  const hist = S.recoHist || [];
  let pool = DAILY_TYPES.map((d) => d.id);
  const n = hist.length;
  if (n >= 2 && hist[n - 1] === hist[n - 2]) pool = pool.filter((id) => id !== hist[n - 1]);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  S.recoHist = hist.concat(pick).slice(-8);
  return pick;
}

// ================= 設定（localStorage） =================
const settings = { volume: 0.32, muted: false, shakeWeak: false };
try {
  const raw = localStorage.getItem('kanidopa-settings');
  if (raw) Object.assign(settings, JSON.parse(raw));
} catch (e) { /* 設定が読めなくてもカニは歩く */ }
function saveSettings() {
  try { localStorage.setItem('kanidopa-settings', JSON.stringify(settings)); } catch (e) {}
}

// ================= 保存（localStorage同期書き込みを正とする） =================
/* v2のバグ：IndexedDBのプローブ成功後に実書込みが失敗し、「保存：済み」と
   「保存：失敗しました」が矛盾して表示され、再読み込みで進捗が消えた。
   v3の方針：保存は localStorage への同期書き込みを正とする（書いた瞬間に成否が分かり、
   読み戻し照合まで同期で完結する）。IndexedDBは補助ミラーで、表示の根拠にはしない。
   保存は変更のたびに即時（タップ報酬・購入・転生）＋定期＋終了時に行う。 */
const SAVE_KEY = 'kanidopa-session-save-v4'; // セーブ v4（SAK-116 §3.1）
const V3_SAVE_KEY = 'kanidopa-session-save-v3';
const V3_BACKUP_KEY = 'kanidopa-session-save-v3-backup'; // 移行時に v3 を1世代だけ残す退路
const V2_SAVE_KEY = 'kanidopa-session-save-v2';
const V2_BACKUP_KEY = 'kanidopa-session-save-v2-backup'; // 移行時に v2 を1世代だけ残す退路（§5.2）
const LEGACY_SAVE_KEYS = ['kanidopa-save-v3', 'kanidopa-save']; // 常駐版キー（移行時の読み取り専用）
let migrationKind = null; // 直近の起動で移行が起きたら 'v2'／'legacy'（移行の案内 notice 用）
let saveHealthy = null; // 直近の保存結果（true/false）。表示はこれと実書込み結果だけで決める
function setSaveState(t) {
  const el = document.getElementById('save-state');
  if (el) el.textContent = t;
}
function saveGame() {
  if (!S) return false;
  S.lastSeen = Date.now();
  let ok = false;
  try {
    const payload = JSON.stringify(S);
    localStorage.setItem(SAVE_KEY, payload);
    ok = localStorage.getItem(SAVE_KEY) === payload; // 読み戻して一致を確かめる
  } catch (e) { ok = false; }
  saveHealthy = ok;
  if (ok) {
    setSaveState('保存：済み（' + new Date().toLocaleTimeString('ja-JP') + '）');
    mirrorToIdb();
  } else {
    setSaveState('保存：できません（この環境では開いている間だけ記録されます）');
  }
  return ok;
}
// 補助ミラー：IndexedDB（失敗しても本保存と表示には影響させない）
let idbDb = null;
function mirrorToIdb() {
  try {
    if (!window.indexedDB) return;
    const open = idbDb ? Promise.resolve(idbDb) : new Promise((resolve, reject) => {
      const req = indexedDB.open('kanidopa-3d-session', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    open.then((db) => {
      idbDb = db;
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.parse(JSON.stringify(S)), 'main');
    }).catch(() => {});
  } catch (e) { /* 補助なので黙ってよい */ }
}
function readIdbSave() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('kanidopa-3d-session', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction('kv', 'readonly');
          const r = tx.objectStore('kv').get('main');
          r.onsuccess = () => resolve(r.result || null);
          r.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      };
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
/* v2 → v3 移行（SAK-82 §5.2・確定値）。純関数：同じ入力からは同じ v3 が返る。
   - 円残高 ＝ v2 の YP残高 × 100
   - ノードLv：12ノードはそのまま。新規6ノードは Lv 0・未解放で追加
   - totalHarvest ＝ v2 の累計処理数（popped）。規模段階は解放条件から逆算
   - 図鑑の初期値：ヒメガニ（通常）とアカガニ（通常）の2件だけ発見済み。
     累計・最大サイズは 0 から（過去分の種類別内訳は復元できないため捏造しない） */
function migrateV2toV3(data) {
  const st = defaultState();
  st.v = 3; // この関数は v3 形を返す（v4 化は migrateV3toV4 が担う）
  st.money = (data.yp || 0) * 100;
  if (data.board) ALL_NODE_IDS.forEach((id) => { st.board[id] = data.board[id] || 0; });
  if (data.place) st.place = Object.assign(st.place, data.place);
  st.placeUnlocked = { spring: (st.board.spring || 0) >= 1, nest: (st.board.nest || 0) >= 1 };
  st.rank = data.rank || 1;
  st.runCount = data.runCount || 0;
  st.totalDopa = data.totalDopa || 0;
  st.totalHarvest = data.popped || 0;
  st.scale = scaleStageFor(st.totalHarvest);
  st.stones = data.stones || 0;
  st.ach = data.ach || {};
  st.feverCount = data.feverCount || 0;
  st.lastBossWinAt = data.lastBossWinAt || 0;
  st.best = data.best || null;
  st.lastRun = data.lastRun || null;
  st.dex['hime:normal'].found = true;
  st.dex['aka:normal'].found = true;
  st.flags.migratedFromV2 = true;
  return st;
}
function migrateLegacySave(data) {
  // 常駐版（v1）からの移行：ノードLv = 現行 upg のLvそのまま、
  // YP = ceil(sqrt(総ドパ)) を旧式で求め、円残高はその ×100（§5.2 の換算関係）
  const st = defaultState();
  st.v = 3; // v3 形で返し、v4 化は migrateV3toV4 が担う
  if (data.upg) ['power', 'radius', 'crit', 'auto', 'fever', 'gold', 'boss'].forEach((k) => { st.board[k] = data.upg[k] || 0; });
  st.totalDopa = data.totalDopa || 0;
  st.money = Math.ceil(Math.sqrt(st.totalDopa)) * 100;
  st.totalHarvest = data.popped || 0;
  st.scale = scaleStageFor(st.totalHarvest);
  st.stones = data.stones || 0;
  st.ach = data.ach || {};
  st.feverCount = data.feverCount || 0;
  st.lastBossWinAt = data.lastBossWinAt || 0;
  st.placeUnlocked = { spring: (st.board.spring || 0) >= 1, nest: (st.board.nest || 0) >= 1 };
  st.flags.migratedFromLegacy = true;
  return st;
}
/* ================= レイヤー通貨マイルストーン（SAK-104 §2.4 確定値・総額24通貨） =================
   判定は「状態」に対して行い、獲得済みは milestones[layer] に記録して二重付与を防ぐ。
   移行時の遡及付与（U-3）は、状態から再構成できる項目（規模段階・図鑑・盤面完走・
   質的ゲートの読み替え）だけを対象とし、転生回数分は回数自体が復元不能なため付与しない */
function dexCountOf(dex) { return dex ? Object.keys(dex).filter((k) => dex[k].found).length : 0; }
function boardTotals(board) {
  let lv = 0, max = 0;
  NODES.forEach((n) => { lv += (board && board[n.id]) || 0; max += n.max; });
  return { lv, max };
}
function milestoneDefs(st) {
  const layer = st.layer || 1;
  const gateOk = !!(st.gate && st.gate[layer] && st.gate[layer].maxBigDefeated);
  const bt = boardTotals(layer >= 2 ? st.board2 : st.board);
  const pc = (st.layerInner && st.layerInner.prestigeCount) || 0;
  return [
    { key: 'scale2', amount: 1, met: (st.scale || 1) >= 2 },
    { key: 'scale3', amount: 1, met: (st.scale || 1) >= 3 },
    { key: 'scale4', amount: 2, met: (st.scale || 1) >= 4 },
    { key: 'scale5', amount: 2, met: (st.scale || 1) >= 5 },
    { key: 'prestige1', amount: 2, met: pc >= 1 },
    { key: 'prestige3', amount: 2, met: pc >= 3 },
    { key: 'prestige5', amount: 3, met: pc >= 5 },
    { key: 'dex10', amount: 1, met: dexCountOf(st.dex) >= 10 },
    { key: 'dex15', amount: 2, met: dexCountOf(st.dex) >= 15 },
    { key: 'dex20', amount: 2, met: dexCountOf(st.dex) >= 20 },
    { key: 'maxBig', amount: 3, met: gateOk },
    { key: 'boardFull', amount: 3, met: bt.max > 0 && bt.lv >= bt.max },
  ];
}
function applyMilestones(st) {
  const layer = st.layer || 1;
  if (!st.milestones) st.milestones = {};
  if (!st.milestones[layer]) st.milestones[layer] = {};
  if (!st.layerCurrency) st.layerCurrency = { balance: 0, totalEarned: 0 };
  let gained = 0;
  milestoneDefs(st).forEach((d) => {
    if (d.met && !st.milestones[layer][d.key]) {
      st.milestones[layer][d.key] = true;
      st.layerCurrency.balance += d.amount;
      st.layerCurrency.totalEarned += d.amount;
      gained += d.amount;
    }
  });
  return gained;
}
/* v3 → v4 移行（SAK-116 §3.2）。純関数：同じ v3 からは同じ v4 が返る。
   - レイヤー内累計ドパ／収穫数 ＝ 全体累計（レイヤー1では一致する）
   - レイヤー内累計出荷額（layerInner.money）は v3 に保存が無く復元不能。
     U-1 は候補A（0から開始）を採用した：金額の事実を捏造せず、主条件だけ再走になる
   - 種別ランクは U-2 候補A（3種とも旧ランクをコピー。全体ゲートは不変）
   - 質的ゲートは図鑑のボスエントリーから読み替える（2026-12-19 本人決定）
   - マイルストーン遡及は U-3 の方針（状態系のみ・転生回数分は付与しない） */
function migrateV3toV4(data) {
  const st = defaultState();
  ['money', 'rank', 'runCount', 'dopa', 'totalDopa', 'totalHarvest', 'scale', 'stones',
   'feverCount', 'lastBossWinAt', 'best', 'lastRun', 'orderHist', 'recoHist', 'dexUnseen',
   'newSpeciesReserve'].forEach((k) => { if (data[k] !== undefined) st[k] = data[k]; });
  st.board = Object.assign(defaultBoard(), data.board || {});
  st.place = Object.assign({ spring: 'center', nest: 'center' }, data.place || {});
  st.placeUnlocked = Object.assign({ spring: false, nest: false }, data.placeUnlocked || {});
  st.ach = data.ach || {};
  st.flags = Object.assign({}, data.flags || {}, { migratedFromV3: true });
  const dex = defaultDex();
  if (data.dex) Object.keys(dex).forEach((k) => { if (data.dex[k]) dex[k] = Object.assign(dex[k], data.dex[k]); });
  st.dex = dex;
  st.layer = 1;
  st.layerInner = { dopa: st.totalDopa || 0, harvest: st.totalHarvest || 0, money: 0, prestigeCount: 0 };
  st.rankByType = { count: st.rank || 1, dopa: st.rank || 1, chain: st.rank || 1 };
  st.bestByLayer = st.best ? { '1': st.best } : {};
  st.gate = { '1': { maxBigDefeated: !!(st.dex.boss && st.dex.boss.found) } };
  applyMilestones(st); // 状態系マイルストーンの遡及付与（U-3）
  return st;
}

function adoptState(data) {
  S = Object.assign(defaultState(), data);
  S.board = Object.assign(defaultBoard(), data.board || {});
  S.place = Object.assign({ spring: 'center', nest: 'center' }, data.place || {});
  S.placeUnlocked = Object.assign({ spring: false, nest: false }, data.placeUnlocked || {});
  const dex = defaultDex();
  if (data.dex) Object.keys(dex).forEach((k) => { if (data.dex[k]) dex[k] = Object.assign(dex[k], data.dex[k]); });
  S.dex = dex;
  // セーブ v4 の新規項目（不足キーは初期値で補う。SAK-116 T-01）
  S.layerInner = Object.assign({ dopa: 0, harvest: 0, money: 0, prestigeCount: 0 }, data.layerInner || {});
  S.layerCurrency = Object.assign({ balance: 0, totalEarned: 0 }, data.layerCurrency || {});
  S.qualitative = Object.assign({ chainSpread: false, settleCarry: false }, data.qualitative || {});
  S.rankByType = Object.assign({ count: 1, dopa: 1, chain: 1 }, data.rankByType || {});
  S.bestByLayer = data.bestByLayer || {};
  S.gate = data.gate || {};
  S.milestones = data.milestones || {};
  S.bigCarry = Array.isArray(data.bigCarry) ? data.bigCarry : [];
  S.archive = data.archive || {};
  S.ranking = Object.assign({ optedIn: false, displayName: '', playerId: '', queue: [] }, data.ranking || {});
  if (data.board2) { const b2 = {}; ALL_NODE_IDS.forEach((id) => { b2[id] = data.board2[id] || 0; }); S.board2 = b2; }
  syncRank();
  if (typeof S.totalHarvest !== 'number') S.totalHarvest = data.popped || 0; // 旧形データの保険
  if (typeof S.scale !== 'number') S.scale = scaleStageFor(S.totalHarvest);
}
/* 読み込みの優先順（§5.2）：v3 → v2 からの移行 → v1（常駐版）からの移行 → IndexedDB ミラー。
   v3 が存在する限り移行は走らないため、移行は冪等（二重変換しない） */
async function loadGame() {
  let data = null;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) data = JSON.parse(raw);
  } catch (e) { data = null; }
  if (data && data.v === 4) { adoptState(data); return true; }
  // v3 からの移行：v3 の内容は上書きせず、バックアップキーへ1世代残してから v4 を書く
  let v3raw = null, v3data = null;
  try {
    v3raw = localStorage.getItem(V3_SAVE_KEY);
    if (v3raw) { const parsed = JSON.parse(v3raw); if (parsed && parsed.v === 3) v3data = parsed; }
  } catch (e) { v3data = null; }
  if (v3data) {
    try {
      if (!localStorage.getItem(V3_BACKUP_KEY)) localStorage.setItem(V3_BACKUP_KEY, v3raw);
    } catch (e) { /* バックアップが書けなくても移行自体は続ける */ }
    S = migrateV3toV4(v3data);
    migrationKind = 'v3';
    saveGame(); // v4 キーへ書く（v3 キーはそのまま残す）
    return true;
  }
  // v2 からの移行：v2 → v3 → v4 と連鎖させる
  let v2raw = null, v2data = null;
  try {
    v2raw = localStorage.getItem(V2_SAVE_KEY);
    if (v2raw) { const parsed = JSON.parse(v2raw); if (parsed && parsed.v === 2) v2data = parsed; }
  } catch (e) { v2data = null; }
  if (v2data) {
    try {
      if (!localStorage.getItem(V2_BACKUP_KEY)) localStorage.setItem(V2_BACKUP_KEY, v2raw);
    } catch (e) { /* バックアップが書けなくても移行自体は続ける */ }
    S = migrateV3toV4(migrateV2toV3(v2data));
    migrationKind = 'v2';
    saveGame();
    return true;
  }
  /* 常駐版セーブからの移行（セッション側の初回起動時のみ）。
     常駐版のキーは読み取りだけにし、書き換えない */
  data = null;
  for (const key of LEGACY_SAVE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) { const parsed = JSON.parse(raw); if (parsed && parsed.v === 1) { data = parsed; break; } }
    } catch (e) { /* 次のキーを試す */ }
  }
  if (data) {
    S = migrateV3toV4(migrateLegacySave(data));
    migrationKind = 'legacy';
    saveGame(); // 移行結果はセッション側キーへだけ書く
    return true;
  }
  data = await readIdbSave(); // 最後に補助ミラー（セッション専用DB）
  if (data && data.v === 4) { adoptState(data); return true; }
  if (data && data.v === 3) { S = migrateV3toV4(data); migrationKind = 'v3'; saveGame(); return true; }
  if (data && data.v === 2) { S = migrateV3toV4(migrateV2toV3(data)); migrationKind = 'v2'; saveGame(); return true; }
  S = defaultState();
  return false;
}
function wipeGame() {
  /* 全消去の範囲（§5.2）：v3・v2・バックアップ・IndexedDB ミラーの全て。
     v2 だけ残すと次回起動で移行が再実行され、消した記録が復活するため */
  try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
  try { localStorage.removeItem(V3_SAVE_KEY); } catch (e) {}
  try { localStorage.removeItem(V3_BACKUP_KEY); } catch (e) {}
  try { localStorage.removeItem(V2_SAVE_KEY); } catch (e) {}
  try { localStorage.removeItem(V2_BACKUP_KEY); } catch (e) {}
  try {
    if (window.indexedDB) {
      const req = indexedDB.open('kanidopa-3d-session', 1);
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').delete('main');
        } catch (e) {}
      };
    }
  } catch (e) {}
  setSaveState('保存：未保存');
}

// ================= 音（Web Audio 生成） =================
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
// v3.2 §0：効果音は同時発音4つまで（上限を超えた音は出さない）
let activeTones = 0;
let jingleUntilMs = 0; // ジングル再生中0.5秒はpop音を止める
function tone(freq, dur, type, gainScale, when) {
  if (settings.muted || settings.volume <= 0) return;
  if (activeTones >= 4) return;
  const ctx = ensureAudio(); if (!ctx) return;
  activeTones++;
  // 下の oscillator 生成が例外でも数え直せるよう、終了時の減算は start 後に付ける
  const t = ctx.currentTime + (when || 0);
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
  const vol = settings.volume * 0.5 * (gainScale || 1);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(ctx.destination);
  o.onended = () => { activeTones = Math.max(0, activeTones - 1); };
  o.start(t); o.stop(t + dur + 0.02);
}
let popParity = false;
function sfxPop(depth) {
  if (performance.now() < jingleUntilMs) return; // ジングル中0.5秒は止める（§0）
  if (depth >= 6) { popParity = !popParity; if (popParity) return; } // 深い連鎖は1回おきに間引く（§0）
  const f = 280 * Math.pow(2, Math.min(depth, 24) / 12);
  tone(f, 0.09, 'square', 0.7);
  tone(f * 1.5, 0.06, 'triangle', 0.5, 0.015);
}
/* POP（湧き）の軽いポップ音（SAK-77・§3.1）：出現の瞬間に短く1つだけ。
   タップ音（sfxPop、gain 0.7 の square）より控えめに、sine で柔らかく出す。
   同時発音上限（tone 側の4つ）とジングル中の抑制は既存の枠組みに従う */
function sfxSpawnPop() {
  if (performance.now() < jingleUntilMs) return;
  tone(500 + Math.random() * 120, 0.07, 'sine', 0.3);
}
function sfxCrit() { tone(880, 0.12, 'square', 0.9); tone(1320, 0.14, 'square', 0.8, 0.05); }
function sfxGold() { [660, 880, 1100, 1460].forEach((f, i) => tone(f, 0.12, 'triangle', 0.8, i * 0.06)); }
function sfxFever() { jingleUntilMs = performance.now() + 500; [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.16, 'square', 0.8, i * 0.07)); }
function sfxBoss() { tone(110, 0.4, 'sawtooth', 1); tone(98, 0.5, 'sawtooth', 1, 0.15); }
function sfxBuy() { tone(520, 0.07, 'triangle', 0.7); tone(780, 0.09, 'triangle', 0.7, 0.05); }

// ================= Canvasテクスチャ =================
function canvasTex(w, h, draw, srgb) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  if (srgb !== false && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function signTexture(text, bg, fg) {
  return canvasTex(512, 160, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#1d3557'; g.lineWidth = 10; g.strokeRect(5, 5, 502, 150);
    g.fillStyle = fg; g.font = '900 58px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 256, 84);
  });
}
function woodTexture() {
  const rand = mulberry32(777);
  return canvasTex(256, 256, (g) => {
    g.fillStyle = '#9a6f42'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 52) {
      g.fillStyle = 'rgba(70,45,20,0.55)'; g.fillRect(0, y, 256, 3);
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = 'rgba(120,85,45,' + (0.15 + rand() * 0.25) + ')';
        g.lineWidth = 1 + rand() * 1.6;
        g.beginPath();
        const gy = y + 6 + rand() * 42;
        g.moveTo(0, gy); g.bezierCurveTo(80, gy + rand() * 6 - 3, 170, gy + rand() * 6 - 3, 256, gy);
        g.stroke();
      }
    }
  });
}
function sandTexture() {
  const rand = mulberry32(4242);
  const tex = canvasTex(512, 512, (g) => {
    g.fillStyle = '#eeb774'; g.fillRect(0, 0, 512, 512); // 砂色はパーツ側パレット（P01）に合わせる（SAK-72）
    /* 2026-12-23 デザイン適用（SAK-110 Q5：面のスペックル／大きなムラ）：粒だけでは
       「均一な面」に見えるため、低コントラストの大きな濃淡のムラを先に敷く。
       コントラストを上げないのが要点（模様ではなく質感として置く） */
    for (let i = 0; i < 16; i++) {
      const x = rand() * 512, y = rand() * 512, r = 40 + rand() * 90;
      const gr = g.createRadialGradient(x, y, 2, x, y, r);
      const dark = rand() < 0.5;
      gr.addColorStop(0, dark ? 'rgba(168,124,66,0.10)' : 'rgba(255,240,205,0.10)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(160,128,78,0.4)' : 'rgba(255,244,214,0.5)';
      g.fillRect(rand() * 512, rand() * 512, 1.6, 1.6);
    }
    // 陽に光る砂粒（ごく少量・小さい点だけ。面のきらめき）
    for (let i = 0; i < 260; i++) {
      g.fillStyle = 'rgba(255,255,240,' + (0.35 + rand() * 0.4) + ')';
      g.fillRect(rand() * 512, rand() * 512, 1.1, 1.1);
    }
    // 小石
    for (let i = 0; i < 26; i++) {
      const x = rand() * 512, y = rand() * 512, r = 3 + rand() * 6;
      g.fillStyle = ['#9a917e', '#8a8172', '#aaa08c'][Math.floor(rand() * 3)];
      g.beginPath(); g.ellipse(x, y, r, r * 0.7, rand() * 3, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.4, r * 0.25, 0, 0, Math.PI * 2); g.fill();
    }
    // 貝殻（扇形＋放射線）
    for (let i = 0; i < 15; i++) {
      const x = rand() * 512, y = rand() * 512, r = 6 + rand() * 8, rot = rand() * 3.2;
      g.save(); g.translate(x, y); g.rotate(rot);
      g.fillStyle = ['#eec9b8', '#e4b7c8', '#f2e3ce'][Math.floor(rand() * 3)];
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, r, Math.PI * 1.08, Math.PI * 1.92); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(150,100,90,0.6)'; g.lineWidth = 1;
      for (let k = 0; k < 5; k++) {
        const a = Math.PI * (1.15 + k * 0.17);
        g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); g.stroke();
      }
      g.restore();
    }
    // カニの足跡（2列の小点）
    for (let t = 0; t < 5; t++) {
      let x = rand() * 460, y = rand() * 512;
      g.fillStyle = 'rgba(150,118,70,0.55)';
      for (let s = 0; s < 9; s++) {
        g.beginPath(); g.arc(x + (s % 2 ? 5 : -5), y, 1.8, 0, Math.PI * 2); g.fill();
        x += 7; y += (rand() - 0.5) * 8;
      }
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(3, 3);
  return tex;
}
function seaTexture() {
  const rand = mulberry32(99);
  const tex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#1e87a0'; g.fillRect(0, 0, 256, 256); // 海色はパーツ側パレット（P01）に合わせる（SAK-72）
    for (let i = 0; i < 60; i++) {
      g.strokeStyle = 'rgba(220,240,250,' + (0.05 + rand() * 0.13) + ')';
      g.lineWidth = 1 + rand() * 2;
      const y = rand() * 256;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x * 0.05 + i) * 3);
      g.stroke();
    }
    for (let i = 0; i < 1500; i++) {
      g.fillStyle = 'rgba(255,255,255,0.10)';
      g.fillRect(rand() * 256, rand() * 256, 1.5, 1.5);
    }
    /* 2026-12-23 デザイン適用（SAK-111 要素4）：水面のきらめき。短い明るい線を
       散らして、法線マップの凹凸と合わせて「光る面」にする（点描ではなく線で置く） */
    for (let i = 0; i < 130; i++) {
      g.strokeStyle = 'rgba(235,250,255,' + (0.18 + rand() * 0.3) + ')';
      g.lineWidth = 1 + rand() * 1.2;
      const x = rand() * 256, y = rand() * 256, len = 4 + rand() * 12;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rand() - 0.5) * 2); g.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 1);
  return tex;
}
// 海の法線マップ（見た目改訂 §3）：手続き生成の値ノイズ高さ場から作る 256×256。
// カラーマップと逆向きに相対スクロールさせて「波が動いている」読みを作る
function seaNormalTexture() {
  const S = 256, G = 32;
  const rand = mulberry32(2024);
  const grid = [];
  for (let i = 0; i < G * G; i++) grid.push(rand());
  const height = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const fx = (x / S) * G, fy = (y / S) * G;
      const x0 = Math.floor(fx) % G, y0 = Math.floor(fy) % G;
      const x1 = (x0 + 1) % G, y1 = (y0 + 1) % G;
      const tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (grid[y0 * G + x0] * (1 - sx) + grid[y0 * G + x1] * sx) * (1 - sy)
        + (grid[y1 * G + x0] * (1 - sx) + grid[y1 * G + x1] * sx) * sy;
      height[y * S + x] = v + 0.25 * Math.sin(x * 0.11) + 0.18 * Math.sin(y * 0.07 + x * 0.03);
    }
  }
  const tex = canvasTex(S, S, (g) => {
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const xm = (x - 1 + S) % S, xp = (x + 1) % S, ym = (y - 1 + S) % S, yp = (y + 1) % S;
        const dx = (height[y * S + xp] - height[y * S + xm]) * 2.2;
        const dy = (height[yp * S + x] - height[ym * S + x]) * 2.2;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const i = (y * S + x) * 4;
        img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
        img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
        img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, false);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 1);
  return tex;
}
function foamTexture() {
  const rand = mulberry32(55);
  return canvasTex(512, 64, (g) => {
    g.clearRect(0, 0, 512, 64);
    for (let i = 0; i < 240; i++) {
      const x = rand() * 512, y = 10 + rand() * 44, r = 2 + rand() * 7;
      g.fillStyle = 'rgba(255,255,255,' + (0.25 + rand() * 0.55) + ')';
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  }, false);
}
function awningTexture() {
  return canvasTex(256, 128, (g) => {
    for (let x = 0; x < 256; x += 32) {
      g.fillStyle = (x / 32) % 2 ? '#fff3d6' : '#e6392b';
      g.fillRect(x, 0, 32, 128);
    }
    g.fillStyle = 'rgba(90,40,20,0.18)';
    for (let i = 0; i < 300; i++) g.fillRect(Math.random() * 256, Math.random() * 128, 2, 2);
  });
}
// 屋台のメニュー板（見た目改訂 §4）：カウンター前面に品目3行を書く
function menuTexture(lines) {
  return canvasTex(512, 160, (g) => {
    g.fillStyle = '#f3e3bc'; g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#1d3557'; g.lineWidth = 8; g.strokeRect(4, 4, 504, 152);
    g.fillStyle = '#1d3557'; g.font = '700 40px sans-serif';
    g.textAlign = 'left'; g.textBaseline = 'middle';
    lines.forEach((ln, i) => g.fillText(ln, 30, 34 + i * 48));
  });
}
function norenTexture(text) {
  return canvasTex(128, 160, (g) => {
    g.fillStyle = '#1d3557'; g.fillRect(0, 0, 128, 160);
    g.fillStyle = '#fff3d6'; g.font = '900 64px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 64, 84);
  });
}
function stoneTexture() {
  const rand = mulberry32(31);
  return canvasTex(128, 128, (g) => {
    g.fillStyle = '#98917f'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(80,76,66,0.4)' : 'rgba(210,204,188,0.35)';
      g.fillRect(rand() * 128, rand() * 128, 1.6, 1.6);
    }
    for (let i = 0; i < 12; i++) {
      g.fillStyle = 'rgba(90,86,74,0.35)';
      g.beginPath(); g.ellipse(rand() * 128, rand() * 128, 6 + rand() * 14, 4 + rand() * 8, rand() * 3, 0, Math.PI * 2); g.fill();
    }
  });
}
function skyTexture() {
  return canvasTex(16, 512, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, '#1d4e89');
    gr.addColorStop(0.45, '#4b90b8');
    gr.addColorStop(0.78, '#bcd9d2');
    gr.addColorStop(1, '#f7e3ba');
    g.fillStyle = gr; g.fillRect(0, 0, 16, 512);
  });
}
// 雲スプライト（見た目改訂 §3）：放射グラデーションの柔らかい塊。平面2枚重ねで厚みを出す
function cloudTexture() {
  return canvasTex(256, 128, (g) => {
    /* SAK-50-2：単一グラデーションの引き伸ばしをやめ、複数の円を重ねた
       不規則な輪郭にする。各円はキャンバス端まで届かない（端では必ず alpha 0）。
       旧実装は正方形テクスチャを 1:0.42 の平面に貼り、縦フェードが圧縮されて
       輪郭が角のあるパネルに見えていた。 */
    const blobs = [
      [128, 68, 52], [84, 76, 42], [172, 76, 44], [108, 56, 36],
      [150, 58, 34], [64, 82, 26], [196, 84, 26],
    ];
    blobs.forEach((b) => {
      const gr = g.createRadialGradient(b[0], b[1], 2, b[0], b[1], b[2]);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)');
      gr.addColorStop(0.6, 'rgba(255,255,255,0.28)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(b[0] - b[2], b[1] - b[2], b[2] * 2, b[2] * 2);
    });
  }, false);
}
function blobShadowTexture() {
  return canvasTex(128, 128, (g) => {
    /* 2026-12-23 デザイン適用：影の縁をさらに柔らかくする（SAK-111 要素16「足元のやわらかい影」）。
       中心の濃さは少し落とし、外周への抜けをなだらかにした */
    const gr = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    gr.addColorStop(0, 'rgba(40,26,16,0.44)');
    gr.addColorStop(0.55, 'rgba(40,26,16,0.22)');
    gr.addColorStop(1, 'rgba(40,26,16,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }, false);
}
/* 甲羅のツヤ用の環境マップ（2026-12-23 デザイン適用。SAK-111 要素13 の代替経路）：
   左上に陽の塊を持つ空のイコイレクタングラー画像を手続き生成し、PMREM 化して
   カニのマテリアルにだけ載せる。甲羅の「描き込まれたツヤ線」は載せられないため、
   roughness 低下＋環境反射で「光が当たって見える甲羅」に寄せる */
let crabEnvTex = null;
function envEquirectTexture() {
  const tex = canvasTex(512, 256, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#7fb2dd');
    gr.addColorStop(0.42, '#cfe9f4');
    gr.addColorStop(0.58, '#f7e3ba');
    gr.addColorStop(0.75, '#d9b078');
    gr.addColorStop(1, '#b98d55');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
    // 陽の塊（画面左上＝光源方向に合わせる。イコイレクトでは x 25% 付近・上寄り）
    const sun = g.createRadialGradient(128, 62, 4, 128, 62, 90);
    sun.addColorStop(0, 'rgba(255,252,235,0.95)');
    sun.addColorStop(0.35, 'rgba(255,244,200,0.55)');
    sun.addColorStop(1, 'rgba(255,244,200,0)');
    g.fillStyle = sun; g.fillRect(0, 0, 512, 256);
    // 地平の明るい帯（水面・砂の反射の代わり）
    const hor = g.createLinearGradient(0, 128, 0, 168);
    hor.addColorStop(0, 'rgba(255,255,255,0)');
    hor.addColorStop(0.5, 'rgba(255,250,225,0.35)');
    hor.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hor; g.fillRect(0, 128, 512, 40);
  });
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}
/* 光だまり（SAK-110 Q7・SAK-111 予行「工夫が要る」）：主役級（大・特大・ボス）の足元にだけ
   砂が一段明るくなる放射グラデーションを置く。白浮きを避けるため色は砂寄りの暖色で
   不透明度を絞り、通常個体には置かない */
function lightPoolTexture() {
  return canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(255,238,190,0.85)');
    gr.addColorStop(0.6, 'rgba(255,238,190,0.38)');
    gr.addColorStop(1, 'rgba(255,238,190,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }, false);
}

// ================= カニの造形（本物の3Dモデル） =================
/* カニはコード組み立てを廃止し、実在のglTFモデル（assets/crab.glb）を使う。
   出典・ライセンス・検証結果は assets/SOURCE.md（vinish.dev「Crab」、CC BY 4.0）。
   モデルは Idle／Walk／Snap のアニメーションを持ち、脚とハサミが実際に動く。
   旧モデルの補正コード（ロッキング／bob／呼吸／首振り）は本物のアニメーションと
   二重に動いて嘘になるため全廃した（DESIGN_SPEC 見た目改訂 §2）。
   読み込みに失敗した場合はプリミティブ組み立てへは戻らず、再試行し、駄目ならその旨を知らせる。 */
const CRAB_BASE_WIDTH = 1.955;  // 通常カニ（アカ）の目標の幅（ワールド単位）。2026-12-19 本人の実機指示「カニの見た目が小さいのを何とかしたい」を受け、SAK-88 §4.2 の画面幅12%（1.38）を 17%（カメラの見える幅 11.5 × 0.17）へ引き上げ。最小種ヒメ（種倍率0.85）でも 14.45% となり旧基準種（12%）より大きい。種倍率・大きさ段階の倍率関係は不変
// 寸法は直書きせず、ロード時に Box3 で実測してここへ入れる（見た目改訂 §7-1）
let CRAB_NATIVE_WIDTH = 0.5529; // 初期値は取得時の実測（SOURCE.md）。ロード時に再実測して上書きする
let CRAB_DIMS = { w: 0.5529, h: 0.1484, d: 0.4723, foot: 0 }; // foot = -min.y（足元の持ち上げ量）
const CRAB_YAW = 0; // モデルは顔が +Z、歩行軸が X（GLB実測のバウンディングと配布元の仕様で確定。SOURCE.md に記録）
let crabProto = null;
let crabAnims = [];
let crabLoadFailed = false;
function loadCrabModel() {
  const loader = new GLTFLoader();
  return new Promise((resolve) => {
    let attempts = 0;
    const tryLoad = () => {
      attempts++;
      loader.load('assets/crab.glb', (gltf) => {
        crabProto = gltf.scene;
        crabAnims = gltf.animations || [];
        // 実測：バウンディングボックスから幅・高さ・奥行と足元オフセットを求める
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const size = box.getSize(new THREE.Vector3());
        CRAB_DIMS = { w: size.x, h: size.y, d: size.z, foot: -box.min.y };
        CRAB_NATIVE_WIDTH = size.x;
        resolve(true);
      }, undefined, () => {
        if (attempts < 3) setTimeout(tryLoad, 1200);
        else { crabLoadFailed = true; resolve(false); }
      });
    };
    tryLoad();
  });
}
function findClip(name) {
  return crabAnims.find((a) => (a.name || '').toLowerCase() === name) || null;
}
// アニメーション切替：crossFade 0.15秒、同一クリップへの再入はしない（見た目改訂 §2）
function animSet(group, name, opts) {
  const A = group.userData.anim;
  if (!A) return;
  const act = A.actions[name];
  if (!act) return;
  const o = opts || {};
  if (A.current === name && !o.once) { act.timeScale = o.timeScale || 1; return; }
  const prev = A.actions[A.current];
  act.reset();
  act.enabled = true;
  act.setLoop(o.once ? THREE.LoopOnce : THREE.LoopRepeat, o.once ? 1 : Infinity);
  act.clampWhenFinished = !!o.once;
  act.timeScale = o.timeScale || 1;
  act.fadeIn(0.15);
  act.play();
  if (prev && prev !== act) prev.fadeOut(0.15);
  A.current = name;
}
let crabSeedCounter = Math.floor(Math.random() * 100000);
function makeCrab(kind, opts) {
  if (!crabProto) return null;
  const o2 = opts || {};
  const seed = ++crabSeedCounter * 7919 + (kind === 'boss' ? 131 : kind === 'gold' ? 57 : kind === 'auto' ? 31 : 0);
  const rand = mulberry32(seed);
  const isGold = kind === 'gold';
  const isBoss = kind === 'boss';
  const isAuto = kind === 'auto';
  /* 種類と大きさ段階（SAK-82 §3.1・I-3）：色乗算は種類の色、スケールは
     種類の大きさ目安 × 段階倍率 × 個体差で決まる。金カニとボスは専用指定が優先。
     自動係は固定色で「働き手」と分かるようにする */
  const speciesDef = o2.species || null;
  const tierDef = o2.tier || TIER_BY_ID.normal;
  const group = new THREE.Group();
  const model = crabProto.clone(true);
  model.rotation.y = CRAB_YAW;
  // 足元が y=0 に来るよう持ち上げる（実測オフセット。新モデルは原点が足元なので実質0）
  model.position.y = CRAB_DIMS.foot;
  /* 個体差の色（見た目改訂 §1）：色乗算は Crab_Red にだけ掛ける。Crab_Cream／Crab_Dark／Eye は
     全個体で固定する。v3.1の emissive 混ぜは新モデルでは色を光らせて質感を安くするので廃止。 */
  const redTint = new THREE.Color(
    isGold ? GOLD_DEF.tint : isBoss ? BOSS_DEF.tint : isAuto ? 0xf2a65a : (speciesDef ? speciesDef.tint : 0xffffff)
  );
  const redMats = []; // 甲羅のくすみ（§3.3：残HPの段階表示）で色を差し替えるために保持する
  const allMats = []; // ヒット時の白フラッシュ（SAK-88 §5.1）で emissive を触るために全マテリアルを保持する
  model.traverse((o) => {
    if (o.isMesh) {
      o.material = o.material.clone();
      allMats.push(o.material);
      if (o.material.name === 'Crab_Red') {
        o.material.color.copy(redTint);
        redMats.push(o.material);
        if (isGold) { o.material.metalness = 0.6; o.material.roughness = 0.35; }
        /* 2026-12-23 デザイン適用（SAK-111 要素13・14）：甲羅のツヤは描き込みでは
           載せられないため、roughness を下げて太陽と環境マップのスペキュラで出す。
           2階調の読みはライティング＋くすみ機構（updateDull）が担う（従来どおり） */
        else {
          o.material.roughness = 0.38;
          o.material.metalness = 0.05;
          if (crabEnvTex) { o.material.envMap = crabEnvTex; o.material.envMapIntensity = 0.6; }
        }
      } else if (isGold && o.material.name === 'Crab_Cream') {
        o.material.color.copy(new THREE.Color(0xffc23d));
      } else if (o.material.name === 'Crab_Cream' || o.material.name === 'Crab_Dark') {
        // 腹・暗部も同じ光で受ける（ツヤの付け分け：甲羅より弱く）
        o.material.roughness = o.material.name === 'Crab_Cream' ? 0.5 : 0.6;
        if (crabEnvTex) { o.material.envMap = crabEnvTex; o.material.envMapIntensity = 0.35; }
      }
      o.castShadow = true;
      o.userData.crabRoot = group;
    }
  });
  group.userData.redMats = redMats;
  group.userData.allMats = allMats;
  group.userData.baseTint = redTint;
  group.userData.speciesId = speciesDef ? speciesDef.id : kind;
  group.userData.tierId = tierDef.id;
  group.add(model);
  group.userData.model = model;

  // アニメーション：個体ごとに Mixer を1つ持ち、クリップは名前で引く（§2・§7-4）
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  ['idle', 'walk', 'snap'].forEach((n) => {
    const clip = findClip(n);
    if (clip) actions[n] = mixer.clipAction(clip);
  });
  group.userData.anim = { mixer, actions, current: '' };
  // 開始位相の個体差：Walk は 0〜0.7秒、Idle は 0〜3.0秒の範囲でずらす（§1）
  if (actions.walk) actions.walk.time = rand() * 0.7;
  if (actions.idle) actions.idle.time = rand() * 3.0;
  animSet(group, 'idle');

  // 自動係の目印：藍のはちまき（錨色 #1D3557）。色だけでは通常カニと見分けが付かないための実物標識
  if (isAuto) {
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(CRAB_DIMS.w * 1.04, CRAB_DIMS.h * 0.2, CRAB_DIMS.d * 1.04),
      new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.85 })
    );
    band.position.y = CRAB_DIMS.foot + CRAB_DIMS.h * 0.66;
    band.userData.noHit = true;
    group.add(band);
    group.userData.workerBand = band;
  }

  // 接触影（blob）：実測寸法比で作る（幅＝実測幅×1.22／奥行＝実測奥行×1.3、§7-2）。接地感用で判定からは除外
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(CRAB_DIMS.w * 1.22, CRAB_DIMS.d * 1.3),
    new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false })
  );
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02;
  blob.userData.noHit = true; blob.renderOrder = 1;
  group.add(blob);
  group.userData.blob = blob;

  /* 光だまり（2026-12-23 デザイン適用。SAK-110 Q7）：大・特大・ボスの足元にだけ、
     砂が一段明るくなる放射グラデーションを敷く。通常個体には置かない（節目の格）。
     blob 影（暗）より下の層に置き、影と光が重なって接地感を作る */
  if (isBoss || (tierDef && tierDef.id !== 'normal')) {
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(CRAB_DIMS.w * 1.7, CRAB_DIMS.d * 1.9),
      new THREE.MeshBasicMaterial({ map: lightPoolTexture(), transparent: true, opacity: 0.5, depthWrite: false })
    );
    pool.rotation.x = -Math.PI / 2; pool.position.y = 0.012;
    pool.userData.noHit = true; pool.renderOrder = 1;
    group.add(pool);
    group.userData.lightPool = pool;
  }

  // タップ判定ボックス（§7-3）：レイキャストの対象はこの不可視ボックス1つだけにする。
  // アニメーションで動く21メッシュを直接狙わないので、判定がブレずコストも一定になる。
  // 大きさは見た目の実寸×1.3（SAK-88 §5.1：判定・見た目・フィードバックの3つの大きさを揃える）
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(CRAB_DIMS.w * 1.3, CRAB_DIMS.h * 1.1, CRAB_DIMS.d * 1.3),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false })
  );
  hitbox.position.y = CRAB_DIMS.foot + CRAB_DIMS.h * 0.55;
  group.add(hitbox);
  group.userData.hitbox = hitbox;

  if (isBoss) {
    // ボス看板は実測寸法比で作り直す（幅＝実測幅×0.9、§7-2）。
    // 中心高さは仕様の実測高さ×1.25を基本に、看板の下端が甲羅へめり込まない位置まで上げる
    // （新モデルは旧モデルより扁平で、そのままでは看板が甲羅に重なるため。実測に基づく調整）
    const signW = CRAB_DIMS.w * 0.9;
    const signH = signW * (160 / 512); // 看板テクスチャ（512×160）の比率
    const signCenterY = Math.max(
      CRAB_DIMS.foot + CRAB_DIMS.h * 1.25,
      CRAB_DIMS.foot + CRAB_DIMS.h + signH / 2 + 0.02
    );
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(signW, signH),
      new THREE.MeshBasicMaterial({ map: signTexture('常務取締役カニ', '#fff3d6', '#1d3557'), side: THREE.DoubleSide })
    );
    sign.position.set(0, signCenterY, 0); sign.userData.crabRoot = group; sign.userData.noShadow = true;
    group.add(sign);
    group.userData.bossSign = sign;
    const poleH = Math.max(0.02, signCenterY - signH / 2 - CRAB_DIMS.foot);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, poleH, 6),
      new THREE.MeshStandardMaterial({ color: 0x8a6b42, roughness: 0.9 }));
    pole.position.set(0, CRAB_DIMS.foot + poleH / 2, -0.03); pole.userData.crabRoot = group;
    group.add(pole);
  }
  // 個体差：スケール0.9〜1.1（歩調位相の差と合わせてクローン感を消す）。
  // 下限は SAK-88 §4.2（最小個体＝ヒメ×0.9でも画面幅の9.2%を割らない）。
  // 種類の大きさ目安と大きさ段階の倍率を掛ける（§3.1）。ボスは通常の2.0倍（SAK-88 §4.2：特大×1.8より大きいことが前提）
  const variation = 0.9 + rand() * 0.2;
  const speciesSize = speciesDef ? speciesDef.size : 1;
  const baseScale = (CRAB_BASE_WIDTH / CRAB_NATIVE_WIDTH) * speciesSize * tierDef.scale * variation * (isBoss ? 2.0 : 1);
  group.scale.setScalar(baseScale);
  group.userData.baseScale = baseScale;
  group.userData.variation = variation;
  return group;
}
/* 検品用カウンタ（SAK-50再検品）：?debug=1 の時だけループ内で画面に表示する。
   静止画の目視では判定が割れる項目（Snap発火・向き）を数で裏付けるための計測。 */
const kdStats = { snaps: 0, pops: 0, groups: 0, refills: 0 };
const KD_DEBUG = new URLSearchParams(location.search).has('debug');
let kdDebugEl = null, kdDebugT = 0;
/* Snap を1回だけ鳴らす（§2）。再生中は状態クリップへ戻さない。
   SAK-50-3：旧実装は animSet の crossFade 経由＋停止入り25%だけで、実機では
   再生が観察できなかった。再生はフェードに頼らず Snap アクションを直接開始し、
   発火はメインループの idleSnapT タイマーで頻度を保証する（経路がコードで追える形）。 */
function crabPlaySnap(crab) {
  if (crab.snapping) return;
  const A = crab.group.userData.anim;
  if (!A || !A.actions.snap) return;
  crab.snapping = true;
  kdStats.snaps++; // 検品用カウンタ（?debug=1 で画面表示）
  const act = A.actions.snap;
  crab.snapT = act.getClip().duration || 1.6; // 実クリップ長（等倍再生）
  Object.keys(A.actions).forEach((k) => {
    if (A.actions[k] !== act) A.actions[k].fadeOut(0.05);
  });
  act.stop();
  act.reset();
  act.setLoop(THREE.LoopOnce, 1);
  act.clampWhenFinished = true;
  act.setEffectiveWeight(1);
  act.enabled = true;
  act.play();
  A.current = 'snap';
}

// ================= 3D シーン =================
// 端末負荷の推定：スマホGPU前提に上限を調整する
const LOW_POWER = (() => {
  try {
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    const small = Math.min(window.innerWidth || 999, window.innerHeight || 999) < 500;
    return cores <= 4 || mem <= 3 || (small && cores <= 6);
  } catch (e) { return false; }
})();
const MAX_CRABS = LOW_POWER ? 13 : 18; // 【試作】同居上限。本流は 11（低負荷 8）。18 は本人決定（2026-12-21）の試作値。低負荷 13 は現行の低負荷比率（8/11 ≒ 0.727）を 18 に掛けた比例値（18×8/11 ≒ 13.1 → 13）。SAK-113 §1.2 の実測では低負荷でも1匹あたりの物量の傾きは通常とほぼ同じ（落差は匹数ではなく影の質）ため、比率を保つ根拠は「弱い端末ほど上限を絞る」という現行設計の考え方の維持にある
const FIELD_HALF = 4.5; // カニの活動範囲（±）。端で半分切れない内側マージン込み
const MAX_PARTICLES = LOW_POWER ? 450 : 900; // 2026-12-19 エフェクト派手化で粒子量を増やした分、上限も引き上げ（低負荷 260→450）
let scene, camera, renderer, raycaster, pointerV;
let crabs = [];
let particles = [];
let trauma = 0;
let hitstopUntil = 0;
let slowUntil = 0; // v3.2：フィーバー予告のスロー終了時刻（§2）
let feverGlowOn = false;   // フィーバー中の縁光（body.fever-on）の現在値
let feverSparkTimer = 0;   // フィーバー中に金の粒を舞わせる間隔タイマ
let camBase = null;
let clouds = [];
let foamStrip = null;
let seaTex = null;
let seaNormalTex = null;

const festivalParts = { lanterns: [], roofs: [] }; // フィーバー時に提灯と屋台の幕を切り替える
function makeStall(x, mainText, norenText, accentColor, menuLines) {
  const stall = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.8 });
  // 支柱
  [-1.25, 1.25].forEach((dx) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.9, 8), woodMat);
    pole.position.set(dx, 1.45, 0); pole.castShadow = true; stall.add(pole);
  });
  // カウンター（木の箱）
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.95, 1.1), woodMat);
  counter.position.set(0, 0.48, 0.25); counter.castShadow = true; counter.receiveShadow = true; stall.add(counter);
  // 屋根（縞のテント布）
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.14, 1.9),
    new THREE.MeshStandardMaterial({ map: awningTexture(), roughness: 0.95 }));
  roof.position.set(0, 2.55, 0); roof.rotation.x = 0.1; roof.castShadow = true; stall.add(roof);
  // 屋根の前縁の垂れ布（見た目改訂 §4）：屋根が平板1枚に見えないようにする
  const drape = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.28, 0.05),
    new THREE.MeshStandardMaterial({ map: awningTexture(), roughness: 0.95 }));
  drape.position.set(0, 2.36, 0.95); stall.add(drape);
  // メニュー板（§4）：カウンター前面に品目を書いた板を足す
  const menu = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5),
    new THREE.MeshBasicMaterial({ map: menuTexture(menuLines || []) }));
  menu.position.set(0, 0.48, 0.81); stall.add(menu);
  // メイン看板（屋根の前面）
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 0.84),
    new THREE.MeshBasicMaterial({ map: signTexture(mainText, '#fff3d6', '#1d3557') }));
  sign.position.set(0, 2.02, 0.86); stall.add(sign);
  // のれん（2枚に割って垂らす）
  [-0.42, 0.42].forEach((dx) => {
    const noren = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.72),
      new THREE.MeshStandardMaterial({ map: norenTexture(norenText), side: THREE.DoubleSide, roughness: 0.95 }));
    noren.position.set(dx, 1.6, 0.83); stall.add(noren);
  });
  // カウンターの上の商品（缶と箱と小皿）
  const goods = [
    { geo: new THREE.CylinderGeometry(0.09, 0.09, 0.24, 10), color: 0xc23b2e, x: -0.9, z: 0.3 },
    { geo: new THREE.CylinderGeometry(0.09, 0.09, 0.24, 10), color: 0x2a7f62, x: -0.62, z: 0.42 },
    { geo: new THREE.BoxGeometry(0.34, 0.2, 0.26), color: 0xf2a007, x: 0.55, z: 0.3 },
    { geo: new THREE.BoxGeometry(0.28, 0.34, 0.24), color: 0xfff3d6, x: 0.92, z: 0.38 },
    { geo: new THREE.CylinderGeometry(0.16, 0.1, 0.08, 12), color: 0xe8e2d2, x: 0.05, z: 0.45 },
  ];
  goods.forEach((gd) => {
    const m = new THREE.Mesh(gd.geo, new THREE.MeshStandardMaterial({ color: gd.color, roughness: 0.6 }));
    m.position.set(gd.x, 1.06, gd.z); m.castShadow = true; stall.add(m);
  });
  // 商品の追加4点（見た目改訂 §4：5点→9点）。色は錨パレット（赤・金・クリーム・緑・藍）の中から選ぶ
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xfff3d6, roughness: 0.6, side: THREE.DoubleSide });
  const soupMat = new THREE.MeshStandardMaterial({ color: 0xf2a007, roughness: 0.35 });
  [[-0.35, 0.35], [0.28, 0.52]].forEach((p) => { // 椀×2（半球＋汁の面）
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55), creamMat);
    bowl.position.set(p[0], 1.09, p[1]); bowl.castShadow = true; stall.add(bowl);
    const soup = new THREE.Mesh(new THREE.CircleGeometry(0.105, 14), soupMat);
    soup.rotation.x = -Math.PI / 2; soup.position.set(p[0], 1.105, p[1]); stall.add(soup);
  });
  [[-0.12, 0.55], [0.68, 0.5]].forEach((p, si) => { // 串×2（細い棒＋小球3つ）
    const skewer = new THREE.Group();
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 6),
      new THREE.MeshStandardMaterial({ color: 0x9a6f42, roughness: 0.9 }));
    skewer.add(stick);
    for (let k = 0; k < 3; k++) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8),
        new THREE.MeshStandardMaterial({ color: si ? 0x2a7f62 : 0xc23b2e, roughness: 0.55 }));
      ball.position.y = -0.08 + k * 0.09; ball.castShadow = true; skewer.add(ball);
    }
    skewer.position.set(p[0], 1.12, p[1]); skewer.rotation.z = 0.45; skewer.rotation.x = -0.25;
    stall.add(skewer);
  });
  { // 瓶×1（胴＋首）
    const bottle = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.22, 12),
      new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.4 }));
    body.position.y = 0.11; body.castShadow = true; bottle.add(body);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.09, 10),
      new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.4 }));
    neck.position.y = 0.26; bottle.add(neck);
    bottle.position.set(-1.15, 0.98, 0.45);
    stall.add(bottle);
  }
  // カウンター脇の小物（§4）：木箱×2（積んで少し回す）とバケツ×1
  [[-1.95, 0.25, 0.35, 0.2], [-1.9, 0.75, 0.3, 0.55]].forEach((p) => {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), woodMat);
    crate.position.set(p[0], p[1], p[2]); crate.rotation.y = p[3];
    crate.castShadow = true; crate.receiveShadow = true; stall.add(crate);
  });
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.32, 12),
    new THREE.MeshStandardMaterial({ color: 0x5a6b7a, roughness: 0.7 }));
  bucket.position.set(1.95, 0.16, 0.55); bucket.castShadow = true; stall.add(bucket);
  // 屋台の下にも blob 影（§6-4：実シャドウが切れる低負荷モードでも物が浮かないように）
  const stallBlob = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.0),
    new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }));
  stallBlob.rotation.x = -Math.PI / 2; stallBlob.position.set(0, 0.012, 0.2); stallBlob.renderOrder = 1;
  stall.add(stallBlob);
  // 提灯
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xffe9b8, emissive: 0xffb85c, emissiveIntensity: 0.35, roughness: 0.7 }));
  lantern.scale.set(1, 0.85, 1); lantern.position.set(1.45, 2.2, 0.6); stall.add(lantern);
  festivalParts.lanterns.push(lantern.material); festivalParts.roofs.push(roof.material);
  const lstring = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6), woodMat);
  lstring.position.set(1.45, 2.42, 0.6); stall.add(lstring);
  // 側面の小看板
  const side = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.08), accentMat);
  side.position.set(-1.5, 1.2, 0.4); side.rotation.y = 0.4; stall.add(side);
  stall.position.set(x, 0, -4.2);
  return stall;
}
// 立て看板：次の山（ボス／フィーバー／累計）を浜辺の中に置く
let boardTex = null, boardCanvas = null, boardLastText = '';
let boardGroup = null;
const BOARD_BASE_YAW = 0.25; // 見た目改訂 §5：基準yawを立て、カメラ方位へ±0.3radまで緩く追随させる
function buildMilestoneBoard() {
  boardCanvas = document.createElement('canvas');
  boardCanvas.width = 1024; boardCanvas.height = 600;
  boardTex = new THREE.CanvasTexture(boardCanvas);
  if (THREE.SRGBColorSpace) boardTex.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 });
  // SAK-50-5：柱は文字面（z=0.045）より後ろ・外側へ。旧配置は柱前面（z=+0.06）が
  // 文字面より手前に出て、行頭の文字を物理的に隠していた
  [-1.18, 1.18].forEach((dx) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.7, 8), woodMat);
    pole.position.set(dx, 0.85, -0.10); pole.castShadow = true; g.add(pole);
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.45, 0.07),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 }));
  board.position.y = 1.55; board.castShadow = true; g.add(board);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.36, 1.32),
    new THREE.MeshBasicMaterial({ map: boardTex }));
  face.position.set(0, 1.55, 0.045); g.add(face);
  g.position.set(-4.1, 0, 2.7); // §5：位置と大きさ（全体1.1倍）
  g.scale.setScalar(1.1);
  g.rotation.y = BOARD_BASE_YAW;
  boardGroup = g;
  scene.add(g);
  updateMilestoneBoard(true);
}
function updateMilestoneBoard(force) {
  if (!boardCanvas || !S) return;
  // UI整理 §1.2：立て看板は数値の役割を降りる。出すのは世界の札（屋台のメニュー）だけ。
  // 残り時間と注文進捗の正は DOM の注文票ピル（#order-pill）
  const title = '― 屋台のメニュー ―';
  let l1, l2, l3;
  if (phase === 'run' && run && runPhaseName() === 'last') {
    // ラストオーダーの札は世界の演出として残す（秒数はピルだけに出す）
    l1 = 'ラストオーダー';
    l2 = 'カニ汁 300円';
    l3 = '甲羅磨き 500円';
  } else {
    l1 = 'カニ汁 300円';
    l2 = '甲羅磨き 500円';
    l3 = '会議場はこちら';
  }
  const key = title + '|' + l1 + '|' + l2 + '|' + l3;
  if (!force && key === boardLastText) return;
  boardLastText = key;
  const c = boardCanvas.getContext('2d');
  c.fillStyle = '#f3e3bc'; c.fillRect(0, 0, 1024, 600);
  c.strokeStyle = '#1d3557'; c.lineWidth = 14; c.strokeRect(10, 10, 1004, 580);
  c.fillStyle = '#1d3557'; c.textAlign = 'center';
  const fit = (text, base, weight) => {
    let s = base;
    c.font = weight + ' ' + s + 'px "Zen Kaku Gothic New", sans-serif';
    while (c.measureText(text).width > 860 && s > 48) { s -= 6; c.font = weight + ' ' + s + 'px "Zen Kaku Gothic New", sans-serif'; } // SAK-50-5：左右マージン各82pxを確保し、柱（x=±1.18）に文字が届かないようにする
  };
  fit(title, 92, '900'); c.fillText(title, 512, 130);
  fit(l1, 96, '900'); c.fillText(l1, 512, 272);
  fit(l2, 96, '900'); c.fillText(l2, 512, 406);
  fit(l3, 76, '700'); c.fillText(l3, 512, 530);
  boardTex.needsUpdate = true;
}
function buildScene() {
  const canvas = document.getElementById('game-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); // 上限2（発熱・電池対策）
  // 影：モバイルでは軽量（小さいマップ）。低負荷端末ではblob影のみ
  renderer.shadowMap.enabled = !LOW_POWER;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene = new THREE.Scene();
  scene.background = skyTexture();
  scene.fog = new THREE.Fog(0xcfe0d8, 36, 85);
  // 甲羅のツヤ用の環境マップ（カニのマテリアルにだけ載せる。scene.environment にはしない）
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    crabEnvTex = pmrem.fromEquirectangular(envEquirectTexture()).texture;
    pmrem.dispose();
  } catch (e) { crabEnvTex = null; }
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  camera.position.set(0, 5.6, 10.8);
  camera.lookAt(0, 0.3, -0.5);
  camBase = camera.position.clone();

  /* 光源は画面左上に固定（2026-12-23 デザイン適用。SAK-111 要素15／SAK-109 §3.10 の光の規則）。
     旧 (6, 11, 6) は画面右寄りで、リリー案（左上）とは左右が逆だった。影は右下へ落ちる。
     影マップは盤面の範囲に絞って解像度を上げ、縁の柔らかさ（PCFSoft）を効かせる */
  const sun = new THREE.DirectionalLight(0xfff2d8, 1.3);
  sun.position.set(-6, 11, 6);
  if (!LOW_POWER) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -12; sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -12;
    sun.shadow.camera.far = 40;
    sun.shadow.bias = -0.002;
  }
  scene.add(sun);
  // 照明（見た目改訂 §6）：フィルは HemisphereLight に替え、全要素に同じ柔らかい回り込みを持たせる
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0xe8d9b0, 0.55));

  // 雲（見た目改訂 §3）：放射グラデーションのスプライトを2枚重ねて厚みを出す。球の塊は廃止
  const cloudTex = cloudTexture();
  // [x, y, z, 幅, 不透明度]
  /* SAK-50再々検品：雲が見えなかった真因は配置の高さ。カメラは浜辺へ
     約31°見下ろすため、画面内の「空の帯」は地平線の少し上だけになる。
     横長画面では y 6〜8／z −14 の雲は画角の上端の外、縦画面でも上端寄り。
     雲は地平線の少し上（y 2.4〜3.7／z −13.5〜−18）に置く。遠景の雲として
     自然で、縦・横どちらの画角でも空の帯に入る。 */
  [[-9, 2.1, -15, 6.5, 0.9], [-3, 2.7, -17, 7.5, 0.75], [3.5, 1.7, -14, 5.5, 0.95],
   [8.5, 2.5, -18, 7.0, 0.7], [-6, 3.0, -16, 5.0, 0.8], [11, 2.0, -13.5, 6.0, 0.85]].forEach((cd) => {
    const cloud = new THREE.Group();
    [[0, 0, 1, 1], [0.3, -0.05, 0.6, 0.7]].forEach((p) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(cd[3] * p[2], cd[3] * 0.5 * p[2]),
        /* SAK-50再々検品：?debug=1 の時は雲をマゼンタに染める。雲が描画されて
           いるのに白くて見えないのか、そもそも画角・遮蔽で映っていないのかを
           一発で切り分けるための検品措置（通常表示には影響しない）。 */
        new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, opacity: cd[4] * p[3], depthWrite: false, color: KD_DEBUG ? 0xff00ff : 0xffffff })
      );
      m.position.set(p[0] * cd[3], p[1], 0);
      cloud.add(m);
    });
    cloud.position.set(cd[0], cd[1], cd[2]);
    cloud.rotation.z = Math.sin(cd[0] * 3.7) * 0.05; // SAK-50-2：パネル的な整列感を崩す微小な傾き
    cloud.userData.speed = 0.08 + Math.random() * 0.1;
    scene.add(cloud); clouds.push(cloud);
  });

  // 浜辺（砂テクスチャ：砂粒・貝殻・小石・足跡）
  const sand = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 44),
    new THREE.MeshStandardMaterial({ map: sandTexture(), roughness: 1 })
  );
  sand.rotation.x = -Math.PI / 2; sand.position.z = 1;
  sand.receiveShadow = true;
  scene.add(sand);
  // 海（波の筋テクスチャ＋泡の帯を往復させる。見た目改訂 §3で法線マップを追加）
  seaTex = seaTexture();
  seaNormalTex = seaNormalTexture();
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 10),
    new THREE.MeshStandardMaterial({
      map: seaTex, normalMap: seaNormalTex,
      /* 2026-12-23 デザイン適用：法線を少し強め、roughness を下げて左上の陽の
         スペキュラが面に乗るようにする（SAK-111 要素4） */
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.26, metalness: 0.08,
    })
  );
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.03, -8); scene.add(sea);
  /* 濡れ砂の帯（2026-12-23 デザイン適用。SAK-111 要素2 の経路①：帯メッシュ＋roughness を
     下げてツヤを持たせる）。水際（海の手前）に一段暗い帯を敷き、乾いた砂との明暗差を作る。
     帯の両端は alphaMap で滲ませる。イラストのような滲む境界までは出ない（照合どおり） */
  const wetAlpha = canvasTex(64, 64, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, '#000');
    gr.addColorStop(0.35, '#fff');
    gr.addColorStop(0.75, '#fff');
    gr.addColorStop(1, '#000');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }, false);
  const wetSand = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 1.7),
    new THREE.MeshStandardMaterial({ color: 0xd69f58, roughness: 0.3, metalness: 0.05, transparent: true, alphaMap: wetAlpha, depthWrite: false })
  );
  wetSand.rotation.x = -Math.PI / 2; wetSand.position.set(0, 0.04, -2.45);
  wetSand.receiveShadow = true;
  scene.add(wetSand);
  foamStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 1.1),
    new THREE.MeshBasicMaterial({ map: foamTexture(), transparent: true, depthWrite: false, opacity: 0.85 })
  );
  foamStrip.rotation.x = -Math.PI / 2; foamStrip.position.set(0, 0.05, -4.1);
  scene.add(foamStrip);

  // 屋台（具体物つき）＋案内板
  scene.add(makeStall(-5.0, 'カニ汁 300円', 'カ', 0xe6392b, ['カニ汁 300円', 'カニの爪 200円', '会議場はこちら']));
  scene.add(makeStall(5.0, '甲羅磨き 500円', '磨', 0x2a7f62, ['甲羅磨き 500円', '爪とぎ 300円', '会議場はこちら']));
  buildMilestoneBoard();

  /* 岩（見た目改訂 §6）：新カニの「滑らかな面＋薄いテクスチャ」に寄せる。
     Icosahedron(detail 1) を頂点統合してから、位置ハッシュで同じ頂点に同じ量の
     ジッター（±12%）を掛け、computeVertexNormals で滑らかにする。石テクスチャは外し、
     単色 0x8d8577＋頂点カラーで ±6% のばらつきにする。flatShading は全廃。 */
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 1 });
  [[-3.4, 3.0, 0.42], [4.6, 3.6, 0.3], [5.2, 1.0, 0.55], [-5.4, 1.8, 0.36], [2.2, -2.6, 0.26]].forEach((p, ri) => {
    /* SAK-50-1：normal／uv を落としてから統合し、インデックス付きにしてから
       法線を計算する。頂点カラーも位置ハッシュで決める（同じ位置＝同じ色）。
       旧実装は normal/uv 付きで mergeVertices していたため統合が効かず、
       computeVertexNormals が面法線を返してファセットが残っていた。 */
    const rawGeo = new THREE.IcosahedronGeometry(p[2], 3); // SAK-50再検品：detail 1では輪郭が角張ってファセットに見えたため細分化を上げる
    rawGeo.deleteAttribute('normal');
    rawGeo.deleteAttribute('uv');
    let geo = mergeVertices(rawGeo, 1e-4);
    const pos = geo.attributes.position;
    /* SAK-50再々検品：頂点ごとの白ノイズ変位は detail を上げると表面が
       ザラついて余計にファセットに見えた。変位は方向ベクトルに対する
       低周波の滑らかな関数（正弦波の合成、岩ごとに位相違い）にして、
       大きなうねりだけを作る。これで輪郭も陰影も滑らかになる。 */
    const nrand = mulberry32(9000 + ri * 131);
    const ph = [nrand() * 6.28, nrand() * 6.28, nrand() * 6.28, nrand() * 6.28, nrand() * 6.28, nrand() * 6.28];
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = v.clone().normalize();
      const n = Math.sin(d.x * 3.1 + ph[0]) * Math.sin(d.y * 2.7 + ph[1]) * 0.55
        + Math.sin(d.y * 4.3 + ph[2]) * Math.sin(d.z * 3.7 + ph[3]) * 0.3
        + Math.sin(d.z * 5.1 + ph[4]) * Math.sin(d.x * 4.9 + ph[5]) * 0.15;
      const s = 1 + n * 0.16; // 半径方向へ ±最大16%の滑らかなうねり
      pos.setXYZ(i, v.x * s, v.y * s * 0.82, v.z * s); // 縦は少し潰して岩らしく
    }
    geo.computeVertexNormals();
    const colors = new Float32Array(pos.count * 3);
    const crand = mulberry32(7000 + ri * 57);
    const colorByPos = new Map();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const key = v.x.toFixed(4) + ',' + v.y.toFixed(4) + ',' + v.z.toFixed(4);
      if (!colorByPos.has(key)) colorByPos.set(key, 0.94 + crand() * 0.12);
      const f = colorByPos.get(key);
      colors[i * 3] = f; colors[i * 3 + 1] = f; colors[i * 3 + 2] = f;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const rock = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8d8577, roughness: 1.0, vertexColors: true }));
    rock.position.set(p[0], p[2] * 0.45, p[1]);
    rock.rotation.set(p[0] * 1.3, p[1], p[2] * 2);
    rock.castShadow = true; rock.receiveShadow = true;
    scene.add(rock);
    // 岩の下にも blob 影（§6-4）
    const rockBlob = new THREE.Mesh(new THREE.PlaneGeometry(p[2] * 2.4, p[2] * 2.4),
      new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }));
    rockBlob.rotation.x = -Math.PI / 2; rockBlob.position.set(p[0], 0.015, p[1]); rockBlob.renderOrder = 1;
    scene.add(rockBlob);
  });
  // 散らばる貝と小石（小物）
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xeec9b8, roughness: 0.7 });
  [[-1.8, 2.2], [3.1, 1.4], [-4.8, -1.2], [5.6, 4.4], [0.8, 5.2], [-2.6, -2.2]].forEach((p, i) => {
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.09 + (i % 3) * 0.02, 10, 6), i % 2 ? stoneMat : shellMat);
    sh.scale.set(1, 0.4, 0.8); sh.position.set(p[0], 0.03, p[1]);
    scene.add(sh);
  });

  raycaster = new THREE.Raycaster();
  pointerV = new THREE.Vector2();
  resize();
  window.addEventListener('resize', resize);
}
function resize() {
  const wrap = document.getElementById('stage-wrap');
  if (!wrap || !renderer) return;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // 縦画面でも浜辺の横幅が見えるよう、カメラ距離で調整する（ステージ全域が見えること）
  const targetW = 11.5;
  let dist = targetW / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
  dist = Math.max(11, Math.min(30, dist));
  camera.position.set(0, dist * 0.55, dist * 0.83);
  camBase = camera.position.clone();
  camera.updateProjectionMatrix();
}

// ================= ゲーム進行 =================
let chain = 0;
let chainTimer = 0;
let feverUntil = 0;
let buff = null;
let bossObj = null;

function nowSec() { return performance.now() / 1000; }
/* ================= セッション型の骨格（SESSION_SPEC §1・§2・§5・§6） =================
   1ラン＝屋台の1営業日。ラン中は phase='run'、精算・ボードの間は phase='settle'。
   転生（のれん分け）は SAK-82 §3.9 の式で I-11 に実装済み（S8 事務所／S9 確認） */
const KD_FAST = new URLSearchParams(location.search).has('fast'); // ?fast=1：ラン時間を1/4にして検品を速く回す（通常プレイには影響しない）
/* 判断5・7の比較用トグル（2026-12-26。SAK-116 の判断材料づくり）：
   ?bigbar=band＝大物バーを TT2 型の上部固定帯にする（対象の選び方は現行と同じ。
   既定は現行の頭上追随バー）。?ring=tap＝連鎖範囲の破線リングをタップ直後だけ出す
   （判断7の推奨案②。既定は出さない）。どちらもパラメータなしでは挙動が変わらない */
const KD_BIGBAR_BAND = new URLSearchParams(location.search).get('bigbar') === 'band';
const KD_RING_TAP = new URLSearchParams(location.search).get('ring') === 'tap';
let phase = 'settle';
let run = null;         // ラン中の状態（§2.3：毎ラン初期化される）
let lastSummary = null; // 直近の精算内容（シートを開き直した時に見返すため）
let pendingAch = [];    // 精算画面に集約する実績承認（§5.4）
let sheetTab = 'settle';
/* 基本ラン時間（§1.3・SAK-94 条件Eで本人採用）：規模段階で伸びる 20／25／30／35／40秒。
   営業時間ノードは段階の基本時間に +2秒／Lv を加算する（段階5で最大50秒） */
const RUN_BASE_BY_STAGE = [20, 25, 30, 35, 40];
function runBaseDuration() { return RUN_BASE_BY_STAGE[Math.max(1, Math.min(5, S ? S.scale : 1)) - 1]; }
function runDuration() { return (runBaseDuration() + 2 * nodeLv('hours')) * (KD_FAST ? 0.25 : 1); } // §1.3：段階別の基本時間＋営業時間の延長
function runTNorm() { return run ? (run.t / run.dur) * 40 : 0; } // 40秒基準に正規化したラン内時刻（フェーズ判定はこちらで）
function runPhaseName() {
  if (!run) return 'last';
  const tn = runTNorm();
  if (tn < 3) return 'open';    // 開店
  if (tn < 20) return 'first';  // 営業・前半
  if (tn < 35) return 'second'; // 営業・後半
  return 'last';                // ラストオーダー
}
/* ================= スポーンディレクター（SAK-82 §3.2・I-4） =================
   湧きは「1匹ずつの間隔」ではなく 群れ＋最低キープ数＋補充チェック で決める。
   補充チェックは基礎 3.6秒間隔（SAK-85 で 4.2秒に再設計し、
   SAK-88 の密度引き下げに合わせた SAK-90 の再検で 3.6秒に再調整した）。
   実効間隔には SAK-94 条件E の段階倍率（段階1 ×0.75／段階2 ×0.875）が掛かる。
   チェック時点で同居数が最低キープを下回っていたら 1群れだけ 補充する
   （不足分を全て埋めるのではない。不足が群れサイズ未満なら端数の小群れ。
   SAK-85 の再シミュレーション前提＝SAK-86 A1 で定義を固定）。
   群れの個体は湧き地点から 60ms ずつずらして順に出現させる（§3.2・SAK-81）。
   旧モデル（SAK-77 の間隔カーブで1匹ずつ湧かせる方式）は本チケットで置き換えた */
const REFILL_BASE = 3.6;           // 補充チェック間隔の基礎（秒。§3.2・SAK-90決定。実効間隔は段階倍率を掛ける：SAK-94 条件E）
const REFILL_FLOOR = 2.1;          // 湧き水による短縮の下限（秒。§3.2）
const REFILL_FLOOR_HOUJOU = 1.68;  // 本日のおすすめ「豊漁」の日の下限（§3.2）
const OPEN_KEEP = 5;               // 開店（0〜3秒）の最低キープ（全段階共通。§3.2・SAK-88 §4.4で 6→5）
const GROUP_STAGGER_MS = 60;       // 群れPOPのずらし（ミリ秒。§3.2）
let refillTimer = 0;               // 次の補充チェックまでの残り秒
let pendingSpawns = [];            // 60msずらしで出現待ちの個体キュー { at, kind, speciesId, point }
let mixedGroupsLeft = 0;           // このランで許す2種混合の群れの残り回数（§3.1。startRun で初期化）

/* 湧き地点（§3.2）：浜の複数地点。群れごとに1地点を選び、個体はその近傍から出る */
const SPAWN_POINTS = [
  { x: -3.4, z: -2.2 }, { x: 0, z: -2.5 }, { x: 3.4, z: -2.2 },
];
/* 【試作】3帯分散（SAK-113 §2ドラフト。本人が選んだ比較スクショと同条件）：
   奥帯＝現行3地点／中帯＝z −0.5〜0.5 に2地点／手前帯＝z 1.2〜1.8 に2地点。
   群れごとに帯を重み 奥5／中3／手前2 で選ぶ。大・特大は奥〜中のみ
   （手前帯で画面が塞がるのを避ける。寄せ処理は spawnCrab 側）。
   protoBandCount は帯抽選の実績カウンタ（?debug=1 の検証フック専用） */
const SPAWN_BANDS = [
  { name: 'oku', weight: 5, points: SPAWN_POINTS },
  { name: 'naka', weight: 3, points: [{ x: -2.2, z: 0.0 }, { x: 2.2, z: -0.2 }] },
  { name: 'temae', weight: 2, points: [{ x: -2.4, z: 1.5 }, { x: 2.4, z: 1.4 }] },
];
const protoBandCount = { oku: 0, naka: 0, temae: 0 };
function pickSpawnPoint() {
  let x = Math.random() * 10;
  let band = SPAWN_BANDS[0];
  for (const b of SPAWN_BANDS) { x -= b.weight; if (x < 0) { band = b; break; } }
  protoBandCount[band.name]++;
  const pt = band.points[Math.floor(Math.random() * band.points.length)];
  return { x: pt.x, z: pt.z, band: band.name };
}
/* 検証フック（?debug=1 の時だけ公開。比較バリアントの __kdCompare と同型）：
   同居数・出現待ち・上限・低負荷判定・帯抽選の実績・全個体の座標を返す */
if (typeof KD_DEBUG !== 'undefined' && KD_DEBUG) {
  window.__kdProto = () => ({
    lowPower: LOW_POWER, maxCrabs: MAX_CRABS, keep: (() => { try { return keepTarget(); } catch (e) { return null; } })(),
    crabs: crabs.length, pending: pendingSpawns.length,
    bands: { ...protoBandCount },
    positions: crabs.map((c) => ({ x: +c.group.position.x.toFixed(2), z: +c.group.position.z.toFixed(2), tier: c.tier ? c.tier.id : '?', kind: c.kind })),
  });
}

/* 比較撮影用フック（?compare=1 の時だけ公開。判断5・7の実画面比較用、2026-12-26）：
   大物の出現・収穫・タップを実経路（spawnCrab／hitCrab）で再現し、表示状態を返す。
   ?debug=1 のオーバーレイは出ないので、クリーンなスクショ撮影に使える */
if (new URLSearchParams(location.search).has('compare')) {
  window.__kdCompare = {
    spawnBig: () => spawnCrab('normal', { bigKind: 'big', point: { x: 0.4, z: 0.2 } }),
    harvestN: (n) => {
      let done = 0;
      for (const c of [...crabs]) {
        if (run && run.poppedRun >= n) break;
        if (c.sinking) continue;
        hitCrab(c, false); done++;
        if (done > 8) break;
      }
      return run ? run.poppedRun : -1;
    },
    hitNormal: () => {
      const c = crabs.find((x) => !x.sinking && !x.bigKind) || crabs[0];
      if (!c) return false;
      hitCrab(c, false); return true;
    },
    ringHints: () => chainRingHints.length,
    pill: () => document.getElementById('order-pill').textContent,
    bossBar: () => {
      const e = document.getElementById('boss-bar');
      const r = e.getBoundingClientRect();
      return { hidden: e.classList.contains('hidden'), band: e.classList.contains('band-mode'),
               top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width),
               name: document.getElementById('boss-name').textContent,
               time: document.getElementById('boss-time').textContent };
    },
  };
}

/* 最低キープ（§3.2）：開店（正規化0〜3秒）は全段階共通で5（SAK-88 §4.4）。
   開店前の仕込み（prep）所持時は、開店から Lv×1秒間（最大5秒）だけ後半値で先行させる。
   前半／後半はラン進行（正規化40秒）の 20秒 で切り替える。
   低負荷モードでは min(表の値, 10) に丸める（低負荷の同居上限10との矛盾の解消） */
function keepTarget() {
  if (!run) return OPEN_KEEP;
  const def = stageDef(S.scale);
  const tn = runTNorm();
  let keep;
  if (tn < 3) {
    keep = OPEN_KEEP;
    if (nodeLv('prep') > 0 && run.t < Math.min(5, nodeLv('prep') * 1)) keep = def.keep[1];
  } else if (tn < 20) keep = def.keep[0];
  else keep = def.keep[1];
  /* 【試作】キープを同居上限の伸びに比例して引き上げる（11→18、低負荷は 8→13 と同率）。
     上限だけ上げても補充はキープ（最大11）で止まり 18 には届かないため。
     SAK-82 の密度書き戻し（上限 14→11 の時にキープ表を上限と整合させた）と同じ考え方で、
     キープは密度パラメータとして上限とセットで動かす。段階表そのもの・補充間隔・
     群れサイズなどの経済数値は変更していない。低負荷の丸めは上限（13）への
     min で兼ねる（本流の min(表の値, 8) に相当） */
  keep = Math.min(MAX_CRABS, Math.round(keep * (MAX_CRABS / 11)));
  return keep;
}
/* 増殖軸の完成判定（R2・§3.7）：増殖軸の全ノード Lv.1+ で群れサイズ +1匹（常時）。
   増殖軸は 湧き水／仕込み／営業時間／呼び込みの声／群れの呼び水（I-8 で §3.7 の対応づけに確定） */
function axisCompleteGrow() { return axisComplete('growth'); }
/* 群れサイズ（§3.2）：規模段階の表 ＋ 群れの呼び水（lure）+1匹／Lv ＋ 増殖軸完成 +1匹 */
function groupSize() {
  const def = stageDef(S.scale);
  let n = def.group[0] + Math.floor(Math.random() * (def.group[1] - def.group[0] + 1));
  n += nodeLv('lure');
  if (axisCompleteGrow()) n += 1;
  return n;
}
/* 補充チェック間隔（§3.2）：基礎 3.6秒（SAK-90決定）に段階倍率を掛け、その後に
   カニの湧き水（spring）の短縮 ×(1 − 0.05×Lv) と下限を適用する（SAK-94 §5.3 の適用順）。
   配置が左右の時は短縮が半分になる（§3.7）。短縮には下限 2.1秒。
   本日のおすすめ「豊漁」の日はさらに ×0.8 で下限は 1.68秒。
   おすすめの抽選は startRun の drawDaily（§3.8。I-5 で実装） */
/* 補充間隔の段階倍率（§3.2・SAK-94 条件E）：序盤の供給を増やす。段階1 ×0.75（実効2.7秒）／段階2 ×0.875（実効3.15秒）／段階3〜5 ×1.0 */
const REFILL_STAGE_MULT = [0.75, 0.875, 1, 1, 1];
function refillStageMult() { return REFILL_STAGE_MULT[Math.max(1, Math.min(5, S ? S.scale : 1)) - 1]; }
function refillIntervalFor(place) {
  let iv = REFILL_BASE * refillStageMult();
  const sl = nodeLv('spring');
  if (sl > 0) iv *= 1 - (place === 'center' ? 0.05 : 0.025) * sl;
  const houjou = !!(run && run.daily === 'houjou');
  if (houjou) iv *= 0.8;
  return Math.max(iv, houjou ? REFILL_FLOOR_HOUJOU : REFILL_FLOOR);
}
function refillInterval() { return refillIntervalFor(S.place.spring); }
/* 補充が生きているか（§3.2）：ラストオーダーでは補充チェックを止める。
   呼び込みの声（beckon）所持時は、ラストオーダー中も後半値までの補充を続ける */
function refillActive() {
  if (runPhaseName() !== 'last') return true;
  return nodeLv('beckon') >= 1;
}
/* 群れを1つ編成して出現キューへ積む（§3.1・§3.2）。
   群れは原則として同種で組む。1ランに数回だけ2種混合の群れを混ぜる。
   金カニは群れの個体ごとに出現率で判定する（§3.8）。
   opts.count＝匹数の指定（開店群れ・端数の小群れ用）、opts.speciesList＝先頭個体の種類指定
   （新種の初登場予約。§3.6）。戻り値はキューへ積んだ個体数（同居上限で打ち切る） */
function spawnGroup(opts) {
  const o = opts || {};
  const room = MAX_CRABS - crabs.length - pendingSpawns.length;
  if (room <= 0) return 0;
  const want = Math.max(0, Math.min(o.count != null ? o.count : groupSize(), room));
  if (want === 0) return 0;
  const list = o.speciesList || null;
  const baseSpecies = (list && list[0]) || o.speciesId || pickSpeciesId();
  const mixed = !list && !o.speciesId && mixedGroupsLeft > 0 && Math.random() < 0.3;
  const altSpecies = mixed ? pickSpeciesId() : null;
  if (mixed && altSpecies && altSpecies !== baseSpecies) mixedGroupsLeft--;
  const t0 = performance.now();
  /* 【試作 SAK-115】バラけ出現：2波構成（先行→間→本隊）は「間」が出現の谷を作るため廃止し、
     代わりに (1) 出現タイミングを個体ごとにランダムな間隔で散らす（等間隔の一斉POPにしない）、
     (2) 出現地点も個体ごとに3帯から引き直す（群れが1地点に固まらない）、に組み替えた。
     本人の言葉（2026-12-22）「バラけて出現させて、常に画面にいるようにした方が気持ちよさそう」への対応。
     補充間隔・群れサイズ・キープ（経済パラメータ）は一切変えていない。
     開店群れ（speciesList 付き）はラン開始直後の薄さを避けるため間隔を短めにする。
     at は単調増加を保つ（flushPendingSpawns はキュー先頭から時刻順に消化する前提のため） */
  const opening = !!list;
  const stepMs = opening ? 80 : 150;
  let atCursor = t0;
  for (let i = 0; i < want; i++) {
    const kind = Math.random() < goldChance() ? 'gold' : 'normal';
    let speciesId;
    if (kind === 'normal') {
      if (list && list[i]) speciesId = list[i];
      else if (mixed && altSpecies && i >= Math.ceil(want / 2)) speciesId = altSpecies;
      else speciesId = baseSpecies;
    }
    if (i > 0) atCursor += stepMs * (0.55 + Math.random() * 0.9); // 間隔は基準の 0.55〜1.45 倍で揺らす
    const pt = pickSpawnPoint(); // 【試作 SAK-115】地点は個体ごとに引き直す（従来は群れで1地点＋格子配置）
    pendingSpawns.push({
      at: atCursor, kind, speciesId,
      point: {
        x: THREE.MathUtils.clamp(pt.x + (Math.random() * 0.7 - 0.35), -FIELD_HALF, FIELD_HALF),
        z: THREE.MathUtils.clamp(pt.z + (Math.random() * 0.5 - 0.25), -2.6, 2.2),
      },
    });
  }
  kdStats.groups++;
  return want;
}
/* 出現キューの消化：時刻が来た個体から順に実体化する。
   同居上限は spawnCrab 側でも二重に守る */
function flushPendingSpawns() {
  if (!pendingSpawns.length) return;
  const t = performance.now();
  while (pendingSpawns.length && pendingSpawns[0].at <= t) {
    const p = pendingSpawns.shift();
    const spawned = spawnCrab(p.kind, { speciesId: p.speciesId, point: p.point });
    // 金カニ出現notice：既存の目撃情報セリフを流用する（§2・§4）
    if (p.kind === 'gold' && spawned && run) { run.srcCount.goldSeen++; notice(GOLD_SPOTTED_LINE, 3200, PRIO.GOLD); }
  }
}
/* 補充チェック（§3.2）：同居数（出現待ちを含む）が最低キープを下回っていたら 1群れだけ。
   不足が1群れ分を超える場合は、次のチェックで続けて補充する */
function refillCheck() {
  kdStats.refills++;
  const alive = crabs.length + pendingSpawns.length;
  const keep = keepTarget();
  if (alive >= keep) return;
  spawnGroup({ count: Math.min(groupSize(), keep - alive) });
}
function freshRunState() {
  return {
    t: 0, dur: runDuration(), day: 0, rankAtStart: S.rank,
    daily: null, // 本日のおすすめ（§3.8）。startRun で drawDaily が1つ引く
    order: { type: 'count', target: 0 }, // 第1期は匹数注文のみ（§9。既知の弱点として仕様に明記済み）
    poppedRun: 0, maxChain: 0,
    /* 永続値の仮加算（§3.10）：累計ドパ・累計収穫数・図鑑の記録はラン中はここに積み、
       精算の完了時にだけ S へ確定する。異常終了したランでは丸ごと破棄される */
    provDopa: 0, provHarvest: 0, provDex: {},
    src: { tap: 0, crit: 0, chain: 0, fever: 0, auto: 0, gold: 0, boss: 0 },
    srcCount: { tapPopped: 0, critHits: 0, chainPopped: 0, feverRuns: 0, autoSec: 0, goldSeen: 0, bigSeen: 0, bigDown: 0 },
    bossSpawned: false, bossResult: null,
  };
}
function runTotalDopa() { return S ? S.dopa + (run ? run.src.boss : 0) : 0; } // ボス報酬は精算計上なので S.dopa の外にある
function startRun() {
  run = freshRunState();
  run.popsAtStart = kdStats.pops; // 精算の補助行「本日湧いたカニ」の算定用（表示だけに使う）
  S.runCount++;
  run.day = S.runCount;
  run.order = drawOrder(); // 注文3種の抽選（SAK-116 §5.5）
  run.daily = drawDaily(); // 本日のおすすめ（§3.8）：ランごとに1つ。効果は各式へ接続済み
  // ラン開始時の初期化（§2.3）
  S.dopa = 0;
  chain = 0; chainTimer = 0; feverUntil = 0; buff = null;
  crabs.slice().forEach(removeCrab);
  bossObj = null;
  phase = 'run';
  S.lastRun = { interrupted: true, day: run.day }; // 異常終了の検出用（§8）。精算で settled に変わる
  document.getElementById('sheet').classList.add('hidden');
  document.body.classList.remove('sheet-on'); // シートを閉じたので裏側の停止を解く（UI整理 §4.3）
  document.body.classList.add('in-run'); // ティッカー帯を下端16pxへ寄せる（UI整理 §1.4）
  document.getElementById('sheet-open').classList.add('hidden');
  refreshTitle();
  // スポーンディレクターの初期化（§3.2）：出現キューと混合群れの残り回数をリセットし、
  // 初回の補充チェックは1間隔後に置く（開店群れは下で即時に編成する）
  pendingSpawns = [];
  refillTimer = refillInterval();
  mixedGroupsLeft = 2 + Math.floor(Math.random() * 2); // 2種混合の群れは1ランに数回だけ（§3.1）
  // 開店群れ（§3.2・§3.6）：最低キープ（開店5／仕込み時は後半値）まで一気に満ちる。
  // 新種の初登場予約は最初の群れに混ぜる
  const reserve = (S.newSpeciesReserve || []).slice();
  S.newSpeciesReserve = [];
  spawnGroup({ count: keepTarget(), speciesList: reserve });
  /* 大物のラン跨ぎ持続（2026-12-19 本人決定「持ち越せる」）：前ランで倒しきれなかった
     大物を、削ったHPを引き継いで出す。保持は配列形（U-10）で、同居上限に算入される */
  if (S.bigCarry && S.bigCarry.length) {
    const carry = S.bigCarry.slice();
    S.bigCarry = [];
    carry.forEach((c) => {
      spawnCrab('normal', { speciesId: c.speciesId, tier: TIER_BY_ID[c.tierId] || TIER_BY_ID.normal, bigKind: c.bigKind, hpLeft: c.hpLeft });
    });
  }
  syncAutoWorker();
  const dailyDef = DAILY_BY_ID[run.daily];
  notice('営業 ' + run.day + '日目、開店です。本日の注文：' + orderLabel(run.order) + '。' +
    (dailyDef ? '本日のおすすめ：' + dailyDef.name + '（' + dailyDef.effect + '）。' : ''), 4200);
  updateMilestoneBoard(true);
  updateUI(); saveGame();
}
const SRC_DEFS = [
  { id: 'tap',   name: 'タップ',     axis: '火力', count: (r) => '処理 ' + r.srcCount.tapPopped + '匹' },
  { id: 'crit',  name: '会心',       axis: '火力', count: (r) => '会心 ' + r.srcCount.critHits + '回' },
  { id: 'chain', name: '連鎖',       axis: '火力', count: (r) => '連鎖 ' + r.srcCount.chainPopped + '匹（最大' + r.maxChain + '連鎖）' },
  { id: 'fever', name: 'フィーバー', axis: null,   count: (r) => '開会 ' + r.srcCount.feverRuns + '回' },
  { id: 'auto',  name: '自動係',     axis: '火力', count: (r) => '稼働 ' + Math.floor(r.srcCount.autoSec) + '秒' },
  { id: 'gold',  name: '金カニ',     axis: '効率', count: (r) => '出現 ' + r.srcCount.goldSeen + '回' },
  { id: 'boss',  name: '大物',       axis: '収集', count: (r) => '出現 ' + r.srcCount.bigSeen + '回／撃破 ' + r.srcCount.bigDown + '回' },
];
function endRun() {
  if (!run) return;
  pendingSpawns = []; // 出現待ちの個体はランを跨がない（§3.2）
  const r = run;
  if (bossObj) r.bossResult = '逃走'; // 閉店まで倒せなかった（§3.3。ペナルティなし）
  const total = runTotalDopa();
  const achieved = orderAchieved(r.order, r, total); // 判定は種別ごと（匹数／ドパ／最大連鎖。SAK-116 §5.1）
  /* 換算（SAK-82 §2.2）：出荷額（円） = ceil( 85 × sqrt(ラン内ドパ) × 注文ボーナス )。
     切り上げは最後に1回だけ。旧YP式（0.85）の ×100 で、実質バランスは変えない（§2.3） */
  /* 換算（SAK-82 §2.2）：出荷額（円） = ceil( 85 × sqrt(ラン内ドパ) × 注文ボーナス )。
     切り上げは最後に1回だけ。
     質的変化「精算の換算・繰越形」を買っている場合は定義が変わる（U-6 の算定定義）：
     前ランから持ち越した端数ドパ（carryDopa）を総ドパへ先に足し、換算は floor で確定。
     切り捨てた円未満の端数は、そのランの平均レート（円÷ドパ）でドパへ割り戻して
     carryDopa に積み、次ランへ持ち越す。換算式そのもの（85×√ドパ×ボーナス）には触らない */
  let moneyGain, moneyBase, bonusMoney = 0;
  if (S.qualitative && S.qualitative.settleCarry) {
    const totalEff = total + (S.carryDopa || 0);
    const rawBase = 85 * Math.sqrt(totalEff);
    const raw = achieved ? rawBase * orderBonusMult() : rawBase;
    moneyGain = Math.floor(raw);
    moneyBase = Math.floor(rawBase);
    bonusMoney = achieved ? moneyGain - moneyBase : 0;
    const frac = raw - moneyGain;
    const avgRate = totalEff > 0 ? raw / totalEff : 0;
    S.carryDopa = avgRate > 0 ? frac / avgRate : 0;
  } else {
    moneyBase = Math.ceil(85 * Math.sqrt(total)); // 未達時はこれがそのまま獲得額
    moneyGain = moneyBase;
    if (achieved) {
      moneyGain = Math.ceil(85 * Math.sqrt(total) * orderBonusMult());
      bonusMoney = moneyGain - moneyBase;
    }
  }
  if (achieved) {
    S.rankByType[r.order.type] = (S.rankByType[r.order.type] || 1) + 1; // 達成した種別のランクだけ +1（SAK-116 §5.1）
    syncRank();
  }
  S.money += moneyGain;
  S.layerInner.money += moneyGain; // レイヤー内累計出荷額（到達条件の主条件の台帳。SAK-116 §4.2）
  /* 精算の補助行に出す倍率は「その日の営業に実際に効いていた値」で読む（§4.5）。
     図鑑ボーナスは仮記録を確定する前の発見数で数え直す。表示だけに使う値で、精算の計算には触らない */
  const dexPctAtRun = Math.round((dexBonusMult() - 1) * 100);
  const dexFoundAtRun = dexDiscoveredCount();
  const nigiwaiPct = Math.round((nigiwaiMult() - 1) * 100);
  const totalLvNow = ALL_NODE_IDS.reduce((sum, id) => sum + (activeBoard()[id] || 0), 0);
  const speciesFoundBefore = new Set();
  SPECIES.forEach((sp) => {
    if (SIZE_TIERS.some((t) => { const e = S.dex[dexKey(sp.id, t.id)]; return e && e.found; })) speciesFoundBefore.add(sp.id);
  });
  if (S.dex.gold && S.dex.gold.found) speciesFoundBefore.add('gold');
  if (S.dex.boss && S.dex.boss.found) speciesFoundBefore.add('boss');
  /* 永続値の確定（§3.10）：ラン中の仮加算をここで初めて S へ移す。
     あわせて規模段階を再判定し、上がったら新種の初登場を次ランへ予約する（§3.6） */
  S.totalDopa += r.provDopa;
  S.totalHarvest += r.provHarvest;
  /* 台帳分離（SAK-116 §4.2）：レイヤー内累計へも同じ増分を確定する。
     異常終了したランはここを通らないため、両台帳とも進まない（現行方式を維持） */
  S.layerInner.dopa += r.provDopa;
  S.layerInner.harvest += r.provHarvest;
  const newDex = []; const newSpeciesIds = new Set(); let maxCrab = null;
  Object.keys(r.provDex).forEach((k) => {
    const e = S.dex[k]; if (!e) return;
    const p = r.provDex[k];
    e.count += p.count;
    if (p.maxCm > e.maxCm) e.maxCm = p.maxCm;
    if (p.count > 0) {
      if (p.maxCm > 0 && (!maxCrab || p.maxCm > maxCrab.cm)) maxCrab = { label: dexLabel(k), cm: p.maxCm }; // ボスは甲幅を持たない（cm=0）ので最大個体の候補にしない
      if (!e.found) {
        e.found = true; if (!S.dexUnseen.includes(k)) S.dexUnseen.push(k);
        newDex.push(dexLabel(k)); // 発見の承認（§3.5：精算の末尾にまとめて出す）
        const sid = (k === 'gold' || k === 'boss') ? k : k.split(':')[0];
        if (!speciesFoundBefore.has(sid)) newSpeciesIds.add(sid);
      }
    }
  });
  const prevScale = S.scale;
  const newScale = scaleStageFor(S.layerInner.harvest); // 規模段階はレイヤー内の進行（SAK-116 §4.1）
  if (newScale > S.scale) {
    S.scale = newScale;
    S.newSpeciesReserve = SPECIES.filter((sp) => sp.stage === newScale).map((sp) => sp.id);
    // S2 結果札（規模）は精算を閉じた直後に出す（§4.4）。ここでは保留だけ立てる
    pendingScaleCard = { stage: newScale, name: stageDef(newScale).name };
  }
  let newBest = false, nearMiss = 0;
  if (!S.best || total > S.best.dopa) { S.best = { dopa: total, day: r.day }; newBest = true; }
  else if (total >= S.best.dopa * 0.9) nearMiss = Math.ceil(S.best.dopa - total); // §5.2：90%以上だけ「あと少し」を出す
  /* レイヤー別ベスト（判断 #27）：精算で確定した値だけが対象。更新時はランキングへ送信する */
  let newLayerBest = false;
  const lb = S.bestByLayer[S.layer];
  if (!lb || total > lb.dopa) { S.bestByLayer[S.layer] = { dopa: total, day: r.day }; newLayerBest = true; }
  if (newLayerBest) submitScore(total, r.day);
  applyMilestones(S); // 規模段階・図鑑・盤面完走などの確定点でレイヤー通貨を評価する
  checkAchievements(); // ラン内イベント分の承認を精算に集約する（§5.4）
  lastSummary = {
    day: r.day, total, achieved, target: r.order.target, poppedRun: r.poppedRun,
    orderType: r.order.type, maxChain: r.maxChain, newLayerBest, layerAtRun: S.layer,
    remainText: r.order.type === 'dopa' ? 'あと' + fmtInt(Math.max(0, r.order.target - Math.floor(total))) + 'ドパ'
      : r.order.type === 'chain' ? 'あと' + fmtInt(Math.max(0, r.order.target - r.maxChain)) + '連鎖'
      : 'あと' + fmtInt(Math.max(0, r.order.target - r.poppedRun)) + '匹',
    moneyBase, moneyGain, bonusMoney, newBest, nearMiss,
    best: S.best ? { dopa: S.best.dopa, day: S.best.day } : null,
    rows: SRC_DEFS.map((d) => ({ id: d.id, name: d.name, axis: d.axis, dopa: r.src[d.id], count: d.count(r) }))
      .filter((row) => row.dopa > 0 || (row.id === 'boss' && r.srcCount.bigSeen > 0)), // ゼロ行は出さない。大物行は出現した日だけ
    ach: pendingAch.slice(),
    goldSeen: r.srcCount.goldSeen,
    // 補助行・発見承認の表示用スナップショット（§4.5。計算には使わない）
    spawnedRun: kdStats.pops - (r.popsAtStart || 0), harvestedRun: r.provHarvest,
    dexPct: dexPctAtRun, dexFound: dexFoundAtRun, nigiwaiPct, totalLv: totalLvNow,
    newDex, newSpeciesCount: newSpeciesIds.size, maxCrab,
    scaleUp: newScale > prevScale, newScaleName: stageDef(newScale).name,
  };
  pendingAch = [];
  /* 大物のラン跨ぎ持続（U-10）：倒しきれなかった大物は、削ったHPを引き継いで次ランへ残す。
     異常終了したランでは endRun 自体が走らないため、そのランの大物は持ち越されない
     （精算を通らない稼ぎは持ち帰れない、という §3.10 の原則と揃える） */
  S.bigCarry = crabs.filter((c) => c.bigKind).map((c) => ({
    speciesId: c.species.id, bigKind: c.bigKind, tierId: c.tier.id,
    hpLeft: Math.max(1, Math.ceil(c.hp)), maxHp: c.maxHp, cm: c.cm,
  }));
  S.lastRun = { settled: true, day: r.day, total };
  // 閉店：ラン内の状態を全部落とす（フィーバー・バフ・ボスはランを跨がない、§3.2・§3.4）
  crabs.slice().forEach(removeCrab);
  bossObj = null; buff = null; feverUntil = 0; chain = 0;
  S.dopa = 0;
  run = null;
  phase = 'settle';
  document.body.classList.remove('in-run');
  syncAutoWorker();
  saveGame();
  renderSettlement(); renderBoard(); renderPlacement(); updateUI();
  openSheet('settle');
  updateMilestoneBoard(true);
}
function renderSettlement() {
  const box = document.getElementById('settlement');
  if (!box) return;
  const acts = document.getElementById('settle-actions');
  if (!lastSummary) {
    box.innerHTML = '<div class="settle-empty">まだ営業していません。屋台ボードで仕込みをして、開店しましょう。</div>' +
      '<button type="button" class="tag-btn" id="btn-start-run">開店する</button>';
    document.getElementById('btn-start-run').addEventListener('click', startRun);
    if (acts) { acts.innerHTML = ''; acts.classList.add('hidden'); }
    return;
  }
  const sm = lastSummary;
  const total = sm.total;
  // 総評の一文（§4.5）：最大の発生源を名指しし、軸名を併記する。フィーバー行は重ね数えなので主役判定からは外す
  let top = null;
  sm.rows.forEach((row) => { if (row.id !== 'fever' && row.dopa > 0 && (!top || row.dopa > top.dopa)) top = row; });
  const verdict = top
    ? '今日の主役は' + top.name + 'でした（全体の' + Math.round(top.dopa / total * 100) + '%・' + top.axis + '軸）。'
    : '今日は静かな浜辺でした。カニは様子を見ています。';
  let html = '';
  // 見出し（§4.5・デザイン画像 S3）：帳面の題は墨文字、営業日数はその下に小さく
  html += '<div class="settle-head">本日の精算</div>';
  html += '<div class="settle-day">営業 ' + sm.day + '日目</div>';
  // 注文の結果は内訳の最上部（§5.3）
  html += '<div class="settle-order">本日の注文：' + orderLabel({ type: sm.orderType, target: sm.target }) + ' → 実績 ' +
    (sm.orderType === 'dopa' ? fmtVal(Math.floor(sm.total)) + 'ドパ' : sm.orderType === 'chain' ? '最大 ' + fmtInt(sm.maxChain) + '連鎖' : fmtInt(sm.poppedRun) + '匹') + ' ／ ' +
    (sm.achieved
      ? '<img class="settle-stamp-img" src="assets/parts/P11_result_approved.png" alt=""><span class="settle-stamp">注文達成</span>'
      : '<img class="settle-stamp-img" src="assets/parts/P11_result_unmet.png" alt="">未達') + '</div>';
  if (!sm.achieved) html += '<div class="settle-note">' + sm.remainText + 'で注文達成でした。カニは帰りました。</div>';
  if (total <= 0) {
    // 0ドパの日（UI整理 §2.3）：空の内訳は見せず、事務文の行を1行だけ出す。総評も出さない
    html += '<div class="settle-note">本日の処理はありませんでした。</div>';
  } else {
    html += '<div class="settle-verdict">' + verdict + '</div>';
    /* 発生源の内訳行：金額の降順、比率バー付き（§4.5）。軸タグは §3.4 の帰属表どおり。
       主役の行（最大の発生源）だけ光らせる（SAK-89 のお手本パターン：自分の行ハイライト）。
       フィーバーは行にせず合計の下の注記に分離する（§5.1・2026-12-08決定） */
    sm.rows.filter((row) => row.id !== 'fever').slice().sort((a, b) => b.dopa - a.dopa).forEach((row) => {
      const pct = total > 0 ? Math.round(row.dopa / total * 100) : 0;
      const isTop = top && row.id === top.id;
      html += '<div class="settle-row' + (isTop ? ' top' : '') + '"><span class="settle-name">' + row.name + '</span>' +
        (row.axis ? '<span class="settle-axis">' + (AXIS_ICON_BY_NAME[row.axis] ? '<img class="settle-axis-icon" src="assets/parts/' + AXIS_ICON_BY_NAME[row.axis] + '" alt="">' : '') + row.axis + '</span>' : '') +
        '<span class="settle-count">' + row.count + '</span>' +
        '<span class="settle-dopa">' + fmtVal(Math.floor(row.dopa)) + 'ドパ</span>' +
        '<span class="settle-pct">' + pct + '%</span></div>' +
        '<div class="settle-bar' + (isTop ? ' top' : '') + '"><span style="width:' + Math.max(0, Math.min(100, total > 0 ? row.dopa / total * 100 : 0)) + '%"></span></div>';
    });
    if (sm.goldSeen > 0) html += '<div class="settle-note">金カニバフの残りは持ち越せません。カニの都合です。</div>'; // §3.4の注記
    // 補助行（§4.5＋SAK-88 §5.2）：式の中にだけあった倍率も、精算の数字として読める形で出す
    html += '<div class="settle-aux">';
    html += '<div>本日湧いたカニ ' + fmtInt(sm.spawnedRun) + '匹（うち収穫 ' + fmtInt(sm.poppedRun) + '匹）</div>';
    html += '<div>図鑑ボーナス +' + sm.dexPct + '% 適用中（発見 ' + sm.dexFound + '／20）</div>';
    if (sm.nigiwaiPct > 0) html += '<div>賑わい倍率 +' + sm.nigiwaiPct + '% 適用中（全ノード総Lv ' + sm.totalLv + '）</div>';
    if (sm.harvestedRun > 0) {
      html += '<div>本日の収穫 ' + fmtInt(sm.harvestedRun) + '匹（新種 ' + sm.newSpeciesCount + '種' +
        (sm.maxCrab ? '・最大個体 ' + sm.maxCrab.label + ' 甲幅' + sm.maxCrab.cm.toFixed(1) + 'cm' : '') + '）</div>';
    }
    if (sm.scaleUp) html += '<div>規模が上がりました：' + sm.newScaleName + '</div>';
    html += '</div>';
  }
  // 変換の見せ方（§4.5）：「合計 ○ドパ → 出荷額 +○円」を画面で一番大きい列にする
  html += '<div class="settle-total">合計 ' + fmtVal(Math.floor(total)) + 'ドパ</div>';
  html += '<div class="settle-arrow">↓</div>';
  html += '<div class="settle-yp">出荷額 +' + fmtInt(sm.moneyGain) + '円</div>';
  if (sm.achieved) html += '<div class="settle-note">注文達成ボーナス込み（基本 ' + fmtInt(sm.moneyBase) + '円 ＋ ボーナス ' + fmtInt(sm.bonusMoney) + '円）</div>';
  // フィーバーは内訳と二重に数えず、重なり分を注記としてだけ見せる（§5.1・2026-12-08決定）
  const feverRow = sm.rows.find((row) => row.id === 'fever');
  if (feverRow && feverRow.dopa > 0) {
    html += '<div class="settle-note">うちフィーバー中に ' + fmtVal(Math.floor(feverRow.dopa)) + 'ドパ（' + feverRow.count + '）。この分は上の内訳に含まれています。</div>';
  }
  if (sm.newLayerBest) {
    html += '<div class="settle-note">レイヤー' + sm.layerAtRun + 'の自己ベストを更新しました。</div>' +
      '<div class="settle-share"><button type="button" class="tag-btn small" id="btn-settle-share">Xで共有する</button>' +
      '<button type="button" class="tag-btn small" id="btn-settle-rank">ランキングを見る</button></div>';
  }
  if (sm.best) {
    html += '<div class="settle-best">自己ベスト ' + fmtVal(Math.floor(sm.best.dopa)) + 'ドパ（営業 ' + sm.best.day + '日目）' +
      (sm.newBest ? ' <img class="settle-stamp-img" src="assets/parts/P11_result_approved.png" alt=""><span class="settle-stamp">新記録</span>' : '') + '</div>';
    if (!sm.newBest && sm.nearMiss > 0) html += '<div class="settle-note">自己ベストまであと' + fmtInt(sm.nearMiss) + 'ドパでした。</div>';
  }
  // 発見の承認（§3.5・§4.5）：その日に初めて見つけたエントリーは、精算の末尾にまとめて出す（ラン中には出さない）
  if (sm.newDex && sm.newDex.length) {
    html += '<div class="settle-ach-title">図鑑への記録</div>';
    sm.newDex.forEach((label) => { html += '<div class="settle-ach"><span class="settle-dex-mark">記録</span>「' + label + '」を図鑑に記録</div>'; });
  }
  if (sm.ach && sm.ach.length) {
    html += '<div class="settle-ach-title">実績の承認</div>';
    sm.ach.forEach((a) => { html += '<div class="settle-ach">実績解除：「' + a.name + '」' + a.desc + '</div>'; });
  }
  box.innerHTML = html;
  const settleShare = document.getElementById('btn-settle-share');
  if (settleShare) settleShare.addEventListener('click', () => shareToX('best', { layer: sm.layerAtRun, score: sm.total }));
  const settleRank = document.getElementById('btn-settle-rank');
  if (settleRank) settleRank.addEventListener('click', () => switchSheetTab('rank'));
  // ボタンはシート下部に固定（UI整理 §2.4）：縦並びで、一番下が主ボタン「屋台ボードへ」
  if (acts) {
    acts.innerHTML =
      '<button type="button" class="tag-btn" id="btn-next-run">次の営業日へ</button>' +
      '<button type="button" class="tag-btn" id="btn-to-board">屋台ボードへ</button>';
    /* 精算からの退出は2つとも、規模が上がった日は S2 結果札を挟んでから進む（§4.4）。
       札が消えたら本来の遷移（ボード／次の営業日）を実行する */
    document.getElementById('btn-to-board').addEventListener('click', () => {
      if (pendingScaleCard) { closeSheet(); showScaleCard(() => openSheet('board')); }
      else switchSheetTab('board');
    });
    document.getElementById('btn-next-run').addEventListener('click', () => {
      if (pendingScaleCard) { closeSheet(); showScaleCard(() => startRun()); }
      else startRun();
    });
    acts.classList.toggle('hidden', sheetTab !== 'settle');
  }
}
const SHEET_TITLES = { board: '屋台ボード', dex: 'カニ図鑑', ach: '実績', office: '事務所', settle: '屋台の奥', rank: 'ランキング' };
function switchSheetTab(name) {
  // 精算ビューから別タブへ移る時も、規模が上がった日は S2 結果札を挟む（§4.4）
  if (name !== 'settle' && sheetTab === 'settle' && pendingScaleCard) {
    closeSheet();
    showScaleCard(() => openSheet(name));
    return;
  }
  sheetTab = name;
  /* I-13：シート本文は全タブ共有の1つのスクロール容器。前のタブのスクロール位置（縦・横）が
     残ると、次のタブで先頭がタブ列の裏に隠れたり、左端の文字が切れたりして見える（実機指摘）。
     タブを切り替えたら必ず先頭へ戻す */
  const sheetBody = document.getElementById('sheet-body');
  if (sheetBody) { sheetBody.scrollTop = 0; sheetBody.scrollLeft = 0; }
  document.querySelectorAll('.sheet-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-page').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + name));
  // 精算ビューは全画面（UI整理 §2.1）。S4／S6 も §4.6・§4.7 の座標どおり全画面で出す。
  // 固定バー類は表示中のビューにだけ出す
  const sheet = document.getElementById('sheet');
  sheet.classList.toggle('view-settle', name === 'settle');
  sheet.classList.toggle('view-full', name === 'board' || name === 'dex');
  document.getElementById('sheet-title').textContent = SHEET_TITLES[name] || '屋台の奥';
  document.getElementById('board-bar').classList.toggle('hidden', name !== 'board');
  const acts = document.getElementById('settle-actions');
  if (acts) acts.classList.toggle('hidden', !(name === 'settle' && lastSummary));
  if (name === 'board') {
    document.getElementById('board-main').classList.remove('hidden');
    document.getElementById('place-view').classList.add('hidden');
    renderBoard();
    /* 初期表示でも詳細パネルの購入ボタンまで見える形にする（SAK-115 で分離済みの構造問題への対処）：
       ボードを開いたら、パネルの末尾が視界に入る位置までシート本文を寄せる */
    requestAnimationFrame(() => {
      const panel = document.getElementById('node-panel');
      if (panel && sheetTab === 'board') panel.scrollIntoView({ behavior: 'auto', block: 'end' });
    });
  }
  if (name === 'dex') renderDex();
  if (name === 'office') {
    // 事務所へ入る時は本体側（S9 の子画面は閉じた状態）から出す
    document.getElementById('prestige-view').classList.add('hidden');
    document.getElementById('office-main').classList.remove('hidden');
    renderOffice();
  }
  if (name === 'settle') renderSettlement();
  if (name === 'rank') renderRanking();
  refreshDexBadge();
}
function openSheet(name) {
  document.getElementById('sheet').classList.remove('hidden');
  document.getElementById('sheet-open').classList.remove('hidden'); // シートを閉じた後に暖簾へ戻れるよう戻しておく（シート表示中は body.sheet-on で隠れる）
  // シート表示中は背後のHUD・ティッカーを消し、裏側の操作を止める（UI整理 §2.1・§4.3）
  document.body.classList.add('sheet-on');
  switchSheetTab(name || 'board'); // 開いた時の初期選択は屋台ボード（UI整理 §4.2）
  refreshTitle();
}
function closeSheet() {
  document.getElementById('sheet').classList.add('hidden');
  document.body.classList.remove('sheet-on');
  refreshTitle();
}
/* タイトル（フェーズ1設計 T0）：開店前の浜辺＝シートを閉じていて、ラン中でない時だけ、ロゴと案内文を出す。
   SAK-76：phase は 'run' と 'settle' の2値しか取らない（精算・ボード・開店前はすべて 'settle'）。
   以前の条件は phase!=='settle' まで要求していて、成立する状態が存在せず、ロゴが常時出なかった。
   精算中はシートが開いている（sheetHidden=false）ので、判定は「シートが閉じている かつ ラン中でない」で足りる */
/* タイトルの浜を歩くカニ（SAK-88 §5.5・デザイン画像 S0）：第一印象で「大きなカニのゲーム」だと
   伝えるため、ランと同じスケール合成（baseScale × POPバウンス × 跳ね × 透視補正）で出す。
   出演は通常種・通常の大きさだけ（大物バーをタイトルに出さない）。
   経済には触らない：開店で全個体が入れ替わる（startRun が全て外す）し、
   検品用カウンタ pops は湧いた数に数えないよう前後で戻す */
const TITLE_CRAB_COUNT = 5;
function ensureTitleCrabs() {
  if (phase === 'run' || !crabProto || !S) return;
  let n = crabs.filter((c) => c.ambient).length;
  while (n < TITLE_CRAB_COUNT) {
    const popsBefore = kdStats.pops;
    const c = spawnCrab('normal', { tier: TIER_BY_ID.normal });
    kdStats.pops = popsBefore;
    if (!c) break;
    c.ambient = true;
    n++;
  }
}
function refreshTitle() {
  const block = document.getElementById('title-block');
  if (!block) return;
  const sheetHidden = document.getElementById('sheet').classList.contains('hidden');
  const show = sheetHidden && phase !== 'run';
  block.classList.toggle('hidden', !show);
  document.body.classList.toggle('title-on', show); // タイトル表示中はティッカー帯をボタンの上へ逃がす（style.css）
  // S0 のボタン（開店する／屋台ボードへ）はタイトル表示中だけ。汎用の暖簾ボタンはこの間 引っ込める
  const actions = document.getElementById('title-actions');
  if (actions) actions.classList.toggle('hidden', !show);
  const sheetOpen = document.getElementById('sheet-open');
  if (sheetOpen) sheetOpen.classList.toggle('hidden', show || phase === 'run');
  if (show && S) {
    ensureTitleCrabs();
    // 規模段階の旗（SAK-88 §2 S0）：段階名＋次の規模までの残り。最大段階では残りを出さない
    const flagName = document.getElementById('title-flag-name');
    const flagNext = document.getElementById('title-flag-next');
    if (flagName) flagName.textContent = stageDef(S.scale).name;
    if (flagNext) {
      flagNext.textContent = S.scale < SCALE_STAGES.length
        ? '次の規模まで あと' + fmtInt(SCALE_STAGES[S.scale].threshold - (S.layerInner ? S.layerInner.harvest : S.totalHarvest)) + '匹'
        : '最大規模です';
    }
    // 仕込み中／読み込み失敗は、独立画面にせず S0 の同じ位置（旗の下）に出す
    const status = document.getElementById('title-status');
    if (status) {
      let st = '';
      if (crabLoadFailed) st = 'カニが来ませんでした。通信環境を変えて開き直してください。';
      else if (!crabProto) st = '仕込み中…';
      status.textContent = st;
      status.classList.toggle('hidden', !st);
    }
  }
  const note = document.getElementById('title-note');
  if (note) {
    let t = '';
    if (show) {
      if (S.lastRun && S.lastRun.interrupted) t = '昨日の営業は精算前に終わりました。';
      else if (S.runCount === 0) t = 'カニをタップ。まずは' + runBaseDuration() + '秒、営業してみる。';
    }
    note.textContent = t;
    note.classList.toggle('hidden', !t);
  }
}

function isFever() { return nowSec() < feverUntil; }

// カニの次の目的地を引く（SAK-50-4）：フィールド内（x ±FIELD_HALF、z −2.6〜2.2）から。
// 近すぎる目的地は引き直し、「その場で向きだけ変わる」動きを避ける
function pickCrabTarget(c) {
  for (let i = 0; i < 4; i++) {
    const tx = (Math.random() * 2 - 1) * FIELD_HALF;
    const tz = -2.6 + Math.random() * 4.8;
    const dx = tx - c.group.position.x, dz = tz - c.group.position.z;
    if (dx * dx + dz * dz > 1.0 || i === 3) { c.targetX = tx; c.targetZ = tz; return; }
  }
}
function spawnCrab(kind, opts) {
  if (crabs.length >= MAX_CRABS && kind !== 'boss') return null;
  /* 個体の決定（SAK-82 §3.1・I-3）：通常個体は規模段階のミックスから種類を引き、
     大きさ段階を抽選する。出現の瞬間に HP・価値を確定し、その個体の生涯固定する */
  const o3 = opts || {};
  let speciesDef, tierDef;
  if (kind === 'boss') { speciesDef = BOSS_DEF; tierDef = TIER_BY_ID.normal; }
  else if (kind === 'gold') { speciesDef = GOLD_DEF; tierDef = TIER_BY_ID.normal; }
  else {
    speciesDef = SPECIES_BY_ID[o3.speciesId || pickSpeciesId()];
    tierDef = o3.tier || rollSizeTier();
  }
  /* 大物個体（SAK-101 §6・SAK-106 A1／A2）：ボス枠を廃止し、大きさ段階の延長として
     連続スケーリングする。通常の大物＝大きさ係数 K20・価値係数26／最大級＝K40・52。
     見た目の大きさ段階は通常の大物→「大」、最大級→「特大」に寄せる */
  let bigKind = null;
  if (kind === 'normal') {
    bigKind = o3.bigKind || (phase === 'run' ? rollBigKind() : null);
    if (bigKind === 'big' && tierDef.id === 'normal') tierDef = TIER_BY_ID.big;
    if (bigKind === 'max') tierDef = TIER_BY_ID.huge;
  }
  const group = makeCrab(kind, { species: speciesDef, tier: tierDef });
  if (!group) return null; // モデル未着の間は出さない
  // スポーンはステージ全域に散らす（端に集めて中央を空にしない）。端で切れない内側マージンを取る
  const fromLeft = Math.random() < 0.5;
  // 群れ湧き（§3.2）の個体は湧き地点の近傍から出す。それ以外は従来どおりステージ全域に散らす
  const startX = kind === 'boss' ? (fromLeft ? -FIELD_HALF : FIELD_HALF)
    : (o3.point ? o3.point.x : (Math.random() * 2 - 1) * FIELD_HALF);
  let startZ = kind === 'boss' ? -1 : (o3.point ? o3.point.z : -2.6 + Math.random() * 4.8);
  // 【試作】3帯分散の大物制限（SAK-113 §2-4）：大・特大は奥〜中のみ。
  // 手前帯（z > 0.8）の地点に当たった大物は中帯の高さ（z 0.2）へ寄せる
  if (o3.point && (tierDef.id === 'big' || tierDef.id === 'huge') && startZ > 0.8) startZ = 0.2;
  group.position.set(startX, 0, startZ);
  group.rotation.y = (Math.random() - 0.5) * 0.3; // カニは正面を向いたまま横歩きする
  scene.add(group);
  const variation = group.userData.variation || 1;
  let hp, value, cm;
  if (kind === 'boss') { hp = bossMaxHp(); value = 3 * hp; cm = 0; } // ボスの個体価値 ＝ 3 × 最大HP（§3.8・SAK-87）
  else if (kind === 'gold') { hp = GOLD_DEF.hp; value = 0; cm = Math.round(12 * variation * 10) / 10; } // 金カニは HP 3 固定・価値を持たない（§3.8）
  else { const st = crabStats(speciesDef.id, tierDef.id, S.scale, variation); hp = st.hp; value = st.value; cm = st.cm; }
  if (bigKind) {
    // 個体式（sim の正）：HP＝round(基礎HP×段階倍率×K×レイヤー倍率)／価値＝基礎HP×段階倍率×価値係数×レイヤー倍率
    const K = bigKind === 'max' ? 40 : 20;
    const VC = bigKind === 'max' ? 52 : 26;
    const lm = S.layer >= 2 ? 5 : 1; // レイヤー倍率 M=5（SAK-104 確定値）
    const baseHp = speciesDef.hp * stageDef(S.scale).mult;
    hp = Math.round(baseHp * K * lm);
    value = baseHp * VC * lm;
    if (o3.hpLeft) hp = Math.min(hp, Math.max(1, o3.hpLeft)); // ラン跨ぎ持続：削ったHPを引き継ぐ
  }
  if (kind === 'normal' && !bigKind && S.layer >= 2) { hp = Math.round(hp * 5); value = value * 5; } // レイヤー倍率 M=5（通常個体）
  const crab = {
    group, kind, hp, maxHp: hp,
    species: speciesDef, tier: tierDef, value, cm,
    dullStage: 0, // 甲羅のくすみ段階（§3.3）
    bornAt: nowSec(), // 金カニの寿命（13秒、§3.8）の起点にも使う
    sinking: 0,       // 金カニが砂へ沈む演出の開始時刻（0=まだ）
    speed: (fromLeft ? 1 : -1) * (0.4 + Math.random() * 0.4) * speciesDef.speed,
    phase: Math.random() * Math.PI * 2,
    boss: kind === 'boss' || !!bigKind, // 大物は対策班・共有バーの対象として boss フラグを流用する
    bigKind: bigKind || null,
    // 断続移動の状態（進む／止まる）。vel は実効速度で、目標速度へなだらかに寄せる
    moving: true, vel: 0, stateT: 0.4 + Math.random() * 0.6,
    baseYaw: group.rotation.y,
    // アニメーションの状態（見た目改訂 §2）：Snap 再生中フラグと、ボスの威嚇Snap間隔
    snapping: false, snapT: 0,
    snapTimer: 4 + Math.random() * 2,
    idleSnapT: 2.5 + Math.random() * 2.5, // SAK-50-3：停止中 Snap の頻度保証タイマー
    // SAK-50-4：目的地方式の2次元移動（方向と目的地）
    dirX: fromLeft ? 1 : -1, dirZ: 0, targetX: startX, targetZ: group.position.z,
    side: startX < -1.5 ? 'left' : startX > 1.5 ? 'right' : 'center', // 配置効果（§6.5）の判定用
  };
  pickCrabTarget(crab);
  // タップ判定は判定ボックスだけに crabRef を付ける（§7-3）
  if (group.userData.hitbox) group.userData.hitbox.userData.crabRef = crab;
  animSet(group, 'walk', { fade: 0 }); // 初期状態は移動中なので Walk から始める
  crabs.push(crab);
  if (bigKind && run && phase === 'run') run.srcCount.bigSeen++;
  // POP演出（SAK-77）：砂の輪と軽いポップ音は出現の瞬間にここで出す。
  // 拡大バウンスはメインループ側で bornAt からの経過で効かせる。
  // 砂の輪の径はその個体の実幅に追随させる（SAK-88 §5.1：輪が個体より小さいと出現が読めない）
  spawnPopRing(group.position, CRAB_DIMS.w * (group.userData.baseScale || 1));
  sfxSpawnPop();
  // 金カニ出現時は Snap を1回（目撃の合図、§2）
  if (kind === 'gold') crabPlaySnap(crab);
  return crab;
}
/* 大物の出現率表（SAK-106 A2 確定値。単位は％。段階1〜5） */
const BIG_RATES = {
  1: { big: [0, 1, 2, 3, 4], max: [0, 0, 0, 0.5, 1] },
  2: { big: [2, 3, 4, 5, 6], max: [0, 0, 0.5, 1, 1.5] },
};
function rollBigKind() {
  if (!S) return null;
  const t = BIG_RATES[S.layer >= 2 ? 2 : 1];
  const i = Math.max(1, Math.min(5, S.scale)) - 1;
  const x = Math.random() * 100;
  if (x < t.max[i]) return 'max';
  if (x < t.max[i] + t.big[i]) return 'big';
  return null;
}
/* 図鑑の「いまの火力では ○発」の見立て用：最大級の大物の代表HP（アカガニ基準・K40・M込み） */
function bossMaxHp() { return Math.round(SPECIES_BY_ID.aka.hp * stageDef(S.scale).mult * 40 * (S.layer >= 2 ? 5 : 1)); }
function removeCrab(crab) {
  const A = crab.group.userData.anim;
  if (A) A.mixer.stopAllAction();
  scene.remove(crab.group);
  crabs = crabs.filter((c) => c !== crab);
  if (crab.boss) { bossObj = null; S.bossActive = false; }
}
function spawnParticles(pos, colorHex, count, big) {
  for (let i = 0; i < count; i++) {
    if (particles.length >= MAX_PARTICLES) break;
    // 2026-12-19 派手化：粒を大きく・速く・長く飛ばす。半数は平たく潰して「甲羅の破片」らしくする
    const size = big ? 0.22 + Math.random() * 0.2 : 0.1 + Math.random() * 0.12;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    if (Math.random() < 0.5) m.scale.set(1.3, 0.35, 1.3); // 破片（平たい欠け）
    m.position.copy(pos);
    scene.add(m);
    const a = Math.random() * Math.PI * 2, r = 1.6 + Math.random() * 3.6;
    particles.push({
      mesh: m,
      vel: new THREE.Vector3(Math.cos(a) * r, 2.6 + Math.random() * 4.2, Math.sin(a) * r),
      life: 0.7 + Math.random() * 0.5,
    });
  }
}
// 連鎖の波及が見える光の輪
// 2026-12-19 派手化：本輪＋少し遅れて追う二重輪＋地面の閃光（円盤）の3点セットにする。
// rings の各要素は { mesh, life, dur, delay, expand } を持つ（expand=false は閃光円盤：広がらず縮む）
let rings = [];
function spawnRing(pos, gold) {
  const color = gold ? 0xf2c230 : 0xfff6da;
  const mk = (delay, dur, expand, opacity, inner, outer) => {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(inner, outer, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, 0.06, pos.z);
    if (delay > 0) m.visible = false;
    scene.add(m);
    rings.push({ mesh: m, life: dur, dur, delay, expand });
  };
  mk(0, 0.45, true, 0.9, 0.85, 1.0);        // 本輪：連鎖半径まで広がる
  mk(0.09, 0.5, true, 0.65, 0.9, 1.0);      // 二重輪：少し遅れて追う
  // 閃光円盤：その場で明るく弾けてすぐ消える（広がらない）
  const f = new THREE.Mesh(
    new THREE.CircleGeometry(1.0, 32),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false })
  );
  f.rotation.x = -Math.PI / 2;
  f.position.set(pos.x, 0.055, pos.z);
  scene.add(f);
  rings.push({ mesh: f, life: 0.2, dur: 0.2, delay: 0, expand: false });
}
/* 連鎖の繋がり（2026-12-19 派手化）：爆発の起点から巻き込んだ個体へ、地面に帯を引いて
   「どこからどこへ伝わったか」を見せる。帯は短時間で消える */
let chainRibbons = [];
let ribbonGeo = null; // 初回使用時に作る（ハーネスの切り出し評価で THREE 未定義にならないため）
function spawnChainRibbon(from, to, gold) {
  if (!ribbonGeo) ribbonGeo = new THREE.PlaneGeometry(1, 1);
  const dx = to.x - from.x, dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;
  const m = new THREE.Mesh(ribbonGeo,
    new THREE.MeshBasicMaterial({ color: gold ? 0xf2c230 : 0xfff6da, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = -Math.atan2(dz, dx);
  m.position.set((from.x + to.x) / 2, 0.07, (from.z + to.z) / 2);
  m.scale.set(len, 0.16, 1);
  m.userData.noHit = true;
  scene.add(m);
  chainRibbons.push({ mesh: m, life: 0.26, dur: 0.26 });
}
/* POP（湧き）演出（SAK-77・§3.1）：出現の瞬間だけ出す3点セットのうち、3D側の2つ。
   拡大バウンス：スケール係数 0.2→1.18（行き過ぎ）→1.0 に約0.38秒で収まる
   （SAK-79：0.28秒→0.38秒。短すぎて目に残らなかったため）。
   歩行アニメや金カニの脈動とは競合させず、出現直後だけ baseScale への係数として掛ける
   （適用はメインループ側。金カニは脈動ブロックで合成する）。
   砂の輪：足元に輪が広がって消える（約0.5秒）。ジオメトリは全POPで使い回し、
   マテリアルだけ個々に持つ（透明度を輪ごとに変えるため）。
   色は SAK-79 で砂色（0xdcc08a）から白寄りの泡色へ変更：砂地と同系色で埋もれていたため。 */
const POP_DUR = 0.38;
function popScaleF(c) {
  const age = nowSec() - (c.bornAt || 0);
  if (age <= 0) return 0.2;
  if (age >= POP_DUR) return 1;
  if (age < 0.15) { const k = age / 0.15; return 0.2 + 0.98 * (1 - (1 - k) * (1 - k)); }
  const k = (age - 0.15) / (POP_DUR - 0.15);
  return 1.18 - 0.18 * (k * k * (3 - 2 * k));
}
let popRings = [];
const popRingGeo = new THREE.RingGeometry(0.8, 1.0, 32);
function spawnPopRing(pos, crabW) {
  const m = new THREE.Mesh(popRingGeo,
    new THREE.MeshBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(pos.x, 0.05, pos.z);
  m.userData.noHit = true;
  scene.add(m);
  // 輪の径は個体の実幅に追随（SAK-88 §5.1）：外径が 個体幅×0.6 → ×1.3 に広がる（ジオメトリ外半径1.0＝外径はスケールの2倍）
  const w = crabW || CRAB_BASE_WIDTH;
  popRings.push({ mesh: m, life: 0.5, from: w * 0.3, to: w * 0.65 });
  kdStats.pops++; // 検品用カウンタ（?debug=1 で画面表示。SAK-79）
}
/* タップの着弾リング（2026-12-23 手触り強化）：倒せなかったタップは爆発が無いため、
   「当たった場所」の手応えが粒子と数字だけに寄っていた。足元に小さく速い輪を1つ出し、
   指の下で当たったことを即時に返す。収穫時（爆発＋本輪がある時）には出さない */
let tapRings = [];
const tapRingGeo = new THREE.RingGeometry(0.86, 1.0, 32);
function spawnTapRing(pos, crabW) {
  const m = new THREE.Mesh(tapRingGeo,
    new THREE.MeshBasicMaterial({ color: 0xfff6da, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(pos.x, 0.06, pos.z);
  m.userData.noHit = true;
  scene.add(m);
  const w = crabW || CRAB_BASE_WIDTH;
  tapRings.push({ mesh: m, life: 0.22, dur: 0.22, from: w * 0.42, to: w * 0.72 });
}
/* 連鎖範囲の破線リング（判断7・推奨案②の試作。?ring=tap の時だけ出す）：
   タップした個体の足元に、その個体の連鎖半径（chainRadiusFor）の破線の輪を出し、
   約0.8秒でフェードして消す。「どこまで届くか」の欠けだけを埋め、常駐情報は増やさない。
   常時表示はしない（18匹密度と「ごちゃつき」指摘との兼ね合い。SAK-116 判断7）。
   既定（パラメータなし）では spawn 側の分岐で何も起きない */
let chainRingHints = [];
const CHAIN_RING_DUR = 0.8;
function spawnChainRingHint(crab) {
  if (!KD_RING_TAP || !scene) return;
  const r = chainRadiusFor(crab);
  const pos = crab.group.position;
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff6da, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false });
  const grp = new THREE.Group();
  const N = 16;
  for (let i = 0; i < N; i++) {
    const seg = new THREE.Mesh(
      new THREE.RingGeometry(0.93, 1.0, 3, 1, (i / N) * Math.PI * 2, (Math.PI * 2 / N) * 0.55), mat);
    seg.rotation.x = -Math.PI / 2;
    grp.add(seg);
  }
  grp.position.set(pos.x, 0.065, pos.z);
  grp.scale.setScalar(r);
  scene.add(grp);
  chainRingHints.push({ grp, mat, life: CHAIN_RING_DUR, dur: CHAIN_RING_DUR });
}
function addTrauma(v) {
  trauma = Math.min(1, trauma + v * (settings.shakeWeak ? 0.4 : 1));
}
function buzz(pattern) {
  if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) {} }
}

const FEED_LINES = [
  'カニが会議を始めました。議題は「横歩きの今後について」です。',
  'カニ経済が好調です。カニしか買っていないのに、です。',
  'カニが甲羅の手入れをしています。経済活動です。',
  '会議で「ハサミは2本で十分」が可決されました。',
  'カニが浜辺の巡回を終えました。異常はありません。カニだけでした。',
  '金カニの目撃情報が寄せられています。現場はこの浜です。',
  'カニ同士で目配せをしています。何かが決まったようです。',
];
/* ================= v3.2 演出チャンネル（DESIGN_SPEC v3.2 §0〜§4） =================
   演出はチャンネルを分け、同時に走る数を絞る。同時多発時は一番大きいイベント1つに集約する。
   優先度：専用画面（ボス撃破・転生）＞ フィーバー開会バナー ＞ 金カニ出現・消滅 ＞ 実績承認 ＞ その他notice。
   負けた通知はキューに入れず破棄する。 */
const PRIO = { EVENT: 100, FEVER: 90, GOLD: 50, ACH: 40, OTHER: 10 };
let bannerUntil = 0;   // フィーバーバナーの表示終了時刻（nowSec基準）
let bannerSeq = 0;
let eventUntil = 0;    // 専用画面の表示終了時刻
let eventShownAt = 0;
let eventSeq = 0;
function bannerActive() { return nowSec() < bannerUntil; }
function eventActive() { return nowSec() < eventUntil; }

let noticeTimer = null;
function notice(text, ms, prio) {
  // 専用画面の表示中は出さない。バナー表示中は、バナーより格下の通知を出さない（§0）
  if (eventActive()) return;
  if (bannerActive() && (prio || PRIO.OTHER) < PRIO.FEVER) return;
  const el = document.getElementById('notice-board');
  el.textContent = text; el.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.add('hidden'), ms || 3200);
}
function hideNotice() {
  clearTimeout(noticeTimer);
  document.getElementById('notice-board').classList.add('hidden');
}
// フィーバー開会バナー：見出し＋既存セリフの副題、表示2.0秒（§2）。専用画面の表示中は出さない
function showFeverBanner() {
  if (eventActive()) return;
  hideNotice();
  const el = document.getElementById('fever-banner');
  document.getElementById('fever-sub').textContent = 'フィーバー会議が招集されました。全カニ出席です。';
  el.classList.remove('hidden');
  bannerUntil = nowSec() + 2.0;
  const seq = ++bannerSeq;
  setTimeout(() => { if (seq === bannerSeq) el.classList.add('hidden'); }, 2000);
}
// 専用画面：ボス撃破と転生の結果だけ（§0・§3）。2.2秒で自動消去、0.8秒後からはタップで消せる。
// onDone は消去の瞬間に1回だけ呼ばれる（S2 の後の遷移：規模→シート、のれん分け→S8 をつなぐため）
let eventOnDone = null;
function fireEventDone() {
  const cb = eventOnDone;
  eventOnDone = null;
  if (cb) cb();
}
function showEventScreen(title, main, sub, onDone) {
  const el = document.getElementById('event-screen');
  document.getElementById('event-title').textContent = title;
  document.getElementById('event-main').textContent = main;
  document.getElementById('event-sub').textContent = sub || '';
  eventOnDone = onDone || null;
  // 格下のチャンネルはこの瞬間に全部落とす
  bannerSeq++; document.getElementById('fever-banner').classList.add('hidden'); bannerUntil = 0;
  hideNotice();
  el.classList.remove('hidden');
  document.body.classList.add('event-on'); // 専用画面の表示中は裏側の操作を止める（UI整理 §4.3）
  eventShownAt = nowSec();
  eventUntil = eventShownAt + 2.2;
  const seq = ++eventSeq;
  setTimeout(() => { if (seq === eventSeq) { el.classList.add('hidden'); eventUntil = 0; document.body.classList.remove('event-on'); fireEventDone(); } }, 2200);
}
function dismissEventScreen() {
  if (!eventActive()) return;
  if (nowSec() - eventShownAt < 0.8) return; // 表示0.8秒までは消せない
  eventSeq++;
  eventUntil = 0;
  document.getElementById('event-screen').classList.add('hidden');
  document.body.classList.remove('event-on');
  fireEventDone();
}

/* ---------- S2 結果札（規模段階の上昇。§4.4・§4.8） ----------
   規模段階は精算の確定で上がるが、札そのものは精算（S3）を閉じた直後に出す。
   精算ビューの退出（ボードへ／次の営業日へ／シートを閉じる）で pending を消費し、
   札が消えたら本来の遷移先へ進む */
let pendingScaleCard = null; // { stage, name }
const SCALE_CARD_SUB = {
  2: '木の囲いができて、生簀が2つに増えました。',
  3: '柵と浮きの列、桟橋ができました。養殖場らしくなってきました。',
  4: '大きな生簀と作業小屋が建ちました。人の営みが見える養殖場です。',
  5: '「カニ水産」の看板が上がりました。屋台の屋号と世界の規模が一致する到達点です。',
};
function showScaleCard(next) {
  const card = pendingScaleCard;
  pendingScaleCard = null;
  if (!card) { if (next) next(); return; }
  showEventScreen('規模が上がりました', card.name, SCALE_CARD_SUB[card.stage] || '', next || null);
}

/* ---------- フローティング数字（§1）：DOMプール再利用、同時12個（低負荷8個）、寿命1.4秒 ---------- */
const FLOAT_MAX_ACTIVE = LOW_POWER ? 8 : 12;
let floaterPool = [];   // {el, active, kind, value, x, y, drift, born, final}
let aggFloater = null;  // depth3以降の集約フローター（連鎖の起点に置く1個）
let chainSeq = 0;       // 連鎖ごとの通し番号。連鎖が切れたら進めて集約を締める
function initFloaters() {
  const box = document.getElementById('floaters');
  floaterPool = [];
  for (let i = 0; i < 12; i++) { // DOM総量上限：プール12個（§0）
    const el = document.createElement('div');
    el.className = 'floater hidden';
    box.appendChild(el);
    floaterPool.push({ el, active: false, kind: 'normal', value: 0, x: 0, y: 0, drift: 0, born: 0, final: false });
  }
}
function worldToScreen(pos, yOff) {
  const wrap = document.getElementById('stage-wrap');
  if (!wrap || !camera) return null;
  const rect = wrap.getBoundingClientRect();
  const v = new THREE.Vector3(pos.x, (pos.y || 0) + (yOff || 0), pos.z);
  v.project(camera);
  if (v.z > 1) return null;
  return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
}
function renderFloater(f) {
  if (f.kind === 'dmg') { f.el.textContent = fmtVal(Math.round(f.value)); return; } // ダメージ数字（SAK-88 §5.1）：「+○ドパ」と付けない
  if (f.kind === 'dmgcrit') { f.el.textContent = '会心 ' + fmtVal(Math.round(f.value)); return; } // 会心は色だけに頼らず文字を併記（SAK-88 §5.1）
  if (f.kind === 'crit') { f.el.textContent = '会心 +' + fmtVal(f.value) + 'ドパ'; return; }
  if (f.kind === 'agg') {
    f.el.innerHTML = '合計 +' + fmtVal(f.value) + 'ドパ <span class="floater-chain">' + f.chainCount + '連鎖</span>';
  } else if (f.kind === 'auto') {
    f.el.textContent = '+' + fmtVal(f.value) + '（自動）';
  } else {
    f.el.textContent = '+' + fmtVal(f.value) + 'ドパ';
  }
}
function takeFloater(kind) {
  const activeCount = floaterPool.filter((f) => f.active).length;
  if (activeCount < FLOAT_MAX_ACTIVE) {
    const f = floaterPool.find((c) => !c.active);
    if (f) { f.kind = kind; return f; }
  }
  return null;
}
function spawnFloater(x, y, value, kind) {
  let f = takeFloater(kind || 'normal');
  if (!f) {
    // プールが尽きたら最も近い既存フローターへ合算する（§1）
    let best = null, bestD = Infinity;
    floaterPool.forEach((c) => {
      if (!c.active || c.kind === 'agg') return;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD) { bestD = d; best = c; }
    });
    if (best) { best.value += value; renderFloater(best); }
    return;
  }
  f.active = true; f.value = value; f.x = x; f.y = Math.max(y, 120); // UI整理 §1.5：上端120pxの帯（ドパ表示とピルの占有域）には出さない
  f.drift = (Math.random() * 2 - 1) * 24;
  f.born = performance.now();
  f.el.className = 'floater kind-' + f.kind;
  f.el.style.left = x + 'px'; f.el.style.top = y + 'px';
  renderFloater(f);
}
// depth3以降は個別数字を出さず、連鎖の起点の集約フローターに合計し続ける（§1）
function addToAggregator(x, y, gain) {
  if (aggFloater && aggFloater.active && aggFloater.seq === chainSeq && !aggFloater.final) {
    aggFloater.value += gain;
    aggFloater.chainCount = chain;
    aggFloater.born = performance.now(); // 加算のたびに寿命を延ばす
    renderFloater(aggFloater);
    return;
  }
  const f = takeFloater('agg');
  if (!f) { // 集約すら取れない時は通常フローターへ寄せる
    spawnFloater(x, y, gain, 'normal');
    return;
  }
  f.active = true; f.value = gain; f.chainCount = chain; f.seq = chainSeq; f.final = false;
  f.x = x; f.y = Math.max(y, 120); f.drift = 0; f.born = performance.now(); // UI整理 §1.5：集約フローターも上端の帯を避ける
  f.el.className = 'floater kind-agg';
  f.el.style.left = x + 'px'; f.el.style.top = y + 'px';
  renderFloater(f);
  aggFloater = f;
}
function updateFloaters() {
  const t = performance.now();
  floaterPool.forEach((f) => {
    if (!f.active) return;
    const age = (t - f.born) / 1000;
    if (age >= 1.4) { f.active = false; f.el.className = 'floater hidden'; if (aggFloater === f) aggFloater = null; return; }
    const k = age / 1.4;
    const punch = age < 0.12 ? 1.55 - 0.55 * (age / 0.12) : 1.0; // 出現時スケールパンチ（§1。2026-12-19 派手化で 1.35→1.55 に増強）
    const yy = f.y - 72 * k;
    const xx = f.x + f.drift * Math.sin(k * Math.PI * 0.5);
    f.el.style.transform = 'translate(-50%,-50%) translate(' + (xx - f.x) + 'px,' + (yy - f.y) + 'px) scale(' + punch + ')';
    f.el.style.opacity = age > 1.1 ? String(1 - (age - 1.1) / 0.3) : '1';
  });
}

/* ---------- ティッカー（§4）：既存feed枠の位置で1行、滞在10秒、タップで送り、状態ゲート付き ---------- */
const GOLD_SPOTTED_LINE = '金カニの目撃情報が寄せられています。現場はこの浜です。';
// 新規セリフ16本は文案待ち（文系担当）。場面とゲートだけをここに定め、文案が入るまでは出さない。
// text が null の行はプールに入らない（プレースホルダー文は表示しない）。
const PENDING_TICKER_LINES = [
  { scene: '累計段階：処理数〜100',        gate: () => S.totalHarvest <= 100, text: '処理数がまだ二桁です。カニ側は様子見を続けています。' },
  { scene: '累計段階：処理数〜1,000',      gate: () => S.totalHarvest > 100 && S.totalHarvest <= 1000, text: '処理数が三桁に到達しました。記念式典は行われません。' },
  { scene: '累計段階：処理数〜1万',        gate: () => S.totalHarvest > 1000 && S.totalHarvest <= 10000, text: '処理数が四桁となりました。集計表の欄が足りなくなりました。' },
  { scene: '累計段階：処理数〜10万',       gate: () => S.totalHarvest > 10000 && S.totalHarvest <= 100000, text: '処理数が五桁になりました。報告書は三桁時代の様式のままです。' },
  { scene: '累計段階：処理数10万超',       gate: () => S.totalHarvest > 100000, text: '処理数が六桁を超えました。数えるのをやめることが決定されました。' },
  { scene: '強化所持：ハサミの握力',       gate: () => S.board.power >= 1, text: '握力の強化が完了しました。カニの挨拶が少し痛くなりました。' },
  { scene: '強化所持：爆発の巻き込み範囲', gate: () => S.board.radius >= 1, text: '爆発の範囲が拡大されました。近所のカニへの事前連絡は完了しています。' },
  { scene: '強化所持：会心のハサミ',       gate: () => S.board.crit >= 1, text: '会心の一撃が記録されました。狙っていたかどうかは不明です。' },
  { scene: '強化所持：自動カニ砲',         gate: () => S.board.auto >= 1, text: '自動カニ砲が稼働中です。見張り役のカニに仕事がなくなりました。' },
  { scene: '強化所持：会議の進行係',       gate: () => S.board.fever >= 1, text: '進行係が着任しました。会議の終わる時刻が早くなりました。' },
  { scene: '強化所持：金カニ目撃情報',     gate: () => S.board.gold >= 1, text: '金カニ専用の目撃情報ダイヤルが開設されました。混み合っています。' },
  { scene: '強化所持：偉いカニ対策班',     gate: () => S.board.boss >= 1, text: '対策班が編成されました。偉いカニへの敬語は従来どおりです。' },
  { scene: 'フィーバー累計：1回以上',      gate: () => (S.feverCount || 0) >= 1, text: 'フィーバー会議が一度開かれました。前例として記録されます。' },
  { scene: 'フィーバー累計：10回以上',     gate: () => (S.feverCount || 0) >= 10, text: 'フィーバー会議は十回目を迎えました。もはや通常会議です。' },
  { scene: '金カニバフ中専用',             gate: () => !!(buff && nowSec() < buff.until), text: '金カニの加護により収益が増えています。根拠は金色であることです。' },
  { scene: 'ボス撃破後のしばらく',         gate: () => !!(S.lastBossWinAt && Date.now() - S.lastBossWinAt < 120000), text: '偉いカニが退職しました。送別会の予定はありません。' },
];
// 金カニの出現・消滅noticeの文案も文案待ち（§2・§4）。出現は既存の目撃情報セリフを流用するので0本、
// 消滅とバフ終了は流用で賄えないため null の間は表示しない。
const GOLD_DESPAWN_LINE = '金カニは捕まらないまま姿を消しました。'; // 金カニ消滅notice（§2、SAK-41）
const GOLD_BUFF_END_LINE = '金の加護は終了しました。収益は通常に戻ります。'; // 金カニバフ終了notice（§2、SAK-41）
let tickerIdx = -1;
let tickerTimer = 0;
let tickerFirstLine = null; // 起動時の挨拶（既存文）を最初の1本として見せる
function tickerPool() {
  const pool = FEED_LINES.filter((l) => {
    if (l === GOLD_SPOTTED_LINE && buff && nowSec() < buff.until) return false; // 目撃情報は金カニ未取得の時だけ（§4）
    return true;
  });
  PENDING_TICKER_LINES.forEach((p) => { if (p.text && p.gate()) pool.push(p.text); });
  return pool;
}
function showTickerLine(text) {
  const el = document.getElementById('ticker-line');
  if (!el) return;
  el.style.opacity = '0';
  setTimeout(() => { el.textContent = text; el.style.opacity = '1'; }, 200); // 切替フェード0.4秒の前半
}
function advanceTicker() {
  if (tickerFirstLine) { const t = tickerFirstLine; tickerFirstLine = null; showTickerLine(t); return; }
  const pool = tickerPool();
  if (!pool.length) return;
  tickerIdx = (tickerIdx + 1) % pool.length;
  showTickerLine(pool[tickerIdx]);
}

/* ================= HP制の収穫モデル（SAK-82 §3.3・§3.4。I-3） =================
   火力は全て「ダメージ」に統一する。削っただけでは1ドパも入らず、
   HPを削り切った瞬間だけ収穫ドパが発生する。帰属はとどめを刺した発生源で決める */
/* 甲羅のくすみ（§3.3）：通常種はバーなし。残HPの段階を甲羅の色で出す
   （100〜67%＝通常色／66〜34%＝くすみ／33〜1%＝さらにくすみ） */
function updateDull(crab) {
  if (crab.kind !== 'normal' || !crab.group.userData.redMats) return;
  const ratio = crab.maxHp > 0 ? crab.hp / crab.maxHp : 0;
  const stage = ratio > 0.66 ? 0 : ratio > 0.33 ? 1 : 2;
  if (stage === crab.dullStage) return;
  crab.dullStage = stage;
  const f = [1, 0.72, 0.5][stage];
  const base = crab.group.userData.baseTint;
  crab.group.userData.redMats.forEach((m) => { m.color.copy(base).multiplyScalar(f); });
}
/* 収穫ドパの確定式（§3.3）：個体価値に倍率群を掛ける。実数のまま加算し、表示だけ整数部を使う */
function harvestDopaFor(crab) {
  let gain = crab.value; // 個体価値には値段係数（§2.5）まで織り込み済み
  gain *= mekiMult(crab.species.id);
  if (isFever()) gain *= feverMultBase(); // フィーバーは単価の時間（火力には掛からない）
  if (buff && nowSec() < buff.until) gain *= buff.mult;
  gain *= dexBonusMult();
  gain *= nigiwaiMult();
  gain *= prestigeMult();
  return gain;
}
/* ダメージを与える。HPが尽きたら収穫する。戻り値：収穫したら true。
   source は 'tap'／'crit'／'chain'／'auto'（とどめ帰属。§3.4） */
function applyDamage(crab, dmg, source, depth, showDmg) {
  if (!crabs.includes(crab) || crab.sinking) return false;
  // 大物バーは「最後にダメージを与えた大物」に追随する（SAK-88 §5.1）
  if (crab.boss || (crab.tier && crab.tier.id !== 'normal')) lastHitBig = crab;
  const pos = crab.group.position.clone();
  pos.y += CRAB_DIMS.h * (crab.group.userData.baseScale || 0.8) * 1.1; // 粒子と数字は甲羅の少し上から出す
  let d = dmg;
  if (crab.boss) d *= (1 + nodeLv('boss')); // 対策班の補正は全ダメージに掛かる（§3.3・SAK-87）
  crab.hp -= d;
  if (showDmg) crab.hitAt = nowSec(); // プレイヤーのタップが当たった個体：白フラッシュ＋1.15倍の跳ねの起点（SAK-88 §5.1。適用はメインループ）
  if (crab.hp > 0) {
    updateDull(crab);
    if (showDmg) {
      spawnTapRing(crab.group.position, CRAB_DIMS.w * (crab.group.userData.baseScale || 1)); // 着弾リング（手触り強化）
      spawnParticles(pos, 0xe6392b, 9, false);   // 甲羅の欠け粒子（2026-12-19 派手化で増量）
      spawnParticles(pos, 0xdcc08a, 5, false);   // 砂ぼこり（SAK-88 §5.1：削れている逐次フィードバック）
      sfxPop(0);
      addTrauma(0.18);
      // ダメージ数字：タップ位置の真上に、収穫数字とは別のレーン（少し左寄り）で出す（SAK-88 §5.1。プールは共有）
      const sp = worldToScreen(pos, 0.25);
      if (sp) spawnFloater(sp.x - 24 + (Math.random() * 12 - 6), sp.y, Math.round(d), source === 'crit' ? 'dmgcrit' : 'dmg');
    }
    hitstopUntil = Math.max(hitstopUntil, nowSec() + 0.03); // 倒せなかった場合のヒットストップ（§3.3）
    updateUI();
    return false;
  }
  harvestCrab(crab, source, depth);
  return true;
}
/* タップの入口：タップダメージ（会心はそのヒットのダメージ ×5） */
function hitCrab(crab, isCrit) {
  spawnChainRingHint(crab); // 判断7の試作（?ring=tap のみ。既定では何も起きない）
  applyDamage(crab, tapDamage() * (isCrit ? critMult() : 1), isCrit ? 'crit' : 'tap', 0, true);
}
/* 収穫：収穫されたカニは爆発し、連鎖半径内の全個体へ爆発ダメージを与える */
function harvestCrab(crab, source, depth) {
  const isCrit = source === 'crit';
  if (!crabs.includes(crab) || crab.sinking) return;
  const pos = crab.group.position.clone();
  pos.y += CRAB_DIMS.h * (crab.group.userData.baseScale || 0.8) * 1.1; // 粒子と数字は甲羅の少し上から出す
  const wasBoss = !!crab.bigKind; // 大物の収穫は精算の「大物」行へ一括計上する（旧ボス行の読み替え）
  const bigKind = crab.bigKind || null;
  const wasGold = crab.kind === 'gold';

  removeCrab(crab);
  chain++;
  chainTimer = 2.0; // 連鎖窓は計測前提の 2.0秒を実装の正とする（U-4 の裁定。SAK-99 §4.3「2.0秒固定は維持が必要」）

  // 報酬：数字の加算と表示更新を、演出より先に必ず通す（タップ→数字が追える形）
  /* 収穫ドパは §3.3 の確定式で決まる（金カニは価値を持たず、バフで報いる。§3.8）。
     累計類は仮加算（§3.10）：精算で確定するまでは S の累計に触らない */
  const gain = wasGold ? 0 : harvestDopaFor(crab);
  if (bigKind === 'max') {
    S.lastBossWinAt = Date.now();
    /* 質的ゲート（SAK-101 §5・§9-3）：最大級の大物の初撃破を立てる。
       あわせて図鑑の偉いカニエントリーも記録側として立てる（U-11：キーは現行のまま維持） */
    const g = S.gate[S.layer] || (S.gate[S.layer] = { maxBigDefeated: false });
    if (!g.maxBigDefeated) { g.maxBigDefeated = true; applyMilestones(S); }
    if (S.dex.boss && !S.dex.boss.found) {
      S.dex.boss.found = true;
      if (!S.dexUnseen.includes('boss')) S.dexUnseen.push('boss');
    }
  }
  if (bigKind && run) run.srcCount.bigDown++;
  if (run) {
    // 図鑑の仮記録（§3.10）：エントリーごとに {匹数, 最大甲幅} をラン内に積む
    const key = dexKey(crab.species.id, crab.tier.id);
    const pe = run.provDex[key] || (run.provDex[key] = { count: 0, maxCm: 0 });
    pe.count++;
    if (crab.cm > pe.maxCm) pe.maxCm = crab.cm;
    run.provDopa += gain;
    run.provHarvest++;
  }
  /* 発生源別の内訳（§3.4）：帰属はとどめを刺した発生源で決め、全行の合計はラン内ドパと必ず一致させる。
     フィーバー行だけ「フィーバー中に発生したドパ総額」として重ねて数える。
     ボス報酬はその場で加算せず、精算の「ボス撃破」行に一括計上する（§3.8） */
  if (run) {
    run.poppedRun++;
    if (chain > run.maxChain) run.maxChain = chain;
    if (isFever() && gain > 0) run.src.fever += gain;
    if (wasBoss) {
      /* ボス報酬も §3.3 の倍率群を通した額なので、金カニバフの増分は通常収穫と
         同じく金カニ行へ帰属させる（§3.3・§3.4）。増分は S.dopa 側へ移し、
         runTotalDopa（S.dopa ＋ ボス行）の合計が変わらないようにする */
      let b = gain;
      if (buff && nowSec() < buff.until && b > 0) {
        const inc = b * (1 - 1 / buff.mult);
        run.src.gold += inc; S.dopa += inc; b -= inc;
      }
      run.src.boss += b;
      run.bossResult = '撃破';
    } else {
      S.dopa += gain;
      let g = gain;
      if (buff && nowSec() < buff.until && !wasGold && g > 0) { // 金カニバフの増分は金カニ行へ帰属（§3.3・§3.4）
        const inc = g * (1 - 1 / buff.mult);
        run.src.gold += inc; g -= inc;
      }
      if (wasGold) { /* 金カニ自体の収穫は 0 ドパ。「金カニ」行はバフ増分の帰属行（§3.4） */ }
      else if (source === 'chain') { run.src.chain += g; run.srcCount.chainPopped++; }
      else if (source === 'auto') { run.src.auto += g; }
      else if (isCrit) { run.src.crit += g; run.srcCount.critHits++; }
      else { run.src.tap += g; run.srcCount.tapPopped++; }
    }
  } else {
    S.dopa += gain;
  }
  updateUI();
  saveGame(); // 変更のたびに即時保存（localStorage同期書き込み）

  // 音は数字より先に鳴らす（§1）。その直後にフローティング数字を出す
  if (isCrit) sfxCrit(); else sfxPop(depth);
  const sp = worldToScreen(pos, 0.25);
  if (sp && gain > 0) {
    const sx = sp.x + (Math.random() * 60 - 30); // 開始位置をずらして重なりを散らす（§1）
    if (depth >= 3) addToAggregator(sx, sp.y, gain); // depth3以降は集約フローターへ（§1）
    else spawnFloater(sx, sp.y, gain, isCrit ? 'crit' : source === 'auto' ? 'auto' : 'normal');
  }
  spawnRing(pos, wasGold || isFever());

  // 演出：粒子は連鎖depthで減衰させる（§1。通常カニ depth 0=18／1=14／2=10／3以降=6。
  // 2026-12-19 派手化で全体を約2倍にし、種の色の欠けも混ぜる）
  const depthCount = [18, 14, 10, 6][Math.min(depth, 3)];
  const tier = wasBoss ? 70 : wasGold ? (depth === 0 ? 40 : 20) : isCrit ? 26 : depthCount;
  spawnParticles(pos, wasGold ? 0xf2a007 : 0xe6392b, tier, wasBoss || isCrit);
  spawnParticles(pos, 0xfff3d6, Math.floor(tier / 2), false);
  if (crab.species && crab.species.tint !== 0xffffff) spawnParticles(pos, crab.species.tint, Math.floor(tier / 2), false);
  if (wasBoss || wasGold || isCrit) spawnPopRing(pos, CRAB_DIMS.w * (crab.group.userData.baseScale || 1) * 1.5); // 大物・金・会心は砂の輪も追加で弾ける
  // 連鎖カウンタを跳ねさせる（数字の側でも連鎖の伸びを見せる）
  if (chain >= 2) {
    const hc = document.getElementById('hud-chain');
    if (hc) { hc.classList.remove('chain-pop'); void hc.offsetWidth; hc.classList.add('chain-pop'); }
  }
  addTrauma(wasBoss ? 0.85 : wasGold ? 0.5 : 0.3);
  hitstopUntil = Math.max(hitstopUntil, nowSec() + (wasBoss ? 0.1 : isCrit ? 0.05 : 0.03));
  if (bigKind === 'max') {
    buzz([200, 100, 200]);
    // 最大級の撃破は専用画面で見せる（§4.4）。金額の正は精算に置き、札では「精算で計上」と明記する
    showEventScreen('最大級の大物を仕留めました', '+' + fmtVal(gain) + 'ドパ',
      '報酬は精算で計上します。浜の記録にも残りました。');
    sfxFever(); // 既存ジングルの流用（新規合成はしない、§2）
  }

  if (wasGold) {
    const table = [{ m: 2, d: 15 }, { m: 3, d: 12 }, { m: 5, d: 10 }];
    const pick = table[Math.floor(Math.random() * table.length)];
    buff = { mult: pick.m, until: nowSec() + pick.d, endNotified: false };
    sfxGold();
    notice('金カニ効果：×' + pick.m + '（' + pick.d + '秒間）。カニたちがざわついています。', 3200, PRIO.GOLD);
  }

  // フィーバー予告：発動1つ手前の連鎖の瞬間だけスロー＋ズーム（1回のフィーバーにつき1回、§2）
  if (chain === feverChainNeed() - 1 && !isFever()) {
    slowUntil = nowSec() + (LOW_POWER ? 0.2 : 0.3);
  }
  if (chain >= feverChainNeed() && !isFever()) {
    feverUntil = nowSec() + feverDuration();
    S.feverCount = (S.feverCount || 0) + 1;
    if (run) run.srcCount.feverRuns++;
    sfxFever(); buzz([60, 40, 60, 40, 120]);
    showFeverBanner();
    // 開会の弾け（2026-12-19 派手化）：場の中心で金の輪と粒が大きく弾ける
    spawnRing(new THREE.Vector3(0, 0, -0.5), true);
    spawnParticles(new THREE.Vector3(0, 0.8, -0.5), 0xf2c230, 36, true);
    spawnParticles(new THREE.Vector3(0, 0.8, -0.5), 0xfff3d6, 18, false);
    // フィーバー開会の合図：表示中の通常カニ全匹が Snap を1回鳴らす（見た目改訂 §2）
    crabs.forEach((c) => { if (c.kind === 'normal') crabPlaySnap(c); });
  }


  /* 爆発ダメージの連鎖（§3.4）：半径もダメージも depth で減衰しない。
     連鎖の切れ目は半径とHPだけに置く */
  const r = chainRadiusFor(crab);
  const expDmg = explosionDamage();
  const neighbors = crabs.filter((c) => !c.sinking && c.group.position.distanceTo(pos) <= r + (c.boss ? 1 : 0));
  /* 質的変化「連鎖の伝播」（SAK-105 の代表形を実装形として固定）：購入時は同種のカニを
     優先して伝播する（着弾順を同種→他種に並べ替える。半径・ダメージは変えない） */
  if (S.qualitative && S.qualitative.chainSpread && crab.species) {
    const sid = crab.species.id;
    neighbors.sort((a, b) => ((b.species && b.species.id === sid) ? 1 : 0) - ((a.species && a.species.id === sid) ? 1 : 0));
  }
  neighbors.forEach((n, i) => {
    spawnChainRibbon(pos, n.group.position, wasGold || isFever()); // 伝播の帯は即時に引く（ダメージの着弾とほぼ同時に目に入る）
    setTimeout(() => applyDamage(n, expDmg, 'chain', depth + 1, false), 70 * (i + 1));
  });

  checkAchievements();
  updateUI();
}

// ================= 実績 =================
const ACHIEVEMENTS = [
  { id: 'p10',   name: '新人研修修了',       desc: 'カニを10匹処理した。研修は以上です。',        hint: 'ヒント：カニを合計10匹タップすると承認されます。', test: () => S.totalHarvest >= 10 },
  { id: 'p100',  name: 'カニ経済の担い手',   desc: 'カニを100匹処理した。経済は回っています。',  hint: 'ヒント：カニを合計100匹処理すると昇進します。', test: () => S.totalHarvest >= 100 },
  { id: 'p1000', name: 'カニ長者',           desc: 'カニを1,000匹処理した。長者番付に載るのはカニだけです。', hint: 'ヒント：カニを合計1,000匹処理すると番付に載ります。', test: () => S.totalHarvest >= 1000 },
  { id: 'd1m',   name: '会議室の主',         desc: '総ドパ100万到達。会議室はあなたのものです。カニの許可は取れています。', hint: 'ヒント：総ドパが100万に届くと会議室がもらえます。', test: () => S.totalDopa >= 1e6 },
  { id: 'reb1',  name: '生まれ直したカニ',   desc: '1回転生した。前世の記憶はハサミの感触だけ残っています。', hint: 'ヒント：事務所で1回転生すると承認されます。', test: () => S.stones >= 1 },
];
function checkAchievements() {
  ACHIEVEMENTS.forEach((a) => {
    if (!S.ach[a.id] && a.test()) {
      S.ach[a.id] = true;
      // 承認表示は精算画面に集約する（SESSION_SPEC §3・§5.4）。ラン中の notice 乱発を防ぐ
      pendingAch.push(a);
      renderAchievements();
    }
  });
}
function renderAchievements() {
  const box = document.getElementById('achievements');
  box.innerHTML = '';
  // 空の時（§4.7 S7）：実績の定義が無い時はこの1行だけを出す
  if (!ACHIEVEMENTS.length) {
    box.innerHTML = '<div class="ach-empty">まだ承認された実績はありません。</div>';
    return;
  }
  ACHIEVEMENTS.forEach((a) => {
    const div = document.createElement('div');
    const unlocked = !!S.ach[a.id];
    div.className = 'ach-row' + (unlocked ? '' : ' locked');
    // 未解放は名前を伏せ、その実績専用のヒント文そのものを主表示にする
    // （読めない黒塗りや「？？？」の同文繰り返しにしない。承認待ちは赤い判子で示す）
    div.innerHTML = unlocked
      ? '<span class="ach-name">' + a.name + '</span><div class="ach-desc">' + a.desc + '</div>'
      : '<span class="ach-stamp">未承認</span><div class="ach-hint-main">' + a.hint + '</div>';
    box.appendChild(div);
  });
}

// ================= UI =================
// ノード単体の効果量（§3.7 の効果式そのまま）：詳細パネルの3段表示の①に使う。
// 相乗・軸完成・式内連動の分は入れない（それは②③で別に数字を出す）
function effectParts(id, lv) {
  switch (id) {
    case 'power':  return { label: 'タップ火力', value: fmtVal((1 + lv * 2) * fireMult() * permFireMult()) + 'ダメージ' };
    case 'radius': return { label: '連鎖半径', value: (2.1 + lv * 0.35).toFixed(1) };
    case 'crit':   return { label: '会心', value: '率 ' + fmtVal(Math.min(0.05 + lv * 0.03, 0.5) * 100) + '%・ダメージ ×5' };
    case 'auto':   return { label: '自動', value: '毎秒 ' + fmtVal(lv * (1 + nodeLv('power') * 2) * fireMult() * 0.35) + 'ダメージ' };
    case 'powder': return { label: '爆発ダメージ', value: '×' + fmtVal(1 + 0.25 * lv) };
    case 'spring': return { label: '補充間隔', value: '×' + fmtVal(1 - 0.05 * lv) };
    case 'prep':   return { label: '仕込み', value: lv <= 0 ? 'なし' : '開店から ' + lv + '秒間、キープ先行' };
    case 'hours':  return { label: '営業時間', value: fmtVal(runBaseDuration() + 2 * lv) + '秒' };
    case 'beckon': return { label: 'ラストオーダー補充', value: lv >= 1 ? '後半値まで続く' : '止まる' };
    case 'lure':   return { label: '群れサイズ', value: '+' + lv + '匹／群れ' };
    case 'fever':  return { label: 'フィーバー', value: '×' + fmtVal(3 + lv * 0.5) + '・' + fmtVal(10 + lv * 1.5) + '秒' };
    case 'gold':   return { label: '金カニ出現', value: fmtVal((0.02 + lv * 0.008) * 100) + '%' };
    case 'nest':   return { label: '金カニ寿命', value: '+' + fmtVal(1.5 * lv) + '秒' };
    case 'regular': return { label: '注文ボーナス', value: '×' + fmtVal(1.5 + 0.1 * lv) };
    case 'appraise': return { label: '大・特大の出現率', value: '大 +' + fmtVal(2 * lv) + '%／特大 +' + fmtVal(1 * lv) + '%' };
    case 'newsign': return { label: '未発見の出現ウェイト', value: '×' + (1 + lv) };
    case 'boss':   return { label: 'ボスへの効き', value: 'ダメージ ×' + (1 + lv) };
    case 'shelf':  return { label: '図鑑ボーナス単価', value: lv >= 1 ? '+2%／エントリー' : '+1%／エントリー' };
  }
  return { label: '', value: '' };
}
/* 盤面の状態（board）から導出される実効値の一覧（§3.3・§3.7）。
   詳細パネルの②③（サマリーの変化／相乗で動く数字）の前→後は、実盤面と仮盤面の
   この一覧の差分で出す。実ゲーム側の計算式と一致させること（ハーネスで照合） */
function derivedStats(board) {
  const lv = (id) => board[id] || 0;
  const tapPure = (1 + lv('power') * 2) * fireMult();
  const tap = tapPure * (axisCompleteB(board, 'power') ? 1.1 : 1);
  const explosion = tap * (1 + 0.25 * lv('powder')) * (lv('power') >= 1 && lv('powder') >= 1 ? 1.25 : 1);
  const auto = lv('auto') * tap * 0.35;
  const radius = 2.1 + 0.35 * lv('radius') + (lv('spring') >= 1 && lv('radius') >= 1 ? 0.2 : 0);
  let refill = REFILL_BASE * refillStageMult();
  if (lv('spring') > 0) refill *= 1 - (S.place.spring === 'center' ? 0.05 : 0.025) * lv('spring');
  refill = Math.max(refill, REFILL_FLOOR);
  const gdef = stageDef(S.scale);
  const groupBonus = lv('lure') + (axisCompleteB(board, 'growth') ? 1 : 0);
  let dexPer = 0.01;
  if (axisCompleteB(board, 'collection')) dexPer = 0.015;
  if (lv('shelf') >= 1) dexPer = 0.02;
  let big = S.scale >= 2 ? 0.05 * (S.scale - 1) : 0;
  let huge = S.scale >= 5 ? 0.06 : S.scale >= 4 ? 0.03 : 0;
  big += 0.02 * lv('appraise');
  huge += 0.01 * lv('appraise');
  if (lv('appraise') >= 1 && lv('newsign') >= 1) huge += 0.01;
  let orderBonus = 1.5 + 0.1 * lv('regular');
  if (axisCompleteB(board, 'efficiency')) orderBonus += 0.1;
  orderBonus = Math.min(orderBonus, 2.1);
  const totalLv = ALL_NODE_IDS.reduce((sum, id) => sum + (board[id] || 0), 0);
  return [
    { key: 'refill', axis: 'growth', label: '補充間隔', text: refill.toFixed(1) + '秒' },
    { key: 'group', axis: 'growth', label: '群れサイズ', text: (gdef.group[0] + groupBonus) + '〜' + (gdef.group[1] + groupBonus) + '匹' },
    { key: 'runtime', axis: 'growth', label: '営業時間', text: (runBaseDuration() + 2 * lv('hours')) + '秒' },
    { key: 'tap', axis: 'power', label: 'タップ火力', text: fmtVal(tap) },
    { key: 'explosion', axis: 'power', label: '爆発ダメージ', text: fmtVal(explosion) },
    { key: 'radius', axis: 'power', label: '連鎖半径', text: radius.toFixed(1) },
    { key: 'crit', axis: 'power', label: '会心率', text: fmtVal(Math.min(0.05 + lv('crit') * 0.03, 0.5) * 100) + '%' },
    { key: 'auto', axis: 'power', label: '自動', text: '毎秒 ' + fmtVal(auto) },
    { key: 'fever', axis: 'efficiency', label: 'フィーバー', text: '×' + fmtVal(3 + lv('fever') * 0.5) + '・' + fmtVal(10 + lv('fever') * 1.5) + '秒' },
    { key: 'goldrate', axis: 'efficiency', label: '金カニ出現率', text: fmtVal((0.02 + lv('gold') * 0.008 + (lv('nest') >= 1 && S.place.nest !== 'center' ? 0.004 : 0)) * 100) + '%' },
    { key: 'goldlife', axis: 'efficiency', label: '金カニ寿命', text: fmtVal(13 + (lv('nest') >= 1 ? (S.place.nest === 'center' ? 1.5 : 0.75) * lv('nest') : 0)) + '秒' },
    { key: 'orderbonus', axis: 'efficiency', label: '注文ボーナス', text: '×' + fmtVal(orderBonus) },
    { key: 'dexbonus', axis: 'collection', label: '図鑑ボーナス', text: '+' + Math.round(dexPer * dexDiscoveredCount() * 100) + '%（単価 +' + fmtVal(dexPer * 100) + '%）' },
    { key: 'sizerates', axis: 'collection', label: '大・特大の出現率', text: '大 ' + fmtVal(big * 100) + '%／特大 ' + fmtVal(huge * 100) + '%' },
    { key: 'bossdmg', axis: 'collection', label: 'ボスへのダメージ', text: '×' + (1 + lv('boss')) },
    { key: 'nigiwai', axis: null, label: '賑わい', text: '+' + Math.round(Math.min(0.10, 0.01 * Math.floor(totalLv / 10)) * 100) + '%（総Lv ' + totalLv + '）' },
  ];
}
/* 軸サマリー帯の値（§4.6）：軸ごとに主値＋副値。購入前後の比較にも使う */
function axisSummary(board) {
  const st = {};
  derivedStats(board).forEach((s) => { st[s.key] = s.text; });
  const lv = (id) => board[id] || 0;
  const gdef = stageDef(S.scale);
  const nextStage = SCALE_STAGES[S.scale] || null;
  return {
    growth: { main: '補充 ' + st.refill, sub: '群れ ' + st.group + '・キープ ' + gdef.keep[0] + '／' + gdef.keep[1] + '匹' },
    power: { main: 'タップ ' + st.tap, sub: '爆発 ' + st.explosion + '・自動 ' + st.auto.replace('毎秒 ', '') + '／秒' },
    efficiency: { main: '変換 ×85', sub: '注文 ' + st.orderbonus + '・フィーバー ×' + fmtVal(3 + lv('fever') * 0.5) },
    collection: { main: '図鑑 ' + dexDiscoveredCount() + '／20', sub: st.dexbonus.split('（')[0] + '・' + (nextStage ? '次の規模まで あと' + Math.max(0, nextStage.threshold - (S.layerInner ? S.layerInner.harvest : S.totalHarvest)) + '匹' : 'カニ水産に到達') },
  };
}
/* ================= S4 ノードボード（§4.6・デザイン画像 S4） =================
   軸サマリー帯＋養殖場マップ盤面＋詳細パネル。盤面は1画面固定・スクロールなし。
   ノードは U6 丸札（軸）→ U7 ピクト → U8 状態オーバーレイの順に重ねる（フェーズB README） */
let boardSel = 'power';       // 選択中のノードID
let buyFlash = null;          // 購入直後の結果表示（§4.6：2.2秒だけパネルが結果表示に替わる）
let buyFlashTimer = null;
function nodeUnlockText(n) {
  if (!n.unlock) return '';
  if (n.unlock.rank) return '祭りランク ' + n.unlock.rank + ' 到達で解禁';
  if (n.unlock.dex) return '図鑑 ' + n.unlock.dex + 'エントリー発見で解禁';
  return '「' + NODE_BY_ID[n.unlock.id].name + '」Lv.' + n.unlock.lv + ' で解禁';
}
function renderBoard() {
  const barYp = document.getElementById('board-bar-yp');
  if (barYp) barYp.textContent = 'お金 ' + fmtInt(S.money) + '円';
  renderAxisSummary();
  renderBoardMap();
  renderNodePanel();
}
/* 軸サマリー帯（§4.6）：4列グリッド。軸名＋主値（大きく）＋副値。軸完成時は列に藍の印 */
function renderAxisSummary() {
  const el = document.getElementById('axis-summary');
  if (!el) return;
  const sum = axisSummary(activeBoard());
  el.innerHTML = AXES.map((a) => {
    const s = sum[a.id];
    const done = axisComplete(a.id);
    return '<div class="axis-col' + (done ? ' complete' : '') + '">' +
      '<div class="axis-name"><img class="axis-icon" src="assets/parts/' + a.u10 + '" alt="">' + a.name +
      (done ? '<span class="axis-done">軸完成</span>' : '') + '</div>' +
      '<div class="axis-main">' + s.main + '</div>' +
      '<div class="axis-sub">' + s.sub + '</div></div>';
  }).join('');
}
/* 盤面：ゾーン名札（U11）＋線（U9）＋ノード丸札。線はノード中心を実測して引く */
const ZONE_POS = {
  efficiency: { left: '50%', top: '2px', transform: 'translateX(-50%)' },
  growth: { left: '4px', bottom: '4px' },
  power: { right: '4px', top: '4px' },
  collection: { left: '50%', bottom: '4px', transform: 'translateX(-50%)' },
};
function renderBoardMap() {
  const zones = document.getElementById('board-zones');
  const box = document.getElementById('board-nodes');
  if (!zones || !box) return;
  zones.innerHTML = AXES.map((a) => {
    const p = ZONE_POS[a.id];
    const style = Object.keys(p).map((k) => k + ':' + p[k]).join(';');
    return '<div class="zone-tag" style="' + style + '"><img src="assets/parts/' + a.u11 + '" alt="">' +
      '<span class="zone-name">' + a.name + '</span></div>';
  }).join('');
  box.innerHTML = '';
  NODES.forEach((n) => {
    const lv = nodeLv(n.id);
    const unlocked = nodeUnlocked(n);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bnode' + (boardSel === n.id ? ' selected' : '') + (!unlocked ? ' locked' : '');
    btn.style.left = n.pos[0] + '%';
    btn.style.top = n.pos[1] + '%';
    btn.setAttribute('aria-label', n.name + ' Lv.' + lv);
    let state = '';
    if (!unlocked) state = '<img class="bnode-state" src="assets/parts/U8_locked.png" alt="">';
    else {
      if (lv >= n.max) state += '<img class="bnode-state" src="assets/parts/U8_maximum.png" alt="">';
      else if (lv >= 1) state += '<img class="bnode-state" src="assets/parts/U8_owned.png" alt="">';
      else state += '<img class="bnode-state" src="assets/parts/U8_available.png" alt="">';
      if (boardSel === n.id) state += '<img class="bnode-state" src="assets/parts/U8_selected.png" alt="">';
    }
    btn.innerHTML = '<img class="bnode-base" src="assets/parts/' + AXIS_BY_ID[n.axis].u6 + '" alt="">' +
      '<img class="bnode-pict" src="assets/parts/' + n.pict + '" alt="">' + state +
      '<span class="bnode-name">' + (n.short || n.name) + (lv > 0 ? ' Lv.' + lv : '') + '</span>';
    btn.addEventListener('click', () => {
      boardSel = n.id; buyFlash = null; renderBoardMap(); renderNodePanel();
      // I-17：ボードはシート内で縦に長く、購入ボタンが初期表示の外（下）にあった。
      // ノードを選んだら詳細パネルが視界に入る位置までシート本文を寄せ、
      // 「選ぶ→スクロールして探す→買う」の往復をなくす
      const panel = document.getElementById('node-panel');
      // smooth だとタップ操作と競合してアニメーションが打ち消されることがあるため、即時スクロールにする
      if (panel) panel.scrollIntoView({ behavior: 'auto', block: 'end' }); // パネルの末尾（購入ボタン）まで見える位置にする
    });
    box.appendChild(btn);
  });
  requestAnimationFrame(drawBoardLines);
}
/* 線の描画：前提線（軸内＝紐／軸間＝道）と相乗線（朱の二重線）。
   相乗線は未点灯でも薄く出し、点灯で朱く太くする（先が見える形） */
function drawBoardLines() {
  const map = document.getElementById('board-map');
  const layer = document.getElementById('board-lines');
  if (!map || !layer) return;
  const W = map.clientWidth, H = map.clientHeight;
  if (!W || !H) return;
  const center = (id) => {
    const n = NODE_BY_ID[id];
    return { x: n.pos[0] / 100 * W, y: n.pos[1] / 100 * H };
  };
  const mk = (p, q, img, h, opacity) => {
    const dx = q.x - p.x, dy = q.y - p.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    return '<div class="board-line" style="left:' + p.x + 'px;top:' + (p.y - h / 2) + 'px;width:' + len +
      'px;height:' + h + 'px;opacity:' + opacity + ';transform:rotate(' + ang + 'deg);background-image:url(assets/parts/' + img + ')"></div>';
  };
  let html = '';
  NODE_EDGES.forEach((e) => {
    // I-17：線のごちゃつき対策。選択中ノードに接する線だけ濃く（0.85）、他は薄く（0.30）して
    // 盤面の情報の優先順位を作る。線の本数と前提関係の見せ方（先が見える形）は変えない
    const hot = e.from === boardSel || e.to === boardSel;
    html += mk(center(e.from), center(e.to), e.type === 'path' ? 'U9_path.png' : 'U9_rope.png', e.type === 'path' ? 10 : 14, hot ? 0.9 : 0.45); // SAK-115：非選択線の視認性を底上げ（0.30→0.45。I-17 の濃淡の優先順位は維持）
  });
  SYNERGIES.forEach((s) => {
    if (s.a === 'appraise' && s.b === 'newsign') return; // 前提線と重なるペアは、点灯時に結び目札だけ重ねる
    html += mk(center(s.a), center(s.b), 'U9_synergy.png', 15, synergyActive(s) ? 1 : 0.3); // SAK-115：未点灯の相乗線も底上げ（0.2→0.3）
  });
  layer.innerHTML = html;
  // 目利きの勘（appraise×newsign）が点灯したら、前提線の中央に結び目を重ねる
  const kan = SYNERGIES[2];
  if (synergyActive(kan)) {
    const p = center(kan.a), q = center(kan.b);
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    layer.innerHTML += '<img class="synergy-knot" src="assets/parts/U9_synergy.png" alt="" style="left:' + (mx - 24) + 'px;top:' + (my - 8) + 'px">';
  }
}
/* 詳細パネル（§4.6）：名前＋Lv／desc／3段表示（①単体 前→後 ②サマリーの変化 ③相乗で動く他軸の数字）。
   価格は購入ボタンの中にだけ出す。購入直後の2.2秒は結果表示に切り替わる */
function renderNodePanel() {
  const el = document.getElementById('node-panel');
  if (!el) return;
  const n = NODE_BY_ID[boardSel] || NODES[0];
  const lv = nodeLv(n.id);
  // 購入直後の結果表示（同じパネルが 2.2 秒だけ切り替わる）
  if (buyFlash && buyFlash.id === n.id && Date.now() - buyFlash.at < 2200) {
    el.innerHTML = '<div class="panel-head"><span class="panel-name">' + n.name + '</span>' +
      '<span class="panel-lv">Lv.' + buyFlash.before + ' → ' + buyFlash.after + '</span></div>' +
      '<div class="panel-changes">' + buyFlash.lines.map((t) => '<div>' + t + '</div>').join('') + '</div>' +
      '<div class="panel-desc">' + n.desc + '</div>';
    return;
  }
  const unlocked = nodeUnlocked(n);
  const maxed = lv >= n.max;
  let html = '<div class="panel-head"><span class="panel-name">' + n.name + '</span>' +
    '<span class="panel-lv">Lv.' + lv + '／最大 ' + n.max + '</span>' +
    '<span class="panel-axis"><img class="axis-icon" src="assets/parts/' + AXIS_BY_ID[n.axis].u10 + '" alt="">' + AXIS_BY_ID[n.axis].name + '軸</span></div>' +
    '<div class="panel-desc">' + n.desc + '</div>';
  if (!unlocked) {
    const eff = effectParts(n.id, 1);
    html += '<div class="panel-locked">解禁条件：' + nodeUnlockText(n) + '</div>' +
      '<div class="panel-step">買えるようになると：' + eff.label + ' ' + eff.value + '</div>';
  } else if (maxed) {
    const eff = effectParts(n.id, lv);
    html += '<div class="panel-step">いま：' + eff.label + ' ' + eff.value + '</div>' +
      '<div class="panel-locked">最大 Lv です</div>';
  } else {
    const after = Object.assign({}, activeBoard());
    after[n.id] = lv + 1;
    const effB = effectParts(n.id, lv), effA = effectParts(n.id, lv + 1);
    html += '<div class="panel-step">① ' + effA.label + '　' + effB.value + ' → ' + effA.value + '</div>';
    // ② サマリーの変化（自軸の帯の主値・副値）
    const sumB = axisSummary(activeBoard())[n.axis], sumA = axisSummary(after)[n.axis];
    const sumLines = [];
    if (sumB.main !== sumA.main) sumLines.push(sumB.main + ' → ' + sumA.main);
    if (sumB.sub !== sumA.sub) sumLines.push(sumB.sub + ' → ' + sumA.sub);
    if (sumLines.length) html += '<div class="panel-step">② サマリー　' + sumLines.join('／') + '</div>';
    // ③ 相乗・連動で動く数字（サマリーに載らない実効値の差分＋相乗の点灯＋軸完成）
    const stB = derivedStats(activeBoard()), stA = derivedStats(after);
    const covered = { growth: ['refill', 'group'], power: ['tap', 'explosion', 'auto'], efficiency: ['orderbonus', 'fever'], collection: ['dexbonus'] }[n.axis];
    const lines = [];
    stA.forEach((s, i) => {
      if (s.text === stB[i].text) return;
      if (covered.includes(s.key)) return; // 自軸サマリーに載る数字は②で出した
      if (s.label === effA.label) return; // ノード単体の効果そのものは①で出した
      lines.push(s.label + ' ' + stB[i].text + ' → ' + s.text);
    });
    SYNERGIES.forEach((s) => {
      if (!synergyActive(s, activeBoard()) && synergyActive(s, after)) lines.push('相乗「' + s.name + '」点灯：' + s.desc);
    });
    AXES.forEach((a) => {
      if (!axisCompleteB(activeBoard(), a.id) && axisCompleteB(after, a.id)) lines.push(a.name + '軸 完成！');
    });
    if (lines.length) html += '<div class="panel-step">③ ' + lines.join('／') + '</div>';
    const cost = nodeCost(n);
    html += '<button type="button" class="tag-buy panel-buy"' + (S.money < cost ? ' disabled' : '') + '>' + fmt(cost) + ' 円で購入</button>';
  }
  if (n.place && lv >= 1) html += '<button type="button" class="panel-place" id="btn-to-place">置き場所を変える</button>';
  el.innerHTML = html;
  const buy = el.querySelector('.panel-buy');
  if (buy) buy.addEventListener('click', () => buyNode(n));
  const toPlace = el.querySelector('#btn-to-place');
  if (toPlace) toPlace.addEventListener('click', () => {
    placeTarget = n.id; placeCandidate = null; // S5 は選んだノードの配置から開く（§4.6 の導線）
    document.getElementById('board-main').classList.add('hidden');
    document.getElementById('place-view').classList.remove('hidden');
    renderPlacement();
  });
}
/* 購入の確定（§4.6）：お金→Lv→配置の解放状態。フィードバックは詳細パネルの結果表示で見せる */
function buyNode(n) {
  const cost = nodeCost(n);
  if (S.money < cost || nodeLv(n.id) >= n.max || !nodeUnlocked(n)) return;
  const lvBefore = nodeLv(n.id);
  const stB = derivedStats(activeBoard());
  S.money -= cost; activeBoard()[n.id]++;
  if (n.place) S.placeUnlocked[n.id] = true; // 配置の解放状態は購入で立ち、のれん分け後も残る（§5.1）
  const stA = derivedStats(activeBoard());
  const lines = [];
  const effB = effectParts(n.id, lvBefore), effA = effectParts(n.id, lvBefore + 1);
  lines.push(effA.label + ' ' + effB.value + ' → ' + effA.value);
  stA.forEach((s, i) => { if (s.text !== stB[i].text && s.label !== effA.label) lines.push(s.label + ' ' + stB[i].text + ' → ' + s.text); });
  SYNERGIES.forEach((s) => {
    const before = (activeBoard()[s.a] - (s.a === n.id ? 1 : 0) >= 1) && (activeBoard()[s.b] - (s.b === n.id ? 1 : 0) >= 1);
    if (!before && synergyActive(s)) lines.push('相乗「' + s.name + '」点灯：' + s.desc);
  });
  buyFlash = { id: n.id, before: lvBefore, after: lvBefore + 1, at: Date.now(), lines };
  sfxBuy();
  renderBoard(); updateUI(); saveGame();
  syncAutoWorker();
  clearTimeout(buyFlashTimer);
  buyFlashTimer = setTimeout(() => { buyFlash = null; renderNodePanel(); }, 2300);
}
/* ================= S6 図鑑（§4.7・デザイン画像 S6） =================
   図鑑ボーナス帯（U5 旗に生テキスト）→種類ごとの行。ポートレートは U1 を 72px 級で出す
   （SAK-88 §5.4：56px→72px、行高 92px）。未発見はシルエット＋出現条件 */
const DEX_PORTRAITS = { hime: 'U1_hime.png', aka: 'U1_red.png', mikan: 'U1_mikan.png', beni: 'U1_beni.png', numa: 'U1_numa.png', murasaki: 'U1_murasaki.png', gold: 'U1_gold.png', boss: 'U1_boss.png' };
/* 図鑑の「いまの火力では ○発」（§3.5）：実効発数 = ceil(個体HP ÷ (タップダメージ × (1＋会心率×4))) */
function dexHits(hp, bossTarget) {
  let dmg = tapDamage() * (1 + critChance() * 4);
  if (bossTarget) dmg *= (1 + nodeLv('boss'));
  return Math.max(1, Math.ceil(hp / dmg));
}
function refreshDexBadge() {
  const badge = document.getElementById('dex-badge');
  if (!badge || !S) return;
  const n = (S.dexUnseen || []).length;
  badge.textContent = n > 0 ? String(n) : '';
  badge.classList.toggle('hidden', n === 0);
}
function renderDex() {
  const band = document.getElementById('dex-band');
  const list = document.getElementById('dex-list');
  if (!band || !list) return;
  const found = dexDiscoveredCount();
  const pct = Math.round((dexBonusMult() - 1) * 100);
  const nextStage = SCALE_STAGES[S.scale] || null;
  band.innerHTML = '<span>発見 <b>' + found + '／20</b></span><span class="dex-band-sep">／</span>' +
    '<span>図鑑ボーナス <b>+' + pct + '%</b> 適用中</span><span class="dex-band-sep">／</span>' +
    (nextStage
      ? '<span>次の規模まで <b>あと' + Math.max(0, nextStage.threshold - (S.layerInner ? S.layerInner.harvest : S.totalHarvest)) + '匹</b></span>'
      : '<span><b>カニ水産</b>に到達</span>');
  const unseen = new Set(S.dexUnseen || []);
  const isFresh = (speciesId) => SIZE_TIERS.some((t) => unseen.has(dexKey(speciesId, t.id))) || unseen.has(speciesId);
  let html = '';
  SPECIES.forEach((sp) => {
    const entries = SIZE_TIERS.map((t) => S.dex[dexKey(sp.id, t.id)] || { found: false, count: 0, maxCm: 0 });
    const anyFound = entries.some((e) => e.found);
    const total = entries.reduce((s, e) => s + e.count, 0);
    const maxCm = Math.max.apply(null, entries.map((e) => e.maxCm));
    const appears = S.scale >= sp.stage;
    html += '<div class="dex-row' + (isFresh(sp.id) ? ' fresh' : '') + '">';
    html += '<div class="dex-portrait"><img src="assets/parts/' + DEX_PORTRAITS[sp.id] + '" alt=""' + (anyFound ? '' : ' class="dex-silhouette"') + '>' +
      (!anyFound ? '<img class="dex-unknown" src="assets/parts/U2_unknown_tag.png" alt="">' : '') + '</div>';
    html += '<div class="dex-main">';
    if (anyFound) {
      html += '<div class="dex-name">' + sp.name + '<span class="dex-base">硬さ＝値段 ' + sp.hp + 'ドパ</span></div>';
      html += '<div class="dex-stamps">' + entries.map((e, i) => {
        const t = SIZE_TIERS[i];
        if (t.id === 'huge' && e.found) return '<span class="dex-stamp found"><img class="dex-stamp-img" src="assets/parts/U3_extra_large_stamp.png" alt="">特大</span>';
        return '<span class="dex-stamp' + (e.found ? ' found' : '') + '"><span class="dex-dot"></span>' + (t.name || '通常') + '</span>';
      }).join('') + '</div>';
      html += '<div class="dex-nums">累計 ' + fmtInt(total) + '匹 ／ 最大 甲幅' + (maxCm > 0 ? maxCm.toFixed(1) + 'cm' : '—') + '</div>';
      html += '<div class="dex-nums">いまの火力では ' + dexHits(crabStats(sp.id, 'normal', S.scale).hp, false) + '発 ／ ' +
        (total >= 100 ? '目利き +10% 適用中' : '目利きまで あと' + (100 - total) + '匹') + '</div>';
    } else {
      html += '<div class="dex-name unknown">？？？ガニ</div>';
      html += '<div class="dex-stamps">' + SIZE_TIERS.map((t) => '<span class="dex-stamp"><span class="dex-dot"></span>' + (t.name || '通常') + '</span>').join('') + '</div>';
      html += '<div class="dex-nums">累計 0匹 ／ 最大 甲幅—</div>';
      html += '<div class="dex-nums">' + (appears ? 'まだ見つかっていません' : '規模段階' + sp.stage + '（' + stageDef(sp.stage).name + '）から') + '</div>';
    }
    html += '</div></div>';
  });
  // 金カニ・偉いカニは段階印を持たず「特別」の1印だけ（§4.7）
  const specials = [
    { id: 'gold', name: '金カニ', cond: 'まれに出現（目撃情報で確率アップ）', hits: () => dexHits(GOLD_DEF.hp, false), tail: '特別なカニ（収穫でバフ）' },
    { id: 'boss', name: '偉いカニ', cond: '最大級の大物を仕留めると記録されます', hits: () => dexHits(bossMaxHp(), true), tail: '対策班込みの発数' },
  ];
  specials.forEach((sp) => {
    const e = S.dex[sp.id] || { found: false, count: 0, maxCm: 0 };
    html += '<div class="dex-row' + (unseen.has(sp.id) ? ' fresh' : '') + '">';
    html += '<div class="dex-portrait"><img src="assets/parts/' + DEX_PORTRAITS[sp.id] + '" alt=""' + (e.found ? '' : ' class="dex-silhouette"') + '>' +
      (!e.found ? '<img class="dex-unknown" src="assets/parts/U2_unknown_tag.png" alt="">' : '') + '</div>';
    html += '<div class="dex-main">';
    html += '<div class="dex-name' + (e.found ? '' : ' unknown') + '">' + (e.found ? sp.name : '？？？ガニ') + '<span class="dex-special">☆ 特別</span></div>';
    if (e.found) {
      html += '<div class="dex-nums">累計 ' + fmtInt(e.count) + '匹 ／ 最大 甲幅' + (e.maxCm > 0 ? e.maxCm.toFixed(1) + 'cm' : '—') + '</div>';
      html += '<div class="dex-nums">いまの火力では ' + sp.hits() + '発 ／ ' + sp.tail + '</div>';
    } else {
      html += '<div class="dex-nums">累計 0匹 ／ 最大 甲幅—</div>';
      html += '<div class="dex-nums">' + sp.cond + '</div>';
    }
    html += '</div></div>';
  });
  list.innerHTML = html;
  // 未閲覧の発見は、図鑑を開いたこの表示で消化する（§4.1：開いたらバッジが消える）
  if (S.dexUnseen && S.dexUnseen.length) {
    S.dexUnseen = [];
    saveGame();
    refreshDexBadge();
  }
}

/* 配置（§4.7 S5）：配置ノード2種×浜の3地点の3択。変更はラン間だけ・無料・何度でも。
   本式化（I-11）：地点ボタンは即確定にせず「候補」として選び、効果比較（前→後）を
   数字で見てから「ここに置く」で確定する。ドラッグは使わない */
const PLACE_DEFS = [
  { id: 'spring', name: 'カニの湧き水', center: '中央：間隔短縮が素直に効く', side: '左右：間隔短縮は半分、その側に湧いたカニの連鎖半径 +0.3' },
  { id: 'nest',   name: '金カニの巣',   center: '中央（屋台寄り）：寿命延長が素直に効く', side: '両端：寿命延長は半分、金カニ出現率 +0.4%' },
];
const PLACE_LABELS = { left: '左', center: '中央', right: '右' };
const PLACE_POS = { left: 17, center: 50, right: 83 }; // 見取り図上のマーカー位置（%）
let placeTarget = 'spring';   // S5 で編集中の配置物（詳細パネルの「置き場所を変える」で対象が入る）
let placeCandidate = null;    // 未確定の候補地点（確定するまで S.place は変えない）
/* 置き場所で変わる数字（§4.7：効果比較は前→後の形で出す）。place を差し替えて実式で計算する */
function placeEffectLines(id, place) {
  if (id === 'spring') {
    return [
      { label: '補充間隔', text: refillIntervalFor(place).toFixed(1) + '秒' },
      { label: '連鎖半径（置いた側のカニ）', text: fmtVal(chainRadius() + (place === 'center' ? 0 : 0.3)) },
    ];
  }
  return [
    { label: '金カニ出現率', text: fmtVal(goldChanceFor(place) * 100) + '%' },
    { label: '金カニ寿命', text: fmtVal(goldLifeFor(place)) + '秒' },
  ];
}
function renderPlacement() {
  const box = document.getElementById('placement');
  if (!box) return;
  const title = document.getElementById('place-title');
  const unlocked = PLACE_DEFS.filter((pd) => nodeLv(pd.id) >= 1);
  if (!unlocked.length) {
    if (title) title.textContent = '配置';
    box.innerHTML = PLACE_DEFS.map((pd) =>
      '<div class="place-row"><div class="place-name">' + pd.name + 'の置き場所</div>' +
      '<div class="place-note">「' + pd.name + '」の木札を買うと、置き場所を選べます。</div></div>').join('');
    return;
  }
  if (!unlocked.some((pd) => pd.id === placeTarget)) placeTarget = unlocked[0].id;
  const pd = PLACE_DEFS.find((d) => d.id === placeTarget);
  const cur = S.place[pd.id];
  const cand = placeCandidate;
  if (title) title.textContent = '配置 ― ' + pd.name;
  // 対象の切り替え（解放済みのものだけ。未解放は注記つきで選べない）
  let html = '<div class="place-sel">' + PLACE_DEFS.map((d) => {
    const ok = nodeLv(d.id) >= 1;
    return '<button type="button" class="place-sel-btn' + (d.id === placeTarget ? ' active' : '') + '"' +
      (ok ? '' : ' disabled') + ' data-target="' + d.id + '">' + d.name +
      (ok ? '' : '<span class="place-sel-note">木札を買うと選べます</span>') + '</button>';
  }).join('') + '</div>';
  // 浜の見取り図：いまの場所と候補の場所を両方マーカーで示す
  html += '<div class="place-map"><img class="place-map-img" src="assets/parts/P15_beach_map.png" alt="浜の見取り図">' +
    '<span class="place-pin cur" style="left:' + PLACE_POS[cur] + '%"><img class="place-marker" src="assets/parts/P15_location_marker.png" alt=""><span class="place-pin-label">いま</span></span>' +
    (cand && cand !== cur
      ? '<span class="place-pin cand" style="left:' + PLACE_POS[cand] + '%"><img class="place-marker" src="assets/parts/P15_location_marker.png" alt=""><span class="place-pin-label">候補</span></span>'
      : '') +
    '</div>';
  // 3地点の選択ボタン：現在地と候補を文字で示す（「いま：中央／候補：左」の形）
  html += '<div class="place-btns">' + ['left', 'center', 'right'].map((p) => {
    const tag = p === cur ? 'いま' : (p === cand ? '候補' : '');
    return '<button type="button" class="place-btn' + (p === cur ? ' active' : '') + (p === cand ? ' cand' : '') +
      '" data-place="' + p + '">' + PLACE_LABELS[p] +
      (tag ? '<span class="place-btn-tag">' + tag + '：' + PLACE_LABELS[p] + '</span>' : '') + '</button>';
  }).join('') + '</div>';
  // 効果比較：置き場所で変わる数字を前→後で出す。候補が無ければ現在の値だけ
  const curLines = placeEffectLines(pd.id, cur);
  const candLines = cand ? placeEffectLines(pd.id, cand) : curLines;
  html += '<div class="place-cmp"><div class="place-cmp-title">置き場所で変わる数字</div>' +
    curLines.map((l, i) => '<div class="place-cmp-row"><span>' + l.label + '</span><b>' +
      (cand && cand !== cur ? l.text + ' → ' + candLines[i].text : l.text) + '</b></div>').join('') +
    '<div class="place-note">' + pd.center + '／' + pd.side + '。</div></div>';
  // 確定：候補が現在地と違う時だけ押せる。変更は無料
  html += '<button type="button" class="tag-btn place-confirm" id="btn-place-confirm"' +
    (cand && cand !== cur ? '' : ' disabled') + '>ここに置く</button>' +
    '<div class="place-note">変更は無料です。置き場所は営業の合間に何度でも変えられます。</div>';
  box.innerHTML = html;
  box.querySelectorAll('.place-sel-btn').forEach((b) => {
    b.addEventListener('click', () => { placeTarget = b.dataset.target; placeCandidate = null; renderPlacement(); });
  });
  box.querySelectorAll('.place-btn').forEach((b) => {
    b.addEventListener('click', () => { placeCandidate = b.dataset.place; renderPlacement(); });
  });
  const confirmBtn = box.querySelector('#btn-place-confirm');
  if (confirmBtn) confirmBtn.addEventListener('click', () => {
    if (!placeCandidate || placeCandidate === S.place[pd.id]) return;
    S.place[pd.id] = placeCandidate;
    placeCandidate = null;
    saveGame();
    renderPlacement(); renderBoard(); updateUI(); // 盤面側の実効値（補充間隔など）も新しい置き場所で読み直す
  });
}

function updateUI() {
  document.getElementById('ui-dopa').textContent = fmt(S.dopa);
  /* 連鎖カウンタ（SAK-88 §5.1）：ドパ表示の直下に常設する主役の状態信号。
     「○連鎖」＋「あと○でフィーバー」で、今自分が何をしているかに答える。
     連鎖が切れたら（2.0秒無収穫）その場で0に戻る様子もここに出る。
     フィーバー中はこの位置で「フィーバー！」と出す（専用画面の予算は使わない） */
  const chainRow = document.getElementById('hud-chain');
  if (phase === 'run' && run) {
    chainRow.classList.remove('hidden');
    const cEl = document.getElementById('ui-chain');
    const nEl = document.getElementById('ui-chain-next');
    if (isFever()) {
      chainRow.classList.add('fever');
      cEl.textContent = 'フィーバー！';
      nEl.textContent = chain + '連鎖';
    } else {
      chainRow.classList.remove('fever');
      cEl.textContent = chain + '連鎖';
      nEl.textContent = 'あと' + Math.max(0, feverChainNeed() - chain) + 'でフィーバー';
    }
  } else {
    chainRow.classList.add('hidden');
  }
  // 状態サブ行（UI整理 §1.1）：フィーバー／金カニバフの残りだけを最大2項目。
  // 毎秒表示と倍率の常時表示は出さない（§1.3）。どちらも無い時は行自体を消す
  const items = [];
  if (isFever()) items.push('フィーバー あと' + Math.ceil(feverUntil - nowSec()) + '秒');
  if (buff && nowSec() < buff.until) items.push('バフ あと' + Math.ceil(buff.until - nowSec()) + '秒');
  const sub = document.getElementById('hud-sub');
  sub.classList.toggle('hidden', items.length === 0);
  document.getElementById('ui-buff').textContent = items.slice(0, 2).join('／');
  // 注文票ピル（UI整理 §1.2）：残り時間と注文進捗はここだけに出す。ラン中だけ表示。
  // 残り匹数だけは 20px に格上げする（SAK-88 §5.1：「あと何匹狩ればいいか」の判断そのものだから）
  const pill = document.getElementById('order-pill');
  if (phase === 'run' && run) {
    pill.classList.remove('hidden');
    const remain = Math.max(0, Math.ceil(run.dur - run.t));
    if (runPhaseName() === 'last') {
      pill.textContent = 'ラストオーダー あと' + remain + '秒';
    } else {
      /* 判断4-a（SAK-116。2026-12-26 実装）：残量だけでなく現在値/絶対値の対比を常駐させる
         （Bonfire 型。S1モックの「カニ あと6匹 7/13匹」の形）。連鎖注文は元から
         最大連鎖／目標の対比形なので変更なし。規模進捗の常駐（判断4-b）は決定6
         （規模進捗は S1 に常駐させない）の変更そのものなので入れていない */
      if (run.order.type === 'dopa') pill.innerHTML = '注文 あと<span class="pill-num">' + fmtInt(Math.max(0, run.order.target - Math.floor(runTotalDopa()))) + '</span>ドパ <span class="pill-sub">' + fmtInt(Math.floor(runTotalDopa())) + '/' + fmtInt(run.order.target) + '</span> ／ あと' + remain + '秒';
      else if (run.order.type === 'chain') pill.innerHTML = '注文 最大<span class="pill-num">' + fmtInt(run.maxChain) + '</span>連鎖（目標 ' + fmtInt(run.order.target) + '）／ あと' + remain + '秒';
      else pill.innerHTML = '注文 あと<span class="pill-num">' + Math.max(0, run.order.target - run.poppedRun) + '</span>匹 <span class="pill-sub">' + run.poppedRun + '/' + run.order.target + '匹</span> ／ あと' + remain + '秒';
    }
  } else {
    pill.classList.add('hidden');
  }
  updateMilestoneBoard(false);
  updateFestival();
}
// フィーバー時は浜辺全体が祭り状態（提灯が光り、屋台の幕が金色に変わる）。通常時は光らせない
let festivalOn = false;
function updateFestival() {
  const on = isFever();
  if (on === festivalOn) return;
  festivalOn = on;
  festivalParts.lanterns.forEach((m) => { m.emissiveIntensity = on ? 1.7 : 0.35; });
  festivalParts.roofs.forEach((m) => { m.color.set(on ? 0xf2c230 : 0xffffff); });
}

/* ---------- 自動の可視化（§3「働く存在」） ----------
   自動カニ砲 Lv.1以上で屋台の脇に「自動係」カニを常駐させ、1秒ごとの働きを見せる。
   自動係は makeCrab('auto') で作る：固定色（橙）＋藍のはちまき＋ティックごとの Snap で、
   通常カニと見分けが付く（見た目改訂 §2・§7-7、追加修正2）。
   ダメージの適用そのものはメインループ側（自動DPS。§3.3）で行い、
   ここは Snap と光の輪の見せ方だけを担う。 */
let autoWorker = null;
let autoTickTimer = 0;
let autoSnapT = 0;      // 自動係の Snap 再生の残り（実時間秒）。終わったら Idle へ戻す
let autoDmgTimer = 0;   // 自動DPSの発射タイマー（1秒ごとに最も近い個体へダメージ。§3.3）
const AUTO_ANCHOR = { x: 3.55, y: 0, z: -3.35 }; // 自動係の定位置（「最も近い」の基準点。§9 未決3-E7 の当面の解釈）
function syncAutoWorker() {
  const want = !!(S && nodeLv('auto') >= 1 && phase === 'run'); // 自動係はラン内の存在（§3）
  if (want && !autoWorker && crabProto && scene) {
    autoWorker = makeCrab('auto');
    if (!autoWorker) return;
    autoWorker.scale.setScalar(autoWorker.userData.baseScale * 0.7); // 通常カニより小さくてよい
    autoWorker.position.set(3.55, 0, -3.35); // 屋台（x=5.0）の脇の定位置
    autoWorker.rotation.y = -0.25;
    scene.add(autoWorker);
  } else if (!want && autoWorker) {
    const A = autoWorker.userData.anim;
    if (A) A.mixer.stopAllAction();
    scene.remove(autoWorker);
    autoWorker = null;
  }
}
// realDt は実時間の経過秒。1秒ごとに Snap＋輪＋実加算分のフローターを出す
function autoWorkerTick(realDt) {
  if (!autoWorker) return;
  const A = autoWorker.userData.anim;
  if (A) A.mixer.update(realDt);
  if (autoSnapT > 0) {
    autoSnapT -= realDt;
    if (autoSnapT <= 0) animSet(autoWorker, 'idle');
  }
  autoTickTimer -= realDt;
  if (autoTickTimer > 0) return;
  autoTickTimer = 1.0;
  // 仕事ティックで Snap を1回（1.6秒のクリップを timeScale 1.5 で約1.07秒に収める。見た目改訂 §2）
  animSet(autoWorker, 'snap', { once: true, timeScale: 1.5 });
  autoSnapT = 1.6 / 1.5;
  // 近くの通常カニ1匹へ小さい光の輪を出す
  let target = null, bestD = Infinity;
  crabs.forEach((c) => {
    if (c.kind !== 'normal' || c.sinking) return;
    const d = c.group.position.distanceTo(autoWorker.position);
    if (d < bestD) { bestD = d; target = c; }
  });
  if (target) spawnRing(target.group.position.clone(), false);
  /* 数字は出さない：自動のダメージと収穫ドパは、メインループ側の applyDamage／
     harvestCrab が対象のカニの位置にそのまま出す（source 'auto' の帰属と一致させる） */
}

/* ================= レイヤー通貨・火力恒常・質的変化・昇格（SAK-116 T-08〜T-11） =================
   通貨の正式名称は未定（U-12）。表示名は定数1か所に分離し、セーブ上のキーとは独立させる */
const LAYER_CURRENCY_NAME = 'レイヤー通貨'; // 【仮称】正式名は文系担当＋本人の好みの領分（U-12）
function promotionStatus() {
  const bt = boardTotals(activeBoard());
  const rate = bt.max > 0 ? bt.lv / bt.max : 0;
  const moneyOk = S.layerInner.money >= 5894000; // 主条件＝レイヤー内累計出荷額（盤面総コスト×2.0。SAK-104 確定値）
  const gateOk = !!(S.gate[1] && S.gate[1].maxBigDefeated); // 質的ゲート＝最大級の大物の初撃破
  const rateOk = rate >= 0.7; // 副条件＝盤面完走率70%以上
  return { moneyOk, gateOk, rate, rateOk, ready: S.layer === 1 && moneyOk && gateOk && rateOk };
}
function renderLayerShop() {
  const el = document.getElementById('office-layer');
  if (!el || !S) return;
  const cur = S.layerCurrency;
  const qual = [];
  if (S.qualitative.chainSpread) qual.push('連鎖の伝播');
  if (S.qualitative.settleCarry) qual.push('精算の換算（繰越形）');
  let html = '<div class="office-sum-title">レイヤーの記録（いまはレイヤー' + S.layer + '）</div>' +
    '<div class="office-sum-grid">' +
    '<div><span>' + LAYER_CURRENCY_NAME + '（仮称）</span><b>' + fmtInt(cur.balance) + '</b></div>' +
    '<div><span>レイヤー内累計出荷額</span><b>' + fmtInt(S.layerInner.money) + '円</b></div>' +
    '<div><span>火力恒常</span><b>Lv.' + S.permFireLv + '（火力 ×' + fmtVal(permFireMult()) + '）</b></div>' +
    '<div><span>質的変化</span><b>' + (qual.length ? qual.join('／') : 'なし') + '</b></div>' +
    '</div><div class="layer-shop">' +
    '<button type="button" class="tag-btn small" id="btn-buy-fire"' + (cur.balance < 2 ? ' disabled' : '') + '>火力恒常 +1（' + LAYER_CURRENCY_NAME + ' 2）</button>' +
    (S.qualitative.chainSpread
      ? '<span class="tag-note">連鎖の伝播：購入済み（同種へ優先して伝播）</span>'
      : '<button type="button" class="tag-btn small" id="btn-buy-chain"' + (cur.balance < 3 ? ' disabled' : '') + '>連鎖の伝播（' + LAYER_CURRENCY_NAME + ' 3）</button>') +
    (S.qualitative.settleCarry
      ? '<span class="tag-note">精算の換算（繰越形）：購入済み（端数は次ランへ）</span>'
      : '<button type="button" class="tag-btn small" id="btn-buy-carry"' + (cur.balance < 4 ? ' disabled' : '') + '>精算の換算・繰越形（' + LAYER_CURRENCY_NAME + ' 4）</button>') +
    '</div>';
  el.innerHTML = html;
  const bf = el.querySelector('#btn-buy-fire');
  if (bf) bf.addEventListener('click', () => {
    if (S.layerCurrency.balance < 2) return;
    S.layerCurrency.balance -= 2; S.permFireLv++;
    saveGame(); renderOffice(); updateUI();
  });
  const bc = el.querySelector('#btn-buy-chain');
  if (bc) bc.addEventListener('click', () => {
    if (S.layerCurrency.balance < 3) return;
    S.layerCurrency.balance -= 3; S.qualitative.chainSpread = true;
    saveGame(); renderOffice();
  });
  const bk = el.querySelector('#btn-buy-carry');
  if (bk) bk.addEventListener('click', () => {
    if (S.layerCurrency.balance < 4) return;
    S.layerCurrency.balance -= 4; S.qualitative.settleCarry = true;
    saveGame(); renderOffice();
  });
}
let promoteStep = 0;
function renderPromoteArea() {
  const el = document.getElementById('promote-area');
  if (!el || !S) return;
  if (S.layer >= 2) {
    promoteStep = 0;
    el.innerHTML = '<div class="tag-note">レイヤー2（沖合の大型養殖場）で営業中です。レイヤー3は設計のみのため、ここから先の昇格はありません。</div>';
    return;
  }
  const st = promotionStatus();
  let html = '<div class="office-sum-title">次のレイヤーへ（レイヤー2：沖合の大型養殖場）</div>' +
    '<div class="promote-conds">' +
    '<div>' + (st.moneyOk ? '✓' : '・') + ' レイヤー内累計出荷額 ' + fmtInt(S.layerInner.money) + '円 ／ 5,894,000円</div>' +
    '<div>' + (st.gateOk ? '✓' : '・') + ' 最大級の大物の初撃破</div>' +
    '<div>' + (st.rateOk ? '✓' : '・') + ' 盤面完走率 ' + Math.floor(st.rate * 100) + '% ／ 70%</div></div>';
  if (promoteStep === 1 && st.ready) {
    html += '<div class="prestige-block"><div class="prestige-block-title">変わるもの</div>' +
      '<div>お金・屋台ボード・転生石・祭りランク・規模段階はレイヤー2の初期値に戻ります（昇格は一方向で、戻れません）</div>' +
      '<div class="prestige-block-title">残るもの</div>' +
      '<div>図鑑・実績・全体の累計記録・' + LAYER_CURRENCY_NAME + '・火力恒常・質的変化・配置・レイヤー別ベストはそのままです</div></div>' +
      '<button type="button" class="tag-btn" id="btn-promote-do">レイヤー2へ進む</button>' +
      '<button type="button" class="tag-btn prestige-cancel" id="btn-promote-cancel">やめる</button>';
  } else {
    html += '<button type="button" class="tag-btn" id="btn-promote"' + (st.ready ? '' : ' disabled') + '>昇格の確認へ</button>';
  }
  el.innerHTML = html;
  const b1 = el.querySelector('#btn-promote');
  if (b1) b1.addEventListener('click', () => { promoteStep = 1; renderPromoteArea(); });
  const bcx = el.querySelector('#btn-promote-cancel');
  if (bcx) bcx.addEventListener('click', () => { promoteStep = 0; renderPromoteArea(); });
  const bd = el.querySelector('#btn-promote-do');
  if (bd) bd.addEventListener('click', doPromote);
}
/* 昇格の実行（SAK-116 §2.3）：旧レイヤーは archive へ写し、リセット範囲だけを初期値へ戻す。
   自動遷移はしない（事務所の二段確認を経たプレイヤー操作だけが昇格する） */
function doPromote() {
  if (!promotionStatus().ready) return;
  const lb = S.bestByLayer['1'];
  if (lb) submitScore(lb.dopa, lb.day, 1); // 旧部門の最終ベストを確定送信してから移る（§3.11）
  S.archive['1'] = {
    board: Object.assign({}, S.board), scale: S.scale, stones: S.stones,
    inner: Object.assign({}, S.layerInner), best: S.bestByLayer['1'] || null, promotedDay: S.runCount,
  };
  S.layer = 2;
  S.money = 0;
  S.board2 = defaultBoard();
  S.stones = 0;
  S.rank = 1;
  S.rankByType = { count: 1, dopa: 1, chain: 1 };
  S.scale = 1;
  S.layerInner = { dopa: 0, harvest: 0, money: 0, prestigeCount: 0 };
  S.bigCarry = [];
  S.lastRun = null;
  promoteStep = 0;
  boardSel = 'power'; buyFlash = null; placeCandidate = null;
  applyMilestones(S);
  saveGame();
  renderBoard(); renderPlacement(); renderOffice(); updateUI();
  closeSheet();
  showEventScreen('レイヤー2へ進みました', '沖合の大型養殖場',
    'カニの規模が一段大きくなりました。第2ボードが開いています（軸は判断待ちのため仮置き盤面）。');
}

/* ================= ランキング接続（SAK-109 §3.11・判断 #27／#28 確定仕様） =================
   基盤（Cloudflare Workers + D1）は未実装のため、送信先は定数1か所に分離し、
   未接続の間は端末内キューに保持する。検証は __kdRanking 経由のモック transport で行う。
   送信は「精算でレイヤー別ベストを更新した時だけ」。参加はオプトイン制で、
   初期の表示名は匿名の仮名。playerId は端末内生成のランダムID（個人情報を含まない） */
const RANKING_API_BASE = ''; // 基盤のエンドポイントが決まったらここへ入れる（未接続＝キュー保持）
const RANKING_GAME_ID = 'kanidopa';
const RANKING_SCORE_VERSION = 1;
let rankingTransport = null; // テスト・モック用 transport（通常は null）
let rankingViewLayer = null;
function rankingPlayerId() {
  if (!S.ranking.playerId) {
    S.ranking.playerId = 'p-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }
  return S.ranking.playerId;
}
function defaultDisplayName() { return 'カニ養殖家' + Math.floor(1000 + Math.random() * 9000); } // 匿名の仮名（#28）
function submitScore(score, day, layerOpt) {
  if (!S || !S.ranking || !S.ranking.optedIn) return; // オプトイン前は送信しない（DS-930：意図しない公開経路を作らない）
  const layer = layerOpt || S.layer;
  const entry = {
    gameId: RANKING_GAME_ID, gameTitle: 'カニドパ！',
    board: 'layer-' + layer, // 部門＝記録した時点のレイヤー
    scoreVersion: RANKING_SCORE_VERSION,
    score: Math.floor(score),
    displayName: S.ranking.displayName || defaultDisplayName(),
    playerId: rankingPlayerId(),
    runId: 'run-L' + layer + '-day' + day + '-' + Math.floor(score), // 冪等キー
    components: { public: {}, private: { scale: S.scale, day: day } }, // 規模段階・営業日数は掲載しない（private）
  };
  S.ranking.queue = (S.ranking.queue || []).filter((q) => q.runId !== entry.runId);
  S.ranking.queue.push(entry);
  saveGame();
  flushRankingQueue();
}
async function flushRankingQueue() {
  if (!S || !S.ranking) return;
  const q = S.ranking.queue || [];
  if (!q.length) return;
  const send = rankingTransport || (RANKING_API_BASE
    ? (e) => fetch(RANKING_API_BASE + '/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) })
    : null);
  if (!send) return; // 基盤未接続：キューに保持したままにする
  const rest = [];
  for (const e of q) {
    try { const r = await send(e); if (r && r.ok === false) rest.push(e); }
    catch (err) { rest.push(e); }
  }
  S.ranking.queue = rest;
  saveGame();
}
function renderRanking() {
  const box = document.getElementById('ranking-body');
  if (!box || !S) return;
  const layer = rankingViewLayer || S.layer;
  let html = '<div class="rank-dept">' + [1, 2].map((l) =>
    '<button type="button" class="rank-dept-btn' + (layer === l ? ' active' : '') + '" data-layer="' + l + '">レイヤー' + l + '</button>').join('') + '</div>';
  const mine = S.bestByLayer[layer];
  html += '<div class="rank-mine">自分のベスト（レイヤー' + layer + '）：' +
    (mine ? fmtVal(Math.floor(mine.dopa)) + 'ドパ（営業 ' + mine.day + '日目）' : 'まだ記録がありません') + '</div>';
  if (!S.ranking.optedIn) {
    html += '<div class="rank-note">ランキングは、参加を選んだ人だけが表示名とスコアを公開します。初期の表示名は匿名の仮名で、本名は使いません。</div>' +
      '<button type="button" class="tag-btn" id="btn-rank-optin">ランキングに参加する</button>';
  } else {
    html += '<div class="rank-note">参加中：表示名「' + (S.ranking.displayName || '') + '」。送信はレイヤー別ベストを更新した時だけです。</div>' +
      '<button type="button" class="tag-btn small" id="btn-rank-name">表示名を変える</button> ' +
      '<button type="button" class="tag-btn small" id="btn-rank-share">Xで共有する</button>' +
      '<div id="rank-list"></div>';
    if (!RANKING_API_BASE) html += '<div class="rank-note">ランキング基盤（共通基盤）はまだ接続されていません。記録はこの端末に保持され、基盤ができたら送られます。</div>';
  }
  box.innerHTML = html;
  box.querySelectorAll('.rank-dept-btn').forEach((b) => b.addEventListener('click', () => { rankingViewLayer = Number(b.dataset.layer); renderRanking(); }));
  const opt = box.querySelector('#btn-rank-optin');
  if (opt) opt.addEventListener('click', () => {
    S.ranking.optedIn = true;
    if (!S.ranking.displayName) S.ranking.displayName = defaultDisplayName();
    rankingPlayerId();
    saveGame();
    // 参加時点で既にあるレイヤー別ベストを、それぞれの部門の記録として送る
    [1, 2].forEach((l) => { const b = S.bestByLayer[l]; if (b) submitScore(b.dopa, b.day, l); });
    renderRanking();
  });
  const nm = box.querySelector('#btn-rank-name');
  if (nm) nm.addEventListener('click', () => {
    const v = window.prompt('表示名（12文字まで）', S.ranking.displayName || '');
    if (v == null) return;
    const clean = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12);
    if (clean) { S.ranking.displayName = clean; saveGame(); renderRanking(); }
  });
  const sh = box.querySelector('#btn-rank-share');
  if (sh) sh.addEventListener('click', () => {
    const b = S.bestByLayer[layer];
    shareToX('rank', { layer, score: b ? b.dopa : 0 });
  });
  const list = box.querySelector('#rank-list');
  if (list && RANKING_API_BASE) {
    list.innerHTML = '<div class="rank-note">読み込み中…</div>';
    fetch(RANKING_API_BASE + '/rankings?game=' + RANKING_GAME_ID + '&board=layer-' + layer + '&limit=20')
      .then((r) => r.json())
      .then((data) => {
        const rows = (data && data.rows) || [];
        list.innerHTML = rows.length
          ? rows.map((row, i) => '<div class="rank-row"><span>' + (i + 1) + '位</span><span>' + row.displayName + '</span><b>' + fmtVal(row.score) + 'ドパ</b></div>').join('')
          : '<div class="rank-note">まだ記録がありません。</div>';
      })
      .catch(() => { list.innerHTML = '<div class="rank-note">ランキングを取得できませんでした。ゲームはそのまま遊べます。</div>'; });
  }
}
if (typeof window !== 'undefined') {
  window.__kdRanking = {
    submitScore, flushRankingQueue, renderRanking,
    setTransport: (fn) => { rankingTransport = fn; },
    queue: () => (S && S.ranking ? S.ranking.queue : []),
  };
}

/* ================= X共有（SAK-109 §3.11） =================
   形式は Web Intent（本人のボタン操作でのみ投稿画面を開く。自動投稿はしない）。
   文案の言い回しは文系担当の確定待ちのため【仮置き文案】と明記し、情報の順序だけを固定する。
   共有URLは本番を指す前提で、有効化は本番反映の判断とセットにするため、
   出荷時は X_SHARE_ENABLED=false（無効化状態で出荷できる形） */
const X_SHARE_ENABLED = false;
const X_SHARE_URL = 'https://sakiyayoi.github.io/kanidopa/';
function shareTextFor(kind, data) {
  const d = data || {};
  if (kind === 'promote') return 'レイヤー2へ進みました。【仮置き文案・文系担当の確定待ち】\nカニドパ！ レイヤー2到達';
  if (kind === 'rank') return 'カニドパ！の記録です。【仮置き文案・文系担当の確定待ち】\nカニドパ！ レイヤー' + (d.layer || 1) + ' 最高 ' + fmtVal(Math.floor(d.score || 0)) + 'ドパ';
  return '自己ベストを更新しました。【仮置き文案・文系担当の確定待ち】\nカニドパ！ レイヤー' + (d.layer || 1) + ' 最高 ' + fmtVal(Math.floor(d.score || 0)) + 'ドパ';
}
function shareToX(kind, data) {
  if (!X_SHARE_ENABLED) {
    notice('X共有は本番公開とあわせて有効化されます。文案は仮置きで用意してあります。', 3600);
    return;
  }
  const url = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(shareTextFor(kind, data)) +
    '&url=' + encodeURIComponent(X_SHARE_URL) + '&hashtags=' + encodeURIComponent('カニドパ,八乙女さきや');
  window.open(url, '_blank', 'noopener');
}

/* ================= S8 事務所／S9 のれん分け確認（§4.7・§3.9・§5.3。I-11） =================
   S8 は「店の記録を読む場所」：記録の要約1ブロック＋設定＋のれん分けの入口＋出典。
   のれん分けの入口は、前提（受け取れる転生石が1以上）に届いていない時は自体を出さない */
function renderOffice() {
  const sum = document.getElementById('office-summary');
  if (sum) {
    sum.innerHTML = '<div class="office-sum-title">店の記録</div>' +
      '<div class="office-sum-grid">' +
      '<div><span>累計収穫数</span><b>' + fmtInt(S.totalHarvest) + '匹</b></div>' +
      '<div><span>営業日数</span><b>' + fmtInt(S.runCount) + '日</b></div>' +
      '<div><span>規模段階</span><b>' + stageDef(S.scale).name + '</b></div>' +
      '<div><span>図鑑の発見</span><b>' + dexDiscoveredCount() + '／20</b></div>' +
      '<div><span>転生石</span><b>' + fmtInt(S.stones) + '個</b></div>' +
      '<div><span>累計ドパ</span><b>' + fmtVal(Math.floor(S.totalDopa)) + 'ドパ</b></div>' +
      '</div>';
  }
  renderLayerShop();
  renderPromoteArea();
  const gain = prestigeGain();
  const row = document.getElementById('prestige-row');
  if (row) row.classList.toggle('hidden', gain < 1);
  const pn = document.getElementById('prestige-note');
  if (pn) pn.textContent = gain >= 1
    ? 'のれん分けで転生石 +' + gain + ' 個を受け取れます。永久倍率 ×' + fmtVal(prestigeMult()) + ' → ×' + fmtVal(1 + prestigeStoneTotal() * 0.25) + '。'
    : '';
}

/* S9 のれん分け確認（二段）：一段目は「変わるもの／残るもの」と受け取る石・倍率の前→後、
   二段目は要点だけを再確認してから実行する。OSのダイアログは使わない（§3.9・§4.7） */
let prestigeStep = 1;
function openPrestigeView() {
  if (prestigeGain() < 1) return; // 前提に届いていない時は入口自体が出ていない（renderOffice）。防御的にも止める
  prestigeStep = 1;
  document.getElementById('office-main').classList.add('hidden');
  document.getElementById('prestige-view').classList.remove('hidden');
  renderPrestige();
}
function closePrestigeView() {
  document.getElementById('prestige-view').classList.add('hidden');
  document.getElementById('office-main').classList.remove('hidden');
  renderOffice();
}
function renderPrestige() {
  const box = document.getElementById('prestige-body');
  if (!box) return;
  const gain = prestigeGain();
  const total = prestigeStoneTotal();
  const multAfter = 1 + total * 0.25;
  if (prestigeStep === 1) {
    box.innerHTML =
      '<div class="prestige-head">のれん分け</div>' +
      '<div class="prestige-block"><div class="prestige-block-title">変わるもの</div>' +
      '<div>屋台ボードの育ち：全ノードが Lv.0 に戻ります</div>' +
      '<div>お金：' + fmtInt(S.money) + '円 → 0円</div>' +
      '<div>祭りランク：' + S.rank + ' → 1</div></div>' +
      '<div class="prestige-block"><div class="prestige-block-title">残るもの</div>' +
      '<div>規模段階：' + stageDef(S.scale).name + '（そのまま）</div>' +
      '<div>カニ図鑑：発見 ' + dexDiscoveredCount() + '／20（そのまま）</div>' +
      '<div>累計収穫数 ' + fmtInt(S.totalHarvest) + '匹 ／ 累計ドパ ' + fmtVal(Math.floor(S.totalDopa)) + 'ドパ ／ 実績（そのまま）</div>' +
      '<div>転生石：' + fmtInt(S.stones) + '個 → ' + fmtInt(total) + '個</div></div>' +
      '<div class="prestige-gain">受け取る転生石 +' + gain + '個</div>' +
      '<div class="prestige-mult">永久倍率 ×' + fmtVal(prestigeMult()) + ' → ×' + fmtVal(multAfter) + '（収穫ドパに乗ります）</div>' +
      '<div class="prestige-mult">火力倍率 ×' + fmtVal(fireMult()) + ' → ×' + fmtVal(multAfter) + '（タップ火力に乗ります）</div>' +
      '<button type="button" class="tag-btn" id="btn-prestige-next">確認へ進む</button>' +
      '<button type="button" class="tag-btn prestige-cancel" id="btn-prestige-cancel">やめる</button>';
    const next = box.querySelector('#btn-prestige-next');
    if (next) next.addEventListener('click', () => { prestigeStep = 2; renderPrestige(); });
    const cancel = box.querySelector('#btn-prestige-cancel');
    if (cancel) cancel.addEventListener('click', closePrestigeView);
  } else {
    box.innerHTML =
      '<div class="prestige-head">のれん分け ― 最終確認</div>' +
      '<div class="prestige-block"><div>転生石 +' + gain + '個（合計 ' + fmtInt(total) + '個）を受け取ります。</div>' +
      '<div>永久倍率 ×' + fmtVal(multAfter) + ' ／ 火力倍率 ×' + fmtVal(multAfter) + ' になります。</div>' +
      '<div>屋台ボード・お金・祭りランクは最初からです。規模段階と図鑑は残ります。</div></div>' +
      '<button type="button" class="tag-btn prestige-do" id="btn-prestige-do">のれん分けする</button>' +
      '<button type="button" class="tag-btn prestige-cancel" id="btn-prestige-cancel2">取消</button>';
    const exec = box.querySelector('#btn-prestige-do');
    if (exec) exec.addEventListener('click', doPrestige);
    const cancel2 = box.querySelector('#btn-prestige-cancel2');
    if (cancel2) cancel2.addEventListener('click', closePrestigeView);
  }
}
/* のれん分けの実行（§3.9・§5.3）：石は式の値に更新し、リセット範囲だけを初期値へ戻す。
   規模段階・図鑑・累計記録・実績・配置の解放状態は保持する。実行後は S2 結果札 → S8 */
function doPrestige() {
  const gain = prestigeGain();
  if (gain < 1) return;
  const multBefore = prestigeMult();
  S.stones = prestigeStoneTotal();
  const multAfter = prestigeMult();
  if (S.layer >= 2) S.board2 = defaultBoard(); else S.board = defaultBoard(); // リセットは現在のレイヤーの盤面だけ
  S.money = 0;
  S.rank = 1;
  S.rankByType = { count: 1, dopa: 1, chain: 1 }; // 種別ランクも3種とも 1 に戻る（SAK-99 §5.2）
  S.layerInner.prestigeCount++;
  applyMilestones(S); // 転生マイルストーン（1回目+2／3回目+2／5回目+3）
  boardSel = 'power'; buyFlash = null; placeCandidate = null;
  checkAchievements(); // 「生まれ直したカニ」（転生石1以上）の承認は次の精算に集約される（§3.10）
  saveGame();
  renderBoard(); renderPlacement(); renderAchievements(); updateUI();
  closePrestigeView();
  closeSheet();
  showEventScreen('のれん分けしました', '転生石 +' + gain,
    '永久倍率 ×' + fmtVal(multBefore) + ' → ×' + fmtVal(multAfter) + '。火力倍率も ×' + fmtVal(multAfter) + ' に上がりました。規模段階と図鑑はそのままです。',
    () => openSheet('office'));
}

// ================= 入力（タップ→数字を必ず通す） =================
/* 判定の大きさは SAK-88 §5.1 で実寸に統一した：判定ボックス＝見た目の実寸×1.3
   （makeCrab 側）。旧 UI整理 §1.6 の「投影サイズの下限でボックスを広げる」補正と、
   画面距離フォールバック（下限105px）は、叩いた場所と当たる個体がずれる原因
   だったため両方とも廃止した。見えた輪郭の少し外までが判定になる */
function crabFromObject(obj) {
  let n = obj;
  while (n) {
    if (n.userData) {
      if (n.userData.crabRef) return n.userData.crabRef;
      if (n.userData.crabRoot && n.userData.crabRoot.userData.crabRef) return n.userData.crabRoot.userData.crabRef;
    }
    n = n.parent;
  }
  return null;
}
function pickCrab(clientX, clientY) {
  const wrap = document.getElementById('stage-wrap');
  const rect = wrap.getBoundingClientRect();
  const px = clientX - rect.left, py = clientY - rect.top;
  // 判定はレイキャストだけ（対象は個体ごとの判定ボックス＝実寸×1.3。§7-3・SAK-88 §5.1）。
  // 画面距離フォールバックは廃止したので、外れたタップは空振りになる
  pointerV.x = (px / rect.width) * 2 - 1;
  pointerV.y = -(py / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerV, camera);
  const meshes = [];
  crabs.forEach((c) => { if (c.group.userData.hitbox) meshes.push(c.group.userData.hitbox); });
  const hits = raycaster.intersectObjects(meshes, false);
  for (let i = 0; i < hits.length; i++) {
    const crab = crabFromObject(hits[i].object);
    if (crab && crabs.includes(crab) && !crab.sinking) return crab;
  }
  return null;
}
/* 空振りのフィードバック（SAK-88 §5.1）：砂の小さい煙だけを出す（数字は出さない）。
   「外した」ことが分かり、連打の誤認を防ぐ */
function sandPuff(clientX, clientY) {
  const wrap = document.getElementById('stage-wrap');
  if (!wrap || !camera) return;
  const rect = wrap.getBoundingClientRect();
  pointerV.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerV.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerV, camera);
  const ray = raycaster.ray;
  if (Math.abs(ray.direction.y) < 1e-4) return;
  const t = -ray.origin.y / ray.direction.y; // 地面（y=0）との交点
  if (t < 0) return;
  const p = ray.at(t, new THREE.Vector3());
  p.y = 0.05;
  spawnParticles(p, 0xdcc08a, 8, false);
}
function onPointerDown(ev) {
  ensureAudio();
  requestWakeLock();
  if (ev.target && ev.target.closest && ev.target.closest('button')) return; // UIボタンのタップはカニ叩きにしない
  const crab = pickCrab(ev.clientX, ev.clientY);
  if (crab) {
    if (phase === 'run') {
      const isCrit = Math.random() < critChance();
      hitCrab(crab, isCrit);
    } else {
      // タイトルのカニは叩いても経済に触らない（SAK-88 §5.5）。白フラッシュ＋跳ねと Snap だけ返す
      crab.hitAt = nowSec();
      crabPlaySnap(crab);
    }
  } else if (phase === 'run') {
    sandPuff(ev.clientX, ev.clientY);
  }
}

// ================= Wake Lock / 全画面 =================
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (e) { /* 対応環境だけでよい */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { requestWakeLock(); resize(); }
  else saveGame();
});

// ================= メインループ =================
/* 大物バー（SAK-82 §3.3・§4.2）：大・特大・ボスだけが頭上に共有バー1個を持つ。
   対象は「最後にダメージを与えた大物」（SAK-88 §5.1：叩いている個体とバーが
   ずれる問題の解消）。被弾した大物がいない間は従来どおりボス→最もカメラに
   近い大物の順で選ぶ。通常種はバーなし（甲羅のくすみで出す） */
let barTarget = null;
let lastHitBig = null; // 最後にダメージを与えた大物（applyDamage が記録する）
function updateBossBar() {
  const el = document.getElementById('boss-bar');
  if (barTarget && (!crabs.includes(barTarget) || barTarget.hp <= 0)) barTarget = null;
  if (lastHitBig && (!crabs.includes(lastHitBig) || lastHitBig.hp <= 0)) lastHitBig = null;
  if (lastHitBig) barTarget = lastHitBig;
  else if (!barTarget) {
    if (bossObj && crabs.includes(bossObj)) barTarget = bossObj;
    else {
      let best = null, bestZ = -Infinity;
      crabs.forEach((c) => {
        if (c.sinking || !c.tier || c.tier.id === 'normal') return;
        if (c.group.position.z > bestZ) { bestZ = c.group.position.z; best = c; } // z が大きい＝カメラに近い
      });
      barTarget = best;
    }
  }
  if (!barTarget) { el.classList.add('hidden'); return; }
  if (KD_BIGBAR_BAND) {
    /* 判断5の比較用トグル（?bigbar=band）：対象の選び方と中身（名前・HPバー・残HP）は
       現行と同じまま、置き場所だけ TT2 型の上部固定帯にする（.band-mode が位置を固定）。
       既定（パラメータなし）は現行の頭上追随バーのまま */
    el.classList.add('band-mode');
    el.classList.remove('hidden');
  } else {
    el.classList.remove('band-mode');
    // バーの足元は対象の実寸の頭上に置く（大型化で個体の高さが変わるため固定値にしない）
    const topY = (CRAB_DIMS.foot + CRAB_DIMS.h) * barTarget.group.scale.y + 0.15;
    const sp = worldToScreen(barTarget.group.position, topY);
    if (!sp) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.style.left = sp.x + 'px';
    el.style.top = sp.y + 'px';
  }
  document.getElementById('boss-hp-fill').style.width =
    Math.max(0, Math.min(100, (barTarget.hp / barTarget.maxHp) * 100)) + '%';
  if (barTarget.boss) {
    // ボスも共有バーの流儀で 種類名＋残HP数字（§3.3・§4.2）。制限時間は閉店まで（§3.8）なので残り時間は出さない
    document.getElementById('boss-name').textContent = barTarget.species.name;
    document.getElementById('boss-time').textContent = 'HP ' + Math.max(0, Math.ceil(barTarget.hp)) + ' / ' + barTarget.maxHp;
  } else {
    document.getElementById('boss-name').textContent = barTarget.species.name + '（' + barTarget.tier.name + '）';
    document.getElementById('boss-time').textContent = 'HP ' + Math.max(0, Math.ceil(barTarget.hp)) + ' / ' + barTarget.maxHp;
  }
}
/* スケール合成の係数（SAK-88 §4.2・§5.1）：表示スケールは毎フレーム
   baseScale × 出現バウンス × ヒットの跳ね × 透視補正 で合成する */
const _vdTmp = new THREE.Vector3(), _refTmp = new THREE.Vector3(), _pTmp = new THREE.Vector3();
/* 透視補正：場の奥（カメラから遠い）ほど小さく見える分を個体側で割り戻す。
   見かけの大きさは視線深度に反比例するので、補正係数は 個体の深度／基準の深度。
   基準は場の中央（z=-0.2）。縮小はせず、遠い個体だけを最大1.2倍まで持ち上げ、
   「場のどこにいても公称の85%を割らない」を担保する */
function depthComp(c) {
  if (!camera) return 1;
  camera.getWorldDirection(_vdTmp);
  const refD = _refTmp.set(0, 0, -0.2).sub(camera.position).dot(_vdTmp);
  const d = _pTmp.copy(c.group.position).sub(camera.position).dot(_vdTmp);
  if (d <= 0 || refD <= 0) return 1;
  return Math.min(1.2, Math.max(1, d / refD));
}
/* ヒットの跳ね：叩かれた個体が 0.15秒で 1.15倍まで跳ねて戻る（SAK-88 §5.1） */
function hitBounceF(c) {
  if (c.hitAt == null) return 1;
  const age = nowSec() - c.hitAt;
  if (age >= 0.15) return 1;
  return 1 + 0.15 * Math.sin((age / 0.15) * Math.PI);
}
/* ヒットの潰れ（2026-12-23 手触り強化）：均一な拡大（跳ね）だけでは「当たった」感が
   薄いため、Y方向だけ先に潰してから戻すスカッシュを重ねる。横の跳ね（hitBounceF）と
   位相をずらし、「叩かれて潰れる→反動で戻る」の順序を作る。0.18秒で完了 */
function hitSquashF(c) {
  if (c.hitAt == null) return 1;
  const age = nowSec() - c.hitAt;
  if (age >= 0.18) return 1;
  const p = age / 0.18;
  return 1 - 0.16 * Math.sin(p * Math.PI) + 0.04 * Math.sin(p * Math.PI * 2) * (1 - p);
}
/* 白フラッシュ：叩かれた個体の全マテリアルを 0.15秒だけ白く光らせる（SAK-88 §5.1）。
   甲羅の色（くすみ）は color 側、フラッシュは emissive 側で分けるので競合しない */
function updateHitFlash(c) {
  const mats = c.group.userData.allMats;
  if (!mats) return;
  /* 2026-12-23 手触り強化：フラッシュは点灯／消灯の2値だと「光って止まる」読みになるため、
     0.15秒でなだらかに減衰させる（当たった瞬間が一番明るく、抜けていく） */
  const age = c.hitAt == null ? Infinity : nowSec() - c.hitAt;
  const k = age < 0.15 ? 1 - age / 0.15 : 0;
  if (k <= 0 && !c.flashOn) return;
  c.flashOn = k > 0;
  const v = 0.85 * k;
  mats.forEach((m) => { if (m.emissive) m.emissive.setRGB(v, v, v * 0.94); });
}

let lastT = performance.now();
let lastAutoRealT = performance.now(); // 自動収入の実時間積算の起点（追加修正1）
let uiTimer = 0;
const BASE_FOV = 50;
function loop(t) {
  requestAnimationFrame(loop);
  const rawDt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  const frozen = nowSec() < hitstopUntil;
  // フィーバー予告のスロー（§2）：時間倍率0.35。ヒットストップとは別に効かせる
  const slowmo = nowSec() < slowUntil;
  const dt = frozen ? 0 : rawDt * (slowmo ? 0.35 : 1);
  // カメラズーム×1.15まで（低負荷モードではズームなし）
  const targetFov = (slowmo && !LOW_POWER) ? BASE_FOV / 1.15 : BASE_FOV;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, rawDt * 14);
    camera.updateProjectionMatrix();
  } else if (camera.fov !== targetFov) {
    camera.fov = targetFov;
    camera.updateProjectionMatrix();
  }

  /* 自動DPSは実時間で数える（低fps環境で「表示の毎秒」と実効がずれないように）。
     1秒ごとに最も近い個体へ、その間に溜まったダメージをまとめて与える（§3.3）。
     旧モデル（ドパの直接加算）と違い、HPを削り切らなければ収穫にはならない */
  const realAutoDt = Math.min((t - lastAutoRealT) / 1000, 8 * 3600);
  lastAutoRealT = t;
  if (phase === 'run' && nodeLv('auto') > 0 && realAutoDt > 0) { // 自動係はラン内でのみ働く（§3.10）
    autoDmgTimer += realAutoDt;
    if (run) run.srcCount.autoSec += realAutoDt;
    if (autoDmgTimer >= 1) {
      const dmg = autoDamagePerSec() * autoDmgTimer;
      autoDmgTimer = 0;
      const anchor = autoWorker ? autoWorker.position : AUTO_ANCHOR;
      let target = null, bestD = Infinity;
      crabs.forEach((c) => {
        if (c.sinking) return;
        const d = c.group.position.distanceTo(anchor);
        if (d < bestD) { bestD = d; target = c; }
      });
      if (target) applyDamage(target, dmg, 'auto', 0, false);
    }
  }

  /* ランの進行（SESSION_SPEC §2）：タイマ満了のみで終了。湧きはスポーンディレクター
     （§3.2）が群れ＋補充チェックで回す。ボスはランク3以上で開始20秒時点に1体だけ来店し、
     制限時間は閉店まで（§3.8）。20秒は絶対時刻（延長分は営業・後半に足されるため、
     正規化時刻では来店が遅れる。§1.3） */
  if (phase === 'run' && run) {
    run.t += rawDt;
    /* ボス来店は廃止（SAK-101 §6）：大物は群れ湧きに混ざって現れる個体として
       spawnCrab 側の出現率表で出す。旧ボスの出現・HP式の経路は残さない */
    if (run.t >= run.dur) {
      endRun();
    } else {
      // スポーンディレクター（§3.2）：60msずらしの出現キューを消化し、
      // 補充チェック間隔ごとに、最低キープを割っていたら1群れだけ補充する。
      // ラストオーダーは補充停止（呼び込みの声 所持時は後半値まで続く。refillActive）
      flushPendingSpawns();
      refillTimer -= rawDt;
      if (refillTimer <= 0) {
        refillTimer = refillInterval();
        if (refillActive()) refillCheck();
      }
    }
  }

  /* カニの移動（見た目改訂 §2）：断続移動の状態機械はそのままに、状態とクリップを対応させる。
     移動中＝Walk（timeScale は速度連動）、停止中＝Idle、停止入り25%で Snap、
     ボスは4〜6秒間隔で Snap（威嚇）。旧モデルの補正コード（ロッキング／bob／呼吸／首振り）は
     本物のアニメーションと二重に動くため全廃した。 */
  crabs.forEach((c) => {
    const A = c.group.userData.anim;
    c.stateT -= dt;
    if (c.stateT <= 0) {
      c.moving = !c.moving;
      c.stateT = c.moving ? 0.45 + Math.random() * 0.55 : 0.8 + Math.random() * 1.7;
      if (!c.snapping) animSet(c.group, c.moving ? 'walk' : 'idle');
      // 停止に入った瞬間、25%の確率で Snap を1回（§2）
      if (!c.moving && Math.random() < 0.25) crabPlaySnap(c);
    }
    // 目的地へ向けて進む（SAK-50-4）：方向は dirX/dirZ、速さは従来どおり speed の大きさ
    if (c.moving) {
      const dx = c.targetX - c.group.position.x;
      const dz = c.targetZ - c.group.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.2) pickCrabTarget(c);
      else { c.dirX = dx / dist; c.dirZ = dz / dist; }
    }
    const targetV = c.moving ? Math.abs(c.speed) : 0;
    c.vel += (targetV - c.vel) * Math.min(1, dt * 9); // 進み始めと止まり際をなだらかにする
    c.group.position.x += c.dirX * c.vel * dt;
    c.group.position.z += c.dirZ * c.vel * dt;
    if (!c.sinking) c.group.position.y = 0;
    // 向き（SAK-50-4）：歩行軸（モデルX）が進行方向と一致する yaw を目標に、
    // 顔がカメラ側を向く解（cos が + の側）を選んで最短弧で滑らかに回す。
    // 止まっている間は向きを保つ
    if (c.vel > 0.02) {
      let targetYaw = Math.atan2(-c.dirZ, c.dirX);
      if (Math.cos(targetYaw) < 0) targetYaw += Math.PI;
      let dy = targetYaw - c.group.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      c.group.rotation.y += dy * Math.min(1, dt * 5);
    }
    // Snap 再生が終わったら、その時点の状態クリップへ戻る
    if (c.snapping) {
      c.snapT -= dt;
      if (c.snapT <= 0) {
        c.snapping = false;
        animSet(c.group, c.moving ? 'walk' : 'idle');
      }
    }
    // 停止中の Snap（SAK-50-3）：止まっている個体は停止時間の累計 2.5〜5 秒に
    // 1回は必ず Snap する（観察可能な頻度を保証）。移動中・再生中・沈降中・ボスは対象外
    if (!c.boss && !c.moving && !c.snapping && !c.sinking) {
      c.idleSnapT -= dt;
      if (c.idleSnapT <= 0) {
        c.idleSnapT = 2.5 + Math.random() * 2.5;
        crabPlaySnap(c);
      }
    }
    // ボスは常駐中 4〜6秒間隔で Snap（威嚇、§2）
    if (c.boss && !c.snapping) {
      c.snapTimer -= dt;
      if (c.snapTimer <= 0) {
        c.snapTimer = 4 + Math.random() * 2;
        crabPlaySnap(c);
      }
    }
    if (A) {
      // Walk の脚運びを地面の速度に追随させる（脚が滑って見えないように、§2）
      if (A.current === 'walk' && A.actions.walk) {
        A.actions.walk.timeScale = THREE.MathUtils.clamp(Math.abs(c.vel) / 0.55, 0.5, 1.6);
      }
      A.mixer.update(dt);
    }
    if (c.group.userData.bossSign) c.group.userData.bossSign.rotation.y = -c.group.rotation.y;
    // フィールド外へ出そうになったらクランプして目的地を引き直す（SAK-50-4）
    if (c.group.position.x > FIELD_HALF || c.group.position.x < -FIELD_HALF ||
        c.group.position.z > 2.2 || c.group.position.z < -2.6) {
      c.group.position.x = THREE.MathUtils.clamp(c.group.position.x, -FIELD_HALF, FIELD_HALF);
      c.group.position.z = THREE.MathUtils.clamp(c.group.position.z, -2.6, 2.2);
      pickCrabTarget(c);
    }
    // スケール合成（SAK-88 §4.2・§5.1）：出現バウンス × ヒットの跳ね × 透視補正を
    // 毎フレーム掛ける（透視補正は移動で変わるため固定できない）。
    // 金カニは脈動ブロック側で同じ合成をするのでここでは除く
    if (c.kind !== 'gold') {
      const s = c.group.userData.baseScale * popScaleF(c) * hitBounceF(c) * depthComp(c);
      c.group.scale.set(s, s * hitSquashF(c), s); // Yだけ潰れを重ねる（hitSquashF）
    }
    updateHitFlash(c);
  });

  // 検品用オーバーレイ（?debug=1 のみ）：Snap発火数とアニメ状態の内訳を数で出す
  if (KD_DEBUG) {
    kdDebugT -= rawDt;
    if (kdDebugT <= 0) {
      kdDebugT = 0.5;
      if (!kdDebugEl) {
        kdDebugEl = document.createElement('div');
        kdDebugEl.style.cssText = 'position:fixed;left:8px;top:8px;z-index:999;background:rgba(0,0,0,0.75);color:#0f0;font:12px monospace;padding:6px 8px;white-space:pre;';
        document.body.appendChild(kdDebugEl);
      }
      const counts = {};
      crabs.forEach((c) => {
        const cur = (c.group.userData.anim || {}).current || '?';
        counts[cur] = (counts[cur] || 0) + 1;
      });
      const c0 = crabs[0];
      const phaseLabel = phase !== 'run' ? (sheetTab === 'board' ? 'ボード' : '精算')
        : runPhaseName() === 'open' ? '開店' : runPhaseName() === 'last' ? 'ラストオーダー' : '営業';
      /* カニの実測サイズ（SAK-88 §4.2 の検証用）：モデルだけの Box3 を画面へ投影し、
         画面幅に対する % を出す（判定ボックスや接触影は含めない）。
         himeW = ヒメの最小個体、farW = 奥（z<-1.5）の最小個体 */
      const wrapEl = document.getElementById('stage-wrap');
      const wrapW = wrapEl ? wrapEl.clientWidth : 0;
      const box3 = new THREE.Box3(), v3 = new THREE.Vector3();
      let minPct = Infinity, maxPct = 0, himeMin = Infinity, farMin = Infinity;
      if (wrapW > 0) crabs.forEach((c) => {
        const model = c.group.userData.model;
        if (!model) return;
        box3.setFromObject(model);
        if (box3.isEmpty()) return;
        let mn = Infinity, mx = -Infinity;
        [box3.min.x, box3.max.x].forEach((cx) => [box3.min.y, box3.max.y].forEach((cy) => [box3.min.z, box3.max.z].forEach((cz) => {
          v3.set(cx, cy, cz).project(camera);
          const sx = (v3.x * 0.5 + 0.5) * wrapW;
          if (sx < mn) mn = sx;
          if (sx > mx) mx = sx;
        })));
        const pct = (mx - mn) / wrapW * 100;
        if (pct < minPct) minPct = pct;
        if (pct > maxPct) maxPct = pct;
        if (c.species && c.species.id === 'hime' && pct < himeMin) himeMin = pct;
        if (c.group.position.z < -1.5 && pct < farMin) farMin = pct;
      });
      const pctTxt = (v) => v === Infinity ? '-' : v.toFixed(1) + '%';
      kdDebugEl.textContent = 'build ' + KD_BUILD + '\nphase: ' + phaseLabel +
        '\nremain: ' + (run && phase === 'run' ? Math.max(0, run.dur - run.t).toFixed(1) : '-') +
        '\ndaily: ' + (run ? (run.daily || '-') + ' / feverNeed ' + feverChainNeed() + ' / crit ' + Math.round(critChance() * 100) + '% / gold ' + (goldChance() * 100).toFixed(1) + '%' : '-') +
        '\nrunDopa: ' + Math.floor(runTotalDopa()) +
        '\nmoney: ' + Math.floor(S.money) + ' / scale: ' + S.scale + ' (' + stageDef(S.scale).name + ')' +
        '\ntotalHarvest: ' + S.totalHarvest + ' / dex: ' + dexDiscoveredCount() + '/20' +
        '\ntapDmg: ' + fmtVal(tapDamage()) + ' / chain: ' + chain +
        '\nsrc: ' + (run ? JSON.stringify(run.src, (k, v) => typeof v === 'number' ? Math.floor(v) : v) : '-') +
        '\nsnaps: ' + kdStats.snaps + '\npops: ' + kdStats.pops + '\ncrabs: ' + crabs.length +
        '\ncrabW%: min ' + pctTxt(minPct) + ' / max ' + (maxPct ? maxPct.toFixed(1) + '%' : '-') +
        '\nhimeW%: min ' + pctTxt(himeMin) + ' / farW%: min ' + pctTxt(farMin) +
        '\nrefill: next ' + refillTimer.toFixed(1) + 's / int ' + refillInterval().toFixed(1) + 's / keep ' + (phase === 'run' ? keepTarget() : '-') + ' / pend ' + pendingSpawns.length + ' / groups ' + kdStats.groups + ' / checks ' + kdStats.refills +
        '\nanim: ' + JSON.stringify(counts) +
        (c0 ? '\ncrab0: ' + (c0.species ? c0.species.id : '?') + '/' + (c0.tier ? c0.tier.id : '?') +
          ' hp ' + Math.max(0, Math.ceil(c0.hp)) + '/' + c0.maxHp + ' val ' + Math.floor(c0.value || 0) +
          '\ncrab0 yaw(deg): ' + Math.round(c0.group.rotation.y * 180 / Math.PI) +
          '\ncrab0 pos: ' + c0.group.position.x.toFixed(1) + ', ' + c0.group.position.z.toFixed(1) +
          '\ncrab0 dir: ' + c0.dirX.toFixed(2) + ', ' + c0.dirZ.toFixed(2) : '');
    }
  }

  // 環境の動き：雲が流れ、波の泡が往復し、海の筋が流れる
  clouds.forEach((cl) => {
    cl.position.x += cl.userData.speed * rawDt;
    if (cl.position.x > 16) cl.position.x = -16;
  });
  if (foamStrip) {
    foamStrip.position.z = -4.1 + Math.sin(t / 1400) * 0.28;
    foamStrip.material.opacity = 0.7 + Math.sin(t / 1400) * 0.2;
  }
  if (seaTex) seaTex.offset.x = (t / 1000) * 0.008;
  // 法線マップはカラーと逆向きにずらす（相対スクロール、見た目改訂 §3）
  if (seaNormalTex) seaNormalTex.offset.x = -(t / 1000) * 0.020;
  // 立て看板の緩い追随（§5）：カメラ方位へ ±0.3rad まで、毎フレーム6%ずつ寄せる。
  // シェイク中（trauma が残っている間）は追随を止める（看板が揺れに合わせて動いて見えないように）
  if (boardGroup && trauma <= 0) {
    const camAz = Math.atan2(camera.position.x - boardGroup.position.x, camera.position.z - boardGroup.position.z);
    const targetYaw = THREE.MathUtils.clamp(camAz, BOARD_BASE_YAW - 0.3, BOARD_BASE_YAW + 0.3);
    boardGroup.rotation.y += (targetYaw - boardGroup.rotation.y) * 0.06;
  }

  // 金カニの寿命（§2）：出現から13秒で砂へ沈んで消える。残り2秒は点滅、脈動は常時
  crabs.slice().forEach((c) => {
    if (c.kind !== 'gold') return;
    const age = nowSec() - (c.bornAt || nowSec());
    if (c.sinking) {
      const k = (nowSec() - c.sinking) / 0.4;
      c.group.position.y = -0.3 * Math.min(1, k); // 0.4秒かけて沈む
      if (k >= 1) {
        removeCrab(c);
        if (GOLD_DESPAWN_LINE) notice(GOLD_DESPAWN_LINE, 3200, PRIO.GOLD); // 文案待ちの間は出さない
      }
      return;
    }
    if (age >= goldLife()) { c.sinking = nowSec(); return; } // 寿命は金カニの巣で伸びる（§3.4）
    const pulse = 1 + 0.07 * Math.sin(nowSec() * Math.PI * 2 / 0.9); // 脈動（周期0.9秒）
    const gs = c.group.userData.baseScale * pulse * popScaleF(c) * hitBounceF(c) * depthComp(c);
    c.group.scale.set(gs, gs * hitSquashF(c), gs); // POPバウンス・ヒットの跳ね・透視補正も合成する（SAK-88）。Yには潰れも重ねる
    if (age > goldLife() - 2) c.group.visible = Math.floor(nowSec() / 0.15) % 2 === 0; // 残り2秒は0.15秒間隔で点滅
  });
  // 金カニバフの終了通知（§2）：文案待ちの間は出さない
  if (buff && !buff.endNotified && nowSec() >= buff.until) {
    buff.endNotified = true;
    if (GOLD_BUFF_END_LINE) notice(GOLD_BUFF_END_LINE, 3200, PRIO.GOLD);
  }

  /* ボスの制限時間は閉店まで（§3.8）。旧・30秒制限は廃止した。
     閉店まで倒せなかった場合は endRun 側で「逃走」として結果札に残る（ペナルティなし） */

  if (chainTimer > 0) {
    chainTimer -= rawDt;
    if (chainTimer <= 0) {
      chain = 0;
      chainSeq++; // 連鎖が切れたら集約フローターを締める（§1）
      if (aggFloater) aggFloater.final = true;
    }
  }

  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    if (r.delay > 0) { r.delay -= rawDt; if (r.delay > 0) continue; r.mesh.visible = true; }
    r.life -= rawDt;
    if (r.life <= 0) { scene.remove(r.mesh); r.mesh.geometry.dispose(); r.mesh.material.dispose(); rings.splice(i, 1); continue; }
    const k = 1 - r.life / r.dur;
    if (r.expand) {
      r.mesh.scale.setScalar(0.4 + k * chainRadius());
      r.mesh.material.opacity = 0.9 * (1 - k);
    } else { // 閃光円盤：少しだけ膨らんで消える
      r.mesh.scale.setScalar(0.7 + k * 0.9);
      r.mesh.material.opacity = 0.4 * (1 - k);
    }
  }

  // 連鎖の帯：張った瞬間が一番濃く、短時間で消える（ジオメトリは共有なので破棄しない）
  for (let i = chainRibbons.length - 1; i >= 0; i--) {
    const r = chainRibbons[i];
    r.life -= rawDt;
    if (r.life <= 0) { scene.remove(r.mesh); r.mesh.material.dispose(); chainRibbons.splice(i, 1); continue; }
    r.mesh.material.opacity = 0.75 * (r.life / r.dur);
  }

  // POPの砂の輪（SAK-77）：足元で広がって消える。ジオメトリは共有なので破棄しない
  for (let i = popRings.length - 1; i >= 0; i--) {
    const r = popRings[i];
    r.life -= rawDt;
    if (r.life <= 0) { scene.remove(r.mesh); r.mesh.material.dispose(); popRings.splice(i, 1); continue; }
    const k = 1 - r.life / 0.5;
    r.mesh.scale.setScalar(r.from + (r.to - r.from) * k);
    r.mesh.material.opacity = 0.9 * (1 - k);
  }

  // タップの着弾リング：POPの輪より速く・小さく広がって消える（ジオメトリは共有）
  for (let i = tapRings.length - 1; i >= 0; i--) {
    const r = tapRings[i];
    r.life -= rawDt;
    if (r.life <= 0) { scene.remove(r.mesh); r.mesh.material.dispose(); tapRings.splice(i, 1); continue; }
    const k = 1 - r.life / r.dur;
    r.mesh.scale.setScalar(r.from + (r.to - r.from) * k);
    r.mesh.material.opacity = 0.85 * (1 - k);
  }

  // 連鎖範囲の破線リング（判断7試作・?ring=tap のみ）：大きさは固定で、透明度だけフェードする
  for (let i = chainRingHints.length - 1; i >= 0; i--) {
    const h = chainRingHints[i];
    h.life -= rawDt;
    if (h.life <= 0) {
      scene.remove(h.grp);
      h.grp.children.forEach((s) => s.geometry.dispose());
      h.mat.dispose();
      chainRingHints.splice(i, 1); continue;
    }
    h.mat.opacity = 0.95 * (h.life / h.dur);
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= rawDt;
    if (p.life <= 0) { scene.remove(p.mesh); particles.splice(i, 1); continue; }
    p.vel.y -= 6.5 * rawDt;
    p.mesh.position.addScaledVector(p.vel, rawDt);
    p.mesh.rotation.x += rawDt * 5; p.mesh.rotation.y += rawDt * 4;
    if (p.mesh.position.y < 0.05) { p.mesh.position.y = 0.05; p.vel.y *= -0.35; }
  }

  trauma = Math.max(0, trauma - rawDt * 1.6);
  const sh = trauma * trauma * (settings.shakeWeak ? 0.12 : 0.3);
  const tt = t / 1000;
  camera.position.set(
    camBase.x + (Math.sin(tt * 91.7) + Math.sin(tt * 47.3)) * 0.5 * sh,
    camBase.y + (Math.cos(tt * 83.1) + Math.sin(tt * 59.9)) * 0.5 * sh,
    camBase.z
  );
  camera.rotation.z = Math.sin(tt * 67.7) * sh * 0.12;
  camera.lookAt(0, 0.3, -0.5);

  uiTimer -= rawDt;
  if (uiTimer <= 0) { uiTimer = 0.25; updateUI(); }
  // ティッカー（§4）：滞在10秒で回転。バナー・専用画面の表示中は回転を止める
  if (phase === 'run' && !bannerActive() && !eventActive()) { // ティッカーはラン中の浜辺でだけ回す（§5.4）
    tickerTimer -= rawDt;
    if (tickerTimer <= 0) { tickerTimer = 10; advanceTicker(); }
  }
  updateFloaters();
  // フィーバー中の画面演出（2026-12-19 派手化）：金の縁光（CSS・body.fever-on）と、場に舞う金の粒
  const fv = isFever();
  if (fv !== feverGlowOn) { feverGlowOn = fv; document.body.classList.toggle('fever-on', fv); }
  if (fv) {
    feverSparkTimer -= rawDt;
    if (feverSparkTimer <= 0) {
      feverSparkTimer = 0.35;
      spawnParticles(new THREE.Vector3((Math.random() * 2 - 1) * FIELD_HALF * 0.9, 0.7 + Math.random() * 0.8, (Math.random() * 2 - 1) * 3), 0xf2c230, LOW_POWER ? 2 : 3, false);
    }
  }
  updateBossBar();
  autoWorkerTick(realAutoDt);

  renderer.render(scene, camera);
}

// ================= 起動 =================
async function init() {
  buildScene();
  const loaded = await loadGame();

  // 保存状態の表示は、推測ではなく直近の実書込みの結果だけで決める
  setSaveState('保存：未保存');

  // オフライン収益は廃止（SESSION_SPEC §8）。自動係はラン内でのみ働く

  // 暖簾シートの開閉と、シート内の切り替え
  const sheet = document.getElementById('sheet');
  document.getElementById('sheet-open').addEventListener('click', () => openSheet('board')); // 初期選択は屋台ボード（UI整理 §4.2）
  document.getElementById('sheet-close').addEventListener('click', () => {
    // 精算ビューから浜へ戻る時も、規模が上がった日は S2 結果札を出す（§4.4。遷移先は浜のまま）
    if (sheetTab === 'settle' && pendingScaleCard) { closeSheet(); showScaleCard(null); }
    else closeSheet();
  });
  document.querySelectorAll('.sheet-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchSheetTab(btn.dataset.tab));
  });
  document.getElementById('btn-start-run2').addEventListener('click', startRun);
  document.getElementById('btn-place-back').addEventListener('click', () => {
    document.getElementById('place-view').classList.add('hidden');
    document.getElementById('board-main').classList.remove('hidden');
    renderBoard();
  });
  window.addEventListener('resize', () => { if (sheetTab === 'board') drawBoardLines(); });
  document.getElementById('btn-title-start').addEventListener('click', startRun);
  document.getElementById('btn-title-board').addEventListener('click', () => openSheet('board'));

  const vol = document.getElementById('vol');
  vol.value = Math.round(settings.volume * 100);
  vol.addEventListener('input', () => { settings.volume = vol.value / 100; saveSettings(); });
  const muteBtn = document.getElementById('btn-mute');
  const syncMute = () => { muteBtn.textContent = settings.muted ? '音：オフ' : '音：オン'; };
  syncMute();
  muteBtn.addEventListener('click', () => { settings.muted = !settings.muted; saveSettings(); syncMute(); });
  const shakeBtn = document.getElementById('btn-shake');
  const syncShake = () => { shakeBtn.textContent = settings.shakeWeak ? '揺れ：弱い' : '揺れ：ふつう'; };
  syncShake();
  shakeBtn.addEventListener('click', () => { settings.shakeWeak = !settings.shakeWeak; saveSettings(); syncShake(); });
  document.getElementById('btn-full').addEventListener('click', () => {
    const el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen();
  });
  document.getElementById('btn-prestige').addEventListener('click', openPrestigeView);
  document.getElementById('btn-prestige-back').addEventListener('click', closePrestigeView);
  let wipeArmed = false;
  document.getElementById('btn-wipe').addEventListener('click', async (ev) => {
    if (!wipeArmed) { wipeArmed = true; ev.target.textContent = '本当に消しますか？（もう1回押す）'; setTimeout(() => { wipeArmed = false; ev.target.textContent = '記録を全部消す'; }, 3500); return; }
    await wipeGame();
    S = defaultState();
    crabs.slice().forEach(removeCrab);
    chain = 0; buff = null; feverUntil = 0;
    run = null; phase = 'settle'; lastSummary = null; pendingAch = [];
    syncAutoWorker();
    renderBoard(); renderPlacement(); renderSettlement(); renderAchievements(); renderOffice(); updateUI();
    openSheet('board');
    notice('記録を消しました。カニたちは何事もなかった顔をしています。');
  });

  const wrap = document.getElementById('stage-wrap');
  wrap.addEventListener('pointerdown', onPointerDown);

  // v3.2：フローティング数字のプール、ティッカーのタップ送り、専用画面のタップ消去
  initFloaters();
  const feedEl = document.getElementById('feed');
  feedEl.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation(); // ティッカー送りはカニのタップにしない
    tickerTimer = 10;
    advanceTicker();
  });
  document.getElementById('event-screen').addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    dismissEventScreen();
  });

  renderBoard(); renderPlacement(); renderSettlement(); renderAchievements(); renderOffice(); updateUI();
  // 異常終了（精算前に閉じた）の復旧（§8）：notice 1行だけ出し、ペナルティは足さない
  if (S.lastRun && S.lastRun.interrupted) {
    S.lastRun = null;
    saveGame();
    setTimeout(() => notice('昨日の営業は精算前に終わりました。', 4200), 600);
  }
  // v2 → v3 移行の案内（§5.2）：規模の判定と図鑑の新設を notice 1行で知らせる
  if (migrationKind === 'v2') {
    setTimeout(() => notice('記録を新しい形式に移しました。養殖場の規模は「' + stageDef(S.scale).name + '」と判定され、カニ図鑑ができました。', 5200), 1500);
  }
  refreshTitle(); // 起動時はセーブの有無にかかわらず必ず S0 タイトルから出す（§4.1 の遷移の骨格：起動→S0→開店する→S1）。
  // 以前はここで openSheet('board') を呼んでいて、シートが開いた状態で起動するため refreshTitle の
  // 「シートが閉じている」条件が成立せず、タイトルが常時出なかった（本人の実機指摘で特定）
  // カニのモデルが浜に着いてからスポーンする（未着の間は浜辺だけが表示される）
  loadCrabModel().then((ok) => {
    if (ok) { syncAutoWorker(); } // ランのカニは開店と同時に湧き始める（§2.3）
    else notice('カニの3Dモデルが読み込めませんでした。通信環境を変えて開き直してください。', 6000);
    refreshTitle(); // モデルの着き具合で S0 の状態表示（仕込み中／失敗）と浜のカニが変わる
  });
  // ティッカーの最初の1本は既存の挨拶文（流用）
  tickerFirstLine = loaded ? 'おかえりなさい。カニ経済はあなたを待っていました。' : 'カニ水産経済研究所へようこそ。まずカニをタップしてください。それが経済です。';
  tickerTimer = 10;
  advanceTicker();

  setInterval(saveGame, 5000);
  window.addEventListener('beforeunload', () => { saveGame(); });
  window.addEventListener('pagehide', () => { saveGame(); });
  lastAutoRealT = performance.now(); // 自動収入の積算はループ開始時点から数える
  requestAnimationFrame(loop);
}
document.addEventListener('DOMContentLoaded', init);
