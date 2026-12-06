'use strict';
/* カニドパ！ 独立版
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

// ================= 状態 =================
const UPGRADES = [
  { id: 'power',  name: 'ハサミの握力',       base: 15,     desc: 'タップ1回のドパが増える。カニは毎日握力トレーニングをしています。' },
  { id: 'radius', name: '爆発の巻き込み範囲', base: 60,     desc: '連鎖の半径が広がる。近所のカニも他人事ではありません。' },
  { id: 'crit',   name: '会心のハサミ',       base: 150,    desc: 'たまに会心の一撃。カニなりに狙っています。' },
  { id: 'auto',   name: '自動カニ砲',         base: 400,    desc: 'カニが勝手に働く。ただし手動の35%の本気度です。' },
  { id: 'fever',  name: '会議の進行係',       base: 2500,   desc: 'フィーバー会議の倍率と時間が伸びる。進行はカニです。' },
  { id: 'gold',   name: '金カニ目撃情報',     base: 9000,   desc: '金カニが出やすくなる。情報源はカニです。' },
  { id: 'boss',   name: '偉いカニ対策班',     base: 30000,  desc: 'ボスカニへの効きが良くなる。班員は全員カニです。' },
];
const UNLOCK_ORDER = ['power', 'radius', 'crit', 'auto', 'fever', 'gold', 'boss'];
let S = null;
function defaultState() {
  return {
    v: 1,
    dopa: 0,
    totalDopa: 0,
    popped: 0,
    sinceBoss: 0,
    bossActive: false,
    bossRetryAt: null, // 敗走後、再挑戦できる popped 数
    upg: { power: 0, radius: 0, crit: 0, auto: 0, fever: 0, gold: 0, boss: 0 },
    stones: 0,
    ach: {},
    lastSeen: Date.now(),
  };
}
function upgCost(u) { return Math.ceil(u.base * Math.pow(1.15, S.upg[u.id]) * (1 + S.upg[u.id] * 0.6)); }
function tapPower() { return (1 + S.upg.power * 2) * prestigeMult(); }
function chainRadius() { return 2.1 + S.upg.radius * 0.35; }
function critChance() { return Math.min(0.05 + S.upg.crit * 0.03, 0.5); }
function critMult() { return 5; }
function autoPerSec() { return S.upg.auto * tapPower() * 0.35; }
function prestigeMult() { return 1 + S.stones * 0.25; }
function goldChance() { return 0.02 + S.upg.gold * 0.008; }
function feverMultBase() { return 3 + S.upg.fever * 0.5; }
function feverDuration() { return 10 + S.upg.fever * 1.5; }

// ================= 設定（localStorage） =================
const settings = { volume: 0.32, muted: false, shakeWeak: false };
try {
  const raw = localStorage.getItem('kanidopa-settings');
  if (raw) Object.assign(settings, JSON.parse(raw));
} catch (e) { /* 設定が読めなくてもカニは歩く */ }
function saveSettings() {
  try { localStorage.setItem('kanidopa-settings', JSON.stringify(settings)); } catch (e) {}
}

// ================= 保存（IndexedDB） =================
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('kanidopa-3d', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function saveGame() {
  if (!S) return;
  S.lastSeen = Date.now();
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.parse(JSON.stringify(S)), 'main');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    setSaveState('保存：済み（' + new Date().toLocaleTimeString('ja-JP') + '）');
  } catch (e) {
    setSaveState('保存：この環境では保存できません');
  }
}
async function loadGame() {
  try {
    const db = await openDB();
    const data = await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const r = tx.objectStore('kv').get('main');
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    if (data && data.v === 1) {
      S = Object.assign(defaultState(), data);
      S.upg = Object.assign(defaultState().upg, data.upg || {});
      return true;
    }
  } catch (e) { /* 初回はここから */ }
  S = defaultState();
  return false;
}
async function wipeGame() {
  try {
    const db = await openDB();
    await new Promise((resolve) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete('main');
      tx.oncomplete = resolve; tx.onerror = resolve;
    });
  } catch (e) {}
}
function setSaveState(t) {
  const el = document.getElementById('save-state');
  if (el) el.textContent = t;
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
function tone(freq, dur, type, gainScale, when) {
  if (settings.muted || settings.volume <= 0) return;
  const ctx = ensureAudio(); if (!ctx) return;
  const t = ctx.currentTime + (when || 0);
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
  const vol = settings.volume * 0.5 * (gainScale || 1);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sfxPop(depth) {
  // 連鎖が深くなるほど半音ずつ上がる
  const f = 280 * Math.pow(2, Math.min(depth, 24) / 12);
  tone(f, 0.09, 'square', 0.7);
  tone(f * 1.5, 0.06, 'triangle', 0.5, 0.015);
}
function sfxCrit() { tone(880, 0.12, 'square', 0.9); tone(1320, 0.14, 'square', 0.8, 0.05); }
function sfxGold() { [660, 880, 1100, 1460].forEach((f, i) => tone(f, 0.12, 'triangle', 0.8, i * 0.06)); }
function sfxFever() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.16, 'square', 0.8, i * 0.07)); }
function sfxBoss() { tone(110, 0.4, 'sawtooth', 1); tone(98, 0.5, 'sawtooth', 1, 0.15); }
function sfxBuy() { tone(520, 0.07, 'triangle', 0.7); tone(780, 0.09, 'triangle', 0.7, 0.05); }

// ================= 3D シーン =================
const MAX_CRABS = 14;
const MAX_PARTICLES = 500;
let scene, camera, renderer, raycaster, pointerV;
let crabs = [];        // {group, kind, hp, maxHp, speed, phase, boss}
let particles = [];    // {mesh, vel, life}
let trauma = 0;
let hitstopUntil = 0;
let camBase = null;

function shellTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#a33327'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = ['#8c2a20', '#b8452f', '#97352a', '#7e241b'][i % 4];
    g.globalAlpha = 0.25 + (i % 5) * 0.08;
    const r = 4 + (i * 7) % 16;
    g.beginPath(); g.arc((i * 37) % 256, (i * 53) % 256, r, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
function signTexture(text, bg, fg) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 160);
  g.strokeStyle = '#1d3557'; g.lineWidth = 10; g.strokeRect(5, 5, 502, 150);
  g.fillStyle = fg; g.font = '900 62px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 84);
  return new THREE.CanvasTexture(c);
}

function makeCrab(kind) {
  const group = new THREE.Group();
  const isGold = kind === 'gold';
  const isBoss = kind === 'boss';
  const shellMat = new THREE.MeshStandardMaterial({
    map: isGold ? null : shellTexture(),
    color: isGold ? 0xd9a419 : (isBoss ? 0x6e1d16 : 0xffffff),
    roughness: 0.32, metalness: isGold ? 0.65 : 0.12,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: isGold ? 0xb8892a : 0x7e241b, roughness: 0.45, metalness: isGold ? 0.5 : 0.05 });

  // 甲羅
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 18), shellMat);
  shell.scale.set(1.25, 0.55, 0.95); shell.position.y = 0.52;
  shell.userData.crabRoot = group;
  group.add(shell);
  // 甲羅の前縁
  const lip = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 12), darkMat);
  lip.scale.set(1.15, 0.4, 0.8); lip.position.set(0, 0.44, 0.28);
  lip.userData.crabRoot = group;
  group.add(lip);

  // ハサミ（左右）
  [-1, 1].forEach((side) => {
    const claw = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.5, 10), darkMat);
    arm.rotation.z = side * 0.9; arm.position.set(side * 0.55, 0.35, 0.55);
    arm.userData.crabRoot = group; claw.add(arm);
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), shellMat);
    palm.scale.set(0.8, 0.65, 1.25); palm.position.set(side * 0.85, 0.32, 0.85);
    palm.userData.crabRoot = group; claw.add(palm);
    const finger = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.42, 10), shellMat);
    finger.rotation.x = Math.PI / 2.3; finger.position.set(side * 0.85, 0.38, 1.22);
    finger.userData.crabRoot = group; claw.add(finger);
    const finger2 = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 10), darkMat);
    finger2.rotation.x = Math.PI / 1.9; finger2.rotation.z = side * 0.35;
    finger2.position.set(side * 0.78, 0.26, 1.18);
    finger2.userData.crabRoot = group; claw.add(finger2);
    claw.userData.isClaw = true; claw.userData.side = side;
    group.add(claw);
    group.userData['claw' + (side < 0 ? 'L' : 'R')] = claw;
  });

  // 脚（3対、関節つき）
  group.userData.legs = [];
  [-1, 1].forEach((side) => {
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Group();
      const z = 0.3 - i * 0.34;
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.55, 8), darkMat);
      upper.position.set(side * 0.28, 0.14, 0);
      upper.rotation.z = side * 1.05;
      upper.userData.crabRoot = group; leg.add(upper);
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.02, 0.55, 8), darkMat);
      lower.position.set(side * 0.52, -0.18, 0);
      lower.rotation.z = side * 0.25;
      lower.userData.crabRoot = group; leg.add(lower);
      leg.position.set(side * 0.55, 0.42, z);
      group.add(leg);
      group.userData.legs.push(leg);
    }
  });

  // 眼柄
  [-1, 1].forEach((side) => {
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.3, 8), darkMat);
    stalk.position.set(side * 0.2, 0.78, 0.5); stalk.rotation.x = -0.25;
    stalk.userData.crabRoot = group; group.add(stalk);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x14100e, roughness: 0.15, metalness: 0.3 }));
    eye.position.set(side * 0.2, 0.94, 0.56);
    eye.userData.crabRoot = group; group.add(eye);
  });

  if (isBoss) {
    group.scale.setScalar(2.15);
    // 偉いカニの肩書き看板
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 0.53),
      new THREE.MeshBasicMaterial({ map: signTexture('常務取締役カニ', '#fff3d6', '#1d3557'), side: THREE.DoubleSide })
    );
    sign.position.set(0, 1.55, 0); sign.userData.crabRoot = group;
    group.add(sign);
    group.userData.bossSign = sign;
    // 看板の支柱
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 6),
      new THREE.MeshStandardMaterial({ color: 0x8a6b42, roughness: 0.9 }));
    pole.position.set(0, 1.1, -0.1); pole.userData.crabRoot = group;
    group.add(pole);
  }
  return group;
}

function buildScene() {
  const canvas = document.getElementById('game-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc7d9);
  scene.fog = new THREE.Fog(0x9fc7d9, 26, 46);
  camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
  camera.position.set(0, 6.4, 10.5);
  camera.lookAt(0, 0.4, 0);
  camBase = camera.position.clone();

  const sun = new THREE.DirectionalLight(0xfff2d8, 1.15);
  sun.position.set(6, 10, 5); scene.add(sun);
  scene.add(new THREE.AmbientLight(0xfff6e0, 0.55));

  // 浜辺
  const sand = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 20),
    new THREE.MeshStandardMaterial({ color: 0xe6cf9e, roughness: 1 })
  );
  sand.rotation.x = -Math.PI / 2; sand.position.z = 1; scene.add(sand);
  // 海
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 7),
    new THREE.MeshStandardMaterial({ color: 0x3d7ea6, roughness: 0.35, metalness: 0.1 })
  );
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.02, -7.5); scene.add(sea);

  // 屋台っぽい実体（不透明な箱と看板）
  const stalls = [
    { x: -8.6, text: 'カニ汁 300円', color: 0xe6392b },
    { x: 8.6, text: '会議場はこちら', color: 0x1d3557 },
    { x: -5.4, text: '甲羅磨き', color: 0x2a7f62 },
  ];
  stalls.forEach((st) => {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.7, 1.4),
      new THREE.MeshStandardMaterial({ color: st.color, roughness: 0.85 })
    );
    box.position.set(st.x, 0.85, -4.4); scene.add(box);
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(3.1, 0.18, 1.9),
      new THREE.MeshStandardMaterial({ color: 0xfff3d6, roughness: 0.9 })
    );
    roof.position.set(st.x, 1.85, -4.4); scene.add(roof);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 0.78),
      new THREE.MeshBasicMaterial({ map: signTexture(st.text, '#fff3d6', '#1d3557') })
    );
    sign.position.set(st.x, 1.35, -3.68); scene.add(sign);
  });

  // 流木と石（少し不揃いに置く）
  [[-3.2, 2.8, 0.4], [4.4, 3.4, 0.25], [6.8, 0.8, 0.55], [-6.9, 1.6, 0.3]].forEach((p) => {
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(p[2], 0),
      new THREE.MeshStandardMaterial({ color: 0x9a917e, roughness: 1 })
    );
    rock.position.set(p[0], p[2] * 0.5, p[1]); rock.rotation.set(p[0], p[1], 0);
    scene.add(rock);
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
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

// ================= ゲーム進行 =================
let chain = 0;
let chainTimer = 0;
let feverUntil = 0;
let buff = null; // {mult, until}
let spawnTimer = 0;
let bossObj = null;

function nowSec() { return performance.now() / 1000; }
function currentMult() {
  let m = 1;
  if (nowSec() < feverUntil) m *= feverMultBase();
  if (buff && nowSec() < buff.until) m *= buff.mult;
  return m;
}
function isFever() { return nowSec() < feverUntil; }

function spawnCrab(kind) {
  if (crabs.length >= MAX_CRABS && kind !== 'boss') return null;
  const group = makeCrab(kind);
  const fromLeft = Math.random() < 0.5;
  group.position.set(fromLeft ? -13 : 13, 0, -2.5 + Math.random() * 6.5);
  group.rotation.y = fromLeft ? Math.PI / 2 : -Math.PI / 2;
  scene.add(group);
  const hp = kind === 'boss' ? bossMaxHp() : 1;
  const crab = {
    group, kind, hp, maxHp: hp,
    speed: (fromLeft ? 1 : -1) * (0.55 + Math.random() * 0.6) * (kind === 'boss' ? 0.45 : 1),
    phase: Math.random() * Math.PI * 2,
    boss: kind === 'boss',
  };
  group.userData.crabRef = crab;
  crabs.push(crab);
  return crab;
}
function bossMaxHp() { return 18 + Math.floor(S.popped / 50) * 6; }
function removeCrab(crab) {
  scene.remove(crab.group);
  crabs = crabs.filter((c) => c !== crab);
  if (crab.boss) { bossObj = null; S.bossActive = false; }
}
function spawnParticles(pos, colorHex, count, big) {
  for (let i = 0; i < count; i++) {
    if (particles.length >= MAX_PARTICLES) break;
    const size = big ? 0.16 + Math.random() * 0.14 : 0.07 + Math.random() * 0.09;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    m.position.copy(pos);
    scene.add(m);
    const a = Math.random() * Math.PI * 2, r = 1.2 + Math.random() * 2.6;
    particles.push({
      mesh: m,
      vel: new THREE.Vector3(Math.cos(a) * r, 2 + Math.random() * 3.2, Math.sin(a) * r),
      life: 0.55 + Math.random() * 0.4,
    });
  }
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
function feed(text) {
  const box = document.getElementById('feed');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'feed-item'; div.textContent = text;
  box.appendChild(div);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 6000);
}
let noticeTimer = null;
function notice(text, ms) {
  const el = document.getElementById('notice-board');
  el.textContent = text; el.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.add('hidden'), ms || 3200);
}

// 連鎖爆発：タップ起点から半径内を芋づるに。深くなるほど半径は減衰する
function explode(crab, depth, isCrit) {
  if (!crabs.includes(crab)) return;
  const pos = crab.group.position.clone(); pos.y += 0.5;
  const wasBoss = crab.boss;
  const wasGold = crab.kind === 'gold';

  // ダメージ（ボスは複数ヒット）
  const dmg = wasBoss ? (1 + S.upg.boss) : 1;
  crab.hp -= dmg;
  if (crab.hp > 0) {
    spawnParticles(pos, 0xe6392b, 9, false);
    sfxPop(depth);
    addTrauma(0.25);
    hitstopUntil = Math.max(hitstopUntil, nowSec() + 0.03);
    crab.group.position.y = 0.25;
    updateUI();
    return;
  }

  removeCrab(crab);
  chain++;
  chainTimer = 1.2;

  // 報酬
  let gain = tapPower();
  if (wasGold) gain *= 8;
  if (wasBoss) gain *= 60;
  if (isCrit) gain *= critMult();
  gain *= currentMult();
  S.dopa += gain; S.totalDopa += gain;
  S.popped++;
  if (!wasBoss) S.sinceBoss++;

  // 演出
  const tier = wasBoss ? 38 : wasGold ? 24 : isCrit ? 14 : 9;
  spawnParticles(pos, wasGold ? 0xf2a007 : 0xe6392b, tier, wasBoss || isCrit);
  spawnParticles(pos, 0xfff3d6, Math.floor(tier / 2), false);
  if (isCrit) sfxCrit(); else sfxPop(depth);
  addTrauma(wasBoss ? 0.85 : wasGold ? 0.5 : 0.3);
  hitstopUntil = Math.max(hitstopUntil, nowSec() + (wasBoss ? 0.1 : isCrit ? 0.05 : 0.03));
  if (wasBoss) { buzz([200, 100, 200]); notice('偉いカニが退職しました。長い間お疲れさまでした。'); feed('速報：常務取締役カニ、退職。次の偉いカニの就任式が予定されています。'); }

  // 金カニ：倍率バフ抽選
  if (wasGold) {
    const table = [{ m: 2, d: 15 }, { m: 3, d: 12 }, { m: 5, d: 10 }];
    const pick = table[Math.floor(Math.random() * table.length)];
    buff = { mult: pick.m, until: nowSec() + pick.d };
    sfxGold();
    notice('金カニ効果：×' + pick.m + '（' + pick.d + '秒間）。カニたちがざわついています。');
  }

  // フィーバー
  if (chain >= 25 && !isFever()) {
    feverUntil = nowSec() + feverDuration();
    sfxFever(); buzz([60, 40, 60, 40, 120]);
    document.getElementById('fever-banner').classList.remove('hidden');
    feed('フィーバー会議が招集されました。全カニ出席です。');
    setTimeout(() => document.getElementById('fever-banner').classList.add('hidden'), 1800);
  }

  // ボス出現判定
  maybeSpawnBoss();

  // 連鎖
  const radius = chainRadius() * Math.pow(0.93, depth);
  const minRadius = chainRadius() * 0.4;
  const r = Math.max(radius, minRadius);
  const neighbors = crabs.filter((c) => c.group.position.distanceTo(pos) <= r + (c.boss ? 1 : 0));
  neighbors.forEach((n, i) => {
    setTimeout(() => explode(n, depth + 1, false), 70 * (i + 1));
  });

  checkAchievements();
  updateUI();
}
function maybeSpawnBoss() {
  if (S.bossActive || bossObj) return;
  if (S.bossRetryAt !== null) {
    if (S.popped >= S.bossRetryAt) { S.bossRetryAt = null; }
    else return;
  }
  if (S.sinceBoss >= 50) {
    S.sinceBoss = 0; S.bossActive = true;
    bossObj = spawnCrab('boss');
    if (bossObj) {
      bossObj.bornAt = nowSec();
      sfxBoss();
      notice('常務取締役カニが視察に来ました。制限時間30秒。逃げられても損失はありません。', 4200);
    }
  }
}

// ================= 実績 =================
const ACHIEVEMENTS = [
  { id: 'p10',   name: '新人研修修了',       desc: 'カニを10匹処理した。研修は以上です。',        test: () => S.popped >= 10 },
  { id: 'p100',  name: 'カニ経済の担い手',   desc: 'カニを100匹処理した。経済は回っています。',  test: () => S.popped >= 100 },
  { id: 'p1000', name: 'カニ長者',           desc: 'カニを1,000匹処理した。長者番付に載るのはカニだけです。', test: () => S.popped >= 1000 },
  { id: 'd1m',   name: '会議室の主',         desc: '総ドパ100万到達。会議室はあなたのものです。カニの許可は取れています。', test: () => S.totalDopa >= 1e6 },
  { id: 'reb1',  name: '生まれ直したカニ',   desc: '1回転生した。前世の記憶はハサミの感触だけ残っています。', test: () => S.stones >= 1 },
];
function checkAchievements() {
  ACHIEVEMENTS.forEach((a) => {
    if (!S.ach[a.id] && a.test()) {
      S.ach[a.id] = true;
      notice('実績解除：「' + a.name + '」');
      feed('実績が1件、会議で承認されました。');
      renderAchievements();
    }
  });
}
function renderAchievements() {
  const box = document.getElementById('achievements');
  box.innerHTML = '';
  ACHIEVEMENTS.forEach((a) => {
    const div = document.createElement('div');
    div.className = 'ach' + (S.ach[a.id] ? '' : ' locked');
    div.innerHTML = '<span class="ach-name">' + (S.ach[a.id] ? a.name : '？？？（未承認）') + '</span><br>' + (S.ach[a.id] ? a.desc : '条件は会議で審議中です。');
    box.appendChild(div);
  });
}

// ================= UI =================
function unlockedUpgrades() {
  // 解放順：前の段を1つ買うと次が見える
  const list = [];
  for (let i = 0; i < UNLOCK_ORDER.length; i++) {
    list.push(UPGRADES[i]);
    if (S.upg[UNLOCK_ORDER[i]] <= 0) break;
  }
  return list;
}
function renderUpgrades() {
  const box = document.getElementById('upgrades');
  box.innerHTML = '';
  unlockedUpgrades().forEach((u) => {
    const cost = upgCost(u);
    const btn = document.createElement('button');
    btn.className = 'upgrade' + (S.dopa < cost ? ' cant' : '');
    btn.innerHTML =
      '<span><span class="upg-name">' + u.name + '</span><span class="upg-lv">Lv.' + S.upg[u.id] + '</span>' +
      '<div class="upg-desc">' + u.desc + '</div></span>' +
      '<span class="upg-cost">' + fmt(cost) + ' ドパ</span>';
    btn.addEventListener('click', () => {
      const c = upgCost(u);
      if (S.dopa < c) { notice('ドパが足りません。カニは無言でこちらを見ています。'); return; }
      S.dopa -= c; S.upg[u.id]++;
      sfxBuy(); feed(u.name + ' が Lv.' + S.upg[u.id] + ' になりました。カニに承認されました。');
      renderUpgrades(); updateUI(); saveGame();
    });
    box.appendChild(btn);
  });
  // 次の解放予告（シルエット）
  const shown = unlockedUpgrades().length;
  if (shown < UPGRADES.length) {
    const div = document.createElement('div');
    div.className = 'upgrade locked';
    div.innerHTML = '<span><span class="upg-name">？？？</span><div class="upg-desc">次の強化は、前の木札を買うと正体が分かります。カニの人事です。</div></span>';
    box.appendChild(div);
  }
}
function updateUI() {
  document.getElementById('ui-dopa').textContent = fmt(S.dopa);
  document.getElementById('ui-persec').textContent = '毎秒 ' + fmt(autoPerSec() * currentMult());
  document.getElementById('ui-mult').textContent = '×' + (Math.round(currentMult() * 10) / 10);
  document.getElementById('ui-popped').textContent = fmtInt(S.popped) + ' 匹';
  const nb = document.getElementById('ui-nextboss');
  if (bossObj) nb.textContent = '偉いカニ 視察中（あと ' + Math.max(0, bossObj.hp) + ' 回で退職）';
  else if (S.bossRetryAt !== null) nb.textContent = '偉いカニの再挑戦まで あと ' + Math.max(0, S.bossRetryAt - S.popped) + ' 匹';
  else nb.textContent = '次の偉いカニまで あと ' + Math.max(0, 50 - S.sinceBoss) + ' 匹';
  const fv = document.getElementById('ui-fever');
  if (isFever()) fv.textContent = '開催中 あと ' + Math.ceil(feverUntil - nowSec()) + ' 秒';
  else fv.textContent = 'あと ' + Math.max(0, 25 - chain) + ' 連鎖';
  document.getElementById('fever-sign').classList.toggle('fever-on', isFever());
  const bf = document.getElementById('ui-buff');
  if (buff && nowSec() < buff.until) bf.textContent = '金カニバフ ×' + buff.mult + '（あと ' + Math.ceil(buff.until - nowSec()) + ' 秒）';
  else bf.textContent = 'バフなし（カニは通常勤務中）';
  const stones = prestigeStones();
  document.getElementById('prestige-note').textContent =
    '転生石 ' + S.stones + ' 個 ／ 永久倍率 ×' + (Math.round(prestigeMult() * 10) / 10) +
    (stones > 0 ? ' ／ いま転生すると石 +' + stones : ' ／ 石は総ドパ10万から、転生で手に入ります');
  renderUpgradesCostsOnly();
}
function renderUpgradesCostsOnly() {
  // 毎フレームの再描画は重いので、コスト表示の買える/買えない色だけは renderUpgrades 側の再描画タイミングに任せる
}
function prestigeStones() {
  return Math.floor(Math.sqrt(S.totalDopa / 100000));
}
function doPrestige() {
  const gain = prestigeStones();
  if (gain <= 0) { notice('まだ転生できません。カニとして生まれ直すには総ドパ10万が必要です。'); return; }
  if (!window.confirm('転生しますか？ ドパと強化は消えますが、転生石 +' + gain + ' と永久倍率が残ります。カニとしての記憶はほぼ消えます。')) return;
  S.dopa = 0; S.totalDopa = 0; S.popped = 0; S.sinceBoss = 0; S.bossRetryAt = null;
  Object.keys(S.upg).forEach((k) => { S.upg[k] = 0; });
  S.stones += gain;
  crabs.slice().forEach(removeCrab);
  bossObj = null; chain = 0; buff = null; feverUntil = 0;
  notice('転生しました。新しいカニの人生の始まりです。前世より少し偉くなりました。');
  feed('転生の儀式が終わりました。カニ全員が拍手しています（ハサミで）。');
  checkAchievements(); renderUpgrades(); updateUI(); saveGame();
}

// ================= 入力 =================
function onPointerDown(ev) {
  ensureAudio();
  requestWakeLock();
  const wrap = document.getElementById('stage-wrap');
  const rect = wrap.getBoundingClientRect();
  const x = (ev.touches ? ev.touches[0].clientX : ev.clientX);
  const y = (ev.touches ? ev.touches[0].clientY : ev.clientY);
  pointerV.x = ((x - rect.left) / rect.width) * 2 - 1;
  pointerV.y = -((y - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerV, camera);
  const meshes = [];
  crabs.forEach((c) => c.group.traverse((o) => { if (o.isMesh) meshes.push(o); }));
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length > 0) {
    let node = hits[0].object;
    const root = node.userData.crabRoot;
    if (root && root.userData.crabRef) {
      const crab = root.userData.crabRef;
      const isCrit = Math.random() < critChance();
      explode(crab, 0, isCrit);
    }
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
  if (document.visibilityState === 'visible') requestWakeLock();
  else saveGame();
});

// ================= メインループ =================
let lastT = performance.now();
let uiTimer = 0;
let feedTimer = 14;
function loop(t) {
  requestAnimationFrame(loop);
  const rawDt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  const frozen = nowSec() < hitstopUntil;
  const dt = frozen ? 0 : rawDt;

  // 自動生産
  if (autoPerSec() > 0) {
    const gain = autoPerSec() * currentMult() * rawDt;
    S.dopa += gain; S.totalDopa += gain;
  }

  // スポーン
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnTimer = 0.9 + Math.random() * 0.9;
    const kind = Math.random() < goldChance() ? 'gold' : 'normal';
    spawnCrab(kind);
  }

  // カニの歩行
  crabs.forEach((c) => {
    c.group.position.x += c.speed * dt;
    c.phase += dt * 7;
    c.group.position.y = Math.abs(Math.sin(c.phase)) * 0.05;
    if (c.group.userData.legs) {
      c.group.userData.legs.forEach((leg, i) => {
        leg.rotation.x = Math.sin(c.phase + i * 1.1) * 0.28;
      });
    }
    if (c.group.userData.clawL) c.group.userData.clawL.rotation.y = Math.sin(c.phase * 0.6) * 0.12;
    if (c.group.userData.clawR) c.group.userData.clawR.rotation.y = -Math.sin(c.phase * 0.6) * 0.12;
    if (c.group.userData.bossSign) c.group.userData.bossSign.rotation.y = -c.group.rotation.y + Math.PI / 2 - Math.PI / 2;
    if (c.group.position.x > 14.5 || c.group.position.x < -14.5) removeCrab(c);
  });

  // ボスの制限時間
  if (bossObj && bossObj.bornAt && nowSec() - bossObj.bornAt > 30) {
    feed('常務取締役カニは次の会議へ去りました。損失はありません。あと15匹処理すると、また来ます。');
    notice('偉いカニは帰りました。損失なし。15匹処理すると再挑戦できます。');
    const b = bossObj; removeCrab(b);
    S.bossRetryAt = S.popped + 15;
  }

  // 連鎖タイマー
  if (chainTimer > 0) { chainTimer -= rawDt; if (chainTimer <= 0) chain = 0; }

  // 粒子
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= rawDt;
    if (p.life <= 0) { scene.remove(p.mesh); particles.splice(i, 1); continue; }
    p.vel.y -= 6.5 * rawDt;
    p.mesh.position.addScaledVector(p.vel, rawDt);
    p.mesh.rotation.x += rawDt * 5; p.mesh.rotation.y += rawDt * 4;
    if (p.mesh.position.y < 0.05) { p.mesh.position.y = 0.05; p.vel.y *= -0.35; }
  }

  // カメラシェイク（trauma^2）
  trauma = Math.max(0, trauma - rawDt * 1.6);
  const sh = trauma * trauma * (settings.shakeWeak ? 0.12 : 0.3);
  const tt = t / 1000;
  camera.position.set(
    camBase.x + (Math.sin(tt * 91.7) + Math.sin(tt * 47.3)) * 0.5 * sh,
    camBase.y + (Math.cos(tt * 83.1) + Math.sin(tt * 59.9)) * 0.5 * sh,
    camBase.z
  );
  camera.rotation.z = Math.sin(tt * 67.7) * sh * 0.12;
  camera.lookAt(0, 0.4, 0);

  // UI 更新は間引く
  uiTimer -= rawDt;
  if (uiTimer <= 0) { uiTimer = 0.25; updateUI(); }
  feedTimer -= rawDt;
  if (feedTimer <= 0) { feedTimer = 16 + Math.random() * 10; feed(FEED_LINES[Math.floor(Math.random() * FEED_LINES.length)]); }

  renderer.render(scene, camera);
}

// ================= 起動 =================
async function init() {
  buildScene();
  const loaded = await loadGame();

  // オフライン収益（自動分のみ・上限8時間）
  if (loaded && autoPerSec() > 0) {
    const elapsed = Math.min((Date.now() - (S.lastSeen || Date.now())) / 1000, 8 * 3600);
    if (elapsed > 60) {
      const gain = autoPerSec() * elapsed;
      S.dopa += gain; S.totalDopa += gain;
      notice('留守の間に自動カニ砲が ' + fmt(gain) + ' ドパ 稼ぎました（上限8時間）。カニは申告どおり働いていました。', 5000);
    }
  }

  // 設定UI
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
  document.getElementById('btn-prestige').addEventListener('click', doPrestige);
  let wipeArmed = false;
  document.getElementById('btn-wipe').addEventListener('click', async (ev) => {
    if (!wipeArmed) { wipeArmed = true; ev.target.textContent = '本当に消しますか？（もう1回押す）'; setTimeout(() => { wipeArmed = false; ev.target.textContent = '記録を全部消す'; }, 3500); return; }
    await wipeGame();
    S = defaultState();
    crabs.slice().forEach(removeCrab);
    chain = 0; buff = null; feverUntil = 0;
    renderUpgrades(); renderAchievements(); updateUI();
    notice('記録を消しました。カニたちは何事もなかった顔をしています。');
  });

  const wrap = document.getElementById('stage-wrap');
  wrap.addEventListener('pointerdown', onPointerDown);

  renderUpgrades(); renderAchievements(); updateUI();
  for (let i = 0; i < 6; i++) spawnCrab('normal');
  feed(loaded ? 'おかえりなさい。カニ経済はあなたを待っていました。' : 'カニ水産経済研究所へようこそ。まずカニをタップしてください。それが経済です。');

  setInterval(saveGame, 2500);
  window.addEventListener('beforeunload', () => { saveGame(); });
  requestAnimationFrame(loop);
}
document.addEventListener('DOMContentLoaded', init);
