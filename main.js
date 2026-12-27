import {
  AppBase,
  AppOptions,
  CameraComponentSystem,
  LightComponentSystem,
  RenderComponentSystem,
  createGraphicsDevice,
  DEVICETYPE_WEBGPU,
  DEVICETYPE_WEBGL2,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  StandardMaterial,
  calculateNormals,
  FILLMODE_FILL_WINDOW,
  RESOLUTION_AUTO
} from 'playcanvas';
import RAPIER from '@dimforge/rapier3d-compat';
import './style.css';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const fmtTime = (seconds) => {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60).toString().padStart(2, '0');
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};
const color = (r, g, b) => new Color(r, g, b);

const WORLD_HALF = 2000;
const TILE_SIZE = 1000;
const TILE_COUNT = 4;
const TERRAIN_SEGMENTS = 64; // 25 m grid spacing: substantially smoother slopes without an excessive mobile mesh.
const FIXED_DT = 1 / 60;
const START_Z = -1740;
const FINISH_Z = 1780;
const CHECKPOINT_Z = [-1160, -580, 0, 580, 1160, 1600];

let app;
let rapierWorld;
let playerBody;
let playerCollider;
let playerVisual;
let cameraEntity;
let worldTime = 0;
let running = false;
let paused = false;
let finished = false;
let selectedMode = 'bike';
let mode = 'bike';
let yaw = 0;
let elapsed = 0;
let score = 0;
let airtime = 0;
let launchPadCooldown = 0;
let checkpointIndex = 0;
let accumulator = 0;
let lastSpeed = 0;
let wasGrounded = true;
let prevModeKeys = { '1': false, '2': false, '3': false };
let toastTimer = 0;
let lastToast = '';
let cameraLook = { x: 0, y: 0, z: 0 };
let cameraDistance = 15;
let cameraHeight = 7.8;
let stickId = null;
let stickValue = { x: 0, y: 0 };
let playerParts = {};
let activeTrick = null;
let completedTricks = 0;
let trickComboWasDown = false;
let jumpWasDown = false;
let jumpCooldown = 0;
let visualSteer = 0;
const touchButtons = { forward: false, reverse: false, jump: false };
const touchPointerIds = new Map();
const keys = Object.create(null);
// Mobile layout: one steering joystick plus independent forward, reverse and jump buttons.
const modeVisuals = {};
const modeConfig = {
  bike: { max: 33, accel: 17, turn: 1.5, grip: 6.0, color: '#d1f0df' },
  snow: { max: 31, accel: 15, turn: 1.85, grip: 8.5, color: '#c8e8ff' },
  glide: { max: 39, accel: 12, turn: 1.2, grip: 2.5, color: '#f1d9a4' }
};

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function routeX(z) {
  return Math.sin(z * 0.00155) * 178 + Math.sin(z * 0.0038) * 42 + Math.sin(z * 0.00048) * 86;
}

function terrainHeight(x, z) {
  const ridgeA = Math.sin((x + z * 0.29) * 0.0022) * 42;
  const ridgeB = Math.cos((z - x * 0.37) * 0.0031) * 25;
  const ridgeC = Math.sin(x * 0.0057 + z * 0.0034) * 11;
  const shoulder = Math.sin((x * 0.0011) + 1.2) * 19;
  const valleyCut = Math.abs(x - routeX(z)) * 0.012;
  const broadSlope = 98 - z * 0.037;
  const peakA = 95 * Math.exp(-(((x + 980) ** 2) / 470000 + ((z + 560) ** 2) / 530000));
  const peakB = 78 * Math.exp(-(((x - 1120) ** 2) / 540000 + ((z + 1050) ** 2) / 600000));
  const peakC = 48 * Math.exp(-(((x - 650) ** 2) / 480000 + ((z - 620) ** 2) / 500000));
  return clamp(broadSlope + ridgeA + ridgeB + ridgeC + shoulder + peakA + peakB + peakC - valleyCut, 8, 315);
}

function makeMaterial(hex, options = {}) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const m = new StandardMaterial();
  m.diffuse = color(r, g, b);
  m.gloss = options.gloss ?? 0.18;
  m.metalness = options.metalness ?? 0;
  m.diffuseVertexColor = !!options.vertex;
  m.useLighting = true;
  m.update();
  return m;
}

function createMeshEntity(name, positions, indices, material, colors = null) {
  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(new Float32Array(positions));
  mesh.setNormals(calculateNormals(positions, indices));
  if (colors) mesh.setColors(new Float32Array(colors));
  mesh.setIndices(indices);
  mesh.update();
  const entity = new Entity(name);
  entity.addComponent('render', { meshInstances: [new MeshInstance(mesh, material)] });
  app.root.addChild(entity);
  return entity;
}

function appendBox(data, cx, cy, cz, hx, hy, hz, rgb, rot = 0) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const faces = [
    [[-1,-1, 1],[ 1,-1, 1],[ 1, 1, 1],[-1, 1, 1]],
    [[ 1,-1,-1],[-1,-1,-1],[-1, 1,-1],[ 1, 1,-1]],
    [[-1,-1,-1],[-1,-1, 1],[-1, 1, 1],[-1, 1,-1]],
    [[ 1,-1, 1],[ 1,-1,-1],[ 1, 1,-1],[ 1, 1, 1]],
    [[-1, 1, 1],[ 1, 1, 1],[ 1, 1,-1],[-1, 1,-1]],
    [[-1,-1,-1],[ 1,-1,-1],[ 1,-1, 1],[-1,-1, 1]]
  ];
  for (const face of faces) {
    const base = data.positions.length / 3;
    for (const [x, y, z] of face) {
      const lx = x * hx, lz = z * hz;
      data.positions.push(cx + lx * c + lz * s, cy + y * hy, cz - lx * s + lz * c);
      data.colors.push(rgb[0], rgb[1], rgb[2], 1);
    }
    data.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function appendFrustum(data, x, y, z, bottomRadius, topRadius, height, segments, rgb) {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const base = data.positions.length / 3;
    const pts = [
      [x + Math.cos(a0) * bottomRadius, y, z + Math.sin(a0) * bottomRadius],
      [x + Math.cos(a1) * bottomRadius, y, z + Math.sin(a1) * bottomRadius],
      [x + Math.cos(a0) * topRadius, y + height, z + Math.sin(a0) * topRadius],
      [x + Math.cos(a1) * topRadius, y + height, z + Math.sin(a1) * topRadius]
    ];
    for (const p of pts) {
      data.positions.push(p[0], p[1], p[2]);
      data.colors.push(rgb[0], rgb[1], rgb[2], 1);
    }
    data.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
}

function buildTerrain() {
  const mat = makeMaterial('#ffffff', { vertex: true, gloss: 0.14 });
  const fixed = rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (let tz = 0; tz < TILE_COUNT; tz++) {
    for (let tx = 0; tx < TILE_COUNT; tx++) {
      const startX = -WORLD_HALF + tx * TILE_SIZE;
      const startZ = -WORLD_HALF + tz * TILE_SIZE;
      const positions = [], colors = [], indices = [];
      const step = TILE_SIZE / TERRAIN_SEGMENTS;
      for (let iz = 0; iz <= TERRAIN_SEGMENTS; iz++) {
        for (let ix = 0; ix <= TERRAIN_SEGMENTS; ix++) {
          const x = startX + ix * step;
          const z = startZ + iz * step;
          const h = terrainHeight(x, z);
          positions.push(x, h, z);
          const grain = Math.sin(x * 0.011 + z * 0.007) * 0.025 + Math.sin(x * 0.037 - z * 0.029) * 0.009 + Math.cos(z * 0.061 + x * 0.017) * 0.006;
          let rgb;
          if (h > 175) rgb = [0.88 + grain, 0.94 + grain, 0.97 + grain];
          else if (h > 125) rgb = [0.75 + grain, 0.84 + grain, 0.88 + grain];
          else if (h > 90) rgb = [0.56 + grain, 0.65 + grain, 0.66 + grain];
          else if (h > 48) rgb = [0.42 + grain, 0.58 + grain, 0.48 + grain];
          else rgb = [0.29 + grain, 0.43 + grain, 0.34 + grain];
          colors.push(rgb[0], rgb[1], rgb[2], 1);
        }
      }
      const row = TERRAIN_SEGMENTS + 1;
      for (let z = 0; z < TERRAIN_SEGMENTS; z++) {
        for (let x = 0; x < TERRAIN_SEGMENTS; x++) {
          const a = z * row + x, b = a + 1, c = a + row, d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      createMeshEntity(`Alpine terrain ${tx}-${tz}`, positions, indices, mat, colors);
      const collider = RAPIER.ColliderDesc.trimesh(new Float32Array(positions), new Uint32Array(indices)).setFriction(0.92).setRestitution(0.01);
      rapierWorld.createCollider(collider, fixed);
    }
  }
}

function buildForestAndRocks() {
  const random = seeded(20261228);
  const trees = { positions: [], colors: [], indices: [] };
  const rocks = { positions: [], colors: [], indices: [] };
  for (let i = 0; i < 1120; i++) {
    const x = -1840 + random() * 3680;
    const z = -1840 + random() * 3680;
    const h = terrainHeight(x, z);
    if (h < 24 || h > 150 || Math.abs(x - routeX(z)) < 90) continue;
    const size = 0.8 + random() * 1.15;
    const trunkH = 5.5 + random() * 4.5;
    const trunkC = [0.28 + random() * 0.07, 0.19 + random() * 0.06, 0.13 + random() * 0.04];
    appendBox(trees, x, h + trunkH * 0.48, z, 0.42 * size, trunkH * 0.52, 0.42 * size, trunkC, random() * 0.3);
    const green = 0.26 + random() * 0.13;
    appendFrustum(trees, x, h + trunkH * 0.58, z, 4.8 * size, 0.2, 8.5 * size, 9, [0.12, green, 0.25 + random() * 0.08]);
    appendFrustum(trees, x, h + trunkH * 0.58 + 4.4 * size, z, 3.9 * size, 0.12, 7.5 * size, 9, [0.15, green + 0.08, 0.29 + random() * 0.08]);
    appendFrustum(trees, x, h + trunkH * 0.58 + 8.3 * size, z, 2.7 * size, 0.05, 6.0 * size, 9, [0.19, green + 0.1, 0.33 + random() * 0.08]);
  }
  createMeshEntity('Alpine forest · combined low-poly mesh', trees.positions, trees.indices, makeMaterial('#ffffff', { vertex: true, gloss: 0.06 }), trees.colors);

  for (let i = 0; i < 520; i++) {
    const x = -1910 + random() * 3820;
    const z = -1910 + random() * 3820;
    const h = terrainHeight(x, z);
    if (Math.abs(x - routeX(z)) < 35) continue;
    const sx = 2.2 + random() * 8.5, sy = 1.2 + random() * 5.5, sz = 2.1 + random() * 8.5;
    const shade = 0.34 + random() * 0.22;
    appendBox(rocks, x, h + sy * 0.38, z, sx, sy, sz, [shade, shade + 0.035, shade + 0.045], random() * Math.PI);
  }
  createMeshEntity('Glacier boulders · combined mesh', rocks.positions, rocks.indices, makeMaterial('#ffffff', { vertex: true, gloss: 0.12 }), rocks.colors);
}

function buildTrail() {
  const positions = [], indices = [], colors = [];
  const steps = 520;
  for (let i = 0; i <= steps; i++) {
    const z = -1900 + (3700 * i / steps);
    const cx = routeX(z);
    const width = 9.5 + Math.sin(i * 0.16) * 1.2;
    for (const side of [-1, 1]) {
      const x = cx + side * width;
      positions.push(x, terrainHeight(x, z) + 0.85, z);
      const tint = 0.25 + Math.sin(i * 0.21) * 0.018;
      colors.push(tint, tint + 0.045, tint + 0.035, 1);
    }
    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  createMeshEntity('Winding alpine route', positions, indices, makeMaterial('#ffffff', { vertex: true, gloss: 0.16 }), colors);
}

function addPrimitive(name, type, pos, scale, material, parent = app.root, rotation = null) {
  const e = new Entity(name);
  e.addComponent('render', { type, material });
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  e.setLocalScale(scale[0], scale[1], scale[2]);
  if (rotation) e.setLocalEulerAngles(rotation[0], rotation[1], rotation[2]);
  parent.addChild(e);
  return e;
}

function buildAlpineStructures() {
  const wood = makeMaterial('#594a3d');
  const roof = makeMaterial('#36454b');
  const snow = makeMaterial('#e3eef0');
  const ice = makeMaterial('#7db5c4', { gloss: 0.4 });
  const dark = makeMaterial('#202b31');
  const random = seeded(1717);
  for (let i = 0; i < 14; i++) {
    const z = -1500 + random() * 2900;
    const x = (random() > 0.5 ? 1 : -1) * (390 + random() * 520);
    const y = terrainHeight(x, z);
    const hut = new Entity(`Alpine lodge ${i + 1}`);
    app.root.addChild(hut);
    addPrimitive('Lodge body', 'box', [x, y + 5, z], [13, 5, 10], wood, hut);
    addPrimitive('Lodge roof', 'box', [x, y + 10.5, z], [15, 2, 12], roof, hut, [0, random() * 8 - 4, 0]);
    addPrimitive('Snow cap', 'box', [x, y + 12, z], [14, 0.7, 11], snow, hut);
    addPrimitive('Lodge door', 'box', [x, y + 3, z + 5.2], [2.2, 3.2, 0.25], dark, hut);
  }
  for (let i = 0; i < 16; i++) {
    const z = -1650 + i * 210;
    const x = routeX(z) + (i % 2 ? 95 : -95);
    const y = terrainHeight(x, z);
    addPrimitive(`Ice spire ${i}`, 'cone', [x, y + 6, z], [5 + (i % 3), 12 + (i % 4) * 3, 5 + (i % 3)], ice, app.root, [0, i * 11, 0]);
  }
  // Distant ridge silhouettes keep the horizon continuous.
  const ridgeMat = makeMaterial('#607b84');
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2;
    const radius = 1880 + random() * 180;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const h = terrainHeight(x * 0.76, z * 0.76);
    addPrimitive(`Distant summit ${i}`, 'cone', [x, h + 58, z], [100 + random() * 100, 180 + random() * 190, 100 + random() * 100], ridgeMat, app.root, [0, random() * 360, 0]);
  }
  // A stylized frozen lake in the lower valley.
  addPrimitive('Frozen lake', 'cylinder', [920, terrainHeight(920, 1020) + 0.7, 1020], [190, 1.1, 145], ice, app.root);
}

function buildCheckpoints() {
  const postMat = makeMaterial('#e5f0e9', { gloss: 0.3 });
  const accentMat = makeMaterial('#b0e8cf', { gloss: 0.3 });
  CHECKPOINT_Z.forEach((z, i) => {
    const x = routeX(z);
    const y = terrainHeight(x, z) + 1;
    addPrimitive(`Gate ${i + 1} left`, 'box', [x - 13, y + 6, z], [1.1, 12, 1.1], postMat);
    addPrimitive(`Gate ${i + 1} right`, 'box', [x + 13, y + 6, z], [1.1, 12, 1.1], postMat);
    addPrimitive(`Gate ${i + 1} top`, 'box', [x, y + 12, z], [27, 1.1, 1.1], accentMat);
    addPrimitive(`Gate ${i + 1} marker`, 'box', [x, y + 14.5, z], [9, 1.8, 0.4], accentMat);
  });
  const fx = routeX(FINISH_Z), fy = terrainHeight(fx, FINISH_Z) + 1;
  const finishMat = makeMaterial('#f1d89a', { gloss: 0.3 });
  addPrimitive('Finish left', 'box', [fx - 17, fy + 7, FINISH_Z], [1.5, 14, 1.5], finishMat);
  addPrimitive('Finish right', 'box', [fx + 17, fy + 7, FINISH_Z], [1.5, 14, 1.5], finishMat);
  addPrimitive('Finish top', 'box', [fx, fy + 14, FINISH_Z], [35, 1.5, 1.5], finishMat);
}

function buildJumpPads() {
  const padMat = makeMaterial('#6f9b94');
  const edgeMat = makeMaterial('#d0e8df');
  const random = seeded(554);
  for (let i = 0; i < 10; i++) {
    const z = -1450 + i * 315;
    const x = routeX(z) + (i % 2 ? 25 : -25);
    const y = terrainHeight(x, z) + 1.2;
    addPrimitive(`Arcade launch pad ${i + 1}`, 'box', [x, y + 1.2, z], [13, 1.4, 17], padMat, app.root, [-8, 0, 0]);
    addPrimitive(`Pad edge ${i + 1}`, 'box', [x, y + 2.3, z - 6], [13.5, 0.25, 1], edgeMat, app.root);
  }
}

function addPlayerVisuals() {
  playerVisual = new Entity('Player visual root');
  app.root.addChild(playerVisual);
  const rider = new Entity('Articulated alpine rider');
  playerVisual.addChild(rider);

  const jacket = makeMaterial('#d7eee4', { gloss: 0.24 });
  const jacketDark = makeMaterial('#4e8178', { gloss: 0.2 });
  const pants = makeMaterial('#263943', { gloss: 0.12 });
  const helmet = makeMaterial('#e9d7a8', { gloss: 0.48, metalness: 0.08 });
  const visor = makeMaterial('#25343a', { gloss: 0.68, metalness: 0.18 });
  const trim = makeMaterial('#f0f5eb', { gloss: 0.32 });
  const rubber = makeMaterial('#171f24', { gloss: 0.12 });
  const metal = makeMaterial('#aabdc0', { gloss: 0.62, metalness: 0.42 });
  const accent = makeMaterial('#d98a4b', { gloss: 0.28 });

  // Rider torso, helmet and protective equipment.
  addPrimitive('Rider torso', 'capsule', [0, 1.42, -0.02], [0.39, 0.62, 0.32], jacket, rider, [14, 0, 0]);
  addPrimitive('Neck guard', 'capsule', [0, 1.88, 0.04], [0.16, 0.17, 0.16], rubber, rider);
  addPrimitive('Rider head', 'sphere', [0, 2.12, 0.12], [0.275, 0.30, 0.27], pants, rider);
  addPrimitive('Helmet shell', 'sphere', [0, 2.22, 0.07], [0.33, 0.245, 0.32], helmet, rider);
  addPrimitive('Helmet peak', 'box', [0, 2.13, 0.34], [0.29, 0.055, 0.17], helmet, rider, [8, 0, 0]);
  addPrimitive('Helmet visor', 'box', [0, 2.12, 0.365], [0.245, 0.09, 0.045], visor, rider, [4, 0, 0]);
  addPrimitive('Chest protector', 'box', [0, 1.48, 0.285], [0.255, 0.255, 0.065], trim, rider, [12, 0, 0]);
  addPrimitive('Jersey center stripe', 'box', [0, 1.47, 0.353], [0.045, 0.18, 0.018], accent, rider, [12, 0, 0]);
  addPrimitive('Back protector', 'box', [0, 1.47, -0.30], [0.25, 0.34, 0.075], jacketDark, rider, [-12, 0, 0]);
  addPrimitive('Rider backpack', 'box', [0, 1.63, -0.39], [0.22, 0.29, 0.16], rubber, rider, [-8, 0, 0]);
  addPrimitive('Backpack top flap', 'box', [0, 1.83, -0.40], [0.19, 0.07, 0.17], accent, rider);

  // Individually animated limbs, boots and protective pads.
  const armL = addPrimitive('Left upper arm', 'capsule', [-0.43, 1.48, 0.06], [0.145, 0.38, 0.15], jacket, rider, [0, 0, -42]);
  const armR = addPrimitive('Right upper arm', 'capsule', [0.43, 1.48, 0.06], [0.145, 0.38, 0.15], jacket, rider, [0, 0, 42]);
  const forearmL = addPrimitive('Left forearm', 'capsule', [-0.58, 1.22, 0.34], [0.12, 0.31, 0.125], jacketDark, rider, [18, 0, -22]);
  const forearmR = addPrimitive('Right forearm', 'capsule', [0.58, 1.22, 0.34], [0.12, 0.31, 0.125], jacketDark, rider, [18, 0, 22]);
  addPrimitive('Left glove', 'sphere', [-0.61, 1.08, 0.49], [0.14, 0.12, 0.14], rubber, rider);
  addPrimitive('Right glove', 'sphere', [0.61, 1.08, 0.49], [0.14, 0.12, 0.14], rubber, rider);
  addPrimitive('Left elbow pad', 'sphere', [-0.53, 1.39, 0.14], [0.14, 0.15, 0.13], metal, rider);
  addPrimitive('Right elbow pad', 'sphere', [0.53, 1.39, 0.14], [0.14, 0.15, 0.13], metal, rider);

  const thighL = addPrimitive('Left thigh', 'capsule', [-0.205, 0.83, -0.04], [0.17, 0.39, 0.17], pants, rider, [0, 0, -7]);
  const thighR = addPrimitive('Right thigh', 'capsule', [0.205, 0.83, -0.04], [0.17, 0.39, 0.17], pants, rider, [0, 0, 7]);
  const shinL = addPrimitive('Left shin', 'capsule', [-0.21, 0.43, 0.09], [0.135, 0.34, 0.14], jacketDark, rider, [-5, 0, -4]);
  const shinR = addPrimitive('Right shin', 'capsule', [0.21, 0.43, 0.09], [0.135, 0.34, 0.14], jacketDark, rider, [-5, 0, 4]);
  addPrimitive('Left knee guard', 'sphere', [-0.21, 0.68, 0.22], [0.16, 0.17, 0.13], metal, rider);
  addPrimitive('Right knee guard', 'sphere', [0.21, 0.68, 0.22], [0.16, 0.17, 0.13], metal, rider);
  addPrimitive('Left boot', 'box', [-0.21, 0.20, 0.22], [0.16, 0.14, 0.27], rubber, rider, [-4, 0, -3]);
  addPrimitive('Right boot', 'box', [0.21, 0.20, 0.22], [0.16, 0.14, 0.27], rubber, rider, [-4, 0, 3]);

  const bike = new Entity('Detailed alpine mountain bike');
  rider.addChild(bike);
  const wheelFront = addPrimitive('Front tire', 'cylinder', [0, 0.55, 0.78], [0.62, 0.15, 0.62], rubber, bike, [0, 0, 90]);
  const wheelRear = addPrimitive('Rear tire', 'cylinder', [0, 0.55, -0.70], [0.62, 0.15, 0.62], rubber, bike, [0, 0, 90]);
  for (const wz of [0.78, -0.70]) {
    addPrimitive('Alloy wheel rim', 'cylinder', [0, 0.55, wz], [0.48, 0.045, 0.48], metal, bike, [0, 0, 90]);
    addPrimitive('Wheel hub', 'cylinder', [0, 0.55, wz], [0.13, 0.18, 0.13], metal, bike, [0, 0, 90]);
    for (let spoke = 0; spoke < 12; spoke++) {
      addPrimitive('Fine wheel spoke', 'box', [0, 0.55, wz], [0.018, 0.445, 0.014], trim, bike, [spoke * 15, 0, 0]);
    }
  }
  // Frame members, fork, drivetrain and cockpit.
  addPrimitive('Lower frame tube', 'box', [0, 0.82, 0.02], [0.085, 0.09, 0.82], accent, bike, [0, 0, 0]);
  addPrimitive('Top frame tube', 'box', [0, 1.02, -0.03], [0.075, 0.075, 0.68], metal, bike, [0, 0, 0]);
  addPrimitive('Seat tube', 'box', [0, 0.92, -0.28], [0.07, 0.33, 0.07], metal, bike, [0, 0, -17]);
  addPrimitive('Head tube', 'box', [0, 0.98, 0.46], [0.085, 0.19, 0.085], metal, bike, [-14, 0, 0]);
  addPrimitive('Front suspension fork', 'box', [0, 0.93, 0.60], [0.065, 0.53, 0.075], trim, bike, [-13, 0, 0]);
  addPrimitive('Rear swingarm', 'box', [0, 0.69, -0.48], [0.055, 0.07, 0.47], metal, bike, [0, 0, 0]);
  addPrimitive('Bike saddle', 'box', [0, 1.12, -0.32], [0.29, 0.075, 0.25], rubber, bike);
  addPrimitive('Handlebar', 'box', [0, 1.48, 0.58], [0.50, 0.055, 0.055], metal, bike);
  addPrimitive('Left grip', 'cylinder', [-0.27, 1.48, 0.58], [0.07, 0.055, 0.07], rubber, bike, [0, 0, 90]);
  addPrimitive('Right grip', 'cylinder', [0.27, 1.48, 0.58], [0.07, 0.055, 0.07], rubber, bike, [0, 0, 90]);
  addPrimitive('Crank axle', 'cylinder', [0, 0.69, -0.08], [0.11, 0.16, 0.11], metal, bike, [0, 0, 90]);
  addPrimitive('Chain ring', 'cylinder', [0, 0.69, -0.08], [0.22, 0.045, 0.22], metal, bike, [0, 0, 90]);
  addPrimitive('Left pedal crank', 'box', [-0.10, 0.69, -0.08], [0.035, 0.28, 0.035], accent, bike, [0, 0, -24]);
  addPrimitive('Right pedal crank', 'box', [0.10, 0.69, -0.08], [0.035, 0.28, 0.035], accent, bike, [0, 0, 156]);
  modeVisuals.bike = bike;

  const snow = new Entity('Freeride snowboard');
  rider.addChild(snow);
  addPrimitive('Snowboard deck', 'box', [0, 0.13, 0], [0.30, 0.075, 1.48], makeMaterial('#d5e8f2', { gloss: 0.52, metalness: 0.08 }), snow);
  addPrimitive('Snowboard nose', 'sphere', [0, 0.15, 0.73], [0.30, 0.10, 0.22], trim, snow);
  addPrimitive('Snowboard tail', 'sphere', [0, 0.15, -0.73], [0.30, 0.10, 0.20], trim, snow);
  addPrimitive('Front binding', 'box', [0, 0.25, 0.42], [0.23, 0.10, 0.22], rubber, snow);
  addPrimitive('Rear binding', 'box', [0, 0.25, -0.42], [0.23, 0.10, 0.22], rubber, snow);
  addPrimitive('Board graphic', 'box', [0, 0.215, 0], [0.08, 0.018, 0.82], accent, snow);
  modeVisuals.snow = snow;

  const glide = new Entity('Articulated glider wings');
  rider.addChild(glide);
  const leftWing = new Entity('Left glider wing pivot');
  const rightWing = new Entity('Right glider wing pivot');
  glide.addChild(leftWing); glide.addChild(rightWing);
  leftWing.setLocalPosition(-0.28, 1.30, -0.04);
  rightWing.setLocalPosition(0.28, 1.30, -0.04);
  addPrimitive('Left main wing', 'box', [-0.58, 0, 0], [0.73, 0.075, 0.39], makeMaterial('#e8ca91', { gloss: 0.28 }), leftWing, [0, 0, -5]);
  addPrimitive('Right main wing', 'box', [0.58, 0, 0], [0.73, 0.075, 0.39], makeMaterial('#e8ca91', { gloss: 0.28 }), rightWing, [0, 0, 5]);
  for (let i = 0; i < 3; i++) {
    addPrimitive('Left wing feather', 'box', [-0.48 - i * 0.22, -0.025, -0.12], [0.31, 0.04, 0.28], makeMaterial('#c4a575'), leftWing, [0, 0, -8]);
    addPrimitive('Right wing feather', 'box', [0.48 + i * 0.22, -0.025, -0.12], [0.31, 0.04, 0.28], makeMaterial('#c4a575'), rightWing, [0, 0, 8]);
  }
  addPrimitive('Glider center harness', 'box', [0, 1.22, -0.36], [0.11, 0.11, 0.72], rubber, glide);
  modeVisuals.glide = glide;

  playerParts = { rider, wheelFront, wheelRear, armL, armR, forearmL, forearmR, thighL, thighR, shinL, shinR, leftWing, rightWing };
  setModeVisual('bike');
  return { wheelFront, wheelRear, rider };
}
function setModeVisual(next) {
  mode = next;
  for (const key of Object.keys(modeVisuals)) modeVisuals[key].enabled = key === mode;
  document.querySelectorAll('[data-mode]').forEach((button) => button.classList.toggle('active', button.dataset.mode === mode));
  if (playerCollider && typeof playerCollider.setFriction === 'function') {
    playerCollider.setFriction(mode === 'snow' ? 0.38 : mode === 'glide' ? 0.22 : 0.78);
  }
  showToast(mode === 'bike' ? '山地车模式' : mode === 'snow' ? '雪地滑行模式' : '幻翼滑翔模式');
}

function setupPlayerPhysics() {
  const x = routeX(START_Z);
  const y = terrainHeight(x, START_Z) + 1.15;
  const bodyDesc = RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, START_Z).setLinearDamping(0.04).setAngularDamping(3);
  playerBody = rapierWorld.createRigidBody(bodyDesc);
  playerCollider = rapierWorld.createCollider(RAPIER.ColliderDesc.capsule(0.63, 0.34).setFriction(0.78).setRestitution(0.02), playerBody);
  playerBody.setGravityScale(1, true);
  playerVisual.setPosition(x, terrainHeight(x, START_Z), START_Z);
}

function makeToast(message) {
  if (!message || message === lastToast) return;
  lastToast = message;
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  toastTimer = 1.9;
}

function showBoot(text) {
  $('bootText').textContent = text;
}

function showError(error) {
  console.error(error);
  $('boot').classList.add('hidden');
  $('errorScreen').classList.remove('hidden');
  $('errorText').textContent = String(error?.stack || error?.message || error).slice(0, 900);
}

function selectMenuMode(next) {
  selectedMode = next;
  document.querySelectorAll('[data-select-mode]').forEach((button) => button.classList.toggle('selected', button.dataset.selectMode === next));
}

function startGame() {
  if (!playerBody) return;
  resetRun();
  setModeVisual(selectedMode);
  running = true;
  paused = false;
  finished = false;
  $('menuScreen').classList.add('hidden');
  $('pauseScreen').classList.add('hidden');
  $('finishScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  makeToast('出发 · 探索阿尔卑斯山谷');
}

function resetRun() {
  const x = routeX(START_Z);
  const y = terrainHeight(x, START_Z) + 1.25;
  playerBody.setTranslation({ x, y, z: START_Z }, true);
  playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  playerBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  yaw = 0;
  elapsed = 0;
  score = 0;
  airtime = 0;
  launchPadCooldown = 0;
  checkpointIndex = 0;
  accumulator = 0;
  lastSpeed = 0;
  wasGrounded = true;
  jumpWasDown = false;
  jumpCooldown = 0;
  trickComboWasDown = false;
  activeTrick = null;
  completedTricks = 0;
  visualSteer = 0;
  for (const key of Object.keys(touchButtons)) touchButtons[key] = false;
}

function pauseGame() {
  if (!running || finished) return;
  paused = true;
  $('pauseScreen').classList.remove('hidden');
}

function resumeGame() {
  paused = false;
  $('pauseScreen').classList.add('hidden');
}

function returnToMenu() {
  running = false;
  paused = false;
  finished = false;
  $('pauseScreen').classList.add('hidden');
  $('finishScreen').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menuScreen').classList.remove('hidden');
  resetRun();
}

function completeRun() {
  running = false;
  finished = true;
  const bestKey = 'ridgeline-v2-best';
  let best = Number(localStorage.getItem(bestKey) || 0);
  if (!best || elapsed < best) {
    best = elapsed;
    localStorage.setItem(bestKey, String(best));
  }
  $('finalTime').textContent = fmtTime(elapsed);
  $('finalScore').textContent = Math.floor(score).toLocaleString('en-US');
  $('bestTime').textContent = fmtTime(best);
  $('finishScreen').classList.remove('hidden');
}

function readInput() {
  const key = (name) => !!keys[name];
  const keyboardSteer = (key('d') || key('arrowright') ? 1 : 0) - (key('a') || key('arrowleft') ? 1 : 0);
  const stickX = Math.abs(stickValue.x) > 0.08 ? stickValue.x : 0;
  const forward = key('w') || key('arrowup') || touchButtons.forward;
  const reverse = key('s') || key('arrowdown') || touchButtons.reverse;
  const jump = key(' ') || key('space') || touchButtons.jump;
  return {
    steer: clamp(keyboardSteer + stickX, -1, 1),
    throttle: forward && !reverse,
    reverse: reverse && !forward,
    jump
  };
}
function respawn() {
  const targetZ = checkpointIndex > 0 ? CHECKPOINT_Z[checkpointIndex - 1] - 12 : START_Z;
  const x = routeX(targetZ);
  const y = terrainHeight(x, targetZ) + 1.2;
  playerBody.setTranslation({ x, y, z: targetZ }, true);
  playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  yaw = 0;
  activeTrick = null;
  completedTricks = 0;
  airtime = 0;
  showToast('返回最近的路线标记');
}

function showToast(message) {
  makeToast(message);
}

function fixedUpdate(dt, input) {
  if (!running || paused || finished) return;
  const p = playerBody.translation();
  const currentVel = playerBody.linvel();
  const config = modeConfig[mode];
  const steer = input.steer;
  visualSteer = steer;
  const groundY = terrainHeight(p.x, p.z);
  const grounded = p.y <= groundY + 1.75;
  const jumpPressed = input.jump && !jumpWasDown;
  jumpWasDown = input.jump;
  jumpCooldown = Math.max(0, jumpCooldown - dt);

  if (grounded && !wasGrounded) {
    const landingBase = mode === 'glide' ? 120 : 80;
    const trickBonus = completedTricks * 260;
    score += landingBase + (airtime > 0.9 ? Math.round(Math.min(airtime, 4) * 55) : 0) + trickBonus;
    showToast(completedTricks > 0 ? `特技连招 x${completedTricks} · +${trickBonus} 分` : '平稳着陆 · 空中表现加分');
    airtime = 0;
    completedTricks = 0;
    activeTrick = null;
  } else if (!grounded) {
    airtime += dt;
  }
  wasGrounded = grounded;

  const targetTurn = config.turn * (0.35 + Math.min(Math.abs(currentVel.z) / 24, 0.9));
  yaw += steer * targetTurn * dt;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  let forwardSpeed = currentVel.x * fx + currentVel.z * fz;
  let sideSpeed = currentVel.x * rx + currentVel.z * rz;
  if (input.throttle) forwardSpeed += config.accel * dt;
  else if (input.reverse) forwardSpeed -= config.accel * 0.72 * dt;
  else forwardSpeed *= Math.exp(-0.30 * dt);
  forwardSpeed = clamp(forwardSpeed, -9, config.max);
  sideSpeed += steer * (mode === 'snow' ? 10 : 7) * dt;
  sideSpeed *= Math.exp(-config.grip * dt);
  const vx = fx * forwardSpeed + rx * sideSpeed;
  const vz = fz * forwardSpeed + rz * sideSpeed;
  let vy = currentVel.y;

  // Press jump on the ground to launch. The auto launch pads remain as additional world features.
  let manualJumped = false;
  if (grounded && jumpPressed && jumpCooldown <= 0) {
    vy = mode === 'glide' ? 8.4 : mode === 'snow' ? 9.4 : 9.8;
    jumpCooldown = 0.42;
    launchPadCooldown = Math.max(launchPadCooldown, 0.55);
    manualJumped = true;
    score += 10;
    showToast('起跳 · 空中组合按键可施展特技');
  }

  // Trick combos: jump + forward = front flip; jump + reverse = back flip;
  // jump + steering = side roll; jump + forward + steering = corkscrew.
  const comboActive = input.jump && (input.throttle || input.reverse || Math.abs(steer) > 0.35);
  const comboPressed = comboActive && !trickComboWasDown;
  trickComboWasDown = comboActive;
  if (!grounded && airtime > 0.10 && comboPressed && !activeTrick) {
    let kind, axis, direction = 1;
    if (input.throttle && Math.abs(steer) > 0.35) {
      kind = '旋转空翻'; axis = 'y'; direction = Math.sign(steer);
    } else if (input.throttle) {
      kind = '前空翻'; axis = 'x'; direction = 1;
    } else if (input.reverse) {
      kind = '后空翻'; axis = 'x'; direction = -1;
    } else {
      kind = '侧身翻转'; axis = 'z'; direction = Math.sign(steer) || 1;
    }
    activeTrick = { kind, axis, direction, elapsed: 0, duration: 0.68 };
    showToast(`${kind} · 保持空中姿态`);
  }

  launchPadCooldown = Math.max(0, launchPadCooldown - dt);
  if (!manualJumped && grounded && launchPadCooldown <= 0) {
    for (let i = 0; i < 10; i++) {
      const padZ = -1450 + i * 315;
      const padX = routeX(padZ) + (i % 2 ? 25 : -25);
      if (Math.abs(p.z - padZ) < 9 && Math.abs(p.x - padX) < 18 && forwardSpeed > 5) {
        vy = mode === 'glide' ? 9.2 : 7.4;
        launchPadCooldown = 2.2;
        score += 35;
        showToast('跳台起飞 · 空中组合按键可施展特技');
        break;
      }
    }
  }
  if (mode === 'glide' && !grounded) vy = Math.max(-3.2, vy + 2.2 * dt);

  playerBody.setLinvel({ x: vx, y: vy, z: vz }, true);
  playerBody.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  playerBody.setGravityScale(mode === 'glide' ? 0.28 : 1, true);
  rapierWorld.step();

  const after = playerBody.translation();
  const actualGround = terrainHeight(after.x, after.z);
  if (after.y < actualGround + 1.04) {
    playerBody.setTranslation({ x: after.x, y: actualGround + 1.04, z: after.z }, true);
    const correctedVel = playerBody.linvel();
    if (correctedVel.y < 0) playerBody.setLinvel({ x: correctedVel.x, y: 0, z: correctedVel.z }, true);
  }
  if (after.y < actualGround - 20 || Math.abs(after.x) > WORLD_HALF + 80 || after.z > WORLD_HALF + 80 || after.z < -WORLD_HALF - 80) respawn();
  lastSpeed = Math.hypot(vx, vz);
  elapsed += dt;
  const now = playerBody.translation();
  while (checkpointIndex < CHECKPOINT_Z.length && now.z >= CHECKPOINT_Z[checkpointIndex]) {
    checkpointIndex++;
    score += 300;
    showToast(`路线标记 ${checkpointIndex} / ${CHECKPOINT_Z.length}`);
  }
  if (now.z >= FINISH_Z) completeRun();
}
function updateVisuals(dt) {
  const p = playerBody.translation();
  const ground = terrainHeight(p.x, p.z);
  const airborneHeight = Math.max(0, p.y - ground - 1.15);
  playerVisual.setPosition(p.x, ground + airborneHeight, p.z);
  playerVisual.setEulerAngles(visualSteer * -7, yaw * 180 / Math.PI, mode === 'glide' && airborneHeight > 1.8 ? -8 : 0);
  worldTime += dt;
  const speed = Math.hypot(playerBody.linvel().x, playerBody.linvel().z);
  const phase = worldTime * (4.2 + speed * 0.19);
  const airborne = airborneHeight > 0.25;
  const rider = playerParts.rider;

  if (activeTrick) {
    activeTrick.elapsed += dt;
    const t = clamp(activeTrick.elapsed / activeTrick.duration, 0, 1);
    const angle = activeTrick.direction * 360 * (t * t * (3 - 2 * t));
    if (activeTrick.axis === 'x') rider.setLocalEulerAngles(angle, 0, 0);
    else if (activeTrick.axis === 'y') rider.setLocalEulerAngles(0, angle, 0);
    else rider.setLocalEulerAngles(0, 0, angle);
    if (t >= 1) {
      completedTricks++;
      activeTrick = null;
      rider.setLocalEulerAngles(0, 0, 0);
      showToast('特技完成 · 落地可获得连招分数');
    }
  } else {
    const crouch = airborne ? 13 : mode === 'snow' ? 17 : 5;
    const pitch = mode === 'glide' && airborne ? -13 : crouch + Math.sin(phase * 0.5) * 2.5;
    rider.setLocalEulerAngles(pitch, 0, airborne ? visualSteer * -10 : visualSteer * -4);
    const pedal = mode === 'bike' && !airborne ? Math.sin(phase) * 25 : 0;
    playerParts.thighL.setLocalEulerAngles(pedal, 0, -7);
    playerParts.thighR.setLocalEulerAngles(-pedal, 0, 7);
    playerParts.shinL.setLocalEulerAngles(-pedal * 0.55, 0, -4);
    playerParts.shinR.setLocalEulerAngles(pedal * 0.55, 0, 4);
    const armSwing = airborne ? 10 : mode === 'glide' ? 18 : Math.sin(phase * 0.5) * 3;
    playerParts.armL.setLocalEulerAngles(0, 0, -42 - armSwing);
    playerParts.armR.setLocalEulerAngles(0, 0, 42 + armSwing);
    playerParts.forearmL.setLocalEulerAngles(18 + armSwing * 0.25, 0, -22);
    playerParts.forearmR.setLocalEulerAngles(18 - armSwing * 0.25, 0, 22);
  }

  const wheelSpin = (speed * worldTime * 54) % 360;
  playerParts.wheelFront.setLocalEulerAngles(wheelSpin, 0, 90);
  playerParts.wheelRear.setLocalEulerAngles(wheelSpin, 0, 90);
  if (playerParts.leftWing && playerParts.rightWing) {
    const flap = mode === 'glide' && airborne ? Math.sin(worldTime * 5.5) * 10 : 0;
    playerParts.leftWing.setLocalEulerAngles(0, 0, -5 - flap);
    playerParts.rightWing.setLocalEulerAngles(0, 0, 5 + flap);
  }

  const cameraX = p.x - Math.sin(yaw) * cameraDistance;
  const cameraY = p.y + cameraHeight + Math.min(speed * 0.025, 2.2);
  const cameraZ = p.z - Math.cos(yaw) * cameraDistance;
  const alpha = 1 - Math.exp(-dt * 3.1);
  cameraLook.x = lerp(cameraLook.x, cameraX, alpha);
  cameraLook.y = lerp(cameraLook.y, cameraY, alpha);
  cameraLook.z = lerp(cameraLook.z, cameraZ, alpha);
  cameraEntity.setPosition(cameraLook.x, cameraLook.y, cameraLook.z);
  cameraEntity.lookAt(p.x, p.y + 1.05, p.z + 5);
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) $('toast').classList.remove('show');
  }
  $('timeValue').textContent = fmtTime(elapsed);
  $('speedValue').textContent = Math.round(speed * 3.6).toString();
  $('scoreValue').textContent = Math.floor(score).toLocaleString('en-US');
  $('checkpointValue').textContent = `CHECKPOINT ${checkpointIndex} / ${CHECKPOINT_Z.length}`;
  $('progressFill').style.width = `${clamp((p.z - START_Z) / (FINISH_Z - START_Z) * 100, 0, 100)}%`;
}
function setupControls() {
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    keys[key] = true;
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
    if (key === 'p' && !e.repeat) paused ? resumeGame() : pauseGame();
    if (key === 'escape' && !e.repeat) paused ? resumeGame() : pauseGame();
  }, { passive: false });
  window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
  window.addEventListener('blur', () => {
    for (const k of Object.keys(keys)) keys[k] = false;
    for (const k of Object.keys(touchButtons)) touchButtons[k] = false;
    touchPointerIds.clear();
    stickId = null; stickValue = { x: 0, y: 0 };
  });
  $('startButton').addEventListener('click', startGame);
  $('pauseButton').addEventListener('click', pauseGame);
  $('resumeButton').addEventListener('click', resumeGame);
  $('restartButton').addEventListener('click', startGame);
  $('againButton').addEventListener('click', startGame);
  $('menuButton').addEventListener('click', returnToMenu);
  $('finishMenuButton').addEventListener('click', returnToMenu);
  document.querySelectorAll('[data-select-mode]').forEach((button) => button.addEventListener('click', () => selectMenuMode(button.dataset.selectMode)));
  document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => setModeVisual(button.dataset.mode)));

  const base = $('stickBase');
  const knob = $('stickKnob');
  const move = (e) => {
    const r = base.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const max = r.width * 0.34;
    const x = clamp(dx, -max, max);
    stickValue.x = clamp(x / max, -1, 1);
    stickValue.y = 0;
    knob.style.left = `calc(50% + ${x}px)`;
    knob.style.top = '50%';
  };
  base.addEventListener('pointerdown', (e) => { e.preventDefault(); stickId = e.pointerId; base.setPointerCapture(e.pointerId); move(e); });
  base.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) move(e); });
  const endStick = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null; stickValue = { x: 0, y: 0 }; knob.style.left = '50%'; knob.style.top = '50%';
  };
  base.addEventListener('pointerup', endStick);
  base.addEventListener('pointercancel', endStick);
  base.addEventListener('lostpointercapture', endStick);

  document.querySelectorAll('[data-control]').forEach((button) => {
    const control = button.dataset.control;
    const press = (e) => {
      e.preventDefault();
      touchButtons[control] = true;
      touchPointerIds.set(e.pointerId, control);
      button.classList.add('pressed');
      button.setPointerCapture(e.pointerId);
    };
    const release = (e) => {
      if (touchPointerIds.get(e.pointerId) !== control) return;
      touchPointerIds.delete(e.pointerId);
      touchButtons[control] = [...touchPointerIds.values()].includes(control);
      button.classList.toggle('pressed', touchButtons[control]);
    };
    button.addEventListener('pointerdown', press);
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('contextmenu', (e) => e.preventDefault());
  });
}
async function boot() {
  try {
    showBoot('初始化 PlayCanvas 图形引擎（WebGPU / WebGL2）…');
    const canvas = $('gameCanvas');
    let device;
    try {
      device = await createGraphicsDevice(canvas, { deviceTypes: [DEVICETYPE_WEBGPU, DEVICETYPE_WEBGL2] });
    } catch (webgpuError) {
      console.warn('WebGPU unavailable; retrying with WebGL2.', webgpuError);
      device = await createGraphicsDevice(canvas, { deviceTypes: [DEVICETYPE_WEBGL2] });
    }
    const isMobile = window.matchMedia('(pointer:coarse)').matches;
    device.maxPixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.6 : 2.0);
    const options = new AppOptions();
    options.graphicsDevice = device;
    options.componentSystems = [RenderComponentSystem, CameraComponentSystem, LightComponentSystem];
    app = new AppBase(canvas);
    app.init(options);
    app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
    app.setCanvasResolution(RESOLUTION_AUTO);
    app.scene.ambientLight = color(0.52, 0.62, 0.70);
    app.scene.fog = 'linear';
    app.scene.fogColor = color(0.62, 0.74, 0.79);
    app.scene.fogStart = 1150;
    app.scene.fogEnd = 4300;

    const camera = new Entity('Third-person chase camera');
    camera.addComponent('camera', { clearColor: color(0.57, 0.75, 0.86), fov: 63, nearClip: 0.1, farClip: 6500 });
    camera.setPosition(0, 190, -1800);
    camera.lookAt(0, 80, -1700);
    app.root.addChild(camera);
    cameraEntity = camera;

    const sun = new Entity('Alpine sun');
    sun.addComponent('light', { type: 'directional', color: color(1, 0.93, 0.82), intensity: 1.82, castShadows: true, shadowResolution: 2048, shadowDistance: 520, normalOffsetBias: 0.04 });
    sun.setEulerAngles(48, 32, 0);
    app.root.addChild(sun);

    showBoot('生成连续山体、雪线与森林…');
    await RAPIER.init();
    rapierWorld = new RAPIER.World({ x: 0, y: -18, z: 0 });
    rapierWorld.timestep = FIXED_DT;
    buildTerrain();
    buildTrail();
    buildForestAndRocks();
    buildAlpineStructures();
    buildCheckpoints();
    buildJumpPads();
    addPlayerVisuals();
    setupPlayerPhysics();
    setupControls();

    cameraLook = { x: routeX(START_Z), y: terrainHeight(routeX(START_Z), START_Z) + 9, z: START_Z - 15 };
    showBoot('完成高精度地形、动态光影与碰撞系统…');
    app.on('update', (dt) => {
      const safeDt = Math.min(dt, 0.05);
      if (running && !paused && !finished) {
        const input = readInput();
        accumulator += safeDt;
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < 4) {
          fixedUpdate(FIXED_DT, input);
          accumulator -= FIXED_DT;
          steps++;
        }
        if (steps === 4) accumulator = 0;
        updateVisuals(safeDt);
      } else if (playerBody && playerVisual) {
        const p = playerBody.translation();
        playerVisual.setPosition(p.x, terrainHeight(p.x, p.z) + Math.max(0, p.y - terrainHeight(p.x, p.z) - 1.15), p.z);
        const a = 1 - Math.exp(-safeDt * 1.8);
        const targetX = p.x - Math.sin(yaw) * cameraDistance;
        const targetY = p.y + cameraHeight;
        const targetZ = p.z - Math.cos(yaw) * cameraDistance;
        cameraLook.x = lerp(cameraLook.x, targetX, a);
        cameraLook.y = lerp(cameraLook.y, targetY, a);
        cameraLook.z = lerp(cameraLook.z, targetZ, a);
        cameraEntity.setPosition(cameraLook.x, cameraLook.y, cameraLook.z);
        cameraEntity.lookAt(p.x, p.y + 1, p.z + 5);
      }
    });
    window.addEventListener('resize', () => app.resizeCanvas());
    app.start();
    $('boot').classList.add('hidden');
    $('menuScreen').classList.remove('hidden');
    selectMenuMode('bike');
  } catch (error) {
    showError(error);
  }
}

$('menuScreen').classList.remove('hidden');
boot();
