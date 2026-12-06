import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
/* カニドパ！ 独立版 v3
   設計正本：DESIGN_SPEC.md。カニは本物の3Dモデル（assets/crab.glb、CC0）を使う。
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

// ================= 保存（localStorage同期書き込みを正とする） =================
/* v2のバグ：IndexedDBのプローブ成功後に実書込みが失敗し、「保存：済み」と
   「保存：失敗しました」が矛盾して表示され、再読み込みで進捗が消えた。
   v3の方針：保存は localStorage への同期書き込みを正とする（書いた瞬間に成否が分かり、
   読み戻し照合まで同期で完結する）。IndexedDBは補助ミラーで、表示の根拠にはしない。
   保存は変更のたびに即時（タップ報酬・購入・転生）＋定期＋終了時に行う。 */
const SAVE_KEY = 'kanidopa-save-v3';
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
      const req = indexedDB.open('kanidopa-3d', 1);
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
      const req = indexedDB.open('kanidopa-3d', 1);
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
async function loadGame() {
  let data = null;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) data = JSON.parse(raw);
  } catch (e) { data = null; }
  if (!data) { // v2の旧キーからの引き継ぎ
    try {
      const raw = localStorage.getItem('kanidopa-save');
      if (raw) data = JSON.parse(raw);
    } catch (e) { data = null; }
  }
  if (!data) data = await readIdbSave(); // 最後に補助ミラー
  if (data && data.v === 1) {
    S = Object.assign(defaultState(), data);
    S.upg = Object.assign(defaultState().upg, data.upg || {});
    return true;
  }
  S = defaultState();
  return false;
}
function wipeGame() {
  try { localStorage.removeItem(SAVE_KEY); localStorage.removeItem('kanidopa-save'); } catch (e) {}
  try {
    if (window.indexedDB) {
      const req = indexedDB.open('kanidopa-3d', 1);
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

// ================= カニの造形（本物の3Dモデル） =================
/* カニはコード組み立てを廃止し、実在のglTFモデル（assets/crab.glb）を使う。
   出典・ライセンス・検証結果は assets/SOURCE.md（「Red Crab」Mint、CC0 1.0）。
   モデルは静的（アニメーションなし）なので、移動は体全体の横揺れ・上下動・首振りで補う。
   読み込みに失敗した場合はプリミティブ組み立てへは戻らず、再試行し、駄目ならその旨を知らせる。 */
const CRAB_BASE_WIDTH = 0.45;   // 通常カニの目標の幅（ワールド単位）。屋台幅3.3の約1/7（仕様上限は屋台幅の1/6=0.55。個体差最大1.2倍でも0.54に収まる）
const CRAB_NATIVE_WIDTH = 1.89; // GLB実測の幅（assets/SOURCE.md の検証値）
let crabProto = null;
let crabLoadFailed = false;
function loadCrabModel() {
  const loader = new GLTFLoader();
  return new Promise((resolve) => {
    let attempts = 0;
    const tryLoad = () => {
      attempts++;
      loader.load('assets/crab.glb', (gltf) => {
        crabProto = gltf.scene;
        resolve(true);
      }, undefined, () => {
        if (attempts < 3) setTimeout(tryLoad, 1200);
        else { crabLoadFailed = true; resolve(false); }
      });
    };
    tryLoad();
  });
}
let crabSeedCounter = Math.floor(Math.random() * 100000);
function makeCrab(kind) {
  if (!crabProto) return null;
  const seed = ++crabSeedCounter * 7919 + (kind === 'boss' ? 131 : kind === 'gold' ? 57 : 0);
  const rand = mulberry32(seed);
  const isGold = kind === 'gold';
  const isBoss = kind === 'boss';
  const group = new THREE.Group();
  const model = crabProto.clone(true);
  // 原型は原点が体の中心（Y実測 -0.709〜+0.715）。足元が y=0 に来るよう持ち上げる
  model.position.y = 0.715;
  // 個体差：色違いが一目で分かる強さで付ける（v3の微弱な色調シフトはテクスチャ色に埋もれて判別できなかった）。
  // マテリアルは個体ごとに複製済みなので、色乗算を赤〜橙〜茶〜深紅のパレットから明確に変え、
  // さらに emissive に同色を微量混ぜて、テクスチャの色に埋もれず色の違いが残るようにする。
  const CRAB_TINTS = [0xffffff, 0xff9a52, 0xe2603c, 0xb97a4e, 0x9c2b1e, 0xffc38a, 0xd84f26];
  const tint = new THREE.Color(isGold ? 0xffc23d : isBoss ? 0xb98a72 : CRAB_TINTS[Math.floor(rand() * CRAB_TINTS.length)]);
  model.traverse((o) => {
    if (o.isMesh) {
      o.material = o.material.clone();
      o.material.color.copy(tint);
      if (!isGold && o.material.emissive) o.material.emissive.copy(tint).multiplyScalar(0.14);
      if (isGold) { o.material.metalness = 0.65; o.material.roughness = 0.3; }
      o.castShadow = true;
      o.userData.crabRoot = group;
    }
  });
  group.add(model);
  group.userData.model = model;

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
    sign.position.set(0, 1.78, 0); sign.userData.crabRoot = group; sign.userData.noShadow = true;
    group.add(sign);
    group.userData.bossSign = sign;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 6),
      new THREE.MeshStandardMaterial({ color: 0x8a6b42, roughness: 0.9 }));
    pole.position.set(0, 1.32, -0.1); pole.userData.crabRoot = group;
    group.add(pole);
  }
  // 個体差：スケール0.8〜1.2（色の差と合わせてクローン感を消す）。ボスは通常の1.5倍まで
  const variation = 0.8 + rand() * 0.4;
  const baseScale = (CRAB_BASE_WIDTH / CRAB_NATIVE_WIDTH) * variation * (isBoss ? 1.5 : 1);
  group.scale.setScalar(baseScale);
  group.userData.baseScale = baseScale;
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
const FIELD_HALF = 4.5; // カニの活動範囲（±）。端で半分切れない内側マージン込み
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

const festivalParts = { lanterns: [], roofs: [] }; // フィーバー時に提灯と屋台の幕を切り替える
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
function buildMilestoneBoard() {
  boardCanvas = document.createElement('canvas');
  boardCanvas.width = 1024; boardCanvas.height = 600;
  boardTex = new THREE.CanvasTexture(boardCanvas);
  if (THREE.SRGBColorSpace) boardTex.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 });
  [-0.85, 0.85].forEach((dx) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.7, 8), woodMat);
    pole.position.set(dx, 0.85, 0); pole.castShadow = true; g.add(pole);
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.45, 0.07),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 }));
  board.position.y = 1.55; board.castShadow = true; g.add(board);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.36, 1.32),
    new THREE.MeshBasicMaterial({ map: boardTex }));
  face.position.set(0, 1.55, 0.045); g.add(face);
  g.position.set(-4.35, 0, 2.4);
  g.rotation.y = 0.38;
  scene.add(g);
  updateMilestoneBoard(true);
}
function updateMilestoneBoard(force) {
  if (!boardCanvas || !S) return;
  let l1, l2;
  if (bossObj) l1 = '偉いカニ 視察中（あと ' + Math.max(0, bossObj.hp) + ' 回で退職）';
  else if (S.bossRetryAt !== null) l1 = '偉いカニの再挑戦まで あと ' + Math.max(0, S.bossRetryAt - S.popped) + ' 匹';
  else l1 = '次の偉いカニまで あと ' + Math.max(0, 50 - S.sinceBoss) + ' 匹';
  if (isFever()) l2 = 'フィーバー会議 開催中 あと ' + Math.ceil(feverUntil - nowSec()) + ' 秒';
  else l2 = 'フィーバー会議まで あと ' + Math.max(0, 25 - chain) + ' 連鎖';
  const l3 = '累計のカニ処理数 ' + fmtInt(S.popped) + ' 匹';
  const key = l1 + '|' + l2 + '|' + l3;
  if (!force && key === boardLastText) return;
  boardLastText = key;
  const c = boardCanvas.getContext('2d');
  c.fillStyle = '#f3e3bc'; c.fillRect(0, 0, 1024, 600);
  c.strokeStyle = '#1d3557'; c.lineWidth = 14; c.strokeRect(10, 10, 1004, 580);
  c.fillStyle = '#1d3557'; c.textAlign = 'center';
  const fit = (text, base, weight) => {
    let s = base;
    c.font = weight + ' ' + s + 'px "Zen Kaku Gothic New", sans-serif';
    while (c.measureText(text).width > 940 && s > 38) { s -= 6; c.font = weight + ' ' + s + 'px "Zen Kaku Gothic New", sans-serif'; }
  };
  fit('― 本日の浜辺 ―', 92, '900'); c.fillText('― 本日の浜辺 ―', 512, 130);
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
  scene.fog = new THREE.Fog(0xdcead9, 36, 85);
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
    new THREE.PlaneGeometry(64, 44),
    new THREE.MeshStandardMaterial({ map: sandTexture(), roughness: 1 })
  );
  sand.rotation.x = -Math.PI / 2; sand.position.z = 1;
  sand.receiveShadow = true;
  scene.add(sand);
  // 海（波の筋テクスチャ＋泡の帯を往復させる）
  seaTex = seaTexture();
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 10),
    new THREE.MeshStandardMaterial({ map: seaTex, roughness: 0.32, metalness: 0.08 })
  );
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.03, -8); scene.add(sea);
  foamStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 1.1),
    new THREE.MeshBasicMaterial({ map: foamTexture(), transparent: true, depthWrite: false, opacity: 0.85 })
  );
  foamStrip.rotation.x = -Math.PI / 2; foamStrip.position.set(0, 0.05, -4.1);
  scene.add(foamStrip);

  // 屋台（具体物つき）＋案内板
  scene.add(makeStall(-5.0, 'カニ汁 300円', 'カ', 0xe6392b));
  scene.add(makeStall(5.0, '甲羅磨き 500円', '磨', 0x2a7f62));
  buildMilestoneBoard();

  // 岩（質感と大きさを揃える）
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 1, flatShading: true });
  [[-3.4, 3.0, 0.42], [4.6, 3.6, 0.3], [5.2, 1.0, 0.55], [-5.4, 1.8, 0.36], [2.2, -2.6, 0.26]].forEach((p) => {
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
  if (!group) return null; // モデル未着の間は出さない
  // スポーンはステージ全域に散らす（端に集めて中央を空にしない）。端で切れない内側マージンを取る
  const fromLeft = Math.random() < 0.5;
  const startX = kind === 'boss' ? (fromLeft ? -FIELD_HALF : FIELD_HALF)
    : (Math.random() * 2 - 1) * FIELD_HALF;
  group.position.set(startX, 0, kind === 'boss' ? -1 : -2.6 + Math.random() * 4.8);
  group.rotation.y = (Math.random() - 0.5) * 0.3; // カニは正面を向いたまま横歩きする
  scene.add(group);
  const hp = kind === 'boss' ? bossMaxHp() : 1;
  const crab = {
    group, kind, hp, maxHp: hp,
    speed: (fromLeft ? 1 : -1) * (0.4 + Math.random() * 0.4) * (kind === 'boss' ? 0.5 : 1),
    phase: Math.random() * Math.PI * 2,
    boss: kind === 'boss',
    // 断続移動の状態（進む／止まる）。vel は実効速度で、目標速度へなだらかに寄せる
    moving: true, vel: 0, stateT: 0.4 + Math.random() * 0.6,
    baseYaw: group.rotation.y,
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
// 連鎖の波及が見える光の輪
let rings = [];
function spawnRing(pos, gold) {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.0, 40),
    new THREE.MeshBasicMaterial({ color: gold ? 0xf2c230 : 0xfff6da, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(pos.x, 0.06, pos.z);
  scene.add(m);
  rings.push({ mesh: m, life: 0.38 });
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
  saveGame(); // 変更のたびに即時保存（localStorage同期書き込み）
  spawnRing(pos, wasGold || isFever());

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
    btn.className = 'tag' + (S.dopa < cost ? ' cant' : '');
    btn.innerHTML =
      '<span><span class="tag-name">' + u.name + '</span><span class="tag-lv">Lv.' + S.upg[u.id] + '</span>' +
      '<div class="tag-desc">' + u.desc + '</div></span>' +
      '<span class="tag-cost">' + fmt(cost) + ' ドパ</span>';
    btn.addEventListener('click', () => {
      const c = upgCost(u);
      if (S.dopa < c) { notice('ドパが足りません。カニは無言でこちらを見ています。'); return; }
      S.dopa -= c; S.upg[u.id]++;
      sfxBuy(); feed(u.name + ' が Lv.' + S.upg[u.id] + ' になりました。カニに承認されました。');
      renderUpgrades(); updateUI(); saveGame();
    });
    box.appendChild(btn);
  });
  // 次の木札の予告：伏せ字ではなく、前の木札の名前を出す具体的な一文にする
  if (shownList.length < UPGRADES.length) {
    const prev = shownList[shownList.length - 1];
    const div = document.createElement('div');
    div.className = 'tag locked';
    div.innerHTML = '<span><span class="tag-name">まだ見ぬ木札</span>' +
      '<div class="tag-desc">「' + prev.name + '」を1枚買うと、この木札の正体が分かります。カニの人事です。</div></span>';
    box.appendChild(div);
  }
}

function updateUI() {
  document.getElementById('ui-dopa').textContent = fmt(S.dopa);
  document.getElementById('ui-persec').textContent = '毎秒 ' + fmt(autoPerSec() * currentMult());
  document.getElementById('ui-mult').textContent = '×' + (Math.round(currentMult() * 10) / 10);
  const bf = document.getElementById('ui-buff');
  if (buff && nowSec() < buff.until) bf.textContent = '金カニバフ ×' + buff.mult + '（あと ' + Math.ceil(buff.until - nowSec()) + ' 秒）';
  else bf.textContent = '';
  const stones = prestigeStones();
  document.getElementById('prestige-note').textContent =
    '転生石 ' + S.stones + ' 個 ／ 永久倍率 ×' + (Math.round(prestigeMult() * 10) / 10) +
    (stones > 0 ? ' ／ いま転生すると石 +' + stones : ' ／ 石は総ドパ10万から、転生で手に入ります');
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
    v.copy(c.group.position); v.y += 0.3; v.project(camera);
    if (v.z > 1) return;
    const sx = (v.x * 0.5 + 0.5) * rect.width;
    const sy = (-v.y * 0.5 + 0.5) * rect.height;
    const d = Math.hypot(sx - px, sy - py);
    // 判定は見た目と分離する：カニの実寸が小さくなっても、指で狙える最低105pxは維持する
    const threshold = Math.max(105, 460 * (c.group.userData.baseScale || 0.24));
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

  // カニの移動：静的モデルで脚は動かせないので、連続移動をやめて断続移動にする。
  // 「数歩分を短く進んで止まる」を繰り返し、進む瞬間は体が前後に小さく揺れる（ロッキング）。
  // 止まっている間は体の微動だけが残る。滑走して見えないことが目標（歩行アニメとは呼ばない）。
  crabs.forEach((c) => {
    c.stateT -= dt;
    if (c.stateT <= 0) {
      c.moving = !c.moving;
      c.stateT = c.moving ? 0.45 + Math.random() * 0.55 : 0.8 + Math.random() * 1.7;
    }
    const targetV = c.moving ? c.speed : 0;
    c.vel += (targetV - c.vel) * Math.min(1, dt * 9); // 進み始めと止まり際をなだらかにする
    c.group.position.x += c.vel * dt;
    const moveK = Math.min(1, Math.abs(c.vel) / 0.45); // 0=停止 〜 1=移動中
    c.phase += dt * (1.6 + moveK * 10);
    const bob = Math.abs(Math.sin(c.phase)) * (0.008 + moveK * 0.035);
    c.group.position.y = bob;
    // ロッキング：進む瞬間は前後に揺れ、止まればほぼ収まる
    c.group.rotation.z = Math.sin(c.phase) * (0.012 + moveK * 0.085);
    c.group.rotation.y = (c.baseYaw || 0) + Math.sin(c.phase * 0.45) * 0.13 * moveK;
    if (c.group.userData.model) {
      // 止まっている間の微動：体全体の小さな傾きと、呼吸のようなわずかな上下
      c.group.userData.model.rotation.x = Math.sin(c.phase * 0.7) * 0.03 * moveK
        + Math.sin(t / 1000 * 1.4 + c.phase) * 0.012 * (1 - moveK);
      c.group.userData.model.position.y = 0.715 + Math.sin(t / 1000 * 1.1 + c.phase * 2) * 0.006 * (1 - moveK);
    }
    if (c.group.userData.bossSign) c.group.userData.bossSign.rotation.y = -c.group.rotation.y;
    if (c.group.userData.blob) c.group.userData.blob.position.y = 0.02 - bob;
    // 端まで行ったら反転する（画面外へ消えて端に溜まらず、端で半分切れることもない）
    if (c.group.position.x > FIELD_HALF) { c.group.position.x = FIELD_HALF; c.speed = -Math.abs(c.speed); c.vel = Math.min(c.vel, 0); }
    if (c.group.position.x < -FIELD_HALF) { c.group.position.x = -FIELD_HALF; c.speed = Math.abs(c.speed); c.vel = Math.max(c.vel, 0); }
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

  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.life -= rawDt;
    if (r.life <= 0) { scene.remove(r.mesh); r.mesh.geometry.dispose(); r.mesh.material.dispose(); rings.splice(i, 1); continue; }
    const k = 1 - r.life / 0.38;
    r.mesh.scale.setScalar(0.4 + k * chainRadius());
    r.mesh.material.opacity = 0.85 * (1 - k);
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
  feedTimer -= rawDt;
  if (feedTimer <= 0) { feedTimer = 16 + Math.random() * 10; feed(FEED_LINES[Math.floor(Math.random() * FEED_LINES.length)]); }

  renderer.render(scene, camera);
}

// ================= 起動 =================
async function init() {
  buildScene();
  const loaded = await loadGame();

  // 保存状態の表示は、推測ではなく直近の実書込みの結果だけで決める
  setSaveState('保存：未保存');

  if (loaded && autoPerSec() > 0) {
    const elapsed = Math.min((Date.now() - (S.lastSeen || Date.now())) / 1000, 8 * 3600);
    if (elapsed > 60) {
      const gain = autoPerSec() * elapsed;
      S.dopa += gain; S.totalDopa += gain;
      notice('留守の間に自動カニ砲が ' + fmt(gain) + ' ドパ 稼ぎました（上限8時間）。カニは申告どおり働いていました。', 5000);
    }
  }

  // 暖簾シートの開閉と、シート内の切り替え
  const sheet = document.getElementById('sheet');
  document.getElementById('sheet-open').addEventListener('click', () => sheet.classList.remove('hidden'));
  document.getElementById('sheet-close').addEventListener('click', () => sheet.classList.add('hidden'));
  const tabBtns = document.querySelectorAll('.sheet-tab');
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
  // カニのモデルが浜に着いてからスポーンする（未着の間は浜辺だけが表示される）
  loadCrabModel().then((ok) => {
    if (ok) { for (let i = 0; i < 6; i++) spawnCrab('normal'); }
    else notice('カニの3Dモデルが読み込めませんでした。通信環境を変えて開き直してください。', 6000);
  });
  feed(loaded ? 'おかえりなさい。カニ経済はあなたを待っていました。' : 'カニ水産経済研究所へようこそ。まずカニをタップしてください。それが経済です。');

  setInterval(saveGame, 5000);
  window.addEventListener('beforeunload', () => { saveGame(); });
  window.addEventListener('pagehide', () => { saveGame(); });
  requestAnimationFrame(loop);
}
document.addEventListener('DOMContentLoaded', init);
