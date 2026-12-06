'use strict';
/* カニドパ！ 独立版 v2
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
    bossRetryAt: null,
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

// ================= 保存（保存層を一本化） =================
/* バグ修正：保存可否は起動時に1回だけ実測で確定し、以後は変えない。
   「済み」と「保存できません」が交互に出ることは構造的に起きない。
   IndexedDBが使えない環境では localStorage に落とし、それも駄目なら「不可」を最初から表示する。 */
let storageMode = null; // 'idb' | 'local' | 'none'（probeStorage で1回だけ決まる）
let idbDb = null;
function idbOpen() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open('kanidopa-3d', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}
async function probeStorage() {
  if (storageMode) return storageMode;
  try {
    const db = await withTimeout(idbOpen(), 2000);
    await withTimeout(new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(1, '__probe__');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    }), 2000);
    idbDb = db;
    storageMode = 'idb';
    return storageMode;
  } catch (e) { /* IndexedDBが使えない環境では次を試す */ }
  try {
    localStorage.setItem('kanidopa-probe', '1');
    localStorage.removeItem('kanidopa-probe');
    storageMode = 'local';
    return storageMode;
  } catch (e) { /* それも駄目なら保存不可 */ }
  storageMode = 'none';
  return storageMode;
}
function setSaveState(t) {
  const el = document.getElementById('save-state');
  if (el) el.textContent = t;
}
async function saveGame() {
  if (!S || !storageMode || storageMode === 'none') return;
  S.lastSeen = Date.now();
  try {
    if (storageMode === 'idb') {
      if (!idbDb) idbDb = await idbOpen();
      await new Promise((resolve, reject) => {
        const tx = idbDb.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(JSON.parse(JSON.stringify(S)), 'main');
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
    } else {
      localStorage.setItem('kanidopa-save', JSON.stringify(S));
    }
    setSaveState('保存：済み（' + new Date().toLocaleTimeString('ja-JP') + '）');
  } catch (e) {
    // 可否の結論は覆さない。失敗は失敗としてだけ伝える
    setSaveState('保存：失敗しました（自動で再試行します）');
  }
}
async function loadGame() {
  await probeStorage();
  try {
    let data = null;
    if (storageMode === 'idb' && idbDb) {
      data = await new Promise((resolve, reject) => {
        const tx = idbDb.transaction('kv', 'readonly');
        const r = tx.objectStore('kv').get('main');
        r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
    } else if (storageMode === 'local') {
      const raw = localStorage.getItem('kanidopa-save');
      if (raw) data = JSON.parse(raw);
    }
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
    if (storageMode === 'idb' && idbDb) {
      await new Promise((resolve) => {
        const tx = idbDb.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete('main');
        tx.oncomplete = resolve; tx.onerror = resolve;
      });
    }
    if (storageMode === 'local') localStorage.removeItem('kanidopa-save');
  } catch (e) {}
  setSaveState(storageMode === 'none' ? '保存：この環境では保存できません' : '保存：未保存');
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
  const f = 280 * Math.pow(2, Math.min(depth, 24) / 12);
  tone(f, 0.09, 'square', 0.7);
  tone(f * 1.5, 0.06, 'triangle', 0.5, 0.015);
}
function sfxCrit() { tone(880, 0.12, 'square', 0.9); tone(1320, 0.14, 'square', 0.8, 0.05); }
function sfxGold() { [660, 880, 1100, 1460].forEach((f, i) => tone(f, 0.12, 'triangle', 0.8, i * 0.06)); }
function sfxFever() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.16, 'square', 0.8, i * 0.07)); }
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
// 甲羅：まだら模様＋粒状の凹凸＋横の節（溝）の陰影を描き込む。シードで個体差
function crabTexture(seed) {
  const rand = mulberry32(seed);
  return canvasTex(512, 512, (g) => {
    g.fillStyle = '#9c3524'; g.fillRect(0, 0, 512, 512);
    // まだら模様（大きめの色ムラ）
    const cols = ['#8a2a1e', '#ab4030', '#93321f', '#b5502f', '#7e241b', '#a03a28'];
    for (let i = 0; i < 130; i++) {
      g.fillStyle = cols[Math.floor(rand() * cols.length)];
      g.globalAlpha = 0.16 + rand() * 0.22;
      const r = 18 + rand() * 62;
      g.beginPath(); g.ellipse(rand() * 512, rand() * 512, r, r * (0.5 + rand() * 0.6), rand() * 3.2, 0, Math.PI * 2); g.fill();
    }
    // 横の節（溝）：暗い帯を数本
    g.globalAlpha = 1;
    [0.24, 0.44, 0.64, 0.82].forEach((fy) => {
      const y = fy * 512 + (rand() - 0.5) * 10;
      g.fillStyle = 'rgba(70,16,10,0.5)';
      g.fillRect(0, y, 512, 7 + rand() * 5);
      g.fillStyle = 'rgba(255,205,170,0.20)';
      g.fillRect(0, y + 9, 512, 4);
    });
    // 粒状の凹凸（細かい点描）
    for (let i = 0; i < 5200; i++) {
      const x = rand() * 512, y = rand() * 512;
      g.fillStyle = rand() < 0.5 ? 'rgba(60,12,8,0.35)' : 'rgba(255,190,150,0.28)';
      g.globalAlpha = 0.25 + rand() * 0.5;
      g.fillRect(x, y, 1.6, 1.6);
    }
    // 白っぽい斑点（実在のカニの甲羅にある小斑）
    g.globalAlpha = 1;
    for (let i = 0; i < 260; i++) {
      g.fillStyle = 'rgba(245,220,190,0.5)';
      g.globalAlpha = 0.12 + rand() * 0.25;
      g.beginPath(); g.arc(rand() * 512, rand() * 512, 1 + rand() * 2.4, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  });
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
    g.fillStyle = '#e6cf9e'; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(160,128,78,0.4)' : 'rgba(255,244,214,0.5)';
      g.fillRect(rand() * 512, rand() * 512, 1.6, 1.6);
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
    g.fillStyle = '#3d7ea6'; g.fillRect(0, 0, 256, 256);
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
  });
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
    gr.addColorStop(0, '#6ea8c8');
    gr.addColorStop(0.45, '#a8cddd');
    gr.addColorStop(0.78, '#dcead9');
    gr.addColorStop(1, '#f7e3ba');
    g.fillStyle = gr; g.fillRect(0, 0, 16, 512);
  });
}
function blobShadowTexture() {
  return canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    gr.addColorStop(0, 'rgba(40,26,16,0.5)');
    gr.addColorStop(0.7, 'rgba(40,26,16,0.28)');
    gr.addColorStop(1, 'rgba(40,26,16,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }, false);
}

// ================= カニの造形 =================
let crabSeedCounter = Math.floor(Math.random() * 100000);
function orientY(obj, dir) {
  // +Y軸を dir へ向ける
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  obj.quaternion.copy(q);
}
function makeClaw(side, shellMat, darkMat, group) {
  const claw = new THREE.Group();
  claw.position.set(side * 0.58, 0.44, 0.40);
  // 腕（節のある2段）
  const arm1 = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.34, 10), darkMat);
  arm1.position.set(side * 0.10, -0.05, 0.08); arm1.rotation.z = -side * 0.85; arm1.rotation.x = 0.35;
  arm1.userData.crabRoot = group; claw.add(arm1);
  const joint = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), shellMat);
  joint.position.set(side * 0.24, -0.10, 0.20); joint.userData.crabRoot = group; claw.add(joint);
  const arm2 = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.26, 10), darkMat);
  arm2.position.set(side * 0.30, -0.08, 0.30); arm2.rotation.x = 1.0; arm2.rotation.z = -side * 0.3;
  arm2.userData.crabRoot = group; claw.add(arm2);
  // 掌部（平たく長い）
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 14), shellMat);
  palm.scale.set(0.55, 0.68, 1.18); palm.position.set(side * 0.34, -0.06, 0.48);
  palm.userData.crabRoot = group; claw.add(palm);
  // 固定指（掌からまっすぐ伸びる）
  const fixed = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.36, 10), shellMat);
  fixed.scale.set(0.72, 1, 1); fixed.rotation.x = Math.PI / 2;
  fixed.position.set(side * 0.34, -0.10, 0.86);
  fixed.userData.crabRoot = group; claw.add(fixed);
  // 可動指（付け根で開閉する）
  const fingerPivot = new THREE.Group();
  fingerPivot.position.set(side * 0.30, 0.06, 0.62);
  const movable = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.32, 10), darkMat);
  movable.scale.set(0.7, 1, 1); movable.rotation.x = Math.PI / 2;
  movable.position.set(0, 0.01, 0.17);
  movable.userData.crabRoot = group; fingerPivot.add(movable);
  fingerPivot.userData.baseRotX = 0;
  claw.add(fingerPivot);
  group.add(claw);
  return fingerPivot;
}
function makeLeg(side, idx, shellMatRef, darkMat, group) {
  // 脚1対ぶん：股関節ピボット＋膝関節ピボットを返す（歩行アニメ用）
  const sizeMul = [1.0, 0.95, 0.9, 0.78][idx];
  const zPos = [0.34, 0.10, -0.14, -0.38][idx];
  const pivot = new THREE.Group();
  pivot.position.set(side * 0.52, 0.46, zPos);
  const L1 = 0.52 * sizeMul, L2 = 0.5 * sizeMul, L3 = 0.28 * sizeMul;
  // 基節（短く太い付け根）
  const coxa = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.2, 8), darkMat);
  coxa.rotation.z = -side * 1.25; coxa.position.set(side * 0.07, 0.03, 0);
  coxa.userData.crabRoot = group; pivot.add(coxa);
  // 長節（外へ・少し上へ）
  const dir1 = new THREE.Vector3(side * 0.85, 0.5, 0).normalize();
  const merus = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.06, L1, 8), darkMat);
  orientY(merus, dir1);
  merus.position.copy(dir1.clone().multiplyScalar(L1 / 2)).add(new THREE.Vector3(side * 0.12, 0.05, 0));
  merus.userData.crabRoot = group; pivot.add(merus);
  // 膝関節
  const knee = new THREE.Group();
  knee.position.copy(dir1.clone().multiplyScalar(L1)).add(new THREE.Vector3(side * 0.12, 0.05, 0));
  pivot.add(knee);
  const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), shellMatRef);
  kneeBall.userData.crabRoot = group; knee.add(kneeBall);
  // 前節（外へ・下へ）
  const dir2 = new THREE.Vector3(side * 0.55, -0.83, 0).normalize();
  const propodus = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.042, L2, 8), darkMat);
  orientY(propodus, dir2);
  propodus.position.copy(dir2.clone().multiplyScalar(L2 / 2));
  propodus.userData.crabRoot = group; knee.add(propodus);
  // 指節（爪先：下向きの細い錐）
  const anklePos = dir2.clone().multiplyScalar(L2);
  const dir3 = new THREE.Vector3(side * 0.2, -0.98, 0).normalize();
  const dactyl = new THREE.Mesh(new THREE.ConeGeometry(0.028, L3, 8), darkMat);
  orientY(dactyl, dir3); // 錐の先端（+Y側）を下向き方向へ
  dactyl.position.copy(anklePos).add(dir3.clone().multiplyScalar(L3 / 2));
  dactyl.userData.crabRoot = group; knee.add(dactyl);
  group.add(pivot);
  return { pivot, knee, side, off: ((idx + (side > 0 ? 0 : 1)) % 2) * Math.PI + idx * 0.35 };
}
function makeCrab(kind) {
  const seed = ++crabSeedCounter * 7919 + (kind === 'boss' ? 131 : kind === 'gold' ? 57 : 0);
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  const isGold = kind === 'gold';
  const isBoss = kind === 'boss';
  const tex = crabTexture(seed);
  const shellMat = new THREE.MeshStandardMaterial({
    map: tex, bumpMap: tex, bumpScale: 0.6,
    color: isGold ? 0xd9a419 : (isBoss ? 0x9a6a58 : 0xffffff),
    roughness: isGold ? 0.34 : 0.42, metalness: isGold ? 0.55 : 0.08,
  });
  if (!isGold && !isBoss) shellMat.color.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.18, (rand() - 0.5) * 0.09);
  const darkMat = new THREE.MeshStandardMaterial({
    map: tex, color: isGold ? 0xb8892a : 0x8a4638, roughness: 0.5, metalness: isGold ? 0.45 : 0.05,
  });
  const paleMat = new THREE.MeshStandardMaterial({ color: isGold ? 0xe8cc8a : 0xd9c6a8, roughness: 0.85 });

  // 甲羅：幅広・扁平（実在のカニの比率：幅≒奥行きの1.5倍）
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.62, 28, 20), shellMat);
  shell.scale.set(1.35, 0.5, 0.88); shell.position.y = 0.52;
  shell.userData.crabRoot = group;
  group.add(shell);
  // 甲羅の横の節（溝）：帯を3本、甲羅の曲面に沿わせる
  [-0.26, 0.03, 0.30].forEach((z) => {
    const s = Math.sqrt(Math.max(0.25, 1 - Math.pow(z / 0.55, 2)));
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.605, 0.016, 8, 40), darkMat);
    band.scale.set(1.35 * s, 0.5 * s, 1);
    band.position.set(0, 0.52, z);
    band.userData.crabRoot = group;
    group.add(band);
  });
  // 縁の棘（前側面の鋸歯）：前縁〜側縁に並べる
  const spineAngles = [-1.25, -0.95, -0.65, -0.35, -0.17, 0, 0.17, 0.35, 0.65, 0.95, 1.25];
  spineAngles.forEach((a) => {
    const front = Math.abs(a) < 0.2;
    const spine = new THREE.Mesh(new THREE.ConeGeometry(front ? 0.028 : 0.04, front ? 0.09 : 0.15, 8), shellMat);
    const dir = new THREE.Vector3(Math.sin(a), 0.18, Math.cos(a));
    spine.position.set(0.82 * Math.sin(a), 0.48, 0.52 * Math.cos(a));
    orientY(spine, dir);
    spine.position.add(dir.clone().normalize().multiplyScalar(0.03));
    spine.userData.crabRoot = group;
    group.add(spine);
  });
  // 裏側（腹）：淡色の腹面＋腹節のフタ
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.58, 20, 12), paleMat);
  belly.scale.set(1.12, 0.3, 0.78); belly.position.y = 0.35;
  belly.userData.crabRoot = group;
  group.add(belly);
  const flap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.52, 12), paleMat);
  flap.scale.set(1, 1, 0.35); flap.rotation.x = Math.PI / 2 + 0.5;
  flap.position.set(0, 0.30, -0.05);
  flap.userData.crabRoot = group;
  group.add(flap);

  // ハサミ（左右）
  group.userData.fingers = [
    makeClaw(-1, shellMat, darkMat, group),
    makeClaw(1, shellMat, darkMat, group),
  ];
  // 脚（4対）
  group.userData.legParts = [];
  [-1, 1].forEach((side) => {
    for (let i = 0; i < 4; i++) group.userData.legParts.push(makeLeg(side, i, shellMat, darkMat, group));
  });
  // 目：前縁の窪みに収まる眼柄＋眼球（ハイライト付き）
  [-1, 1].forEach((side) => {
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), darkMat);
    socket.position.set(side * 0.19, 0.55, 0.50); socket.userData.crabRoot = group; group.add(socket);
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, 0.17, 8), darkMat);
    stalk.position.set(side * 0.19, 0.62, 0.53); stalk.rotation.x = -0.35;
    stalk.userData.crabRoot = group; group.add(stalk);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x17110d, roughness: 0.12, metalness: 0.25 }));
    eye.scale.set(0.9, 1.25, 0.9); eye.position.set(side * 0.19, 0.72, 0.57);
    eye.userData.crabRoot = group; group.add(eye);
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff }));
    hl.position.set(side * 0.17, 0.76, 0.62); hl.userData.crabRoot = group; group.add(hl);
  });

  // 接触影（blob）：接地感用。タップ判定からは除外する
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 1.7),
    new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false })
  );
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02;
  blob.userData.noHit = true; blob.renderOrder = 1;
  group.add(blob);
  group.userData.blob = blob;

  if (isBoss) {
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 0.53),
      new THREE.MeshBasicMaterial({ map: signTexture('常務取締役カニ', '#fff3d6', '#1d3557'), side: THREE.DoubleSide })
    );
    sign.position.set(0, 1.55, 0); sign.userData.crabRoot = group; sign.userData.noShadow = true;
    group.add(sign);
    group.userData.bossSign = sign;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 6),
      new THREE.MeshStandardMaterial({ color: 0x8a6b42, roughness: 0.9 }));
    pole.position.set(0, 1.1, -0.1); pole.userData.crabRoot = group;
    group.add(pole);
  }
  // 個体差：大きさ（ボスは別格、それ以外は±）
  const baseScale = isBoss ? 1.7 : 0.85 + rand() * 0.35;
  group.scale.setScalar(baseScale);
  group.userData.baseScale = baseScale;
  // 実シャドウ
  group.traverse((o) => { if (o.isMesh && !o.userData.noHit && !o.userData.noShadow) o.castShadow = true; });
  return group;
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
const MAX_CRABS = LOW_POWER ? 9 : 13;
const MAX_PARTICLES = LOW_POWER ? 260 : 480;
let scene, camera, renderer, raycaster, pointerV;
let crabs = [];
let particles = [];
let trauma = 0;
let hitstopUntil = 0;
let camBase = null;
let clouds = [];
let foamStrip = null;
let seaTex = null;

function makeStall(x, mainText, norenText, accentColor) {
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
  // 提灯
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xffe9b8, emissive: 0xffb85c, emissiveIntensity: 0.35, roughness: 0.7 }));
  lantern.scale.set(1, 0.85, 1); lantern.position.set(1.45, 2.2, 0.6); stall.add(lantern);
  const lstring = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6), woodMat);
  lstring.position.set(1.45, 2.42, 0.6); stall.add(lstring);
  // 側面の小看板
  const side = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.08), accentMat);
  side.position.set(-1.5, 1.2, 0.4); side.rotation.y = 0.4; stall.add(side);
  stall.position.set(x, 0, -3.6);
  return stall;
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
  scene.fog = new THREE.Fog(0xdcead9, 30, 52);
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  camera.position.set(0, 5.6, 10.8);
  camera.lookAt(0, 0.3, -0.5);
  camBase = camera.position.clone();

  const sun = new THREE.DirectionalLight(0xfff2d8, 1.2);
  sun.position.set(6, 11, 6);
  if (!LOW_POWER) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -15; sun.shadow.camera.right = 15;
    sun.shadow.camera.top = 15; sun.shadow.camera.bottom = -15;
    sun.shadow.camera.far = 40;
    sun.shadow.bias = -0.002;
  }
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0xfff6e0, 0.6));

  // 雲（平たい白の塊がゆっくり流れる）
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 });
  [[-9, 8.4, -17, 1.2], [3, 9.4, -19, 1.6], [10, 8.0, -16, 0.9], [-3, 10.2, -21, 1.9]].forEach((cd) => {
    const cloud = new THREE.Group();
    [[0, 0, 0, 1], [0.9, -0.08, 0.2, 0.7], [-0.9, -0.06, -0.1, 0.75], [0.3, 0.22, 0, 0.6]].forEach((p) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.8, 14, 10), cloudMat);
      s.scale.set(p[3] * 1.5, p[3] * 0.5, p[3]);
      s.position.set(p[0], p[1], p[2]);
      cloud.add(s);
    });
    cloud.position.set(cd[0], cd[1], cd[2]);
    cloud.scale.setScalar(cd[3]);
    cloud.userData.speed = 0.08 + Math.random() * 0.1;
    scene.add(cloud); clouds.push(cloud);
  });

  // 浜辺（砂テクスチャ：砂粒・貝殻・小石・足跡）
  const sand = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 22),
    new THREE.MeshStandardMaterial({ map: sandTexture(), roughness: 1 })
  );
  sand.rotation.x = -Math.PI / 2; sand.position.z = 1;
  sand.receiveShadow = true;
  scene.add(sand);
  // 海（波の筋テクスチャ＋泡の帯を往復させる）
  seaTex = seaTexture();
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 8),
    new THREE.MeshStandardMaterial({ map: seaTex, roughness: 0.32, metalness: 0.08 })
  );
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.03, -8); scene.add(sea);
  foamStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 1.1),
    new THREE.MeshBasicMaterial({ map: foamTexture(), transparent: true, depthWrite: false, opacity: 0.85 })
  );
  foamStrip.rotation.x = -Math.PI / 2; foamStrip.position.set(0, 0.05, -4.1);
  scene.add(foamStrip);

  // 屋台（具体物つき）＋案内板
  scene.add(makeStall(-7.4, 'カニ汁 300円', 'カ', 0xe6392b));
  scene.add(makeStall(7.4, '甲羅磨き 500円', '磨', 0x2a7f62));
  const post = new THREE.Group();
  const postPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.9, 8),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 }));
  postPole.position.y = 0.95; postPole.castShadow = true; post.add(postPole);
  const postSign = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.6),
    new THREE.MeshBasicMaterial({ map: signTexture('会議場はこちら', '#fff3d6', '#1d3557'), side: THREE.DoubleSide }));
  postSign.position.y = 1.75; post.add(postSign);
  post.position.set(0, 0, -3.9); post.rotation.y = -0.12;
  scene.add(post);

  // 岩（質感と大きさを揃える）
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 1, flatShading: true });
  [[-3.4, 3.0, 0.42], [4.6, 3.6, 0.3], [6.6, 1.0, 0.55], [-6.8, 1.8, 0.36], [2.2, -2.6, 0.26]].forEach((p) => {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(p[2], 0), stoneMat);
    rock.position.set(p[0], p[2] * 0.45, p[1]);
    rock.rotation.set(p[0] * 1.3, p[1], p[2] * 2);
    rock.castShadow = true; rock.receiveShadow = true;
    scene.add(rock);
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
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

// ================= ゲーム進行 =================
let chain = 0;
let chainTimer = 0;
let feverUntil = 0;
let buff = null;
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
  group.position.set(fromLeft ? -11 : 11, 0, -2.2 + Math.random() * 5.6);
  group.rotation.y = fromLeft ? Math.PI / 2 : -Math.PI / 2;
  scene.add(group);
  const hp = kind === 'boss' ? bossMaxHp() : 1;
  const crab = {
    group, kind, hp, maxHp: hp,
    speed: (fromLeft ? 1 : -1) * (0.55 + Math.random() * 0.6) * (kind === 'boss' ? 0.45 : 1),
    phase: Math.random() * Math.PI * 2,
    boss: kind === 'boss',
  };
  // タップ判定の追跡用：全メッシュから個体へ辿れるようにする
  group.traverse((o) => { if (o.isMesh && !o.userData.noHit) o.userData.crabRef = crab; });
  if (group.userData.blob) delete group.userData.blob.userData.crabRef;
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

  const dmg = wasBoss ? (1 + S.upg.boss) : 1;
  crab.hp -= dmg;
  if (crab.hp > 0) {
    spawnParticles(pos, 0xe6392b, 9, false);
    sfxPop(depth);
    addTrauma(0.25);
    hitstopUntil = Math.max(hitstopUntil, nowSec() + 0.03);
    updateUI();
    return;
  }

  removeCrab(crab);
  chain++;
  chainTimer = 1.2;

  // 報酬：数字の加算と表示更新を、演出より先に必ず通す（タップ→数字が追える形）
  let gain = tapPower();
  if (wasGold) gain *= 8;
  if (wasBoss) gain *= 60;
  if (isCrit) gain *= critMult();
  gain *= currentMult();
  S.dopa += gain; S.totalDopa += gain;
  S.popped++;
  if (!wasBoss) S.sinceBoss++;
  updateUI();

  // 演出
  const tier = wasBoss ? 38 : wasGold ? 24 : isCrit ? 14 : 9;
  spawnParticles(pos, wasGold ? 0xf2a007 : 0xe6392b, tier, wasBoss || isCrit);
  spawnParticles(pos, 0xfff3d6, Math.floor(tier / 2), false);
  if (isCrit) sfxCrit(); else sfxPop(depth);
  addTrauma(wasBoss ? 0.85 : wasGold ? 0.5 : 0.3);
  hitstopUntil = Math.max(hitstopUntil, nowSec() + (wasBoss ? 0.1 : isCrit ? 0.05 : 0.03));
  if (wasBoss) { buzz([200, 100, 200]); notice('偉いカニが退職しました。長い間お疲れさまでした。'); feed('速報：常務取締役カニ、退職。次の偉いカニの就任式が予定されています。'); }

  if (wasGold) {
    const table = [{ m: 2, d: 15 }, { m: 3, d: 12 }, { m: 5, d: 10 }];
    const pick = table[Math.floor(Math.random() * table.length)];
    buff = { mult: pick.m, until: nowSec() + pick.d };
    sfxGold();
    notice('金カニ効果：×' + pick.m + '（' + pick.d + '秒間）。カニたちがざわついています。');
  }

  if (chain >= 25 && !isFever()) {
    feverUntil = nowSec() + feverDuration();
    sfxFever(); buzz([60, 40, 60, 40, 120]);
    document.getElementById('fever-banner').classList.remove('hidden');
    feed('フィーバー会議が招集されました。全カニ出席です。');
    setTimeout(() => document.getElementById('fever-banner').classList.add('hidden'), 1800);
  }

  maybeSpawnBoss();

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
  { id: 'p10',   name: '新人研修修了',       desc: 'カニを10匹処理した。研修は以上です。',        hint: 'ヒント：カニを合計10匹タップすると承認されます。', test: () => S.popped >= 10 },
  { id: 'p100',  name: 'カニ経済の担い手',   desc: 'カニを100匹処理した。経済は回っています。',  hint: 'ヒント：カニを合計100匹処理すると昇進します。', test: () => S.popped >= 100 },
  { id: 'p1000', name: 'カニ長者',           desc: 'カニを1,000匹処理した。長者番付に載るのはカニだけです。', hint: 'ヒント：カニを合計1,000匹処理すると番付に載ります。', test: () => S.popped >= 1000 },
  { id: 'd1m',   name: '会議室の主',         desc: '総ドパ100万到達。会議室はあなたのものです。カニの許可は取れています。', hint: 'ヒント：総ドパが100万に届くと会議室がもらえます。', test: () => S.totalDopa >= 1e6 },
  { id: 'reb1',  name: '生まれ直したカニ',   desc: '1回転生した。前世の記憶はハサミの感触だけ残っています。', hint: 'ヒント：事務所で1回転生すると承認されます。', test: () => S.stones >= 1 },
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
    const unlocked = !!S.ach[a.id];
    div.className = 'ach' + (unlocked ? '' : ' locked');
    // 未解放は「？？？」の繰り返しにせず、シルエット＋その実績専用のヒントを出す
    div.innerHTML = unlocked
      ? '<span class="ach-name">' + a.name + '</span><br>' + a.desc
      : '<span class="ach-name ach-silhouette">？？？</span><br><span class="ach-hint">' + a.hint + '</span>';
    box.appendChild(div);
  });
}

// ================= UI =================
function unlockedUpgrades() {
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
  const shownList = unlockedUpgrades();
  shownList.forEach((u) => {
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
  // 次の解放予告：前の木札の名前を出す具体的なヒントにする
  if (shownList.length < UPGRADES.length) {
    const prev = shownList[shownList.length - 1];
    const div = document.createElement('div');
    div.className = 'upgrade locked';
    div.innerHTML = '<span><span class="upg-name">？？？</span>' +
      '<div class="upg-desc">次の木札です。「' + prev.name + '」を1枚買うと正体が分かります。カニの人事です。</div></span>';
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

// ================= 入力（タップ→数字を必ず通す） =================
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
  // 第1段：レイキャスト（全メッシュに crabRef を付けているので個体まで辿れる）
  pointerV.x = (px / rect.width) * 2 - 1;
  pointerV.y = -(py / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerV, camera);
  const meshes = [];
  crabs.forEach((c) => c.group.traverse((o) => { if (o.isMesh && !o.userData.noHit) meshes.push(o); }));
  const hits = raycaster.intersectObjects(meshes, false);
  for (let i = 0; i < hits.length; i++) {
    const crab = crabFromObject(hits[i].object);
    if (crab && crabs.includes(crab)) return crab;
  }
  // 第2段：指の大きさに合わせた画面距離フォールバック（カニ本体より広く取る）
  const v = new THREE.Vector3();
  let best = null, bestD = Infinity;
  crabs.forEach((c) => {
    v.copy(c.group.position); v.y += 0.5; v.project(camera);
    if (v.z > 1) return;
    const sx = (v.x * 0.5 + 0.5) * rect.width;
    const sy = (-v.y * 0.5 + 0.5) * rect.height;
    const d = Math.hypot(sx - px, sy - py);
    const threshold = Math.max(105, 120 * (c.group.userData.baseScale || 1)); // px：指1本ぶんより広く
    if (d < threshold && d < bestD) { bestD = d; best = c; }
  });
  return best;
}
function onPointerDown(ev) {
  ensureAudio();
  requestWakeLock();
  const crab = pickCrab(ev.clientX, ev.clientY);
  if (crab) {
    const isCrit = Math.random() < critChance();
    explode(crab, 0, isCrit);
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
let lastT = performance.now();
let uiTimer = 0;
let feedTimer = 14;
function loop(t) {
  requestAnimationFrame(loop);
  const rawDt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  const frozen = nowSec() < hitstopUntil;
  const dt = frozen ? 0 : rawDt;

  if (autoPerSec() > 0) {
    const gain = autoPerSec() * currentMult() * rawDt;
    S.dopa += gain; S.totalDopa += gain;
  }

  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnTimer = 0.9 + Math.random() * 0.9;
    const kind = Math.random() < goldChance() ? 'gold' : 'normal';
    spawnCrab(kind);
  }

  // カニの歩行：脚は交互位相で振り＋膝の持ち上げ。滑走に見えないよう体の上下も脚に同期
  crabs.forEach((c) => {
    c.group.position.x += c.speed * dt;
    c.phase += dt * 7;
    const bob = Math.abs(Math.sin(c.phase)) * 0.045;
    c.group.position.y = bob;
    if (c.group.userData.legParts) {
      c.group.userData.legParts.forEach((lp) => {
        lp.pivot.rotation.y = Math.sin(c.phase + lp.off) * 0.3;
        lp.knee.rotation.z = -lp.side * Math.max(0, Math.sin(c.phase + lp.off + 1.1)) * 0.38;
      });
    }
    if (c.group.userData.fingers) {
      c.group.userData.fingers.forEach((fp, i) => {
        fp.rotation.x = Math.sin(c.phase * 0.8 + i * 1.7) * 0.16 - 0.05;
      });
    }
    if (c.group.userData.bossSign) c.group.userData.bossSign.rotation.y = -c.group.rotation.y;
    if (c.group.userData.blob) c.group.userData.blob.position.y = 0.02 - bob;
    if (c.group.position.x > 13.5 || c.group.position.x < -13.5) removeCrab(c);
  });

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

  if (bossObj && bossObj.bornAt && nowSec() - bossObj.bornAt > 30) {
    feed('常務取締役カニは次の会議へ去りました。損失はありません。あと15匹処理すると、また来ます。');
    notice('偉いカニは帰りました。損失なし。15匹処理すると再挑戦できます。');
    const b = bossObj; removeCrab(b);
    S.bossRetryAt = S.popped + 15;
  }

  if (chainTimer > 0) { chainTimer -= rawDt; if (chainTimer <= 0) chain = 0; }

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
  feedTimer -= rawDt;
  if (feedTimer <= 0) { feedTimer = 16 + Math.random() * 10; feed(FEED_LINES[Math.floor(Math.random() * FEED_LINES.length)]); }

  renderer.render(scene, camera);
}

// ================= 起動 =================
async function init() {
  buildScene();
  const loaded = await loadGame();

  // 保存可否の表示は、起動時に確定した storageMode で一貫させる
  if (storageMode === 'none') setSaveState('保存：この環境では保存できません（開いている間だけ記録されます）');
  else if (storageMode === 'local') setSaveState('保存：未保存（この端末内に保存します）');

  if (loaded && autoPerSec() > 0) {
    const elapsed = Math.min((Date.now() - (S.lastSeen || Date.now())) / 1000, 8 * 3600);
    if (elapsed > 60) {
      const gain = autoPerSec() * elapsed;
      S.dopa += gain; S.totalDopa += gain;
      notice('留守の間に自動カニ砲が ' + fmt(gain) + ' ドパ 稼ぎました（上限8時間）。カニは申告どおり働いていました。', 5000);
    }
  }

  // 下部タブの切り替え（同型パネルの横並びはしない）
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPages = document.querySelectorAll('.tab-page');
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
      tabPages.forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + btn.dataset.tab));
    });
  });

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
