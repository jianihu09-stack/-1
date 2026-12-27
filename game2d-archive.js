(() => {
'use strict';
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
const FINISH_Z = 4900;
const CHECKPOINTS = [700, 1400, 2100, 2800, 3500, 4200];
const MODES = {
  bike: { name: '山地车', max: 40, accel: 23, drag: 8.5, steer: 1.0, jump: 12.4, ground: '#4b4138', road: '#554b41' },
  snow: { name: '雪地滑行', max: 37, accel: 20, drag: 7.0, steer: 1.2, jump: 13.2, ground: '#d8e7e9', road: '#b8d0d4' },
  glide: { name: '幻翼滑翔', max: 44, accel: 17, drag: 5.0, steer: 0.88, jump: 10.8, ground: '#9ab1a7', road: '#758f86' }
};
let width = 0, height = 0, dpr = 1;
let state = 'menu', selectedMode = 'bike', mode = 'bike';
let elapsed = 0, score = 0, checkpoint = 0, toastLeft = 0, toastText = '';
let lastFrame = 0, jumpWasDown = false, comboWasDown = false, trick = null;
let bestTime = 0, lastHudTime = -1;
const player = { z: 0, x: 0, y: 0, vy: 0, speed: 0, airtime: 0, lean: 0 };
const input = { left: false, right: false, forward: false, reverse: false, jump: false, stick: 0 };
const pointerControls = new Map();
let stickPointer = null;
const checkpointToast = '通过检查点';
const rand = (n, seed) => {
  const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453123;
  return x - Math.floor(x);
};
const routeX = (z) => Math.sin(z * 0.00125) * 13 + Math.sin(z * 0.0037) * 4.5 + Math.sin(z * 0.00043) * 8;
const terrainY = (x, z) => 5 + Math.sin(z * 0.0018 + x * 0.009) * 2.4 + Math.sin(z * 0.004 + x * 0.017) * 1.1 + Math.cos(x * 0.013 - z * 0.002) * 1.5;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, 1.55);
  width = w; height = h;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize, { passive: true });
resize();
function setToast(text) {
  toastText = text;
  toastLeft = 1.7;
  $('toast').textContent = text;
  $('toast').classList.add('show');
}
function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = (t % 60).toFixed(1).padStart(4, '0');
  return String(m).padStart(2, '0') + ':' + s;
}
function setMode(next) {
  if (!MODES[next]) return;
  mode = next;
  document.querySelectorAll('[data-live-mode]').forEach((b) => b.classList.toggle('active', b.dataset.liveMode === next));
  document.querySelectorAll('[data-menu-mode]').forEach((b) => b.classList.toggle('selected', b.dataset.menuMode === next));
  setToast(MODES[next].name + '模式');
}
function resetGame() {
  elapsed = 0; score = 0; checkpoint = 0; lastHudTime = -1;
  player.z = 0; player.x = 0; player.y = 0; player.vy = 0; player.speed = 0; player.airtime = 0; player.lean = 0;
  jumpWasDown = false; comboWasDown = false; trick = null;
  Object.keys(input).forEach((k) => { if (k !== 'stick') input[k] = false; });
  pointerControls.clear();
  updateHud();
}
function startGame() {
  resetGame();
  mode = selectedMode;
  document.querySelectorAll('[data-live-mode]').forEach((b) => b.classList.toggle('active', b.dataset.liveMode === mode));
  state = 'playing';
  $('menu').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('finish').classList.add('hidden');
  $('hud').classList.remove('hidden');
  setToast('出发！沿着山脊寻找自己的路线');
}
function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  $('pause').classList.remove('hidden');
}
function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  $('pause').classList.add('hidden');
}
function returnMenu() {
  state = 'menu';
  $('hud').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('finish').classList.add('hidden');
  $('menu').classList.remove('hidden');
  setMode(selectedMode);
}
function finishGame() {
  state = 'finished';
  try {
    const key = 'ridgeline-standalone-best';
    const old = Number(localStorage.getItem(key) || 0);
    bestTime = old && old < elapsed ? old : elapsed;
    localStorage.setItem(key, String(bestTime));
  } catch (e) { bestTime = elapsed; }
  $('resultTime').textContent = formatTime(elapsed);
  $('resultScore').textContent = Math.floor(score).toLocaleString('zh-CN');
  $('resultBest').textContent = formatTime(bestTime);
  $('finish').classList.remove('hidden');
}
function readSteer() {
  return clamp((input.right ? 1 : 0) - (input.left ? 1 : 0) + input.stick, -1, 1);
}
function update(dt) {
  if (state !== 'playing') return;
  dt = Math.min(dt, 0.04);
  elapsed += dt;
  const cfg = MODES[mode];
  const steer = readSteer();
  const jumpPressed = input.jump && !jumpWasDown;
  jumpWasDown = input.jump;
  const onGround = player.y <= 0.001;
  const throttle = input.forward && !input.reverse;
  const braking = input.reverse && !input.forward;
  if (throttle) player.speed += cfg.accel * dt;
  else if (braking) player.speed -= cfg.accel * 0.78 * dt;
  else player.speed -= Math.sign(player.speed) * cfg.drag * dt;
  player.speed = clamp(player.speed, -9, cfg.max);
  const steerFactor = 0.7 + Math.min(Math.abs(player.speed) / 28, 0.8);
  player.x += steer * cfg.steer * steerFactor * (2.5 + Math.abs(player.speed) * 0.72) * dt;
  player.x *= Math.exp(-0.12 * dt);
  player.x = clamp(player.x, -43, 43);
  player.lean = lerp(player.lean, steer * 0.28, 1 - Math.exp(-dt * 8));
  if (jumpPressed && onGround && player.speed > 1) {
    player.vy = cfg.jump;
    player.y = 0.02;
    player.airtime = 0;
    score += 10;
    setToast('起跳！在空中再次组合按键施展特技');
  }
  if (player.y > 0 || player.vy > 0) {
    player.vy -= (mode === 'glide' ? 8.5 : 22) * dt;
    player.y += player.vy * dt;
    player.airtime += dt;
    if (mode === 'glide' && player.vy < -4) player.vy = Math.max(player.vy, -4);
    if (player.y <= 0) {
      player.y = 0; player.vy = 0;
      const airBonus = Math.round(Math.min(player.airtime, 4) * 35);
      const trickBonus = trick && trick.done ? trick.points : 0;
      score += 55 + airBonus + trickBonus;
      setToast(trickBonus ? '漂亮落地！特技奖励 +' + trickBonus : '平稳着陆 · +' + (55 + airBonus) + ' 分');
      player.airtime = 0; trick = null;
    }
  }
  const comboActive = input.jump && (throttle || braking || Math.abs(steer) > 0.35);
  const comboPressed = comboActive && !comboWasDown;
  comboWasDown = comboActive;
  if (!onGround && player.y > 0.4 && comboPressed && !trick) {
    let name = '侧身翻转', points = 180;
    if (throttle && Math.abs(steer) > 0.35) { name = '旋转空翻'; points = 360; }
    else if (throttle) { name = '前空翻'; points = 240; }
    else if (braking) { name = '后空翻'; points = 240; }
    trick = { name: name, time: 0, points: points, done: false };
    setToast(name + '！保持动作直到完成');
  }
  if (trick && !trick.done) {
    trick.time += dt;
    if (trick.time >= 0.72) {
      trick.done = true;
      setToast(trick.name + '完成 · 落地获得 +' + trick.points + ' 分');
    }
  }
  player.z += player.speed * dt;
  if (player.z < 0) player.z = 0;
  const offTrack = Math.abs(player.x) > 12;
  if (offTrack) {
    player.speed *= Math.exp(-1.25 * dt);
    if (Math.abs(player.x) > 29 && Math.random() < dt * 1.5) setToast('偏离路线 · 回到雪道');
  }
  while (checkpoint < CHECKPOINTS.length && player.z >= CHECKPOINTS[checkpoint]) {
    checkpoint++;
    score += 250;
    setToast(checkpointToast + ' ' + checkpoint + ' / 6 · +250 分');
  }
  if (player.z >= FINISH_Z) finishGame();
  updateHud();
}
function updateHud() {
  if (Math.abs(elapsed - lastHudTime) < 0.08) return;
  lastHudTime = elapsed;
  $('time').textContent = formatTime(elapsed);
  $('speed').textContent = String(Math.max(0, Math.round(Math.abs(player.speed) * 3.6)));
  $('score').textContent = Math.floor(score).toLocaleString('zh-CN');
  $('checkpoint').textContent = '检查点 ' + checkpoint + ' / 6';
  $('progress').style.width = clamp(player.z / FINISH_Z * 100, 0, 100) + '%';
}
function project(wx, wy, wz, camX, camY, camZ) {
  const dz = wz - camZ;
  if (dz < 3) return null;
  const focal = height * 0.82;
  const s = focal / dz;
  return { x: width * 0.5 + (wx - camX) * s, y: height * 0.385 - (wy - camY) * s, s: s };
}
function polygon(points, fill, stroke, lineWidth) {
  if (!points || points.some((p) => !p)) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth || 1; ctx.stroke(); }
}
function drawSky(t) {
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.64);
  sky.addColorStop(0, '#6ba0b5');
  sky.addColorStop(0.52, '#bad0d0');
  sky.addColorStop(1, '#e7e2d0');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  const sunX = width * 0.77, sunY = height * 0.14;
  const glow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, Math.min(width, height) * 0.25);
  glow.addColorStop(0, 'rgba(255,246,215,.55)');
  glow.addColorStop(1, 'rgba(255,246,215,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height * 0.55);
  drawMountainLayer(height * 0.34, '#819da1', 0.85, 0.001);
  drawMountainLayer(height * 0.405, '#526f76', 1.0, 0.0019);
  drawMountainLayer(height * 0.47, '#405a5d', 0.72, 0.003);
}
function drawMountainLayer(base, color, amp, seed) {
  ctx.beginPath(); ctx.moveTo(0, height * 0.62);
  for (let x = 0; x <= width + 20; x += Math.max(16, width / 34)) {
    const n = Math.sin(x * seed * 1800 + seed * 900) * 0.55 + Math.sin(x * seed * 4600 + 2) * 0.25 + Math.cos(x * seed * 8100) * 0.2;
    const peak = Math.pow(Math.max(0, Math.sin(x * seed * 2500 + seed * 45)), 7) * 54 * amp;
    ctx.lineTo(x, base - n * 24 * amp - peak);
  }
  ctx.lineTo(width, height * 0.62); ctx.closePath();
  ctx.fillStyle = color; ctx.fill();
}
function drawTerrainAndRoad(camX, camY, camZ, t) {
  const ground = ctx.createLinearGradient(0, height * 0.38, 0, height);
  ground.addColorStop(0, mode === 'snow' ? '#a9c0bc' : '#526b57');
  ground.addColorStop(1, mode === 'snow' ? '#d7dfd7' : '#263f35');
  ctx.fillStyle = ground;
  ctx.fillRect(0, height * 0.39, width, height * 0.61);
  let previous = null;
  for (let d = 760; d >= 8; d -= 16) {
    const z1 = player.z + d, z2 = z1 + 16;
    const c1 = routeX(z1), c2 = routeX(z2);
    const hw1 = 11.5, hw2 = 11.5;
    const a = project(c1 - 30, terrainY(c1 - 30, z1), z1, camX, camY, camZ);
    const b = project(c1 - hw1, terrainY(c1 - hw1, z1) + 0.12, z1, camX, camY, camZ);
    const c = project(c1 + hw1, terrainY(c1 + hw1, z1) + 0.12, z1, camX, camY, camZ);
    const d1 = project(c1 + 30, terrainY(c1 + 30, z1), z1, camX, camY, camZ);
    const e = project(c2 + 30, terrainY(c2 + 30, z2), z2, camX, camY, camZ);
    const f = project(c2 + hw2, terrainY(c2 + hw2, z2) + 0.12, z2, camX, camY, camZ);
    const g = project(c2 - hw2, terrainY(c2 - hw2, z2) + 0.12, z2, camX, camY, camZ);
    const h = project(c2 - 30, terrainY(c2 - 30, z2), z2, camX, camY, camZ);
    if (a && d1 && e && h) polygon([a, d1, e, h], ((Math.floor(z1 / 32) % 2) ? '#405d4b' : '#49674f'));
    if (b && c && f && g) {
      const roadColor = mode === 'snow' ? (((Math.floor(z1 / 24) % 2) ? '#d8e5e5' : '#c6d9db')) : mode === 'glide' ? '#879990' : (((Math.floor(z1 / 32) % 2) ? '#51483f' : '#5b5045'));
      polygon([b, c, f, g], roadColor);
      if (d < 230) {
        const edgeL1 = project(c1 - hw1, terrainY(c1 - hw1, z1) + 0.2, z1, camX, camY, camZ);
        const edgeL2 = project(c2 - hw2, terrainY(c2 - hw2, z2) + 0.2, z2, camX, camY, camZ);
        const edgeR1 = project(c1 + hw1, terrainY(c1 + hw1, z1) + 0.2, z1, camX, camY, camZ);
        const edgeR2 = project(c2 + hw2, terrainY(c2 + hw2, z2) + 0.2, z2, camX, camY, camZ);
        if (edgeL1 && edgeL2) { ctx.strokeStyle = 'rgba(240,244,225,.6)'; ctx.lineWidth = Math.max(1, edgeL1.s * 0.65); ctx.beginPath(); ctx.moveTo(edgeL1.x, edgeL1.y); ctx.lineTo(edgeL2.x, edgeL2.y); ctx.stroke(); }
        if (edgeR1 && edgeR2) { ctx.strokeStyle = 'rgba(240,244,225,.6)'; ctx.lineWidth = Math.max(1, edgeR1.s * 0.65); ctx.beginPath(); ctx.moveTo(edgeR1.x, edgeR1.y); ctx.lineTo(edgeR2.x, edgeR2.y); ctx.stroke(); }
      }
    }
    if (d < 460 && Math.floor(z1 / 70) !== Math.floor(z2 / 70)) {
      const m1 = project(c1, terrainY(c1, z1) + 0.22, z1, camX, camY, camZ);
      const m2 = project(c2, terrainY(c2, z2) + 0.22, z2, camX, camY, camZ);
      if (m1 && m2) { ctx.strokeStyle = 'rgba(252,247,222,.42)'; ctx.lineWidth = Math.max(1, m1.s * 0.12); ctx.beginPath(); ctx.moveTo(m1.x, m1.y); ctx.lineTo(m2.x, m2.y); ctx.stroke(); }
    }
    previous = [a, d1, e, h];
  }
}
function drawTree(x, z, side, camX, camY, camZ) {
  const y = terrainY(x, z), p = project(x, y, z, camX, camY, camZ);
  if (!p || p.x < -100 || p.x > width + 100) return;
  const size = p.s * (side ? 10 : 9);
  const trunkH = size * 0.68;
  ctx.fillStyle = '#59483a';
  ctx.fillRect(p.x - size * 0.075, p.y - trunkH * 0.55, size * 0.15, trunkH * 0.62);
  const green = mode === 'snow' ? '#345b52' : '#244d3c';
  ctx.fillStyle = green;
  ctx.beginPath(); ctx.moveTo(p.x, p.y - size * 2.55); ctx.lineTo(p.x - size * 0.92, p.y - size * 0.48); ctx.lineTo(p.x + size * 0.92, p.y - size * 0.48); ctx.closePath(); ctx.fill();
  ctx.fillStyle = mode === 'snow' ? '#b8d2d1' : '#3d7154';
  ctx.beginPath(); ctx.moveTo(p.x, p.y - size * 2.0); ctx.lineTo(p.x - size * 0.64, p.y - size * 0.82); ctx.lineTo(p.x + size * 0.64, p.y - size * 0.82); ctx.closePath(); ctx.fill();
}
function drawScenery(camX, camY, camZ) {
  const first = Math.floor((player.z + 20) / 34);
  const last = Math.floor((player.z + 780) / 34);
  for (let i = last; i >= first; i--) {
    const z = i * 34 + rand(i, 1) * 25;
    for (let side = -1; side <= 1; side += 2) {
      const x = routeX(z) + side * (22 + rand(i, side + 8) * 30);
      drawTree(x, z, side, camX, camY, camZ);
    }
  }
  for (let i = 0; i < CHECKPOINTS.length; i++) {
    const z = CHECKPOINTS[i];
    if (z < player.z + 8 || z > player.z + 800) continue;
    const center = routeX(z), ground = terrainY(center, z);
    const left = project(center - 13, ground, z, camX, camY, camZ);
    const right = project(center + 13, ground, z, camX, camY, camZ);
    const topL = project(center - 13, ground + 11, z, camX, camY, camZ);
    const topR = project(center + 13, ground + 11, z, camX, camY, camZ);
    polygon([left, topL, topR, right], null, '#f4e6bd', 2.2);
    if (topL && topR) {
      ctx.strokeStyle = '#e8c987'; ctx.lineWidth = Math.max(1.2, topL.s * 0.9);
      ctx.beginPath(); ctx.moveTo(topL.x, topL.y); ctx.lineTo(topR.x, topR.y); ctx.stroke();
    }
    const label = project(center, ground + 14, z, camX, camY, camZ);
    if (label && label.s > 0.45) { ctx.fillStyle = '#f9eed6'; ctx.font = 'bold ' + clamp(label.s * 5, 8, 16) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('CP ' + (i + 1), label.x, label.y); }
  }
  const rampZs = [360, 1090, 1840, 2580, 3330, 4070];
  for (let i = 0; i < rampZs.length; i++) {
    const z = rampZs[i];
    if (z < player.z + 5 || z > player.z + 420) continue;
    const c = routeX(z), y = terrainY(c, z);
    const p1 = project(c - 7, y, z, camX, camY, camZ);
    const p2 = project(c + 7, y, z, camX, camY, camZ);
    const p3 = project(c + 7, y + 3, z + 8, camX, camY, camZ);
    const p4 = project(c - 7, y + 3, z + 8, camX, camY, camZ);
    polygon([p1, p2, p3, p4], '#b6a27a', '#f0dfb6', 1);
  }
  if (FINISH_Z > player.z && FINISH_Z < player.z + 850) {
    const z = FINISH_Z, c = routeX(z), y = terrainY(c, z);
    const l = project(c - 17, y, z, camX, camY, camZ), r = project(c + 17, y, z, camX, camY, camZ);
    const tl = project(c - 17, y + 13, z, camX, camY, camZ), tr = project(c + 17, y + 13, z, camX, camY, camZ);
    polygon([l, tl, tr, r], null, '#f2d58e', 3);
    if (tl && tr) { ctx.strokeStyle = '#f2d58e'; ctx.lineWidth = Math.max(2, tl.s * 1.4); ctx.beginPath(); ctx.moveTo(tl.x, tl.y); ctx.lineTo(tr.x, tr.y); ctx.stroke(); }
  }
}
function drawPlayer(t) {
  const px = width * 0.5 - player.x * Math.min(3.0, width / 300);
  const py = height * (height < 540 ? 0.80 : 0.77) + player.y * -Math.min(8, height * 0.009);
  const scale = clamp(Math.min(width, height) / 680, 0.65, 1.18);
  ctx.save();
  ctx.translate(px, py);
  let rot = -player.lean;
  if (trick && !trick.done) {
    const q = clamp(trick.time / 0.72, 0, 1);
    if (trick.name === '前空翻') rot += q * TAU;
    else if (trick.name === '后空翻') rot -= q * TAU;
    else rot += Math.sin(q * Math.PI * 2) * 0.9;
  }
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  const bob = Math.sin(t * 12) * Math.min(1.8, Math.abs(player.speed) * 0.025);
  ctx.translate(0, bob);
  if (mode === 'glide') {
    ctx.fillStyle = '#c8a66f';
    ctx.beginPath(); ctx.moveTo(-12, -34); ctx.lineTo(-104, -80); ctx.lineTo(-64, -24); ctx.lineTo(0, -9); ctx.lineTo(64, -24); ctx.lineTo(104, -80); ctx.lineTo(12, -34); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#f3dfb7'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-98, -77); ctx.lineTo(0, -12); ctx.lineTo(98, -77); ctx.stroke();
    ctx.fillStyle = '#263b3e'; ctx.fillRect(-8, -20, 16, 40);
  } else if (mode === 'snow') {
    ctx.strokeStyle = '#f3f7f4'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-64, 8); ctx.lineTo(62, 18); ctx.moveTo(-54, 14); ctx.lineTo(72, 5); ctx.stroke();
    ctx.strokeStyle = '#263f47'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(-12, -33); ctx.lineTo(13, -5); ctx.stroke();
    ctx.fillStyle = '#d9eee6'; ctx.beginPath(); ctx.ellipse(0, -42, 15, 23, -0.25, 0, TAU); ctx.fill();
  } else {
    ctx.strokeStyle = '#18272b'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(-32, 18, 23, 0, TAU); ctx.arc(36, 18, 23, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#dce9df'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(-32, 18, 16, 0, TAU); ctx.arc(36, 18, 16, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#d98b4e'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-32, 18); ctx.lineTo(-4, -8); ctx.lineTo(36, 18); ctx.lineTo(8, 19); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-4, -8); ctx.lineTo(8, 19); ctx.moveTo(-4, -8); ctx.lineTo(4, -34); ctx.stroke();
  }
  ctx.strokeStyle = '#273b42'; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-8, -36); ctx.lineTo(-16, -6); ctx.lineTo(17, -1); ctx.stroke();
  ctx.strokeStyle = '#d7eee4'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(-5, -37); ctx.lineTo(-12, -63); ctx.lineTo(8, -71); ctx.stroke();
  ctx.strokeStyle = '#263b43'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(-12, -62); ctx.lineTo(-29, -40); ctx.moveTo(8, -68); ctx.lineTo(27, -46); ctx.stroke();
  ctx.fillStyle = '#e5d6a7'; ctx.beginPath(); ctx.arc(8, -82, 13, 0, TAU); ctx.fill();
  ctx.fillStyle = '#253940'; ctx.fillRect(2, -83, 19, 5);
  ctx.fillStyle = '#d98b4e'; ctx.fillRect(-5, -59, 13, 4);
  ctx.restore();
}
function drawWorld(t) {
  drawSky(t);
  const camX = routeX(player.z) + player.x * 0.78;
  const camY = 8 + player.y * 0.72;
  const camZ = player.z - 16;
  drawTerrainAndRoad(camX, camY, camZ, t);
  drawScenery(camX, camY, camZ);
  drawPlayer(t);
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(7,23,28,.02)');
  shade.addColorStop(1, 'rgba(4,16,19,.28)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, width, height);
}
function frame(now) {
  const t = now / 1000;
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.04) : 0;
  lastFrame = now;
  if (state === 'playing') update(dt);
  else if (toastLeft > 0) { toastLeft -= dt; if (toastLeft <= 0) $('toast').classList.remove('show'); }
  drawWorld(t);
  requestAnimationFrame(frame);
}
function bindHold(button, key) {
  const press = (e) => {
    e.preventDefault();
    pointerControls.set(e.pointerId, key);
    input[key] = true;
    button.classList.add('pressed');
    try { button.setPointerCapture(e.pointerId); } catch (_) {}
  };
  const release = (e) => {
    if (pointerControls.get(e.pointerId) !== key) return;
    pointerControls.delete(e.pointerId);
    input[key] = Array.from(pointerControls.values()).includes(key);
    button.classList.toggle('pressed', input[key]);
  };
  button.addEventListener('pointerdown', press);
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
}
function bindControls() {
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['arrowleft','arrowright','arrowup','arrowdown',' '].includes(k)) e.preventDefault();
    if (k === 'a' || k === 'arrowleft') input.left = true;
    if (k === 'd' || k === 'arrowright') input.right = true;
    if (k === 'w' || k === 'arrowup') input.forward = true;
    if (k === 's' || k === 'arrowdown') input.reverse = true;
    if (k === ' ' || k === 'spacebar') input.jump = true;
    if (k === 'p' || k === 'escape') { if (!e.repeat) state === 'playing' ? pauseGame() : resumeGame(); }
    if (k === '1') { selectedMode = 'bike'; if (state === 'playing') setMode('bike'); }
    if (k === '2') { selectedMode = 'snow'; if (state === 'playing') setMode('snow'); }
    if (k === '3') { selectedMode = 'glide'; if (state === 'playing') setMode('glide'); }
  }, { passive: false });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'a' || k === 'arrowleft') input.left = false;
    if (k === 'd' || k === 'arrowright') input.right = false;
    if (k === 'w' || k === 'arrowup') input.forward = false;
    if (k === 's' || k === 'arrowdown') input.reverse = false;
    if (k === ' ' || k === 'spacebar') input.jump = false;
  });
  window.addEventListener('blur', () => {
    Object.keys(input).forEach((k) => { if (k !== 'stick') input[k] = false; });
    pointerControls.clear(); input.stick = 0; stickPointer = null;
  });
  document.querySelectorAll('[data-menu-mode]').forEach((b) => b.addEventListener('click', () => {
    selectedMode = b.dataset.menuMode;
    setMode(selectedMode);
  }));
  document.querySelectorAll('[data-live-mode]').forEach((b) => b.addEventListener('click', () => {
    selectedMode = b.dataset.liveMode; setMode(selectedMode);
  }));
  bindHold($('forwardBtn'), 'forward');
  bindHold($('reverseBtn'), 'reverse');
  bindHold($('jumpBtn'), 'jump');
  const base = $('stick');
  const knob = $('stickKnob');
  const moveStick = (e) => {
    const r = base.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const max = r.width * 0.33;
    input.stick = clamp(dx / max, -1, 1);
    knob.style.transform = 'translate(calc(-50% + ' + clamp(dx, -max, max) + 'px), -50%)';
  };
  base.addEventListener('pointerdown', (e) => {
    e.preventDefault(); stickPointer = e.pointerId;
    try { base.setPointerCapture(e.pointerId); } catch (_) {}
    moveStick(e);
  });
  base.addEventListener('pointermove', (e) => { if (e.pointerId === stickPointer) moveStick(e); });
  const endStick = (e) => { if (e.pointerId !== stickPointer) return; stickPointer = null; input.stick = 0; knob.style.transform = 'translate(-50%, -50%)'; };
  base.addEventListener('pointerup', endStick);
  base.addEventListener('pointercancel', endStick);
  base.addEventListener('lostpointercapture', endStick);
  $('startBtn').addEventListener('click', startGame);
  $('pauseBtn').addEventListener('click', pauseGame);
  $('resumeBtn').addEventListener('click', resumeGame);
  $('restartBtn').addEventListener('click', startGame);
  $('menuBtn').addEventListener('click', returnMenu);
  $('againBtn').addEventListener('click', startGame);
  $('finishMenuBtn').addEventListener('click', returnMenu);
}
bindControls();
setMode('bike');
requestAnimationFrame(frame);
})();
