// PETO — المكتب الحي: مشهد Three.js حي
// الحالة بتتقري من /api/state كل ٦ ثواني. الضغط على موظف يفتح شغله الحقيقي.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createCompletionWatcher } from './alerts.js';

// Public mode: counts only. ?public=1 reads the aggregate view, keeps the six figures, and drops
// every per-person label, panel and alert so nothing on screen identifies an employee.
const PUBLIC_MODE = true;              // static export: counts only, never the private view
const SNAPSHOT = true;                 // the state below is one frozen file, not a live feed
if (PUBLIC_MODE) {
  // no per-person affordances in the public view
  addEventListener('DOMContentLoaded', () => {
    const hint = document.getElementById('hint');
    if (hint) hint.textContent = 'عرض عام — أعداد بس · اسحب للف الكاميرا';
  });
}

const STATE_COLOR = {
  working: 0xf88603,
  awaiting_approval: 0xfcc603,
  needs_decision: 0xfcc603,
  done: 0xd6d2c8,
  idle: 0x7a8494
};
const STATE_AR = {
  working: 'شغال',
  awaiting_approval: 'محتاج قرار',
  needs_decision: 'محتاج قرار',
  done: 'خلص',
  idle: 'فاضي'
};
const STATE_CSS = {
  working: '#F88603',
  awaiting_approval: '#FCC603',
  needs_decision: '#FCC603',
  done: '#D6D2C8',
  idle: '#7A8494'
};

// Three states, and the absence of a state. The scene never picks one of these itself: the kind
// comes from the row the view returned, and a row that does not name a known state is absence.
const KIND_OF = {
  working: 'working',
  awaiting_approval: 'waiting',
  needs_decision: 'waiting',
  blocked: 'fault',
  error: 'fault',
  failed: 'fault',
  fault: 'fault'
};
const KIND_AR = { working: 'شغال', waiting: 'مستني قرار', fault: 'واقف — عطل', nodata: 'مفيش داتا' };
const KIND_CSS = { working: '#F88603', waiting: '#FCC603', fault: '#E5484D', nodata: '#6B7280' };
const KIND_COLOR = { working: 0xf88603, waiting: 0xfcc603, fault: 0xe5484d, nodata: 0x6b7280 };
const seenUnmapped = new Set();
function noteUnmapped(word) {
  if (seenUnmapped.has(word)) return;
  seenUnmapped.add(word);
  console.warn('[state] unmapped state word, shown as absence:', word);
}
function kindOfEmp(e) {
  if (!e) return 'nodata';
  if (e.pending_approval === true) return 'waiting';
  return KIND_OF[e.state] || e.kind || 'nodata';
}

const AR_FONT = '"Cairo","Noto Sans Arabic","Noto Kufi Arabic","Segoe UI",Tahoma,sans-serif';

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));   // 3x phones cost 9x the pixels
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.90;   // the look comes from exposure, not from more lights
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080c);
scene.fog = new THREE.FogExp2(0x07080c, 0.009);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
if ('environmentIntensity' in scene) scene.environmentIntensity = 0.45;

const camera = new THREE.PerspectiveCamera(window.innerWidth <= 720 ? 48 : 44, window.innerWidth / window.innerHeight, 0.1, 200);
function homeView() {
  const w = window.innerWidth, h = window.innerHeight;
  // eye level: the faces have to read, not the tops of heads
  // standing height down the centre aisle: the six desks, the two far zones and the ceiling
  if (w <= 720) return { pos: new THREE.Vector3(0, 3.90, 14.6), target: new THREE.Vector3(0, 1.75, -9.5) };
  return { pos: new THREE.Vector3(-2.80, 1.66, 7.05), target: new THREE.Vector3(0.45, 0.98, -0.5) };
}
let HOME_POS = homeView().pos;
let HOME_TARGET = homeView().target;
camera.position.copy(HOME_POS);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(HOME_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 3.2;
controls.maxDistance = window.innerWidth <= 720 ? 64 : 17;   // the phone view holds the whole floor
controls.minPolarAngle = 0.55;
controls.maxPolarAngle = 1.56;   // allows the 1.64 m eye-level home pose (1.45 clamped it up to 2.64 m)
controls.autoRotate = false;   // a calm room: the camera does not drift on its own
controls.autoRotateSpeed = 0.22;
controls.update();

// ---------------------------------------------------------------- lights
// Mobile budget: ONE directional key light plus ambient. The two RectAreaLights (LTC) and the
// second spot are gone: LTC is the most expensive fragment path in three and every pixel of the
// room paid for it. The key is neutral white: the orange lives on the floor and the furniture,
scene.add(new THREE.HemisphereLight(0xeef2f8, 0x2b2f36, 4.30));

const key = new THREE.DirectionalLight(0xf4f7fc, 4.40);
key.position.set(-6.6, 7.2, 5.4);
key.target.position.set(0.0, 0.8, -6.4);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.bias = -0.0007;
key.shadow.radius = 2;
const shadowCam = key.shadow.camera;
shadowCam.left = -22; shadowCam.right = 22; shadowCam.top = 20; shadowCam.bottom = -26;
shadowCam.near = 0.5; shadowCam.far = 60;
shadowCam.updateProjectionMatrix();
scene.add(key, key.target);

// ---------------------------------------------------------------- materials
const M = {
  // the three big diffuse surfaces are Lambert: they cover most of the screen and gain nothing
  // from a PBR shader. Standard stays where the material actually has to catch light.
  floor: new THREE.MeshLambertMaterial({ color: 0x1e242e }),
  wall: new THREE.MeshLambertMaterial({ color: 0x080a0e }),
  slat: new THREE.MeshLambertMaterial({ color: 0x0a0c11 }),
  deskTop: new THREE.MeshStandardMaterial({ color: 0x3a2c22, roughness: 0.42, metalness: 0.12 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x2a2e37, roughness: 0.42, metalness: 0.85 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.62, metalness: 0.2 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: 0xa9c2d6, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.13,
    side: THREE.DoubleSide, depthWrite: false
  }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x2c4a34, roughness: 0.85 }),
  pot: new THREE.MeshStandardMaterial({ color: 0x2a2520, roughness: 0.8 })
};

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- room shell
const FLOOR_Y = 0;
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 44), M.floor);
floor.rotation.x = -Math.PI / 2;
floor.position.y = FLOOR_Y;
floor.receiveShadow = true;
scene.add(floor);

// soft light pool under the desk arc
const poolTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(256, 256, 30, 256, 256, 250);
  rad.addColorStop(0, 'rgba(255,196,140,0.20)');
  rad.addColorStop(0.55, 'rgba(255,180,120,0.07)');
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const pool = new THREE.Mesh(
  new THREE.PlaneGeometry(17, 11),
  new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
);
pool.rotation.x = -Math.PI / 2;
pool.position.set(0, 0.012, 0.6);
pool.material.opacity = 0.0;
pool.visible = false; // warm additive pool removed: floor must stay dark and flat
scene.add(pool);

// dark apron over the foreground floor: the warm keys spill there and the floor must
// read flat and dark, so an unlit gradient plane fades it out in front of the desks
const apronTex = (() => {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, 'rgba(6,8,11,0)');
  grd.addColorStop(0.55, 'rgba(6,8,11,0.34)');
  grd.addColorStop(1, 'rgba(6,8,11,0.62)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(46, 6.4),
  new THREE.MeshBasicMaterial({ map: apronTex, transparent: true, depthWrite: false })
);
apron.rotation.x = -Math.PI / 2;
apron.position.set(0, 0.008, 5.1);
apron.visible = false; // the floor must run to the bottom edge of the frame, not stop at a line
scene.add(apron);

// a rug under the row: the floor is otherwise a large dark plane with nothing to read
const rug = new THREE.Mesh(
  new THREE.PlaneGeometry(13.5, 6.2),
  new THREE.MeshStandardMaterial({ color: 0x171a20, roughness: 0.98, metalness: 0 })
);
rug.rotation.x = -Math.PI / 2;
rug.rotation.z = 0;
rug.position.set(0.5, 0.004, 0.1);
rug.receiveShadow = true;
scene.add(rug);


// the foreground chair is gone: the review corner holds that part of the frame now
const fgChair = new THREE.Group();
fgChair.visible = false;
const chairDark = new THREE.MeshStandardMaterial({ color: 0x1d2129, roughness: 0.72, metalness: 0.35 });
fgChair.add(box(0.52, 0.07, 0.5, chairDark, 0, 0.46, 0));
fgChair.add(box(0.52, 0.58, 0.07, chairDark, 0, 0.75, -0.22));
for (const [dx, dz] of [[-0.22, -0.2], [0.22, -0.2], [-0.22, 0.2], [0.22, 0.2]]) {
  fgChair.add(box(0.05, 0.46, 0.05, M.metal, dx, 0.23, dz));
}
fgChair.position.set(0.55, 0, 3.75);
fgChair.rotation.y = -0.85;
fgChair.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
scene.add(fgChair);

// the back wall gets its own wash: without it the PETO sign floats in a black void

// a ceiling plane: the top of the frame is a surface, not nothing
// The decision light is painted INTO this surface, not hung in front of it: a lit strip recessed in
// the ceiling, running to the lamp over the decision desk, brightest at the desk end, with the
// ceiling around it catching the spill. Two faces, swapped with the state.
function ceilingFace(pending) {
  const W = 1400, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#141920';
  g.fillRect(0, 0, W, H);
  if (pending) {
    const px = (x) => ((x + 30) / 60) * W;
    const py = (z) => ((22 - z) / 44) * H;
    const x0 = px(-1.35), zA = py(5.4), zB = py(-9.2);
    const wash = g.createLinearGradient(x0 - 96, 0, x0 + 96, 0);
    wash.addColorStop(0, 'rgba(248,134,3,0)');
    wash.addColorStop(0.5, 'rgba(252,198,3,0.05)');
    wash.addColorStop(1, 'rgba(248,134,3,0)');
    g.fillStyle = wash; g.fillRect(x0 - 96, zB, 192, zA - zB);
    const wash2 = g.createLinearGradient(x0 - 34, 0, x0 + 34, 0);
    wash2.addColorStop(0, 'rgba(248,134,3,0)');
    wash2.addColorStop(0.5, 'rgba(252,198,3,0.13)');
    wash2.addColorStop(1, 'rgba(248,134,3,0)');
    g.fillStyle = wash2; g.fillRect(x0 - 34, zB, 68, zA - zB);
    const core = g.createLinearGradient(0, zA, 0, zB);
    core.addColorStop(0, 'rgba(255,247,222,0.98)');
    core.addColorStop(0.3, 'rgba(252,205,60,0.86)');
    core.addColorStop(0.75, 'rgba(248,134,3,0.34)');
    core.addColorStop(1, 'rgba(248,134,3,0.08)');
    g.fillStyle = core; g.fillRect(x0 - 3, zB, 6, zA - zB);
    const pool = g.createRadialGradient(x0, zA, 2, x0, zA, 44);
    pool.addColorStop(0, 'rgba(255,247,224,0.42)');
    pool.addColorStop(1, 'rgba(252,198,3,0)');
    g.fillStyle = pool;
    g.beginPath(); g.arc(x0, zA, 44, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const CEILING_FACES = { pending: ceilingFace(true), quiet: ceilingFace(false) };
const ceiling = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 44),
  new THREE.MeshBasicMaterial({ color: 0xffffff, map: CEILING_FACES.quiet })
);
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = 5.02;
ceiling.receiveShadow = false;
ceiling.userData.keep = true;   // the view culling toggles it, so the static merge leaves it alone
scene.add(ceiling);

// back + side walls
const backWall = box(34, 6.7, 0.4, M.wall, 0, 3.35, -10.2);
scene.add(backWall);
scene.add(box(0.4, 6.7, 26, M.wall, -12.4, 3.35, -2));
scene.add(box(0.4, 6.7, 26, M.wall, 12.4, 3.35, -2));

// The upper third of the frame used to be a black void: a dark, unlit ceiling. Structure carries
// it now - beams, two light lines, side columns and a wash line on the back wall - so the top of
// the frame is a lit room, not a horizon. All of it merges to one mesh per material.
const archRoot = new THREE.Group();
const archDark = new THREE.MeshLambertMaterial({ color: 0x1c222a });
const archLine = new THREE.MeshBasicMaterial({ color: 0xc9dcf2 });
for (let z = -15; z <= 9; z += 3.2) archRoot.add(box(25.6, 0.2, 0.22, archDark, 0, 4.92, z));
archRoot.add(box(0.16, 0.04, 22, archLine, -4.9, 4.9, -3.4));
archRoot.add(box(0.16, 0.04, 22, archLine, 4.9, 4.9, -3.4));
archRoot.add(box(25.4, 0.34, 0.12, archDark, 0, 4.86, 9.4));
archRoot.add(box(25.4, 0.34, 0.12, archDark, 0, 4.86, -15.2));
for (const x of [-11.9, 11.9]) for (const z of [-14, -8, -2, 4]) archRoot.add(box(0.55, 5.1, 0.55, archDark, x, 2.55, z));
archRoot.add(box(26, 0.07, 0.04, archLine, 0, 3.55, -9.97));

// ---------------------------------------------------------------- the ceiling light carries state
// One line of light in the ceiling runs the length of the room and ends at a lamp over the review
// corner. While a request waits on a decision the line and the lamp burn amber and the floor under
// the corner takes an amber pool; with nothing waiting they are dark fittings. It is the same
// pending_approval the counters and the chips read: lighting that says where the decision is.
const DECISION = { on: null, line: null, globe: null, screen: null, screenMat: null };
// the line is the ceiling texture now: nothing hangs in front of the ceiling
// Two faces for the decision screen: the request that is waiting, and the quiet screen.
function decisionScreenFace(pending) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 144;
  const g = c.getContext('2d');
  g.direction = 'rtl';
  g.textAlign = 'center';
  g.font = '600 19px ' + AR_FONT;
  if (pending) {
    g.fillStyle = '#120d06'; g.fillRect(0, 0, 256, 144);
    g.fillStyle = '#fcc603'; g.fillRect(0, 0, 256, 30);
    g.fillStyle = '#120d06'; g.fillText('قرار مطلوب', 128, 22);
    g.fillStyle = 'rgba(240,246,255,0.78)'; g.fillRect(24, 46, 208, 9);
    g.fillStyle = 'rgba(240,246,255,0.55)'; g.fillRect(48, 64, 184, 8);
    g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(24, 86, 208, 14);
    g.fillStyle = '#f88603'; g.fillRect(24, 86, 132, 14);
    g.fillStyle = '#fcc603'; g.font = '600 17px ' + AR_FONT;
    g.fillText('بانتظار قرارك', 128, 128);
  } else {
    g.fillStyle = '#0b0f14'; g.fillRect(0, 0, 256, 144);
    g.fillStyle = 'rgba(140,160,185,0.20)'; g.fillRect(24, 52, 208, 7);
    g.fillStyle = 'rgba(140,160,185,0.14)'; g.fillRect(48, 68, 184, 6);
    g.fillStyle = 'rgba(140,160,185,0.35)'; g.font = '500 16px ' + AR_FONT;
    g.fillText('مفيش طلب معلق', 128, 112);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
DECISION.faces = { pending: decisionScreenFace(true), quiet: decisionScreenFace(false) };
DECISION.screenMat = new THREE.MeshBasicMaterial({ map: DECISION.faces.quiet });
const decisionGlobeMat = new THREE.MeshStandardMaterial({ color: 0x2a2e37, roughness: 0.4, metalness: 0.1, emissive: 0x000000, emissiveIntensity: 1 });
const decisionRod = box(0.018, 0.82, 0.018, new THREE.MeshStandardMaterial({ color: 0x6b7078, roughness: 0.5, metalness: 0.7 }), -1.35, 4.62, 4.35);
decisionRod.userData.keep = true;
archRoot.add(decisionRod);
DECISION.globe = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), decisionGlobeMat);
DECISION.globe.position.set(-1.35, 4.14, 4.35);
DECISION.globe.userData.keep = true;
archRoot.add(DECISION.globe);

function setDecisionLight(on) {
  if (DECISION.on === on) return;
  DECISION.on = on;
  if (DECISION.screen) {
    DECISION.screenMat.map = on ? DECISION.faces.pending : DECISION.faces.quiet;
    DECISION.screenMat.needsUpdate = true;
  }
  ceiling.material.map = on ? CEILING_FACES.pending : CEILING_FACES.quiet;
  ceiling.material.needsUpdate = true;
  decisionGlobeMat.color.setHex(on ? 0xffd68a : 0x2a2e37);
  decisionGlobeMat.emissive.setHex(on ? 0xfcc603 : 0x000000);
  decisionGlobeMat.emissiveIntensity = on ? 2.6 : 1;
  bakeFloorLighting(on);
}
mergeDeskMeshes(archRoot);
archRoot.children.forEach((c) => { c.userData.keep = true; });
scene.add(archRoot);

// the back wall is a wall: one solid panel with two shallow reveals, not a comb of slats
const wallPanel = box(30, 6.2, 0.12, new THREE.MeshLambertMaterial({ color: 0x1c222b }), 0, 3.15, -9.93);
scene.add(wallPanel);
for (const y of [1.55, 3.35]) scene.add(box(30, 0.05, 0.14, new THREE.MeshLambertMaterial({ color: 0x0e1218 }), 0, y, -9.88));

// right wall dressing: a wall screen, a shelf and a door, so the room reads as a room
const wallScreen = box(0.08, 1.75, 3.1, new THREE.MeshStandardMaterial({ color: 0x0e141c, roughness: 0.5, emissive: 0x1b3550, emissiveIntensity: 0.55 }), 9.55, 2.05, -2.6);
scene.add(wallScreen);
scene.add(box(0.1, 1.95, 3.4, M.metal, 9.61, 2.05, -2.6));
// a glass meeting-room wall closes the right side of the frame instead of leaving black
const glass = new THREE.Mesh(
  new THREE.PlaneGeometry(6.4, 3.1),
  new THREE.MeshStandardMaterial({ color: 0x8fb4d8, transparent: true, opacity: 0.10, roughness: 0.08, metalness: 0, side: THREE.DoubleSide })
);
glass.position.set(8.6, 1.55, 1.4);
glass.rotation.y = Math.PI / 2;
scene.add(glass);
scene.add(box(0.08, 3.15, 0.08, M.metal, 8.6, 1.58, 4.55));
scene.add(box(0.08, 3.15, 0.08, M.metal, 8.6, 1.58, -1.75));
scene.add(box(0.1, 0.1, 6.4, M.metal, 8.6, 3.1, 1.4));
const shelfMat = new THREE.MeshStandardMaterial({ color: 0x2a2e37, roughness: 0.6, metalness: 0.3 });
for (const [y, z] of [[1.35, 1.6], [1.95, 1.6]]) scene.add(box(0.45, 0.06, 2.6, shelfMat, 12.0, y, z));
for (const [y, z, w] of [[1.45, 0.9, 0.5], [1.45, 1.7, 0.36], [2.05, 1.2, 0.42], [2.05, 2.0, 0.3]]) {
  scene.add(box(0.34, 0.24, w, new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.7 }), 12.0, y, z));
}
// the entrance: a real opening in the back wall - frame, reveal and threshold - not a lane
const doorMat = new THREE.MeshStandardMaterial({ color: 0x11161d, roughness: 0.85, metalness: 0.1 });
scene.add(box(1.15, 2.3, 0.1, doorMat, 5.2, 1.15, -10.02));
scene.add(box(1.42, 0.12, 0.2, M.metal, 5.2, 2.36, -9.96));
scene.add(box(0.12, 2.36, 0.2, M.metal, 4.52, 1.18, -9.96));
scene.add(box(0.12, 2.36, 0.2, M.metal, 5.88, 1.18, -9.96));
scene.add(box(1.5, 0.03, 0.42, new THREE.MeshStandardMaterial({ color: 0x3a424e, roughness: 0.9 }), 5.2, 0.016, -9.72));
scene.add(box(0.05, 0.05, 0.16, M.metal, 5.7, 1.05, -9.9));

// PETO sign
function signTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 384;
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.direction = 'ltr';
  g.textAlign = 'center';
  g.fillStyle = '#F88603';
  g.font = '700 190px ' + AR_FONT;
  g.fillText('PETO', 512, 210);
  g.fillStyle = 'rgba(247,249,252,0.72)';
  g.font = '600 44px ' + AR_FONT;
  g.direction = 'rtl';
  g.fillText('المكتب الحي', 512, 292);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const sign = new THREE.Mesh(
  new THREE.PlaneGeometry(4.6, 1.72),
  new THREE.MeshBasicMaterial({ map: signTexture(), transparent: true })
);
sign.position.set(0.2, 3.05, -9.72);
scene.add(sign);


// ---------------------------------------------------------------- meeting room
function buildMeetingRoom(x, z) {
  const g = new THREE.Group();
  const W = 4.4, D = 3.4, H = 2.7;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), M.glass);
  glass.position.y = H / 2;
  g.add(glass);

  const frameMat = M.metal;
  const edge = (w, h, d, px, py, pz) => {
    const m = box(w, h, d, frameMat, px, py, pz);
    g.add(m);
  };
  edge(W + 0.06, 0.06, 0.06, 0, H, D / 2); edge(W + 0.06, 0.06, 0.06, 0, H, -D / 2);
  edge(0.06, 0.06, D, W / 2, H, 0); edge(0.06, 0.06, D, -W / 2, H, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edge(0.06, H, 0.06, sx * W / 2, H / 2, sz * D / 2);

  // table + chairs
  const table = box(2.6, 0.07, 1.1, M.deskTop, 0, 0.74, 0);
  g.add(table);
  g.add(box(0.1, 0.72, 0.1, M.metal, -1.1, 0.37, 0), box(0.1, 0.72, 0.1, M.metal, 1.1, 0.37, 0));
  for (let i = 0; i < 4; i++) {
    const cx = -0.9 + (i % 2) * 1.8;
    const cz = i < 2 ? 0.95 : -0.95;
    g.add(box(0.5, 0.06, 0.5, M.dark, cx, 0.45, cz));
    g.add(box(0.5, 0.55, 0.07, M.dark, cx, 0.72, cz + (i < 2 ? 0.22 : -0.22)));
  }
  g.add(box(1.1, 0.05, 0.16, new THREE.MeshBasicMaterial({ color: 0xffe0b0 }), 0, 2.42, 0));

  g.position.set(x, 0, z);
  return g;
}
// empty glass boxes mid-room read as unfinished: the meeting room at the back is the one we keep


// plants
function plant(x, z, s = 1) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.36, 16), M.pot);
  pot.position.y = 0.18;
  pot.castShadow = true;
  g.add(pot);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.7, 8), M.leaf);
  stem.position.y = 0.7;
  g.add(stem);
  for (let i = 0; i < 5; i++) {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26 - i * 0.02, 0), M.leaf);
    leaf.position.set(Math.cos(i * 2.1) * 0.16, 0.95 + i * 0.12, Math.sin(i * 2.1) * 0.16);
    leaf.scale.set(1, 0.7, 1);
    leaf.castShadow = true;
    g.add(leaf);
  }
  g.position.set(x, 0, z);
  g.scale.setScalar(s);
  return g;
}
scene.add(plant(-10.6, -3.2, 1.1), plant(10.7, -3.0, 1.05), plant(-9.9, 3.6, 0.95), plant(9.9, 3.9, 0.9));

// dust motes
const dustGeo = new THREE.BufferGeometry();
const dustCount = 260;
const dustPos = new Float32Array(dustCount * 3);
for (let i = 0; i < dustCount; i++) {
  dustPos[i * 3] = (Math.random() - 0.5) * 20;
  dustPos[i * 3 + 1] = Math.random() * 3.6 + 0.2;
  dustPos[i * 3 + 2] = (Math.random() - 0.5) * 14;
}
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
  color: 0xffd7ae, size: 0.018, transparent: true, opacity: 0.5,
  blending: THREE.AdditiveBlending, depthWrite: false
}));
// dust motes removed: an office ceiling has no stars
void dust;

// ---------------------------------------------------------------- desk + person
const deskGeoCache = {};
const MON_BACK = new THREE.MeshStandardMaterial({ color: 0x0d1016, roughness: 0.85, metalness: 0.12 });

function screenTexture(emp) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { canvas: c, ctx: g, emp: null };
  return tex;
}

function drawScreen(tex, emp) {
  const { canvas: c, ctx: g } = tex.userData;
  const w = c.width, h = c.height;
  if (PUBLIC_MODE) {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#111722');
    bg.addColorStop(1, '#0b0f16');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#F88603';
    g.font = '700 78px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('PETO', w / 2, h / 2 + 6);
    g.fillStyle = 'rgba(247,249,252,0.28)';
    g.font = '400 22px system-ui, sans-serif';
    g.fillText('live office', w / 2, h / 2 + 46);
    tex.needsUpdate = true;
    return;
  }
  const col = STATE_CSS[emp.state] || '#7A8494';
  g.clearRect(0, 0, w, h);
  // window chrome
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, '#111722');
  grd.addColorStop(1, '#0b0f16');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(247,249,252,0.06)';
  g.fillRect(0, 0, w, 34);
  ['#F88603', '#FCC603', '#3FBF8F'].forEach((cc, i) => {
    g.beginPath();
    g.arc(24 + i * 18, 17, 5, 0, Math.PI * 2);
    g.fillStyle = cc;
    g.fill();
  });
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = 'rgba(247,249,252,0.55)';
  g.font = '500 18px ' + AR_FONT;
  g.fillText(emp.role || '', w - 18, 24);

  g.fillStyle = '#F7F9FC';
  g.font = '700 30px ' + AR_FONT;
  const task = emp.current_task || 'مفيش شغل مفتوح';
  const words = task.split(' ');
  let line = '', y = 78;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (g.measureText(test).width > w - 44) {
      g.fillText(line, w - 22, y);
      y += 38;
      line = word;
      if (y > 150) break;
    } else line = test;
  }
  if (line && y <= 160) g.fillText(line, w - 22, y);

  // state chip
  g.direction = 'rtl';
  g.textAlign = 'center';
  const label = STATE_AR[emp.state] || emp.state;
  g.font = '600 19px ' + AR_FONT;
  const cw = g.measureText(label).width + 34;
  g.fillStyle = col + '22';
  g.beginPath();
  g.roundRect(w - 24 - cw, 196, cw, 34, 17);
  g.fill();
  g.fillStyle = col;
  g.fillText(label, w - 24 - cw / 2, 219);

  // progress
  if (typeof emp.progress === 'number') {
    const pw = w - 48;
    g.fillStyle = 'rgba(247,249,252,0.10)';
    g.beginPath();
    g.roundRect(24, 258, pw, 8, 4);
    g.fill();
    g.fillStyle = col;
    g.beginPath();
    g.roundRect(24 + pw * (1 - emp.progress), 258, pw * emp.progress, 8, 4);
    g.fill();
  }
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = 'rgba(247,249,252,0.45)';
  g.font = '500 16px ' + AR_FONT;
  g.fillText(emp.name || '', w - 24, 300);

  tex.needsUpdate = true;
}

function nameplateTexture(emp) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#0e0f14';
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = 'rgba(248,134,3,0.55)';
  g.lineWidth = 4;
  g.strokeRect(3, 3, 506, 122);
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = '#F7F9FC';
  g.font = '700 44px ' + AR_FONT;
  g.fillText(emp.name || '', 486, 58);
  g.fillStyle = 'rgba(154,163,178,0.95)';
  g.font = '500 28px ' + AR_FONT;
  g.fillText(emp.role || '', 486, 102);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const LOOKS = [
  // 0 — long dark hair, slim, medium
  { hair: 'long',     beard: 'none',    glasses: 'none',  headset: false, height: 1.00, build: 0.92, sleeve: 'short', lean: 0.00, hairColor: 0x241a15 },
  // 1 — crop + full beard + rectangular glasses, tall and broad
  { hair: 'crop',     beard: 'full',    glasses: 'rect',  headset: false, height: 1.09, build: 1.14, sleeve: 'long',  lean: 0.05, hairColor: 0x1b1512 },
  // 2 — single bun + headset, small frame
  { hair: 'bun',      beard: 'none',    glasses: 'none',  headset: true,  height: 0.92, build: 0.87, sleeve: 'short', lean: -0.03, hairColor: 0x3a2a1e },
  // 3 — afro + stubble, medium build
  { hair: 'afro',     beard: 'stubble', glasses: 'none',  headset: false, height: 1.03, build: 1.06, sleeve: 'long',  lean: 0.02, hairColor: 0x14100e },
  // 4 — ponytail + round glasses, slim
  { hair: 'ponytail', beard: 'none',    glasses: 'round', headset: false, height: 0.96, build: 0.90, sleeve: 'short', lean: 0.00, hairColor: 0x4a3222 },
  // 5 — cap + goatee, stocky
  { hair: 'cap',      beard: 'goatee',  glasses: 'none',  headset: true,  height: 0.95, build: 1.20, sleeve: 'long',  lean: -0.05, hairColor: 0x6b6560 }
];

const SKIN_TONES = [0xd39c72, 0xc98b63, 0xdcaa84, 0xbe8055, 0xd6a17b, 0xcc9770];
const HAIR_COLORS = [0x1b1512, 0x241a15, 0x120f0e, 0x2a1f18, 0x1d1613, 0x161210];

function makePerson(emp, index) {
  const group = new THREE.Group();
  const look = LOOKS[index % LOOKS.length];
  const skinColor = SKIN_TONES[index % SKIN_TONES.length];
  const skin = new THREE.MeshPhysicalMaterial({
    color: skinColor, roughness: 0.58, metalness: 0,
    clearcoat: 0.08, clearcoatRoughness: 0.7, sheen: 0.25, sheenRoughness: 0.8, sheenColor: new THREE.Color(0xffd2b0)
  });
  const hair = new THREE.MeshStandardMaterial({ color: look.hairColor || HAIR_COLORS[index % HAIR_COLORS.length], roughness: 0.88, metalness: 0.02 });
  const accent = new THREE.Color(emp.accent || '#4a5160');
  const shirtColor = accent.clone().lerp(new THREE.Color(0x2a2d36), 0.55);
  const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.78, metalness: 0.02 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x22242c, roughness: 0.8 });

  const v = {
    height: look.height,
    build: look.build,
    longSleeve: look.sleeve === 'long'
  };

  const hips = box(0.39, 0.17, 0.29, pants, 0, 0.47, 0);
  group.add(hips);

  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.5, 0);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.186, 0.22, 6, 16), shirt);
  torso.scale.set(1.02 * v.build, 1, 0.72 + (v.build - 1) * 0.4);
  torso.position.y = 0.29;
  torso.castShadow = true;
  torsoPivot.add(torso);
  // shoulders
  const shL = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 12), shirt);
  shL.position.set(-0.185, 0.4, 0);
  shL.scale.set(1, 0.9, 0.9);
  const shR = shL.clone();
  shR.position.x = 0.19;
  torsoPivot.add(shL, shR);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.014, 8, 18), shirt);
  collar.position.set(0, 0.44, 0.005);
  collar.rotation.x = Math.PI / 2;
  torsoPivot.add(collar);
  group.add(torsoPivot);

  // neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.058, 0.16, 14), skin);
  neck.position.set(0, 1.01, 0.008);
  group.add(neck);

  // head
  const head = new THREE.Group();
  head.position.set(0, 1.135, 0.014);
  head.scale.setScalar(0.88);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.112, 32, 24), skin);
  skull.scale.set(1, 1.14, 1.02);
  skull.castShadow = true;
  head.add(skull);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.078, 24, 18), skin);
  jaw.position.set(0, -0.062, 0.03);
  jaw.scale.set(1.05, 0.9, 0.95);
  head.add(jaw);

  // hair: the silhouette is what carries at phone size, so each look gets its own shape
  const hairY = 0.018;
  if (look.hair === 'crop') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.113, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.42), hair);
    cap.position.set(0, 0.02, -0.004);
    cap.scale.set(1.02, 1.08, 1.03);
    head.add(cap);
  } else if (look.hair === 'cap') {
    // a cap is the loudest silhouette at phone size
    const capMat = new THREE.MeshStandardMaterial({ color: 0x2b3340, roughness: 0.75 });
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.118, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), capMat);
    crown.position.set(0, 0.022, -0.006);
    crown.scale.set(1.04, 1.0, 1.06);
    head.add(crown);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.115, 0.016, 22, 1, false, -Math.PI * 0.42, Math.PI * 0.84), capMat);
    visor.position.set(0, 0.028, 0.062);
    visor.scale.set(1, 1, 1.18);
    head.add(visor);
  } else if (look.hair === 'bun') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.113, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.46), hair);
    cap.position.set(0, 0.018, -0.006);
    cap.scale.set(1.03, 1.12, 1.04);
    head.add(cap);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.068, 18, 14), hair);
    bun.position.set(0, 0.128, -0.066);
    bun.scale.set(1, 0.9, 1);
    head.add(bun);
  } else if (look.hair === 'afro') {
    // big round silhouette, but pushed back so the face stays open
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.152, 26, 18, 0, Math.PI * 2, 0, Math.PI * 0.46), hair);
    cap.position.set(0, 0.05, -0.03);
    cap.scale.set(1.05, 1.0, 1.0);
    head.add(cap);
    for (let i = 0; i < 9; i += 1) {
      const a2 = (i / 9) * Math.PI * 2;
      const pz = -0.03 + Math.sin(a2) * 0.1;
      if (pz > 0.05) continue;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.056, 12, 10), hair);
      puff.position.set(Math.cos(a2) * 0.128, 0.082 + Math.sin(a2 * 2) * 0.012, pz);
      head.add(puff);
    }
  } else if (look.hair === 'long') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.114, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.48), hair);
    cap.position.set(0, hairY, -0.006);
    cap.scale.set(1.04, 1.14, 1.05);
    head.add(cap);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.24, 6, 12), hair);
      side.position.set(sx * 0.093, -0.095, -0.03);
      side.rotation.z = sx * 0.08;
      head.add(side);
    }
    const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.1, 8, 14), hair);
    back.position.set(0, -0.07, -0.055);
    back.scale.set(1.0, 1, 0.7);
    head.add(back);
  } else {
    // ponytail: slicked back with the tail hanging behind the shoulder
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.112, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.44), hair);
    cap.position.set(0, 0.02, -0.008);
    cap.scale.set(1.01, 1.1, 1.04);
    head.add(cap);
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.2, 6, 12), hair);
    tail.position.set(0, -0.075, -0.098);
    tail.rotation.x = 0.28;
    head.add(tail);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), hair);
    knot.position.set(0, 0.035, -0.1);
    head.add(knot);
  }

  // ears
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.021, 12, 10), skin);
    ear.position.set(sx * 0.104, -0.012, 0.004);
    ear.scale.set(0.6, 1, 0.8);
    head.add(ear);
  }

  // eyes (sit proud of the skull so the face reads at phone size)
  const socketMat = new THREE.MeshStandardMaterial({ color: 0x9d6f52, roughness: 0.62 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xe4ded2, roughness: 0.3 });
  const irisMat = new THREE.MeshStandardMaterial({ color: 0x140f0b, roughness: 0.2 });
  const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const sx of [-1, 1]) {
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.0235, 16, 12), socketMat);
    socket.position.set(sx * 0.037, 0.014, 0.088);
    socket.scale.set(1.15, 0.92, 0.72);
    head.add(socket);
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.0205, 18, 14), eyeMat);
    sclera.position.set(sx * 0.038, 0.013, 0.0975);
    sclera.scale.set(1, 0.92, 0.62);
    head.add(sclera);
    const iris = new THREE.Mesh(new THREE.CircleGeometry(0.0128, 20), irisMat);
    iris.position.set(sx * 0.038, 0.0125, 0.1092);
    head.add(iris);
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.0062, 16), new THREE.MeshBasicMaterial({ color: 0x080605 }));
    pupil.position.set(sx * 0.038, 0.0125, 0.1098);
    head.add(pupil);
    const glint = new THREE.Mesh(new THREE.CircleGeometry(0.0026, 10), glintMat);
    glint.position.set(sx * 0.034, 0.0175, 0.1104);
    head.add(glint);
    // upper lash line so the eye reads even at small size
    const lash = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.006, 0.008), new THREE.MeshBasicMaterial({ color: 0x241a16 }));
    lash.position.set(sx * 0.038, 0.0285, 0.1035);
    lash.rotation.z = sx * 0.0;
    head.add(lash);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.014), hair);
    brow.position.set(sx * 0.039, 0.0465, 0.0995);
    brow.rotation.z = sx * 0.02;
    head.add(brow);
  }

  // nose + mouth
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.0145, 0.042, 12), skin);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.006, 0.105);
  head.add(nose);
  const lipMat = new THREE.MeshStandardMaterial({ color: 0x7d4335, roughness: 0.5 });
  const lips = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.011, 0.014), lipMat);
  lips.position.set(0, -0.046, 0.1005);
  head.add(lips);
  const mouthLine = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.003, 0.006), new THREE.MeshBasicMaterial({ color: 0x5c2f26 }));
  mouthLine.position.set(0, -0.046, 0.1072);
  head.add(mouthLine);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.052, 18, 14), skin);
  chin.position.set(0, -0.072, 0.045);
  chin.scale.set(1.0, 0.72, 0.9);
  head.add(chin);

  if (look.glasses === 'round' || look.glasses === 'rect') {
    const frameMat = new THREE.MeshStandardMaterial({ color: look.glasses === 'rect' ? 0x14161a : 0x8a6a3a, roughness: 0.4, metalness: 0.55 });
    for (const sx of [-1, 1]) {
      const lens = look.glasses === 'round'
        ? new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0042, 8, 20), frameMat)
        : new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0042, 8, 4), frameMat);
      lens.position.set(sx * 0.038, 0.014, 0.106);
      if (look.glasses === 'rect') lens.rotation.z = Math.PI / 4;
      lens.scale.set(1, look.glasses === 'rect' ? 0.8 : 1, 1);
      head.add(lens);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.004, 0.004), frameMat);
      bridge.position.set(sx * 0.019, 0.016, 0.107);
      head.add(bridge);
    }
  }
  if (look.beard !== 'none') {
    const beard = new THREE.Mesh(new THREE.SphereGeometry(0.09, 20, 14, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * (look.beard === 'stubble' ? 0.16 : 0.3)), hair);
    beard.position.set(0, -0.05, 0.018);
    beard.scale.set(1, look.beard === 'goatee' ? 0.7 : 1.05, look.beard === 'goatee' ? 0.62 : 1);
    head.add(beard);
    if (look.beard === 'full') {
      const mous = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.012, 0.012), hair);
      mous.position.set(0, -0.033, 0.104);
      head.add(mous);
    }
  }
  if (look.headset) {
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x1d1f25, roughness: 0.5, metalness: 0.2 });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.011, 8, 20, Math.PI), cupMat);
    band.position.set(0, 0.05, -0.012);
    band.rotation.z = 0;
    head.add(band);
    for (const sx of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.026, 14), cupMat);
      cup.position.set(sx * 0.104, 0.005, 0.004);
      cup.rotation.z = Math.PI / 2;
      head.add(cup);
      const led = new THREE.Mesh(new THREE.CircleGeometry(0.008, 12), new THREE.MeshBasicMaterial({ color: 0xf88603 }));
      led.position.set(sx * 0.118, 0.005, 0.004);
      led.rotation.y = sx * Math.PI / 2;
      head.add(led);
    }
  }
  group.add(head);

  // arms: shoulder -> elbow -> hand
  function arm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.215 * v.build, 1.0, 0.01);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.22, 6, 12), shirt);
    if (v.longSleeve) upper.material = shirt;
    upper.position.y = -0.13;
    upper.castShadow = true;
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -0.26;
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.19, 6, 12), skin);
    fore.position.y = -0.11;
    fore.castShadow = true;
    elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.055, 6, 12), skin);
    hand.rotation.z = Math.PI / 2;
    hand.scale.set(1, 1, 0.72);
    hand.position.set(0, -0.235, 0.01);
    elbow.add(hand);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.026, 4, 8), skin);
    thumb.position.set(side * 0.02, -0.225, 0.038);
    thumb.rotation.set(0.5, 0, side * 0.4);
    elbow.add(thumb);
    shoulder.add(elbow);
    group.add(shoulder);
    return { shoulder, elbow, hand };
  }
  const armL = arm(-1);
  const armR = arm(1);

  // legs (seated)
  for (const sx of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 12), pants);
    thigh.rotation.x = Math.PI / 2;
    thigh.position.set(sx * 0.095, 0.47, 0.14);
    group.add(thigh);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.3, 6, 12), pants);
    shin.position.set(sx * 0.095, 0.3, 0.29);
    group.add(shin);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.22), M.dark);
    foot.position.set(sx * 0.095, 0.04, 0.34);
    group.add(foot);
  }

  // seated pose, with a per-look lean so they are not one repeated posture
  armL.shoulder.rotation.set(-0.34 + look.lean, 0, -0.12);
  armL.elbow.rotation.set(-1.5 + look.lean * 0.6, 0, 0);
  armR.shoulder.rotation.set(-0.34 + look.lean, 0, 0.12);
  armR.elbow.rotation.set(-1.5 + look.lean * 0.6, 0, 0);
  torsoPivot.rotation.x = look.lean * 1.4;
  group.scale.setScalar(v.height);
  return { group, head, torsoPivot, armL, armR, v, mats: { skin, shirt, hair, accent } };
}

// One desk used to be twenty meshes. Merging by material turns it into a handful of draw calls
// without changing a single vertex position, which is the only way a room of desks fits a phone.
function mergeDeskMeshes(container) {
  // merge only the direct mesh children of one container: groups the scene moves at runtime
  // (the desk top, the monitor arm) keep their own transform, so their children merge inside them.
  const byMat = new Map();
  const drop = [];
  for (const o of container.children) {
    if (!o.isMesh || o.userData.keep) continue;
    o.updateMatrix();                     // position/rotation are set on the mesh, the matrix is stale
    const geo = o.geometry.clone();
    geo.applyMatrix4(o.matrix);
    const key = o.material.uuid;
    if (!byMat.has(key)) byMat.set(key, { mat: o.material, geos: [] });
    byMat.get(key).geos.push(geo);
    drop.push(o);
  }
  for (const o of drop) container.remove(o);
  for (const { mat, geos } of byMat.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    container.add(mesh);
  }
}

function buildChair(parent, x, z, ry, s = 1) {
  const chairMat = new THREE.MeshStandardMaterial({ color: 0x151a21, roughness: 0.9, metalness: 0.05 });
  const g = new THREE.Group();
  g.add(box(0.52, 0.12, 0.5, chairMat, 0, 0.46, 0));            // solid seat
  g.add(box(0.5, 0.5, 0.1, chairMat, 0, 0.72, -0.26));          // back
  g.add(box(0.09, 0.42, 0.09, M.metal, 0, 0.22, 0.16));         // gas post
  for (const [dx, dz] of [[-0.22, 0.14], [0.22, 0.14], [-0.22, -0.14], [0.22, -0.14]]) {
    g.add(box(0.05, 0.4, 0.05, M.metal, dx, 0.2, dz));
  }
  g.add(box(0.56, 0.04, 0.5, M.metal, 0, 0.02, 0));             // star base
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  g.scale.setScalar(s);
  parent.add(g);
  return g;
}

function makeDesk(emp, index, pos, rotY) {
  const g = new THREE.Group();
  // everything above the frame lives in topG so the desk can be raised to the
  // seated figure's elbow height without rebuilding the scene
  const topG = new THREE.Group();
  g.add(topG);
  const DH = 0.77;                       // default desk surface
  // a real desk, not a slab: a thinner top with an overhang, a chamfered edge under it, a cable
  // screen and a tray. Every piece is a box and they merge by material, so the draw count does
  // not move; the legs keep their exact height because raiseDesk stretches them.
  topG.add(box(1.62, 0.045, 0.86, M.deskTop, 0, 0.7475, 0));
  topG.add(box(1.64, 0.016, 0.88, M.metal, 0, 0.722, 0));            // chamfered edge under the top
  topG.add(box(1.44, 0.30, 0.024, M.dark, 0, 0.54, -0.36));          // cable screen at the back
  topG.add(box(1.24, 0.05, 0.14, M.metal, 0, 0.665, -0.26));         // cable tray
  const grommet = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.012, 10), M.metal);
  grommet.position.set(0.44, 0.772, -0.24);
  topG.add(grommet);
  // four legs + apron so the desk reads as furniture, not a floating slab
  for (const sx of [-0.72, 0.72]) for (const sz of [-0.32, 0.32]) {
    const leg = box(0.075, 0.72, 0.075, M.metal, sx, 0.36, sz);
    leg.userData.keep = true;             // raiseDesk stretches the legs, so they stay separate
    g.add(leg);
  }
  const shadowTex = (() => {
    if (!makeDesk._shadow) {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const ctx = c.getContext('2d');
      const rad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
      rad.addColorStop(0, 'rgba(0,0,0,0.55)');
      rad.addColorStop(0.6, 'rgba(0,0,0,0.22)');
      rad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, 256, 256);
      makeDesk._shadow = new THREE.CanvasTexture(c);
    }
    return makeDesk._shadow;
  })();

  // a tighter, darker pool right under the chair so nothing looks glued to the floor
  const contactTex = (() => {
    if (makeDesk._contact) return makeDesk._contact;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const grd = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grd.addColorStop(0, 'rgba(0,0,0,0.85)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.42)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 128, 128);
    makeDesk._contact = new THREE.CanvasTexture(c);
    return makeDesk._contact;
  })();

  const mon = new THREE.Group();
  mon.position.set(-0.58, 0, -0.04);
  // the screen turns to the person sitting at the desk, not to the camera: you look at your own
  // monitor. Turned round and set a little lower, so the person reads over the top of it.
  mon.rotation.y = Math.PI - 0.62;
  const standBase = box(0.26, 0.02, 0.18, M.metal, 0, 0.77, 0);
  const stand = box(0.05, 0.15, 0.05, M.metal, 0, 0.845, 0);
  // the back of a monitor is a dark shell, not a lit grey slab: the row reads as worked-in, and the
  // light in the row comes from the lamps and the desks instead
  const frame = box(0.86, 0.46, 0.03, MON_BACK, 0, 1.05, 0);
  mon.add(standBase, stand, frame);

  const tex = screenTexture(emp);
  drawScreen(tex, emp);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.42), new THREE.MeshBasicMaterial({ map: tex }));
  screen.position.set(0, 1.05, 0.018);
  screen.userData.keep = true;
  mon.add(screen);

  // a light per desk was the most expensive thing in the scene; the screen already glows through
  // its own material, so this is a plain marker the frame loop can still fade.
  const glow = { intensity: 1.5, position: new THREE.Vector3(0, 1.0, 0.35), isObject3D: false };
  topG.add(mon);

  topG.add(box(0.42, 0.02, 0.15, M.dark, 0.02, 0.78, 0.3));
  if (!makeDesk._mugMat) makeDesk._mugMat = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.5 });
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.1, 14), makeDesk._mugMat);
  mug.position.set(-0.68, 0.82, 0.24);
  mug.castShadow = true;
  topG.add(mug);
  if (!makeDesk._paperMat) makeDesk._paperMat = new THREE.MeshStandardMaterial({ color: 0xd7cfbf, roughness: 0.85 });
  topG.add(box(0.3, 0.015, 0.22, makeDesk._paperMat, 0.62, 0.77, 0.2));

  if (index === 3) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.012, 8, 20, Math.PI), M.dark);
    band.position.set(-0.68, 0.83, 0.02);
    band.rotation.x = Math.PI / 2;
    topG.add(band);
  } else if (index === 4) {
    topG.add(box(0.22, 0.012, 0.3, new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.3, metalness: 0.4 }), 0.64, 0.78, 0.16));
  } else if (index === 2) {
    for (let i = 0; i < 4; i++) {
      topG.add(box(0.09, 0.006, 0.09, new THREE.MeshStandardMaterial({ color: [0xf88603, 0xfcc603, 0x3fbf8f, 0x5aa9e6][i], roughness: 0.6 }), 0.5 + i * 0.1, 0.775, 0.24));
    }
  }

  // no nameplate on the wide view: name + state live in the hover chip and the panel

  // state reads from the desk's own light: a thin glow strip under the front edge
  const ringMat = new THREE.MeshBasicMaterial({
    color: STATE_COLOR[emp.state] || 0x7a8494, transparent: true, opacity: 0.85
  });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(1.40, 0.022), ringMat);
  ring.position.set(0, 0.706, 0.424);
  ring.userData.keep = true;
  topG.add(ring);

  const chair = new THREE.Group();
  const chairMat = new THREE.MeshStandardMaterial({ color: 0x262d37, roughness: 0.78, metalness: 0.1 });
  chair.add(box(0.52, 0.12, 0.5, chairMat, 0, 0.46, -0.34));
  chair.add(box(0.52, 0.62, 0.12, chairMat, 0, 0.79, -0.58));
  chair.add(box(0.09, 0.42, 0.09, M.metal, 0, 0.22, -0.34));
  for (const [dx, dz] of [[-0.22, -0.2], [0.22, -0.2], [-0.22, -0.48], [0.22, -0.48]]) {
    chair.add(box(0.05, 0.4, 0.05, M.metal, dx, 0.2, dz));
  }
  chair.add(box(0.56, 0.04, 0.5, M.metal, 0, 0.02, -0.34));
  g.add(chair);

  const person = makePerson(emp, index);
  person.group.position.set(0.05, 0, -0.22);
  g.add(person.group);

  g.position.copy(pos);
  g.rotation.y = rotY;
  g.userData.employeeId = emp.employee_id;

  mergeDeskMeshes(g);
  mergeDeskMeshes(topG);
  mergeDeskMeshes(mon);
  return { group: g, person, chair, topG, legs: g.children.filter((o) => o.geometry && o.geometry.parameters && Math.abs(o.geometry.parameters.height - 0.72) < 1e-6), deskH: DH, screenTex: tex, ring, ringMat, glow, emp, index };
}


// ---------------------------------------------------------------- optional GLB models
// Models are data, not code: drop a .glb in public/models/ and add a row to
// public/models/manifest.json (or set `model` on the employee record). Nothing in this
// file has to change for a new rig, clip set or file name.
const gltfLoader = new GLTFLoader();
const mixers = [];
const MANIFEST = { models: {} };
let manifestReady = false;

function loadManifest() {
  return fetch('./models/manifest.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && j.models) Object.assign(MANIFEST.models, j.models); manifestReady = true; })
    .catch(() => { manifestReady = true; });
}

// seated clips ship as their own glb files (same rig, animation only). They are
// loaded once up front so attachModel can stay synchronous.
const SEAT_CLIPS = {};
function preloadSeats() {
  const files = [...new Set(Object.values(MANIFEST.models).map((m) => m && m.seat).filter(Boolean))];
  return Promise.all(files.map((f) => new Promise((res) => {
    const url = f.startsWith('/') ? f : './models/' + f;
    gltfLoader.load(url, (g) => {
      if (g.animations && g.animations.length) SEAT_CLIPS[f] = g.animations[0];
      res();
    }, undefined, () => { console.warn('seat clip failed to load:', url); res(); });
  })));
}

// --- one employee walking the back corridor: the authored walk clip is in-place, so the
// model is carried along its own path and the clip only turns the legs.
const WALKER = { group: null, mixer: null, dir: 1, from: -3.1, to: 4.5, z: -3.9, speed: 1.05 };
function addWalker() {
  const spec = MANIFEST.models.__walker;
  if (!spec || !spec.file || !spec.clip) return;
  // off by default: from the approved camera the desk row blocks every far-corridor
  // sightline, so the walker only reads as a head over a monitor. ?walker=1 turns it on.
  if (new URLSearchParams(location.search).get('walker') !== '1') return;
  const url = (f) => (f.startsWith('/') ? f : './models/' + f);
  gltfLoader.load(url(spec.clip), (cg) => {
    const clip = (cg.animations || [])[0];
    if (!clip) { console.warn('walker: clip file has no animation'); return; }
    gltfLoader.load(url(spec.file), (gltf) => {
      const root = gltf.scene;
      const bbox = new THREE.Box3().setFromObject(root);
      root.position.y -= bbox.min.y;
      if (spec.tint) {
        const tint = new THREE.Color(spec.tint);
        root.traverse((o) => {
          if (o.isMesh && o.material && /body/i.test(o.material.name || '')) {
            o.material = o.material.clone();
            o.material.color.copy(tint);
          }
        });
      }
      root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      const g = new THREE.Group();
      g.add(root);
      if (typeof spec.from === 'number') WALKER.from = spec.from;
      if (typeof spec.to === 'number') WALKER.to = spec.to;
      if (typeof spec.z === 'number') WALKER.z = spec.z;
      if (typeof spec.speed === 'number') WALKER.speed = spec.speed;
      g.position.set(WALKER.from, 0, WALKER.z);
      g.rotation.y = Math.PI / 2;
      scene.add(g);
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(clip.clone());
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      mixers.push(mixer);
      WALKER.group = g;
      WALKER.mixer = mixer;
    }, undefined, (e) => console.warn('walker: character failed', e));
  }, undefined, (e) => console.warn('walker: clip failed', e));
}
// ---------------------------------------------------------------- the meeting, in progress
// A room with a table and nobody in it reads as an empty box. Two of the rigs sit at the table,
// one on each side, so the room reads as a meeting from the eye camera.
const MEETING_PEOPLE = [
  { file: 'analyst.glb', seat: 'sit_chair_m.glb', dx: -0.3, dz: -0.66, yaw: 0, shade: 0x3C414B },
  { file: 'editor.glb', seat: 'sit_chair_m.glb', dx: 0.4, dz: -0.66, yaw: 0, shade: 0x4A505C },
  { file: 'dev.glb', seat: 'sit_desk_f.glb', dx: 0.15, dz: 0.66, yaw: Math.PI, shade: 0x2E323A }
];
function addMeetingPeople() {
  const u = (f) => (f.startsWith('/') ? f : './models/' + f);
  for (const spec of MEETING_PEOPLE) {
    gltfLoader.load(u(spec.file), (gltf) => {
      const root = gltf.scene;
      const bbox = new THREE.Box3().setFromObject(root);
      const h = bbox.max.y - bbox.min.y;
      if (h > 3.2 || (h > 0 && h < 0.6)) root.scale.multiplyScalar(1.72 / h);
      bbox.setFromObject(root);
      root.position.y -= bbox.min.y;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m && /(^|_)body/i.test(m.name || '')) paintUniformSlot(o, m, spec.shade);
      });
      const g = new THREE.Group();
      g.add(root);
      g.position.set(MEETING.x + spec.dx, 0, MEETING.z + spec.dz);
      g.rotation.y = spec.yaw;
      scene.add(g);
      const clip = SEAT_CLIPS[spec.seat];
      if (clip) {
        const mixer = new THREE.AnimationMixer(root);
        const action = mixer.clipAction(clip.clone());
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.play();
        mixers.push(mixer);
      }
    }, undefined, () => console.warn('meeting rig failed', spec.file));
  }
}

function updateWalker(dt) {
  const g = WALKER.group;
  if (!g) return;
  g.position.x += WALKER.dir * WALKER.speed * dt;
  if (g.position.x >= WALKER.to) { g.position.x = WALKER.to; WALKER.dir = -1; g.rotation.y = -Math.PI / 2; }
  if (g.position.x <= WALKER.from) { g.position.x = WALKER.from; WALKER.dir = 1; g.rotation.y = Math.PI / 2; }
}

// employee record wins over the manifest row, so one-off tweaks stay local
// The manifest is keyed by the six seat ids it was authored for. The live view carries the real
// employee ids, so a seat with no row of its own takes the model of the seat it stands in - same
// six models, in the same order, never a stand-in in front of a customer.
const MODEL_SEATS = ['aya', 'karim', 'nour', 'omar', 'salma', 'ziad'];
function modelSpec(emp, index = 0) {
  const m = MANIFEST.models[emp.employee_id] || MANIFEST.models[emp.id] || MANIFEST.models[emp.name]
    || MANIFEST.models[MODEL_SEATS[index % MODEL_SEATS.length]] || {};
  let file = m.file || emp.model || null;
  if (!file) return null;
  if (!file.startsWith('/')) file = './models/' + file;
  const spec = Object.assign({}, m, { file });
  // public seats carry their pose/clip explicitly, because their id is anonymous
  if (emp.seat && !spec.seat) spec.seat = emp.seat;
  if (emp.pose && !spec.pose) spec.pose = emp.pose;
  if (emp.clip && !spec.clip) spec.clip = emp.clip;
  if (typeof emp.yaw === 'number' && spec.yaw === undefined) spec.yaw = emp.yaw;
  for (const k of ['scale', 'y', 'z', 'yaw', 'pose', 'clip', 'chair']) {
    const ek = 'model_' + k;
    if (emp[ek] !== undefined) spec[k] = emp[ek];
  }
  return spec;
}

// --- rig helpers: any humanoid, whatever the bone names are
function bones(root, re) {
  const out = [];
  root.traverse((o) => { if (o.isBone && re.test(o.name)) out.push(o); });
  return out;
}
function firstBone(root, re) { return bones(root, re)[0] || null; }
function worldY(o) { o.updateWorldMatrix(true, false); const v = new THREE.Vector3(); o.getWorldPosition(v); return v.y; }
function lowestY(list) { let m = Infinity; for (const b of list) m = Math.min(m, worldY(b)); return m; }

// a standing figure leaning over a desk: the spine bends forward, the hands go to the surface
function leanTorso(root, amount = 0.17) {
  // the spine bones on this rig twist rather than bend, so the lean comes from the whole body
  // tipping forward from the feet; the arm search then puts the hands on the desk
  root.rotation.x += amount;
  const neck = firstBone(root, /neck/i);
  if (neck) neck.rotation.x -= amount * 0.8;    // head stays up, looking at the screen
  return true;
}

// hands: the desk comes to the hands, so any rig can sit at any desk
function handBones(root) {
  const h = bones(root, /hand|wrist/i);
  if (h.length) return h;
  return [];
}

// clips live inside the glb: prefer an idle-ish clip by name, else the longest one
function pickClip(clips, want) {
  if (!clips || !clips.length) return null;
  const low = (c) => (c.name || '').toLowerCase();
  if (want && want !== 'auto') {
    const w = want.toLowerCase();
    const hit = clips.find((c) => low(c) === w) || clips.find((c) => low(c).includes(w));
    if (hit) return hit;
  }
  for (const re of [/idle/, /rest/, /breath/, /sit/, /loop/, /calm/]) {
    const hit = clips.find((c) => re.test(low(c)));
    if (hit) return hit;
  }
  return clips.slice().sort((a, b) => b.duration - a.duration)[0];
}

// seated vs standing, read off the rig: knees near hip height means the rig is seated
function detectPose(root) {
  const hips = firstBone(root, /hips|pelvis|hip$/i);
  if (!hips) return 'seated';
  const hipY = worldY(hips);
  if (hipY <= 0.02) return 'seated';
  const knees = bones(root, /leg|calf|shin|knee/i).filter((b) => !/upleg|upper|thigh/i.test(b.name));
  if (!knees.length) return 'seated';
  const kneeY = lowestY(knees);
  return kneeY / hipY > 0.75 ? 'seated' : 'standing';
}

function liftArmsToDesk(root, deskTop, handList) {
  if (!handList.length) return;
  const shoulders = bones(root, /shoulder|clavicle/i);
  if (!shoulders.length) return;
  const axis = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < 20 && lowestY(handList) < deskTop + 0.012; i += 1) {
    for (const b of shoulders) b.rotateOnAxis(axis, -0.04);
  }
}

function raiseDesk(desk, delta) {
  if (!desk.topG || Math.abs(delta) < 0.005) return;
  desk.topG.position.y = delta;
  const h = 0.74 + delta;
  for (const leg of desk.legs) {
    leg.scale.y = h / 0.74;
    leg.position.y = h / 2;
  }
  desk.deskH += delta;
}

// A standing rig (Rocketbox and friends) is turned into a seated one by bending the
// thighs to the seat and letting the shins hang. The leg tracks are dropped from the clip
// so the pose holds while the upper body keeps animating.
function seatStandingRig(root) {
  const thigh = bones(root, /thigh|upleg|upperleg/i);
  const calf = bones(root, /calf|shin|lowerleg/i);
  const foot = bones(root, /foot|ankle/i);
  if (!thigh.length || !calf.length) return false;
  for (const b of thigh) b.rotation.z += 1.21;
  for (const b of calf) b.rotation.z -= 1.21;
  // the bind pose is a standing stance: bring the knees back under the body
  for (const b of thigh) {
    const side = /(^|[^a-z])R[_ ]|_R_/i.test(b.name) ? -1 : 1;
    b.rotation.y += 0.26 * side;
  }
  root.updateWorldMatrix(true, true);
  if (foot.length) {
    const v = new THREE.Vector3();
    let lowest = Infinity;
    for (const f of foot) { f.updateWorldMatrix(true, false); f.getWorldPosition(v); lowest = Math.min(lowest, v.y); }
    if (isFinite(lowest)) root.position.y -= lowest;
  }
  root.updateWorldMatrix(true, true);
  return true;
}

// Bring both hands onto the desk surface by searching shoulder/elbow angles.
// A search beats fixed numbers because every rig binds its arms differently.
function reachHandsToDesk(root, deskTop, deskGroup) {
  const ua = bones(root, /upperarm|shoulder(?!.*clav)/i);
  const fa = bones(root, /forearm|lowerarm/i);
  const hands = bones(root, /hand|wrist/i);
  if (!ua.length || !hands.length) return false;
  const isR = (b) => /(^|[_\s])R[_ ]|_R_|right/i.test(b.name);
  const pick = (list, right) => list.find((b) => isR(b) === right);
  const v = new THREE.Vector3();
  for (const right of [false, true]) {
    const u = pick(ua, right);
    const f = pick(fa, right);
    const h = pick(hands, right);
    if (!u || !h) continue;
    const u0 = u.rotation.z;
    const f0 = f ? f.rotation.z : 0;
    let best = Infinity, bu = 0, bf = 0;
    for (let i = -4; i <= 4; i += 1) {
      const du = 0.3 * i;
      for (let j = -4; j <= 4; j += 1) {
        const df = f ? 0.3 * j : 0;
        u.rotation.z = u0 + du;
        if (f) f.rotation.z = f0 + df;
        root.updateWorldMatrix(true, true);
        h.getWorldPosition(v);
        if (deskGroup) deskGroup.worldToLocal(v);
        const err = (Math.abs(v.x) - 0.22) ** 2 * 2 + (v.y - (deskTop + 0.03)) ** 2 + (v.z - 0.3) ** 2;
        const score = err + 0.03 * (du * du + df * df);
        if (score < best) { best = score; bu = du; bf = df; }
      }
    }
    u.rotation.z = u0 + bu;
    if (f) f.rotation.z = f0 + bf;
  }
  root.updateWorldMatrix(true, true);
  return true;
}

function handSpanReport(root, deskGroup) {
  const hands = bones(root, /hand|wrist/i);
  const v = new THREE.Vector3();
  return hands.map((h) => { h.getWorldPosition(v); if (deskGroup) deskGroup.worldToLocal(v); return 'y' + v.y.toFixed(2) + '/z' + v.z.toFixed(2); }).join(',');
}

// One PETO uniform family, not one identical garment. Three garment shades sit in the same
// charcoal family (suit, shirt, t-shirt) and each seat takes one from a fixed list in code, so a
// suit still reads as a suit while all six read as one team. The body base map stays, so the
// garment shapes read; skin is a single fixed constant, decided by the rig (hand/wrist bones),
// with no tint and no texture, and it replaces the map rather than multiplying it.
const UNIFORM_SHADES = [0x2E323A, 0x4A505C, 0x3C414B];   // suit, shirt, t-shirt
const UNIFORM_SKIN_GLSL = 'vec3(0.44, 0.27, 0.19)';

function paintUniformSlot(mesh, mat, shade) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  if (!pos) return;
  const skinBones = new Set();
  if (mesh.isSkinnedMesh && mesh.skeleton && mesh.skeleton.bones) {
    mesh.skeleton.bones.forEach((b, i) => { if (/hand|wrist/i.test(b.name || '')) skinBones.add(i); });
  }
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const mask = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let skin = 0;
    if (si && sw && skinBones.size) {
      for (let k = 0; k < 4; k++) {
        if (skinBones.has(si.getComponent(i, k)) && sw.getComponent(i, k) > 0.45) { skin = 1; break; }
      }
    }
    mask[i * 3] = skin; mask[i * 3 + 1] = skin; mask[i * 3 + 2] = skin;
  }
  g.setAttribute('color', new THREE.BufferAttribute(mask, 3));
  mat.vertexColors = true;
  mat.color = new THREE.Color(shade);
  mat.roughness = 0.95;
  mat.metalness = 0.0;
  mat.onBeforeCompile = (shader) => {
    // replace the vertex-colour multiply with a mask blend: skin becomes the one constant,
    // the garment keeps its own map times the seat's shade
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      'diffuseColor.rgb = mix(diffuseColor.rgb, ' + UNIFORM_SKIN_GLSL + ', vColor.r);'
    );
  };
  mat.customProgramCacheKey = () => 'peto-uniform-mask';
  mat.needsUpdate = true;
}

let modelsPending = 0;
function modelSettled() {
  modelsPending -= 1;
  // the merge bakes world transforms, so it waits for the last rig to be seated and the desks
  // to have reached their final height
  if (modelsPending <= 0) setTimeout(() => mergeStatics(), 60);
}

function attachModel(desk) {
  const spec = modelSpec(desk.emp, desk.index);
  if (!spec) return;
  const url = spec.file;
  modelsPending += 1;
  gltfLoader.load(url, (gltf) => {
    const root = gltf.scene;
    const reported = [];
    root.scale.setScalar(typeof spec.scale === 'number' ? spec.scale : 1);
    const bbox = new THREE.Box3().setFromObject(root);
    const height = bbox.max.y - bbox.min.y;
    // a file that loads but carries nothing keeps the procedural stand-in: never an empty desk
    if (!root.children.length || !isFinite(height) || height < 0.05) {
      console.warn('model empty, keeping stand-in:', url, 'height', height);
      modelSettled();
      return;
    }
    // guard rail: a rig exported in centimetres (or a stray 0.01 scale) gets normalised
    if (height > 3.2 || (height > 0 && height < 0.6)) {
      const k = 1.72 / height;
      root.scale.multiplyScalar(k);
      reported.push('auto-scale x' + k.toFixed(2));
      bbox.setFromObject(root);
    }
    root.position.y -= bbox.min.y;
    root.position.x += 0.05;
    root.position.z += 0.02;
    if (typeof spec.y === 'number') root.position.y += spec.y;
    if (typeof spec.z === 'number') root.position.z += spec.z;
    if (typeof spec.yaw === 'number') root.rotation.y += spec.yaw;
    root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    // One PETO uniform for all six. The outfit primitives are multiplied down to charcoal and
    // lose their shine; head, hair and glasses keep their own texture so faces still read. No
    // geometry is added and no material is duplicated, so this costs nothing at draw time.
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (/(^|_)body/i.test(m.name || '')) {
          paintUniformSlot(o, m, UNIFORM_SHADES[desk.index % UNIFORM_SHADES.length]);
        }
      }
    });
    desk.person.group.visible = false;
    desk.group.add(root);
    root.updateWorldMatrix(true, true);

    // pose: manifest wins, otherwise read it off the rig
    let pose = spec.pose && spec.pose !== 'auto' ? spec.pose : detectPose(root);
    // a real seated clip from the rig's own library wins over any hand-built pose
    const seatClip = spec.seat ? SEAT_CLIPS[spec.seat] || null : null;
    if (spec.seat && !seatClip) reported.push('seat clip missing: ' + spec.seat);
    if (seatClip) pose = 'seated';
    // a standing rig is seated on the chair instead of left upright at the desk
    const seatedByUs = !seatClip && pose === 'standing' && seatStandingRig(root);
    if (seatedByUs) reported.push('seated from standing rig');
    const standPose = spec.pose === 'stand' || spec.pose === 'lean';
    const hideChair = spec.chair === false || standPose || (pose === 'standing' && !seatedByUs);
    if (hideChair && desk.chair) desk.chair.visible = false;

    // animation: clips come from inside the glb, never from a hardcoded bone list.
    // The bones we posed by hand lose their tracks so the pose survives the mixer.
    const clipSource = seatClip ? [seatClip] : gltf.animations;
    if (clipSource && clipSource.length) {
      const clip = pickClip(clipSource, seatClip ? seatClip.name : spec.clip).clone();
      // with a real seated clip the legs and torso are authored: only the arms are
      // re-posed, so the hands can reach the desk the scene gives them
      // the seat clip is authored: keep every track it has (arms rest on the lap/desk)
      const posed = seatClip ? /(?!)/ : seatedByUs ? /Thigh|Calf|Foot|Toe|Clavicle|UpperArm|Forearm|Hand/i : /Clavicle/i;
      const kept = clip.tracks.filter((t) => !posed.test(t.name));
      reported.push('tracks ' + kept.length + '/' + clip.tracks.length);
      clip.tracks = kept;
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      mixers.push(mixer);
      reported.push('clip "' + clip.name + '" ' + clip.duration.toFixed(1) + 's of ' + clipSource.length + (seatClip ? ' (seat)' : ''));
    } else {
      reported.push('no clips');
    }

    const hands = handBones(root);
    if (pose === 'seated' || seatedByUs) {
      // desk surface goes to the hands; chair follows the rig's own seated height
      let deskTop = desk.deskH;
      if (seatedByUs) {
        // the desk is the fixed thing; the arms come to it
        reachHandsToDesk(root, deskTop, desk.group);
        // then the desk comes up to the hands, so they rest on it instead of hovering
        if (hands.length) {
          raiseDesk(desk, (lowestY(hands) + 0.01) - desk.deskH);
          deskTop = desk.deskH;
        }
        reported.push('hands ' + handSpanReport(root, desk.group) + ' desk ' + desk.deskH.toFixed(2));
      } else if (hands.length) {
        raiseDesk(desk, (lowestY(hands) + 0.008) - desk.deskH);
        deskTop = desk.deskH;
        liftArmsToDesk(root, deskTop, hands);
      }
      const hips = firstBone(root, /hips|pelvis|hip$/i);
      if (hips && desk.chair && (!hideChair || seatedByUs || seatClip)) {
        const seatY = worldY(hips) - 0.105;
        const delta = seatY - 0.485;
        if (Math.abs(delta) > 0.02) desk.chair.position.y += delta;
      }
    } else if (standPose) {
      // an upright figure: beside the desk when talking, over it when leaning on it
      if (spec.pose === 'lean') {
        root.position.z -= 0.34;
        root.updateWorldMatrix(true, true);
        leanTorso(root);
        root.updateWorldMatrix(true, true);
        reachHandsToDesk(root, desk.deskH, desk.group);
        reported.push('lean ' + handSpanReport(root, desk.group));
      } else {
        root.position.z -= 0.62;
        root.position.x += (spec.standX || 0);
        root.updateWorldMatrix(true, true);
      }
    } else if (desk.chair) {
      // a rig left standing: no chair, and it stands behind the desk rather than in it
      root.position.z -= 0.42;
      root.updateWorldMatrix(true, true);
    }

    desk.modelRoot = root;
    desk.modelPose = pose;
    // name tag anchor: the top of the rig's own bounding box, so it never depends on what a
    // given rig calls its head bone
    const headTop = new THREE.Box3().setFromObject(root);
    desk.headAnchor = new THREE.Object3D();
    desk.headAnchor.position.set(0, headTop.max.y - root.position.y * 0, 0);
    desk.headAnchor.position.y = headTop.max.y;
    desk.headAnchor.position.x = (headTop.min.x + headTop.max.x) / 2;
    desk.headAnchor.position.z = (headTop.min.z + headTop.max.z) / 2;
    scene.add(desk.headAnchor);
    // typing: the two forearms plus the spine, nudged a few hundredths of a radian while the
    // state is working. Bones only, no geometry and no clip of its own, so it is free.
    const forearms = bones(root, /forearm|lowerarm/i).slice(0, 2);
    desk.typeBones = {
      fore: forearms,
      spine: firstBone(root, /spine/i),
      phase: desk.index * 1.7
    };
    console.info('[model]', desk.emp.name, url.split('/').pop(), pose, reported.join(' | '));
    modelSettled();
  }, undefined, (err) => {
    console.warn('model failed, keeping stand-in:', url, err && err.message);
    modelSettled();
  });
}

// The six status strips under the desks are one InstancedMesh with a colour per instance: the
// waiting pulse rides on the instance colour instead of a per-desk material.
let ringInst = null;
const RING_GEO = new THREE.PlaneGeometry(1.40, 0.022);
function buildRingInstances() {
  if (ringInst || !DESKS.length) return;
  const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95 });
  ringInst = new THREE.InstancedMesh(RING_GEO, mat, DESKS.length);
  DESKS.forEach((desk, i) => {
    desk.ring.updateWorldMatrix(true, false);
    ringInst.setMatrixAt(i, desk.ring.matrixWorld);
    ringInst.setColorAt(i, new THREE.Color(STATE_COLOR[desk.emp.state] || 0x7a8494));
    if (desk.ring.parent) desk.ring.parent.remove(desk.ring);
  });
  ringInst.instanceMatrix.needsUpdate = true;
  if (ringInst.instanceColor) ringInst.instanceColor.needsUpdate = true;
  scene.add(ringInst);
}

// ---------------------------------------------------------------- static merge
// Everything that never moves again after the models are seated gets merged by material: one
// draw call per material for the whole room instead of one per prop. Skinned rigs, instanced
// dressing and anything with userData.keep stay on their own.
let mergedStatics = false;
function mergeStatics() {
  if (mergedStatics) return 0;
  mergedStatics = true;
  scene.updateMatrixWorld(true);
  const visibleChain = (o) => { let p = o; while (p) { if (p.visible === false) return false; p = p.parent; } return true; };
  const groups = new Map();
  const drop = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh) return;
    if (o.userData.keep || !visibleChain(o)) return;
    const mat = o.material;
    if (!mat || Array.isArray(mat)) return;
    const attrs = Object.keys(o.geometry.attributes).sort().join(',');
    const key = mat.uuid + '|' + attrs + '|' + (o.geometry.index ? 'i' : 'n');
    if (!groups.has(key)) groups.set(key, { mat, geos: [], cast: false });
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const rec = groups.get(key);
    rec.geos.push(g);
    if (o.castShadow) rec.cast = true;
    drop.push(o);
  });
  for (const o of drop) if (o.parent) o.parent.remove(o);
  let added = 0;
  for (const { mat, geos, cast } of groups.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    scene.add(m);
    added += 1;
  }
  console.info('[merge] ' + drop.length + ' static meshes -> ' + added + ' draws');
  buildRingInstances();
  return added;
}

// ---------------------------------------------------------------- layout
const DESKS = [];
// The view has no seat column, so the scene remembers which employee_id stands in which seat.
// The identity is the employee_id: a person keeps their seat across refreshes, and a seat whose
// row the view no longer returns is left empty rather than filled by whoever is next in the list.
const SEAT_ASSIGN = new Map();
function assignSeats(employees) {
  const out = new Array(6).fill(null);
  const taken = new Set();
  for (const e of employees) {
    const idx = SEAT_ASSIGN.get(e.employee_id);
    if (typeof idx === 'number' && idx < 6 && !taken.has(idx)) { out[idx] = e; taken.add(idx); }
  }
  for (const e of employees) {
    if (out.indexOf(e) >= 0) continue;
    const idx = out.indexOf(null);
    if (idx < 0) break;
    out[idx] = e;
    SEAT_ASSIGN.set(e.employee_id, idx);
  }
  return out;
}
let farRooms = null;
const deskRoot = new THREE.Group();
scene.add(deskRoot);

// a diagonal row, not a line-up: the first desk sits close to the camera, the last recedes
// A company floor, not one cluster: four departments, six desks each, with walkways between
// them. The plan carries the variety; every desk and chair is the same instanced set.
const ZONES = [
  { id: 'design', name: 'التصميم', x: -5.6, z: -1.8 },
  { id: 'engineering', name: 'الهندسة', x: 5.6, z: -1.8 },
  { id: 'content', name: 'المحتوى', x: -5.6, z: -10.2 },
  { id: 'operations', name: 'التشغيل', x: 5.6, z: -10.2 }
];
// PETO palette, pulled down to a floor tint so it never fights the charcoal room.
const ZONE_TINT = [0x3a332b, 0x2b3140, 0x37342a, 0x2f333a];   // orange, blue, yellow, neutral
const ZONE_STRIPE = [0xa8672a, 0x41639a, 0x94832c, 0x4a5260];
// The meeting room is a room on the floor, not a plan behind the back wall: glass walls, a long
// table, chairs and a screen, to the right of the centre aisle and in the home view.
const MEETING = { x: 0, z: -8.7, w: 2.6, d: 2.2, h: 2.12 };
// the second desk row stands one step up, on a platform either side of the aisle
const DECK = { h: 0.18, z: -8.3, w: 3.2, d: 2.8, x: 3.4 };
const PLAY = { x: 5.6, z: -17.4, w: 7.6, d: 5.2 };
const MEETING_CHAIRS = (() => {
  const out = [];
  // three a side, tucked to the table that is actually in the room
  for (const dx of [-0.55, 0.05, 0.62]) {
    out.push({ x: MEETING.x + dx, z: MEETING.z + 0.66, ry: Math.PI });
    out.push({ x: MEETING.x + dx, z: MEETING.z - 0.66, ry: 0 });
  }
  return out;
})();
const ZONE_COLS = [-2.5, 0, 2.5];
const ZONE_ROWS = [-1.9, 1.9];
const ZONE_SLOTS = (() => {
  const out = [];
  ZONES.forEach((zn, zi) => {
    ZONE_ROWS.forEach((dz) => ZONE_COLS.forEach((dx) => {
      out.push({ x: zn.x + dx, z: zn.z + dz, ry: 0, zone: zi });
    }));
  });
  return out;
})();
// Only the six real staff are people: two in design, two in engineering, one each in the rest.
// They sit on the desks nearest the centre aisle: from the home pose all six faces read at 390.
const LAYOUT = [
  { x: -3.4, z: -3.7, ry: 0, zone: 0 },     // design, inner
  { x: -1.8, z: -3.7, ry: 0, zone: 0 },     // design, aisle
  { x: 1.8, z: -3.7, ry: 0, zone: 1 },      // engineering, aisle
  { x: 3.4, z: -3.7, ry: 0, zone: 1 },      // engineering, inner
  { x: -2.9, z: -8.3, ry: 0, zone: 2, y: 0.18 },   // content: one step up, and stepped out from
  { x: 2.9, z: -8.3, ry: 0, zone: 3, y: 0.18 }     // operations: behind the front row, so both read
];
// Every other slot is architecture, never a desk: growth stations and archive racks.
const EMPTY_SPOTS = ZONE_SLOTS.filter((sp) => !LAYOUT.some((l) => Math.hypot(l.x - sp.x, l.z - sp.z) < 1.55));

// Floor plan by tone, not by geometry: a lighter plate under each zone and two walkway bands.
// All of it merges into the static pass, so the whole floor plan is two draw calls.
function buildFloorPlan() {
  if (deskRoot.userData.plan) return;
  deskRoot.userData.plan = true;
  const walk = new THREE.MeshLambertMaterial({ color: 0x2a303b });   // clearly a corridor, not a gap
  walk.polygonOffset = true; walk.polygonOffsetFactor = -5; walk.polygonOffsetUnits = -5;
  const flat = (w, d, x, z, mat, y = 0.020) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    deskRoot.add(m);
  };
  // one material for every zone tile, colour carried in vertex colours: four tiles, one draw
  const tileTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = 2;
    for (let i = 0; i <= 128; i += 32) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(5, 4);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const tileMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: tileTex });
  tileMat.polygonOffset = true; tileMat.polygonOffsetFactor = -1; tileMat.polygonOffsetUnits = -1;
  const tile = (w, d, x, z, hex, y = 0.004) => {
    const g = new THREE.PlaneGeometry(w, d);
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, tileMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    deskRoot.add(m);
  };
  const stripe = new THREE.MeshLambertMaterial({ color: 0x59606d });
  stripe.polygonOffset = true; stripe.polygonOffsetFactor = -3; stripe.polygonOffsetUnits = -3;
  const border = new THREE.MeshLambertMaterial({ color: 0x1a1f27 });
  border.polygonOffset = true; border.polygonOffsetFactor = -2; border.polygonOffsetUnits = -2;
  ZONES.forEach((zn, i) => {
    tile(9.0, 7.0, zn.x, zn.z, ZONE_TINT[i]);
    // an inset border strip: the plate is framed, not painted on
    flat(9.0, 0.22, zn.x, zn.z - 3.39, border, 0.026);
    flat(9.0, 0.22, zn.x, zn.z + 3.39, border, 0.026);
    flat(0.22, 7.0, zn.x - 4.39, zn.z, border, 0.026);
    flat(0.22, 7.0, zn.x + 4.39, zn.z, border, 0.026);
    const w = 9.0, d = 7.0;
    flat(w, 0.10, zn.x, zn.z - d / 2, stripe, 0.012);
    flat(w, 0.10, zn.x, zn.z + d / 2, stripe, 0.012);
    flat(0.10, d, zn.x - w / 2, zn.z, stripe, 0.012);
    flat(0.10, d, zn.x + w / 2, zn.z, stripe, 0.012);
  });
  // a raised kerb around every zone: a department is a place you step onto, not a tint
  const kerb = new THREE.MeshLambertMaterial({ color: 0x3c434f });
  const kerbGeos = [];
  for (const zn of ZONES) {
    for (const [w, d, ox, oz] of [[9.2, 0.16, 0, -3.58], [9.2, 0.16, 0, 3.58], [0.16, 7.3, -4.58, 0], [0.16, 7.3, 4.58, 0]]) {
      const g = new THREE.PlaneGeometry(w, d);
      g.rotateX(-Math.PI / 2);
      g.translate(zn.x + ox, 0.055, zn.z + oz);
      kerbGeos.push(g);
    }
  }
  const kerbMesh = new THREE.Mesh(mergeGeometries(kerbGeos, false), kerb);
  kerbMesh.receiveShadow = true;
  deskRoot.add(kerbMesh);
  const meetPlate = new THREE.MeshLambertMaterial({ color: 0x313c4e });
  const playPlate = new THREE.MeshLambertMaterial({ color: 0x40331f });
  tile(MEETING.w + 0.7, MEETING.d + 0.7, MEETING.x, MEETING.z, 0x3d4a5f, 0.009);
  tile(PLAY.w, PLAY.d, PLAY.x, PLAY.z, 0x50402a);
  // corridors run the length of the building and touch every zone edge
  flat(3.0, 25.0, 0, -8.0, walk);
  flat(20.0, 3.0, 0, -6.0, walk);
  buildPartitions();
  buildReviewCorner();
  buildZoneCluster(-8.0, -9.4, false);
  buildZoneCluster(8.0, -9.4, true);
  // the far meeting room and the play corner sit behind the back wall: the eye-level home view
  // cannot see them, so they are not drawn there. The overhead view still gets them.
  buildDepthLayers();
  buildMeetingRoomInFrame();
  farRooms = new THREE.Group();
  buildPlayCorner(farRooms);
  mergeDeskMeshes(farRooms);
  farRooms.children.forEach((c) => { c.userData.keep = true; });
  deskRoot.add(farRooms);
  bakeFloorLighting();
}

// The pools used to be additive quads lying 12 mm above the slab, with the desk shadows and
// contact pads at 14 and 20 mm: four near-coplanar transparent layers in one depth range, which
// is what shivered and broke into cut patches. They are painted into the slab now. One texture,
// zero extra geometry, and the floor cannot z-fight with itself.
function bakeFloorLighting(pending = false) {
  if (M.floor.map && M.floor.userData.pending === pending) return;
  M.floor.userData.pending = pending;
  const W = 1200, H = 880;                       // the slab is 60 x 44 m: 20 px per metre
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#282e39';
  ctx.fillRect(0, 0, W, H);
  const px = (x) => (x + 30) * (W / 60);
  const py = (z) => (z + 22) * (H / 44);
  const blob = (x, z, wM, dM, stops) => {
    ctx.save();
    ctx.translate(px(x), py(z));
    ctx.scale((wM * W / 60) / 2, (dM * H / 44) / 2);
    const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    for (const [at, col] of stops) g.addColorStop(at, col);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  };
  for (const sp of LAYOUT) {
    blob(sp.x, sp.z - 0.1, 2.7, 2.0, [[0, 'rgba(0,0,0,0.50)'], [0.55, 'rgba(0,0,0,0.20)'], [1, 'rgba(0,0,0,0)']]);
    blob(sp.x, sp.z + 0.05, 1.9, 1.5, [[0, 'rgba(0,0,0,0.72)'], [0.45, 'rgba(0,0,0,0.34)'], [1, 'rgba(0,0,0,0)']]);
    blob(sp.x + 0.30, sp.z + 0.04, 2.6, 2.0, [[0, 'rgba(255,255,255,0.26)'], [0.42, 'rgba(238,244,255,0.10)'], [1, 'rgba(226,236,255,0)']]);
  }
  // a decision waiting at the review corner paints an amber pool under it: the light that says
  // where to look, baked into the same slab, so it costs no geometry and cannot z-fight
  if (pending) {
    blob(-1.35, 4.35, 4.6, 3.8, [[0, 'rgba(252,198,3,0.34)'], [0.42, 'rgba(248,134,3,0.14)'], [1, 'rgba(248,134,3,0)']]);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  M.floor.map = t;
  M.floor.color.set(0xffffff);
  M.floor.needsUpdate = true;
}

// The review corner: one desk and one screen by the entrance, an empty chair in front of it and a
// constant amber marker. It reads as work waiting on Peto's decision, never as approved.
function buildReviewCorner() {
  const RC = { x: -1.35, z: 4.35 };
  const g = new THREE.Group();
  const amber = new THREE.MeshBasicMaterial({ color: 0xb85c04 });
  g.add(box(1.4, 0.06, 0.8, M.deskTop, 0, 0.74, 0));
  for (const [dx, dz] of [[-0.66, -0.3], [0.66, -0.3], [-0.66, 0.3], [0.66, 0.3]]) {
    g.add(box(0.06, 0.72, 0.06, M.metal, dx, 0.36, dz));
  }
  // the decision screen: it carries the request that is waiting, and goes quiet when none is
  g.add(box(0.72, 0.44, 0.03, M.dark, 0, 1.06, -0.22));
  DECISION.screen = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.34), DECISION.screenMat);
  DECISION.screen.position.set(0, 1.06, -0.203);
  DECISION.screen.userData.keep = true;
  g.add(DECISION.screen);
  g.add(box(0.05, 0.16, 0.05, M.metal, 0, 0.85, -0.22));
  // the chair in front is empty: nobody is working here yet
  buildChair(g, -0.10, 0.88, Math.PI + 0.42, 0.86);
  // work is waiting on this desk: a tray with papers beside the screen
  g.add(box(0.44, 0.03, 0.3, M.metal, -0.42, 0.775, 0.12));
  for (const [dx, dz] of [[0.0, 0.0], [0.012, -0.012], [-0.01, 0.008]]) {
    g.add(box(0.34, 0.006, 0.24, new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.95 }), -0.42 + dx, 0.795 + dz, 0.12));
  }
  // a floor marking ties the station to its spot
  const markMat = new THREE.MeshLambertMaterial({ color: 0x232a33 });
  g.add(box(2.0, 0.012, 0.06, markMat, 0, 0.03, -0.66));
  g.add(box(2.0, 0.012, 0.06, markMat, 0, 0.03, 1.24));
  g.add(box(0.06, 0.012, 1.9, markMat, -0.98, 0.03, 0.29));
  g.add(box(0.06, 0.012, 1.9, markMat, 0.98, 0.03, 0.29));
  g.add(box(0.34, 0.012, 0.06, amber, 0.83, 0.032, -0.66));
  // the decision lane: a floor marking that runs from the bottom edge of the frame to the desk,
  // with a threshold where the area starts, so the foreground is a place and not a plane
  const threshMat = new THREE.MeshLambertMaterial({ color: 0x3c4557 });
  g.add(box(2.6, 0.012, 0.4, threshMat, 0.85, 0.028, 5.9));
  g.add(box(2.6, 0.01, 0.07, markMat, 0.85, 0.028, 5.58));
  g.add(box(0.34, 0.014, 0.1, amber, -0.32, 0.031, 5.9));
  g.add(box(0.34, 0.014, 0.1, amber, 2.0, 0.031, 5.9));
  // a document trolley beside the waiting bench: the decision area has work waiting in it
  g.add(box(0.52, 0.02, 0.44, M.metal, 1.5, 0.46, 2.35));
  g.add(box(0.52, 0.02, 0.44, M.metal, 1.5, 0.2, 2.35));
  for (const [dx, dz] of [[-0.22, -0.18], [0.22, -0.18], [-0.22, 0.18], [0.22, 0.18]]) {
    g.add(box(0.035, 0.46, 0.035, M.metal, 1.5 + dx, 0.23, 2.35 + dz));
  }
  for (let i = 0; i < 3; i++) {
    g.add(box(0.34, 0.03, 0.28, new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.95 }), 1.5, 0.485 + i * 0.032, 2.35));
  }
  // the waiting bench in front of it
  const benchMat = new THREE.MeshLambertMaterial({ color: 0x141a21 });
  g.add(box(1.3, 0.07, 0.38, benchMat, 0.1, 0.42, 2.35));
  for (const dx of [-0.5, 0.7]) g.add(box(0.08, 0.4, 0.3, M.metal, dx, 0.2, 2.35));
  g.add(box(1.3, 0.05, 0.05, benchMat, 0.1, 0.6, 2.55));
  g.position.set(RC.x, 0, RC.z);
  g.rotation.y = 0;
  mergeDeskMeshes(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  deskRoot.add(g);
}

// The entrance path: a lighter floor lane running in from the bottom edge of the frame, with a
// threshold band, three dashes and a kerb where it meets the room floor. The lower half of the
// frame is a place to walk in, not a bare plane.
function buildEntrancePath() {
  const g = new THREE.Group();
  const lane = new THREE.MeshLambertMaterial({ color: 0x333a46 });
  lane.polygonOffset = true; lane.polygonOffsetFactor = -7; lane.polygonOffsetUnits = -7;
  const mark = new THREE.MeshLambertMaterial({ color: 0x424b59 });
  mark.polygonOffset = true; mark.polygonOffsetFactor = -9; mark.polygonOffsetUnits = -9;
  const kerbMat = new THREE.MeshLambertMaterial({ color: 0x3a424e });
  const plate = new THREE.PlaneGeometry(2.4, 13.2);
  plate.rotateX(-Math.PI / 2);
  plate.translate(0, 0.03, 8.8);
  const laneMesh = new THREE.Mesh(plate, lane);
  laneMesh.receiveShadow = true;
  g.add(laneMesh);
  // threshold band + three dashes down the lane
  const band = new THREE.PlaneGeometry(2.4, 0.42);
  band.rotateX(-Math.PI / 2); band.translate(0, 0.034, 8.4);
  const bandMesh = new THREE.Mesh(band, mark); bandMesh.receiveShadow = true; g.add(bandMesh);
  for (const z of [10.2, 11.6, 13.0]) {
    const dash = new THREE.PlaneGeometry(1.5, 0.16);
    dash.rotateX(-Math.PI / 2); dash.translate(0, 0.034, z);
    const dm = new THREE.Mesh(dash, mark); dm.receiveShadow = true; g.add(dm);
  }
  // kerbs: the lane edges and the edge where the lane meets the room floor
  for (const x of [-1.26, 1.26]) g.add(box(0.12, 0.07, 13.2, kerbMat, x, 0.035, 8.8));
  g.add(box(2.64, 0.08, 0.14, kerbMat, 0, 0.04, 2.24));
  mergeDeskMeshes(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  deskRoot.add(g);
}

// Content and operations hold one person each: one desk alone does not read as a department.
// These clusters carry the zone - a standing board, a low table, two stools, a plant - without
// pretending to be another desk. Architecture carries the emptiness.
function buildZoneCluster(zx, zz, mirror) {
  const g = new THREE.Group();
  const m = mirror ? -1 : 1;
  // a board on a stand, facing the aisle
  g.add(box(1.7, 1.05, 0.06, M.dark, 0, 1.15, 0));
  g.add(box(1.5, 0.86, 0.02, new THREE.MeshBasicMaterial({ color: 0x2b3a4c }), 0, 1.15, 0.04 * m));
  g.add(box(0.06, 1.2, 0.06, M.metal, -0.6, 0.6, 0));
  g.add(box(0.06, 1.2, 0.06, M.metal, 0.6, 0.6, 0));
  // a low table and two stools
  g.add(box(1.1, 0.05, 0.6, M.deskTop, 0, 0.44, 0.95));
  for (const dx of [-0.35, 0.35]) g.add(box(0.06, 0.42, 0.06, M.metal, dx, 0.21, 0.95));
  for (const dx of [-0.8, 0.8]) {
    g.add(box(0.34, 0.04, 0.34, M.dark, dx, 0.42, 0.95));
    g.add(box(0.05, 0.4, 0.05, M.metal, dx, 0.2, 0.95));
  }
  g.position.set(zx, 0, zz);
  g.rotation.y = mirror ? Math.PI : 0;
  mergeDeskMeshes(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  deskRoot.add(g);
}

// Department boundaries: glass screens on the two outer edges and one between the two far zones.
// They sit parallel to the home view, so they mark the places without hiding a face.
function buildPartitions() {
  const glassGeos = [], metalGeos = [];
  const push = (arr, w, h, d, x, y, z) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    arr.push(g);
  };
  const screen = (x, z, w, d) => {
    push(glassGeos, w, 1.18, d, x, 0.59, z);
    push(metalGeos, w + 0.05, 0.06, d + 0.05, x, 1.21, z);
    push(metalGeos, w + 0.05, 0.06, d + 0.05, x, 0.03, z);
  };
  screen(-10.15, -6.2, 0.05, 7.0);
  screen(10.15, -6.2, 0.05, 7.0);
  screen(0, -11.0, 0.05, 5.4);
  for (const z of [-9.4, -12.6]) push(metalGeos, 0.07, 1.24, 0.07, 0, 0.62, z);
  deskRoot.add(new THREE.Mesh(mergeGeometries(glassGeos, false), M.glass));
  const mm = new THREE.Mesh(mergeGeometries(metalGeos, false), M.metal);
  mm.castShadow = true; mm.receiveShadow = true;
  deskRoot.add(mm);
}

// Depth, in layers: the front row on the floor, a second row one step up on two platforms either
// side of the aisle, and a low glass rail between the rows that the eye sees straight through. The
// pod then sits behind both, at the head of the aisle.
function buildDepthLayers() {
  const g = new THREE.Group();
  const shadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const rad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
    rad.addColorStop(0, 'rgba(0,0,0,0.62)');
    rad.addColorStop(0.55, 'rgba(0,0,0,0.28)');
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  })();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  const deckShadow = (dx, dy, dz) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 2.3), shadowMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(dx, dy, dz);
    m.renderOrder = 1;
    return m;
  };
  const deckMat = new THREE.MeshLambertMaterial({ color: 0x272e39 });
  const nosing = new THREE.MeshLambertMaterial({ color: 0x4b5563 });
  for (const sx of [-DECK.x, DECK.x]) {
    g.add(box(DECK.w, DECK.h, DECK.d, deckMat, sx, DECK.h / 2, DECK.z));
    // a lit nosing on the front edge: the step reads as a step, not a change of tint
    g.add(box(DECK.w, 0.02, 0.08, nosing, sx, DECK.h + 0.005, DECK.z + DECK.d / 2));
    // the desk on the platform casts its own shadow: the floor bake cannot reach up here
    g.add(deckShadow(sx + 0.3, DECK.h + 0.006, DECK.z + 0.05));
  }
  // a low rail between the rows: glass at 0.8 m, posts at each end, a gap at the aisle
  const railGlass = [];
  const railPost = [];
  for (const sx of [-1, 1]) {
    const x0 = sx * 1.45, x1 = sx * 5.1;
    const w = Math.abs(x1 - x0), cx = (x0 + x1) / 2;
    const gg = new THREE.BoxGeometry(w, 0.62, 0.04);
    gg.translate(cx, 0.45, -6.4);
    railGlass.push(gg);
    for (const px of [x0, cx, x1]) {
      const pg = new THREE.BoxGeometry(0.06, 0.82, 0.06);
      pg.translate(px, 0.41, -6.4);
      railPost.push(pg);
    }
    const tg = new THREE.BoxGeometry(w, 0.05, 0.07);
    tg.translate(cx, 0.79, -6.4);
    railPost.push(tg);
  }
  g.add(new THREE.Mesh(mergeGeometries(railGlass, false), M.glass));
  const pm = new THREE.Mesh(mergeGeometries(railPost, false), M.metal);
  pm.castShadow = true;
  g.add(pm);
  mergeDeskMeshes(g);
  deskRoot.add(g);
}

// The meeting room, in the frame: a glass box you could walk into. The door is an opening on the
// aisle side, facing the camera; inside are the long table, the chairs and a screen on the far
// wall. Same furniture language as the desks, so it reads as part of the floor.
function buildMeetingRoomInFrame() {
  const { x, z, w, d } = MEETING;
  const H = MEETING.h;
  const W2 = w / 2, D2 = d / 2;
  const g = new THREE.Group();

  // glass: three walls and a front wall broken by a door
  const addGlass = (gw, gd, gx, gz) => {
    const m = box(gw, H, gd, M.glass, gx, H / 2, gz);
    m.castShadow = false; m.receiveShadow = false;
    g.add(m);
  };
  addGlass(w, 0.05, 0, -D2);
  addGlass(0.05, d, -W2, 0);
  addGlass(0.05, d, W2, 0);
  const dx = -W2 + 1.30, dw = 1.05;
  const lw = dx - dw / 2 + W2;
  const rw = W2 - (dx + dw / 2);
  addGlass(lw, 0.05, -W2 + lw / 2, D2);
  addGlass(rw, 0.05, dx + dw / 2 + rw / 2, D2);

  // metal frame: posts, the two door jambs, a top rail and a bottom rail
  const post = (px, pz) => g.add(box(0.08, H, 0.08, M.metal, px, H / 2, pz));
  for (const sx of [-W2, W2]) for (const sz of [-D2, D2]) post(sx, sz);
  for (const mx of [-W2 / 2, 0, W2 / 2]) post(mx, -D2);
  post(-W2, 0); post(W2, 0);
  post(dx - dw / 2, D2); post(dx + dw / 2, D2);
  for (const [rw2, rd2, rx2, rz2] of [[w + 0.08, 0.1, 0, -D2], [w + 0.08, 0.1, 0, D2], [0.1, d, -W2, 0], [0.1, d, W2, 0]]) {
    g.add(box(rw2, 0.09, rd2, M.metal, rx2, H, rz2));
    g.add(box(rw2, 0.07, rd2, M.metal, rx2, 0.045, rz2));
  }
  g.add(box(dw + 0.18, 0.1, 0.1, M.metal, dx, 2.18, D2));      // door head
  g.add(box(dw, 0.05, 0.24, M.metal, dx, 0.035, D2));          // threshold

  // the room floor sits above the corridor tint: a room has its own surface
  const rf = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.08, d - 0.08),
    new THREE.MeshLambertMaterial({ color: 0x232b36 }));
  rf.rotation.x = -Math.PI / 2;
  rf.position.y = 0.032;
  rf.receiveShadow = true;
  g.add(rf);

  // the long table: a dark top, two column legs, a stretcher
  g.add(box(1.8, 0.08, 0.9, M.deskTop, 0, 0.735, 0));
  g.add(box(1.64, 0.03, 0.76, M.dark, 0, 0.685, 0));
  for (const lx of [-0.62, 0.62]) {
    g.add(box(0.12, 0.66, 0.6, M.metal, lx, 0.33, 0));
    g.add(box(0.16, 0.04, 0.76, M.metal, lx, 0.02, 0));
  }
  g.add(box(1.1, 0.06, 0.1, M.metal, 0, 0.22, 0));

  // a screen on the far wall, and two light bars in the ceiling of the room
  g.add(box(1.26, 0.82, 0.06, M.dark, 0.44, 1.42, -D2 + 0.08));
  g.add(box(1.14, 0.68, 0.02, new THREE.MeshBasicMaterial({ color: 0x1e3550 }), 0.44, 1.42, -D2 + 0.12));
  const barMat = new THREE.MeshBasicMaterial({ color: 0xf2f7ff });
  for (const bx of [-0.9, 0.9]) g.add(box(1.0, 0.05, 0.16, barMat, bx, H - 0.09, 0));

  // a board on the far wall, beside the screen
  g.add(box(0.68, 0.62, 0.05, M.metal, -0.8, 1.4, -D2 + 0.06));
  g.add(box(0.58, 0.5, 0.02, new THREE.MeshStandardMaterial({ color: 0xcfd6de, roughness: 0.9 }), -0.8, 1.4, -D2 + 0.10));

  // a plant in the near corner: the one thing that reads as "a room" at this distance
  const px0 = -W2 + 0.6, pz0 = D2 - 0.65;
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.19, 0.42, 14), M.pot);
  pot.position.set(px0, 0.21, pz0);
  g.add(pot);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.9, 8), M.leaf);
  stem.position.set(px0, 0.8, pz0);
  g.add(stem);
  for (let i = 0; i < 4; i++) {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34 - i * 0.03, 0), M.leaf);
    leaf.position.set(px0 + Math.cos(i * 2.1) * 0.2, 1.28 + i * 0.16, pz0 + Math.sin(i * 2.1) * 0.2);
    leaf.scale.set(1, 0.72, 1);
    g.add(leaf);
  }

  // what a room has on its table: a laptop and a stack of sheets
  g.add(box(0.34, 0.02, 0.24, M.dark, -0.62, 0.79, 0.12));
  g.add(box(0.34, 0.24, 0.015, M.dark, -0.62, 0.9, 0.0));
  const paperMat = new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.95 });
  for (let i = 0; i < 3; i++) g.add(box(0.3, 0.005, 0.22, paperMat, 0.82, 0.78 + i * 0.006, 0.16));

  mergeDeskMeshes(g);
  g.position.set(x, 0, z);
  deskRoot.add(g);
}

// A play corner that reads instantly: ping-pong table, net, two paddles, a console on the wall.
function buildPlayCorner(into = deskRoot) {
  const { x, z } = PLAY;
  const blue = new THREE.MeshStandardMaterial({ color: 0x1d3a5c, roughness: 0.7 });
  into.add(box(2.74, 0.025, 1.525, blue, x, 0.76, z));
  into.add(box(2.74, 0.03, 0.05, M.metal, x, 0.75, z - 0.7));
  into.add(box(2.74, 0.03, 0.05, M.metal, x, 0.75, z + 0.7));
  for (const sx of [-1.2, 1.2]) for (const sz of [-0.6, 0.6]) {
    into.add(box(0.05, 0.75, 0.05, M.metal, x + sx, 0.375, z + sz));
  }
  into.add(box(0.02, 0.16, 1.6, M.dark, x, 0.86, z));
  const paddle = (px, pz, rot) => {
    const g = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 14), new THREE.MeshStandardMaterial({ color: 0xb03a2a, roughness: 0.7 }));
    blade.rotation.x = Math.PI / 2;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.09), M.dark);
    grip.position.z = 0.1;
    g.add(blade, grip);
    g.position.set(px, 0.775, pz);
    g.rotation.y = rot;
    into.add(g);
  };
  paddle(x - 0.6, z - 0.3, 0.4);
  paddle(x + 0.7, z + 0.25, -0.7);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.019, 8, 6), new THREE.MeshStandardMaterial({ color: 0xe8e4da }));
  ball.position.set(x + 0.1, 0.79, z + 0.1);
  into.add(ball);
  const c = document.createElement('canvas');
  c.width = 128; c.height = 72;
  const g2 = c.getContext('2d');
  g2.fillStyle = '#0b1016'; g2.fillRect(0, 0, 128, 72);
  g2.fillStyle = '#f88603'; g2.fillRect(8, 44, 18, 18);
  g2.fillStyle = '#5aa9e6'; g2.fillRect(40, 30, 26, 32);
  g2.fillStyle = '#fcc603'; g2.fillRect(80, 18, 14, 44);
  g2.fillStyle = '#3fbf8f'; g2.fillRect(104, 38, 12, 24);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.96), new THREE.MeshBasicMaterial({ map: tex }));
  screen.position.set(x, 1.55, z - 2.55);
  into.add(screen);
  into.add(box(1.8, 1.06, 0.05, M.dark, x, 1.55, z - 2.58));
}

// ---------------------------------------------------------------- dressing
// Twenty desks in the room: six staffed, fourteen empty. Everything that repeats is one
// InstancedMesh per geometry+material, so the whole dressing costs a handful of draw calls.

function buildEmptyDesks() {
  // Lo's note: eighteen empty desks read as a gap, and four equal departments read as one
  // subdivided office. The six real desks stay; the other slots become architecture: low growth
  // stations, archive shelving, and one small nook. Nothing here is lit or a work surface, so
  // the light and the eye stay on the six people.
  const STATION = { h: 0.42, w: 1.34, d: 0.74 };     // same footprint as a desk, less than half its height
  const plinth = new THREE.MeshLambertMaterial({ color: 0x171b22 });
  const cap = new THREE.MeshLambertMaterial({ color: 0x20252e });

  // one nook, in the corner of the operations zone: a low table and two stools, nothing else
  const NOOK = { x: 9.2, z: -12.6 };

  const bodyGeo = new THREE.BoxGeometry(STATION.w, STATION.h, STATION.d);
  bodyGeo.translate(0, STATION.h / 2, 0);
  const capGeo = new THREE.BoxGeometry(STATION.w + 0.04, 0.03, STATION.d + 0.04);
  capGeo.translate(0, STATION.h + 0.015, 0);

  // nothing in the front row: the near slots stay open floor, so the eye goes to the six desks
  const slots = EMPTY_SPOTS.filter((sp) => sp.z < -1.2 && Math.hypot(sp.x - NOOK.x, sp.z - NOOK.z) > 2.6);
  const dummy = new THREE.Object3D();
  const bodies = new THREE.InstancedMesh(bodyGeo, plinth, slots.length);
  const caps = new THREE.InstancedMesh(capGeo, cap, slots.length);
  slots.forEach((sp, i) => {
    dummy.position.set(sp.x, 0, sp.z);
    dummy.rotation.set(0, sp.ry, 0);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);
    caps.setMatrixAt(i, dummy.matrix);
  });
  bodies.instanceMatrix.needsUpdate = true;
  caps.instanceMatrix.needsUpdate = true;
  bodies.receiveShadow = true; caps.receiveShadow = true;
  deskRoot.add(bodies, caps);

  // archive shelving along the back wall: dark racks, deeper than they are tall
  const rackMat = new THREE.MeshLambertMaterial({ color: 0x191d24 });
  const shelfMat = new THREE.MeshLambertMaterial({ color: 0x141821 });
  const racks = [-9.4, -6.4, -3.4, 3.4];
  for (const rx of racks) {
    deskRoot.add(box(0.9, 1.15, 0.42, rackMat, rx, 0.575, -9.55));
    for (let k = 0; k < 3; k += 1) deskRoot.add(box(0.84, 0.03, 0.36, shelfMat, rx, 0.28 + k * 0.32, -9.55));
  }

  // the nook: one round table, two stools
  deskRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.04, 20), cap)
    .translateX(NOOK.x).translateY(0.62).translateZ(NOOK.z));
  deskRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.6, 10), plinth)
    .translateX(NOOK.x).translateY(0.31).translateZ(NOOK.z));
  for (const [dx, dz] of [[-0.72, 0.1], [0.72, -0.1]]) {
    deskRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 14), cap)
      .translateX(NOOK.x + dx).translateY(0.44).translateZ(NOOK.z + dz));
    deskRoot.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.42, 8), plinth)
      .translateX(NOOK.x + dx).translateY(0.22).translateZ(NOOK.z + dz));
  }
}

// ---------------------------------------------------------------- real chairs
// A CC0 office chair under every desk. The staffed six get a clone, the fourteen empty desks get
// one InstancedMesh per chair material.
let chairProto = null;
const CHAIR_LITE = './assets/chairs/modern_arm_chair_01_lite.gltf';   // 1.8k tris, was 8.9k
function loadChairProto() {
  if (chairProto) return Promise.resolve(chairProto);
  return new Promise((resolve) => {
    new GLTFLoader().load(CHAIR_LITE, (gltf) => {
      const root = gltf.scene;
      root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      const b1 = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      b1.getSize(size);
      root.scale.setScalar(0.95 / Math.max(size.y, 1e-3));   // a desk chair is ~0.95 m tall
      const b2 = new THREE.Box3().setFromObject(root);
      root.position.y -= b2.min.y;                            // stand it on the floor
      chairProto = root;
      resolve(root);
    }, undefined, (e) => { console.warn('[chair] failed', e && e.message); resolve(null); });
  });
}

let chairsDressed = false;
async function dressChairs() {
  if (chairsDressed) return;
  chairsDressed = true;
  const proto = await loadChairProto();
  if (!proto) return;
  for (const desk of DESKS) if (desk.chair) desk.chair.visible = false;

  // all twenty chairs are one InstancedMesh per chair material: 2 draw calls instead of 14.
  // The six staffed ones sit at the desk's own local (0,0,-0.56), so their world spot comes
  // from the desk transform instead of a per-desk clone.
  proto.updateMatrixWorld(true);
  const byMat = new Map();
  proto.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(g);
  });
  const spots = DESKS.map((d) => ({
    x: d.group.position.x - 0.56 * Math.sin(d.group.rotation.y),
    z: d.group.position.z - 0.56 * Math.cos(d.group.rotation.y),
    y: d.group.position.y,
    ry: d.group.rotation.y
  })).concat(MEETING_CHAIRS);
  const dummy = new THREE.Object3D();
  for (const [mat, geos] of byMat) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    const inst = new THREE.InstancedMesh(merged, mat, spots.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    spots.forEach((sp, i) => {
      dummy.position.set(sp.x, sp.y || 0, sp.z);
      dummy.rotation.set(0, sp.ry, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    deskRoot.add(inst);
  }
}

// Desk lamps, pendant globes, plants and a shelf wall. Every kind is one InstancedMesh, so the
// whole dressing is about ten draw calls however many copies stand in the room.
function dressProps() {
  if (deskRoot.userData.props) return;
  deskRoot.userData.props = true;

  const spots = LAYOUT.map((l) => ({ x: l.x, z: l.z, ry: l.ry, y: l.y || 0 }));
  const dummy = new THREE.Object3D();

  const instanced = (geo, mat, list, place, shadow = true) => {
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    inst.castShadow = shadow;
    inst.receiveShadow = true;
    list.forEach((sp, i) => {
      place(dummy, sp);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    deskRoot.add(inst);
    return inst;
  };

  // orange articulated desk lamp: base, upright, shade. The shade is emissive, so each desk has
  // its own pool of light without paying for a real light per desk.
  const lampOrange = new THREE.MeshStandardMaterial({ color: 0xf88603, roughness: 0.45, metalness: 0.25, emissive: 0xf88603, emissiveIntensity: 0.55 });
  const lampDark = new THREE.MeshStandardMaterial({ color: 0x3b3f47, roughness: 0.5, metalness: 0.6 });
  const glow = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
  const base = new THREE.CylinderGeometry(0.075, 0.085, 0.02, 16);
  const stem = new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8);
  const shade = new THREE.ConeGeometry(0.085, 0.13, 16, 1, true);
  const bulb = new THREE.CircleGeometry(0.07, 16);
  instanced(base, lampDark, spots, (d, sp) => { d.position.set(sp.x + 0.58, sp.y + 0.78, sp.z + 0.2); d.rotation.set(0, sp.ry, 0); });
  instanced(stem, lampOrange, spots, (d, sp) => { d.position.set(sp.x + 0.58, sp.y + 0.95, sp.z + 0.2); d.rotation.set(0.22, sp.ry, 0.18); });
  instanced(shade, lampOrange, spots, (d, sp) => { d.position.set(sp.x + 0.52, sp.y + 1.12, sp.z + 0.16); d.rotation.set(Math.PI + 0.3, sp.ry, 0); });
  instanced(bulb, glow, spots, (d, sp) => { d.position.set(sp.x + 0.52, sp.y + 1.055, sp.z + 0.16); d.rotation.set(Math.PI / 2, sp.ry, 0); }, false);

  // pendant globes over the row
  const cord = new THREE.CylinderGeometry(0.018, 0.018, 0.82, 8);
  const globe = new THREE.SphereGeometry(0.13, 18, 12);
  const globeMat = new THREE.MeshStandardMaterial({ color: 0xf7f4ee, roughness: 0.35, emissive: 0xeef4ff, emissiveIntensity: 2.2 });
  const pendants = [-6.4, -1.6, 3.2, 7.8].map((x, i) => ({ x, z: -0.6 - i * 0.5 }));
  instanced(cord, new THREE.MeshStandardMaterial({ color: 0x6b7078, roughness: 0.5, metalness: 0.7 }), pendants, (d, sp) => { d.position.set(sp.x, 4.62, sp.z); d.rotation.set(0, 0, 0); }, false);
  instanced(globe, globeMat, pendants, (d, sp) => { d.position.set(sp.x, 4.14, sp.z); d.rotation.set(0, 0, 0); }, true);

  // plants along the back and the right wall
  const potGeo = new THREE.CylinderGeometry(0.19, 0.15, 0.34, 14);
  const leafGeo = new THREE.IcosahedronGeometry(0.34, 1);
  const plants = [
    { x: -10.2, z: -8.4 }, { x: -6.9, z: -9.1 }, { x: 2.4, z: -9.0 }, { x: 6.2, z: -8.6 },
    { x: 10.4, z: -6.4 }, { x: 11.1, z: -2.6 }, { x: 9.9, z: 1.6 }, { x: -11.2, z: 0.4 }
  ];
  instanced(potGeo, M.pot, plants, (d, sp) => { d.position.set(sp.x, 0.17, sp.z); d.rotation.set(0, 0, 0); });
  instanced(leafGeo, M.leaf, plants, (d, sp) => { d.position.set(sp.x, 0.62, sp.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1.35, 1); });
  dummy.scale.set(1, 1, 1);

  // the warm pool of light each desk lamp throws on its own top: baked into one additive plane
  // per desk, one InstancedMesh for all twenty. This is what replaces the two RectAreaLights the
  // mobile budget could not afford, and it keeps the orange edge glowing.
  const poolTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g2 = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g2.addColorStop(0, 'rgba(255,255,255,0.80)');
    g2.addColorStop(0.42, 'rgba(238,244,255,0.30)');
    g2.addColorStop(1, 'rgba(226,236,255,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.46,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
  });
  const poolGeo = new THREE.PlaneGeometry(2.6, 2.0);
  // every warm pool in the room lives in ONE instanced mesh: the light on each desk top, the
  // pool it throws on the floor, and a halo at each pendant bulb. Same texture, same additive
  // material, so the whole lighting drama is a single draw call.
  const pools = [];
  for (const sp of spots) {
    pools.push({ x: sp.x + 0.30, y: sp.y + 0.784, z: sp.z + 0.04, ry: sp.ry, s: 1.0 });     // desk top, on the deck

  }
  for (const sp of pendants) pools.push({ x: sp.x, y: 4.14, z: sp.z, ry: 0, s: 0.85, face: true });
  const pool = new THREE.InstancedMesh(poolGeo, poolMat, pools.length);
  pools.forEach((q, i) => {
    dummy.position.set(q.x, q.y, q.z);
    dummy.rotation.set(q.face ? 0 : -Math.PI / 2, q.ry, 0);
    dummy.scale.setScalar(q.s);
    dummy.updateMatrix();
    pool.setMatrixAt(i, dummy.matrix);
  });
  dummy.scale.set(1, 1, 1);
  pool.instanceMatrix.needsUpdate = true;
  deskRoot.add(pool);

  // a shelf wall on the right
  const shelfMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.6, metalness: 0.3 });
  for (const y of [1.5, 2.1, 2.7]) {
    deskRoot.add(box(0.12, 0.04, 3.2, shelfMat, 12.1, y, -2.2));
  }
}

// procedural figures are the default; the W1 models sit behind ?figures=models
// the Rocketbox models are the product; the blocky procedural figures are the fallback
let forceProcedural = new URLSearchParams(location.search).get('figures') === 'procedural';

function buildDesks(employees) {
  for (const d of DESKS) deskRoot.remove(d.group);
  DESKS.length = 0;
  mergedStatics = false;      // a rebuild creates new meshes, so the static merge has to run again
  buildFloorPlan();
  buildZoneTags();
  if (!deskRoot.userData.empties) { deskRoot.userData.empties = true; buildEmptyDesks(); }
  dressProps();
  // Six seats, always drawn. Each seat takes the row the view returned for it, matched on
  // employee_id; a seat the view did not answer for stays empty and says so.
  const seats = assignSeats(employees);
  seats.forEach((emp, i) => {
    const l = LAYOUT[i % LAYOUT.length];
    const pos = new THREE.Vector3(l.x, l.y || 0, l.z);
    const row = emp || {
      employee_id: 'seat-' + (i + 1),
      name: '',
      role: '',
      state: null,
      kind: 'nodata',
      reason: 'مفيش داتا',
      current_task: null,
      step: '',
      progress: null,
      artifacts: [],
      events: []
    };
    row.kind = emp ? kindOfEmp(emp) : 'nodata';
    const desk = makeDesk(row, i, pos, l.ry);
    deskRoot.add(desk.group);
    DESKS.push(desk);
    if (!forceProcedural) attachModel(desk);
  });
  dressChairs();
}

// ---------------------------------------------------------------- chips (DOM)
const chipsEl = document.getElementById('chips');
const chipEls = new Map();
const headWorld = new THREE.Vector3();

function buildChips(employees) {
  chipsEl.innerHTML = '';
  chipEls.clear();
  buildTags(employees);
  if (PUBLIC_MODE) { chipsEl.style.display = 'none'; return; }
  employees.forEach((emp) => {
    const el = document.createElement('div');
    el.className = 'chip-emp' + (emp.state === 'awaiting_approval' || emp.state === 'needs_decision' ? ' waiting' : '');
    el.innerHTML = `<i class="sdot" style="background:${STATE_CSS[emp.state] || '#7A8494'}"></i><span class="nm"></span><span class="st"></span>`;
    el.querySelector('.nm').textContent = emp.name;
    el.querySelector('.st').textContent = STATE_AR[emp.state] || emp.state;
    el.addEventListener('click', () => focusEmployee(emp.employee_id));
    chipsEl.appendChild(el);
    chipEls.set(emp.employee_id, el);
  });
}

// ---------------------------------------------------------------- name tags (DOM, billboarded)
// A name above every head, readable at 390 wide. One absolutely-positioned div per employee,
// moved with a compositor-only transform: no layout, no extra draw call, no blur layer.
const tagLayer = document.getElementById('nametags');
const tagEls = new Map();
// Zone labels: the identity of each department is text, not geometry. One div per zone, moved
// with a transform from a world anchor, so the whole thing is free.
const zoneAnchors = [];
function buildZoneTags() {
  if (!tagLayer || zoneAnchors.length) return;
  tagLayer.querySelectorAll('.zonetag').forEach((e) => e.remove());
  const list = ZONES.map((zn) => ({ text: zn.name, x: zn.x + (zn.x < 0 ? 4.0 : -4.0), z: zn.z + 2.7, y: 0.16, floor: true }));
  list.forEach((item) => {
    const el = document.createElement('div');
    el.className = 'zonetag';
    el.textContent = item.text;
    tagLayer.appendChild(el);
    el.dataset.w = String(el.offsetWidth);
    el.dataset.h = String(el.offsetHeight);
    if (item.floor) el.classList.add('floor');
    zoneAnchors.push({ el, pos: new THREE.Vector3(item.x, item.y, item.z) });
  });
}

function updateZoneTags() {
  // a department name belongs where a sign hangs. At eye level a name at ankle height reads as a
  // mistake, and a hanging sign for four departments in a 390 px frame collides with the people,
  // so the names live in the plan view only.
  const planView = camera.position.y > 4.3;
  for (const z of zoneAnchors) {
    if (!planView) { z.el.style.opacity = '0'; continue; }
    const v = z.pos.clone().applyMatrix4(camera.matrixWorldInverse);
    const behind = v.z > -0.2;
    v.applyMatrix4(camera.projectionMatrix);
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    z.el.style.opacity = behind ? '0' : '0.92';
    z.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
  }
}

function buildTags(employees) {
  if (!tagLayer) return;
  tagLayer.querySelectorAll('.nametag').forEach((e) => e.remove());   // keep the zone labels
  tagEls.clear();
  employees.forEach((emp) => {
    const el = document.createElement('div');
    el.className = 'nametag';
    const kind = emp.kind || kindOfEmp(emp);
    el.innerHTML = '';
    const dot = document.createElement('i');
    dot.className = 'kdot';
    dot.style.background = KIND_CSS[kind];
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = emp.display_name || emp.name || '';
    const rs = document.createElement('span');
    rs.className = 'rs';
    // the reason is the row's own text. When the row names a state the scene has no drawing for,
    // the row's own word is shown, never a label the scene made up.
    // An unmapped state word never reaches a label: the slot says "مفيش داتا" and the raw word
    // goes to the console for whoever is wiring the view.
    if (kind === 'nodata' && emp.state) noteUnmapped(emp.state);
    rs.textContent = emp.reason || KIND_AR[kind];
    el.append(dot, nm, rs);
    tagLayer.appendChild(el);
    el.dataset.w = String(el.offsetWidth);
    el.dataset.h = String(el.offsetHeight);
    tagEls.set(emp.employee_id, el);
  });
}

function updateChips() {
  for (const desk of DESKS) {
    // the tag and the chip both hang off the head of whoever is actually seated there
    const anchor = desk.headAnchor || desk.person.head;
    anchor.getWorldPosition(headWorld);
    const v = headWorld.clone();
    v.y += desk.headAnchor ? 0.02 : 0.26;
    // a point behind the camera projects to a mirrored x/y, so test in camera space first
    const camSpace = v.clone().applyMatrix4(camera.matrixWorldInverse);
    const behind = camSpace.z > -0.2;
    v.project(camera);
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;

    const el = chipEls.get(desk.emp.employee_id);
    if (!el) continue;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const id = desk.emp.employee_id;
    const sel = focusedId === id;
    const show = !behind && (sel || hoveredId === id);
    el.classList.toggle('sel', sel);
    el.style.opacity = show ? '1' : '0';
    el.style.pointerEvents = show ? 'auto' : 'none';
  }
}

// ---------------------------------------------------------------- label layout
// Every label goes through one pass, nearest first: a label that would sit on top of one
// already placed is hidden instead, and a label whose anchor is behind the camera or off the
// frame is hidden. Two labels are never drawn on top of each other, at any camera angle.
const placedBoxes = [];
const tagCamSpace = new THREE.Vector3();
const tagPoint = new THREE.Vector3();
function layoutTags() {
  placedBoxes.length = 0;
  const items = [];
  const W = window.innerWidth;
  const H = window.innerHeight;
  const offFrame = (x, y) => x < -30 || x > W + 30 || y < -30 || y > H + 30;

  const planView = camera.position.y > 4.3;
  for (const z of zoneAnchors) {
    if (!planView) { z.el.style.opacity = '0'; continue; }
    tagCamSpace.copy(z.pos).applyMatrix4(camera.matrixWorldInverse);
    if (tagCamSpace.z > -0.6) { z.el.style.opacity = '0'; continue; }
    tagPoint.copy(z.pos).project(camera);
    const x = (tagPoint.x * 0.5 + 0.5) * W;
    const y = (-tagPoint.y * 0.5 + 0.5) * H;
    if (offFrame(x, y)) { z.el.style.opacity = '0'; continue; }
    items.push({ el: z.el, x, y, depth: -tagCamSpace.z, rank: 0, centre: true });
  }

  for (const desk of DESKS) {
    const tag = tagEls.get(desk.emp.employee_id);
    if (!tag) continue;
    const anchor = desk.headAnchor || desk.person.head;
    anchor.getWorldPosition(headWorld);
    tagPoint.copy(headWorld);
    tagPoint.y += desk.headAnchor ? 0.02 : 0.26;
    tagCamSpace.copy(tagPoint).applyMatrix4(camera.matrixWorldInverse);
    if (tagCamSpace.z > -0.2) { tag.style.opacity = '0'; continue; }
    tagPoint.project(camera);
    const x = (tagPoint.x * 0.5 + 0.5) * W;
    const y = (-tagPoint.y * 0.5 + 0.5) * H;
    if (offFrame(x, y)) { tag.style.opacity = '0'; continue; }
    items.push({ el: tag, x, y: y - 10, depth: -tagCamSpace.z, rank: 1, centre: false });
  }

  // people before zones, then nearest first: the label that matters most keeps its place
  items.sort((a, b) => (b.rank - a.rank) || (a.depth - b.depth));
  const PAD = 2;
  // A label that would land on another one is nudged before it is dropped: every person keeps a
  // name in the frame, and only a label with nowhere left to go is hidden.
  const NUDGES = [[0, 0], [0, -24], [0, 24], [-38, 0], [38, 0], [0, -48], [-38, -24], [38, -24], [0, 48]];
  for (const it of items) {
    const w = parseFloat(it.el.dataset.w) || it.el.offsetWidth || 60;
    const h = parseFloat(it.el.dataset.h) || it.el.offsetHeight || 18;
    const M = 10;
    let box = null;
    for (const [dx, dy] of NUDGES) {
      const cx = Math.min(Math.max(it.x + dx, M + w / 2), W - M - w / 2);
      const cy = Math.min(Math.max(it.y + dy, M + h), H - M);
      const b = it.centre
        ? { l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2 }
        : { l: cx - w / 2, r: cx + w / 2, t: cy - h, b: cy };
      let clash = false;
      for (const o of placedBoxes) {
        if (b.l - PAD < o.r && b.r + PAD > o.l && b.t - PAD < o.b && b.b + PAD > o.t) { clash = true; break; }
      }
      if (!clash) { box = b; it.x = cx; it.y = cy; break; }
    }
    if (!box) { it.el.style.opacity = '0'; continue; }
    placedBoxes.push(box);
    it.el.style.opacity = it.rank ? '1' : '0.92';
    const tr = it.centre ? 'translate(-50%,-50%)' : 'translate(-50%,-100%)';
    it.el.style.transform = `translate3d(${it.x.toFixed(1)}px,${it.y.toFixed(1)}px,0) ${tr}`;
  }
}

// ---------------------------------------------------------------- UI wiring
const panel = document.getElementById('panel');
const pName = document.getElementById('pName');
const pRole = document.getElementById('pRole');
const pState = document.getElementById('pState');
const pTask = document.getElementById('pTask');
const pStep = document.getElementById('pStep');
const pProg = document.getElementById('pProg');
const pArtifacts = document.getElementById('pArtifacts');
const pEvents = document.getElementById('pEvents');
const pRef = document.getElementById('pRef');
const pOpen = document.getElementById('pOpen');
const pClose = document.getElementById('pClose');
const pBack = document.getElementById('pBack');
const countsEl = document.getElementById('counts');
const sourceBadge = document.getElementById('sourceBadge');
const stampEl = document.getElementById('stamp');
const roomLabel = document.getElementById('roomLabel');

let focusedId = null;
let hoveredId = null;
let camAnim = null;
let latestState = null;

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function setPanel(emp) {
  pName.textContent = emp.name;
  pRole.textContent = emp.role;
  const pk = emp.kind || kindOfEmp(emp);
  pState.textContent = KIND_AR[pk] || pk;
  pState.style.color = KIND_CSS[pk] || '#9AA3B2';
  pState.style.borderColor = (KIND_CSS[pk] || '#9AA3B2') + '66';
  pTask.textContent = emp.reason || emp.current_task || KIND_AR[pk] || 'مفيش داتا';
  pStep.textContent = emp.step || '';
  pProg.style.width = typeof emp.progress === 'number' ? `${Math.round(emp.progress * 100)}%` : '0%';
  pProg.style.background = STATE_CSS[emp.state] || '#F88603';

  pArtifacts.innerHTML = '';
  if (!emp.artifacts.length) {
    const li = document.createElement('li');
    li.textContent = 'مفيش أثر متسجل على الموظف ده دلوقتي';
    pArtifacts.appendChild(li);
  } else {
    emp.artifacts.forEach((a) => {
      const li = document.createElement('li');
      if (a.url) {
        const link = document.createElement('a');
        link.href = a.url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = a.label || a.url;
        li.appendChild(link);
      } else li.textContent = a.label || 'أثر';
      pArtifacts.appendChild(li);
    });
  }

  pEvents.innerHTML = '';
  if (!emp.events.length) {
    const li = document.createElement('li');
    li.textContent = 'مفيش حركة مسجلة';
    pEvents.appendChild(li);
  } else {
    emp.events.slice(0, 6).forEach((ev) => {
      const li = document.createElement('li');
      const t = document.createElement('time');
      t.textContent = fmtTime(ev.ts);
      li.appendChild(t);
      li.appendChild(document.createTextNode(ev.text || ''));
      pEvents.appendChild(li);
    });
  }

  pRef.textContent = emp.ref ? `المرجع: ${emp.ref}` : '';
  if (emp.thread_url) {
    pOpen.hidden = false;
    pOpen.href = emp.thread_url;
  } else {
    pOpen.hidden = true;
  }
}

function focusEmployee(id) {
  if (PUBLIC_MODE) return;              // the public view has no per-person panel
  const desk = DESKS.find((d) => d.emp.employee_id === id);
  if (!desk) return;
  focusedId = id;
  controls.autoRotate = false;
  controls.enabled = false;

  const head = new THREE.Vector3();
  desk.person.head.getWorldPosition(head);
  const dir = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), desk.group.rotation.y);
  const camPos = head.clone()
    .add(new THREE.Vector3(0, 0.12, 0))
    .add(dir.multiplyScalar(0.95))
    .add(new THREE.Vector3(0, 0.05, 0));
  camPos.y = Math.max(camPos.y, head.y + 0.05);

  // pan the frame so the employee sits left of centre (the panel owns the right side)
  const fwd = head.clone().sub(camPos).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  const wide = window.innerWidth > 720;
  const shift = right.multiplyScalar(wide ? 0.5 : 0);
  camPos.add(shift);

  camAnim = {
    t: 0,
    dur: 0.9,
    fromPos: camera.position.clone(),
    toPos: camPos,
    fromTarget: controls.target.clone(),
    toTarget: head.clone().setY(head.y - 0.06).add(shift)
  };

  setPanel(desk.emp);
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  updateChips();
}

function goHome() {
  focusedId = null;
  controls.enabled = false;
  camAnim = {
    t: 0,
    dur: 0.9,
    fromPos: camera.position.clone(),
    toPos: HOME_POS.clone(),
    fromTarget: controls.target.clone(),
    toTarget: HOME_TARGET.clone()
  };
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  updateChips();
}

pClose.addEventListener('click', goHome);
pBack.addEventListener('click', goHome);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') goHome(); });

// click / tap on a desk or person opens that employee
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt = null;

function pickEmployee(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(deskRoot, true);
  for (const hit of hits) {
    let node = hit.object;
    while (node && node !== deskRoot) {
      if (node.userData && node.userData.employeeId) return node.userData.employeeId;
      node = node.parent;
    }
  }
  return null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 700;
  downAt = null;
  if (moved > 8 || !quick) return;
  const id = pickEmployee(e.clientX, e.clientY);
  if (id) focusEmployee(id);
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.buttons) return;
  const id = pickEmployee(e.clientX, e.clientY);
  hoveredId = id;
  renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
});
renderer.domElement.addEventListener('pointerleave', () => { hoveredId = null; });

// ---------------------------------------------------------------- state sync
async function fetchState() {
  const res = await fetch('./state.json', { cache: 'no-store' });   // static export: no server to ask
  if (res.status === 401) {
    showLogin();                     // the private view needs a session; the public one never does
    throw new Error('auth_required');
  }
  if (!res.ok) throw new Error('state ' + res.status);
  return res.json();
}

// a small password gate for the private view: the API is closed, so the page asks once
let loginShown = false;
function showLogin() {
  if (loginShown) return;
  loginShown = true;
  const box = document.createElement('div');
  box.id = 'login';
  box.dir = 'rtl';
  box.style.cssText = 'position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;background:rgba(6,7,10,.94);font:14px/1.6 system-ui;color:#e8e6e1';
  box.innerHTML = `
    <form style="background:#12141a;border:1px solid rgba(248,134,3,.4);border-radius:14px;padding:22px;width:min(320px,86vw);display:flex;flex-direction:column;gap:10px">
      <div style="color:#F88603;font-weight:700;font-size:16px">المكتب الحي — عرض خاص</div>
      <div style="color:#9aa0ad;font-size:12px">الأعداد متاحة من غير دخول على <code dir="ltr" style="display:inline-block;background:#0b0d12;border-radius:4px;padding:1px 5px;color:#FCC603">?public=1</code>. الأسماء والتفاصيل محتاجة كلمة السر.</div>
      <input id="pw" type="password" autocomplete="current-password" placeholder="كلمة السر"
        style="background:#0b0d12;border:1px solid #2a2e37;border-radius:8px;padding:9px 10px;color:#e8e6e1;font:14px system-ui" />
      <button type="submit" style="background:#F88603;border:0;border-radius:8px;padding:9px 10px;color:#111;font:600 14px system-ui;cursor:pointer">دخول</button>
      <div id="pwerr" style="color:#ff7a7a;font-size:12px;min-height:16px"></div>
      <a href="?public=1" style="color:#FCC603;font-size:12px;text-decoration:none">← افتح العرض العام بدل كده</a>
    </form>`;
  document.body.appendChild(box);
  const form = box.querySelector('form');
  const err = box.querySelector('#pwerr');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const password = box.querySelector('#pw').value;
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    if (r.ok) { location.reload(); return; }
    err.textContent = 'كلمة السر غلط';
  };
  box.querySelector('#pw').focus();
}

function applyState(state, first) {
  latestState = state;
  const employees = state.employees || [];
  if (state.force_procedural) forceProcedural = true;
  if (state.force_models) forceProcedural = false;

  if (first) {
    buildDesks(employees);
    dressChairs();
    buildChips(DESKS.map((d) => d.emp));
    buildMobileStrip();
  } else {
    // update existing desks in place
    const byId = new Map(employees.map((e) => [e.employee_id, e]));
    for (const desk of DESKS) {
      const fresh = byId.get(desk.emp.employee_id);
      if (!fresh) continue;
      const changed = fresh.state !== desk.emp.state;
      desk.emp = { ...desk.emp, ...fresh };
      drawScreen(desk.screenTex, desk.emp);
      const col = STATE_COLOR[desk.emp.state] || 0x7a8494;
      desk.ringMat.color.setHex(col);
      if (desk.glow.color) desk.glow.color.setHex(col);   // glow is a plain marker, not a light
      const chip = chipEls.get(desk.emp.employee_id);
      if (chip) {
        chip.querySelector('.st').textContent = STATE_AR[desk.emp.state] || desk.emp.state;
        chip.querySelector('.sdot').style.background = STATE_CSS[desk.emp.state] || '#7A8494';
        chip.classList.toggle('waiting', desk.emp.state === 'awaiting_approval' || desk.emp.state === 'needs_decision');
      }
      if (changed) desk.ringMat.opacity = 1;
    }
    buildMobileStrip();
    if (focusedId) {
      const emp = employees.find((e) => e.employee_id === focusedId);
      if (emp) setPanel(emp);
    }
  }

  // The counters are counted from the same rows the avatars are built from. The public view is
  // handed the server's count of those rows; the private view counts the rows it just received.
  const counts = { working: 0, waiting: 0, fault: 0, nodata: 0 };
  if (PUBLIC_MODE && state.counts) {
    counts.working = state.counts.working || 0;
    counts.waiting = state.counts.waiting || 0;
    counts.fault = state.counts.fault || 0;
    counts.nodata = DESKS.filter((d) => (d.emp.kind || kindOfEmp(d.emp)) === 'nodata').length;
  } else {
    employees.forEach((e) => { counts[kindOfEmp(e)] += 1; });
  }
  const decisionWaiting = counts.waiting > 0;
  setDecisionLight(decisionWaiting);
  countsEl.innerHTML = '';
  [['working', KIND_AR.working], ['waiting', KIND_AR.waiting], ['fault', KIND_AR.fault]].forEach(([k, label]) => {
    const el = document.createElement('div');
    el.className = 'count';
    el.innerHTML = `<i style="background:${KIND_CSS[k]}"></i><b>${counts[k] || 0}</b><span>${label}</span>`;
    countsEl.appendChild(el);
  });
  if (counts.nodata) {
    const el = document.createElement('div');
    el.className = 'count';
    el.innerHTML = `<i style="background:${KIND_CSS.nodata}"></i><b>${counts.nodata}</b><span>${KIND_AR.nodata}</span>`;
    countsEl.appendChild(el);
  }

  // source + room
  const live = state.source === 'live';
  sourceBadge.textContent = SNAPSHOT
    ? 'لقطة — مش live'
    : (PUBLIC_MODE
      ? (live ? 'عرض عام — أعداد بس' : 'عرض عام — عيّنة محلية')
      : (live ? 'حي — company_ops_room' : 'مصدر محلي (مش live)'));
  sourceBadge.className = 'badge' + (live ? ' live' : '');
  sourceBadge.title = state.note || '';
  stampEl.textContent = 'آخر قراءة ' + fmtTime(state.generated_at);
  if (PUBLIC_MODE) {
    roomLabel.textContent = state.error
      ? 'المصدر: الـview مش متاحة — مفيش داتا'
      : `${state.total || employees.length} مكاتب — عرض عام بالأعداد`;
  } else if (state.room && state.room.label) {
    roomLabel.textContent = state.room.label + (state.room.note ? ' — ' + state.room.note : '');
  } else {
    roomLabel.textContent = `${employees.length} موظفين — ${counts.working || 0} شغال`;
  }
}

// ---------------------------------------------------------------- completion alerts
// A request that reaches done/delivery raises an alert that carries the evidence, not
// just "تم": the task, who finished it, and the artifact/verification reference.
// Browser notification when the user allowed it, an in-page card otherwise.
// the dedupe lives in alerts.js so a node test can drive it without a browser
const alertHost = (() => {
  const el = document.createElement('div');
  el.id = 'alerts';
  el.style.cssText = 'position:fixed;top:58px;inset-inline-end:12px;z-index:120;display:flex;flex-direction:column;gap:8px;max-width:min(360px,88vw);pointer-events:none';
  document.body.appendChild(el);
  return el;
})();

function evidenceOf(emp) {
  const a = (emp.artifacts || [])[0];
  if (a && (a.label || a.url)) return { text: a.label || 'دليل', url: a.url || null };
  if (emp.verification) return { text: emp.verification.label || emp.verification, url: emp.verification.url || null };
  const ev = (emp.events || [])[(emp.events || []).length - 1];
  if (ev && ev.text) return { text: ev.text, url: null };
  return { text: 'من غير دليل مرفق', url: null };
}

function alertText(emp) {
  const task = emp.current_task || emp.role || 'طلب';
  const ev = evidenceOf(emp);
  // keep the evidence path relative: it must resolve on whatever host the scene is open from
  const body = emp.name + ' خلّص: ' + task + '\nالدليل: ' + ev.text + (ev.url ? '\n' + ev.url : '');
  return { title: 'خلص طلب — ' + emp.name, body, task, ev };
}

function inPageAlert(emp) {
  const { title, body, ev } = alertText(emp);
  const card = document.createElement('div');
  card.className = 'alert-card';
  card.style.cssText = 'pointer-events:auto;background:rgba(18,20,26,.96);border:1px solid rgba(248,134,3,.55);border-inline-start:4px solid #F88603;border-radius:10px;padding:10px 12px;color:#e8e6e1;font:13px/1.6 system-ui;box-shadow:0 10px 30px rgba(0,0,0,.45);cursor:pointer';
  const lines = body.split('\n').map((l) => {
    const safe = l.replace(/[<>&]/g, '');
    // a path/URL keeps its own direction so it reads left-to-right inside the RTL card
    const ltr = /^\s*\//.test(safe);
    return '<div' + (ltr ? ' dir="ltr" style="text-align:left;color:#9fc0ff"' : '') + '>' + safe + '</div>';
  }).join('');
  card.innerHTML = '<div style="color:#F88603;font-weight:600;margin-bottom:2px">' + title + '</div>' + lines
    + (ev.url ? '<a href="' + ev.url + '" target="_blank" style="color:#FCC603">افتح الدليل</a>' : '');
  card.onclick = () => { if (window.__peto && emp.employee_id) window.__peto.instantFocus(emp.employee_id); };
  alertHost.appendChild(card);
  setTimeout(() => { card.style.transition = 'opacity .6s'; card.style.opacity = '0'; setTimeout(() => card.remove(), 700); }, 18000);
  return card;
}

function notifyDone(emp) {
  const { title, body, ev } = alertText(emp);
  const wants = ('Notification' in window) && Notification.permission === 'granted';
  if (wants) {
    try {
      const n = new Notification(title, { body, tag: 'peto-done-' + emp.employee_id, dir: 'rtl', lang: 'ar' });
      n.onclick = () => { window.focus(); if (window.__peto) window.__peto.instantFocus(emp.employee_id); };
    } catch (err) { console.warn('notification failed, falling back', err); inPageAlert(emp); return; }
  }
  // the in-page card always shows, so the alert is visible even with the tab in front
  inPageAlert(emp);
  console.info('[alert] ' + title + ' | ' + ev.text + (ev.url ? ' | ' + ev.url : ''));
}

const completionWatcher = createCompletionWatcher({ fire: notifyDone });

function watchCompletions(state, first) {
  if (PUBLIC_MODE) return;              // an alert carries a name and a task: private view only
  // one alert per (employee, task, state); the first read only primes
  completionWatcher.update(state.employees, { prime: !!first });
}

// a real click is required before the browser will grant notification permission
const notifyBtn = (() => {
  if (PUBLIC_MODE) return null;          // public view has no alerts to subscribe to
  if (!('Notification' in window)) return null;
  const b = document.createElement('button');
  b.id = 'notifyBtn';
  b.textContent = 'إشعارات التليفون';
  b.style.cssText = 'position:fixed;bottom:44px;left:12px;z-index:121;background:rgba(248,134,3,.14);border:1px solid rgba(248,134,3,.5);color:#F88603;border-radius:8px;padding:5px 10px;font:12px/1.2 system-ui;cursor:pointer';
  const refresh = () => {
    const st = Notification.permission;
    b.textContent = st === 'granted' ? 'إشعارات التليفون: مفعّلة' : st === 'denied' ? 'إشعارات التليفون: مرفوضة (هيظهر كارت في الصفحة)' : 'إشعارات التليفون';
    b.style.opacity = st === 'granted' ? '.75' : '1';
  };
  b.onclick = async () => {
    try { await Notification.requestPermission(); } catch (err) { console.warn('permission request failed', err); }
    refresh();
  };
  refresh();
  document.body.appendChild(b);
  return b;
})();

async function sync(first = false) {
  try {
    const state = await fetchState();
    applyState(state, first);
    watchCompletions(state, first);
    if (first) document.getElementById('loading').classList.add('done');
  } catch (err) {
    console.error('sync failed', err);
    if (first) {
      document.getElementById('loading').innerHTML = '<span>مش قادر أقرأ الحالة — السيرفر شغال؟</span>';
    }
  }
}

// ---------------------------------------------------------------- animation
const clock = new THREE.Clock();
const tmpV = new THREE.Vector3();

function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

function posePerson(desk, t) {
  const { person, emp } = desk;
  const phase = desk.index * 1.7;
  const state = emp.state;
  const breathe = Math.sin(t * 1.5 + phase) * 0.012;

  person.torsoPivot.position.y = 0.5 + breathe * 0.4;
  person.torsoPivot.rotation.x = -0.02 + breathe;
  person.head.rotation.x = 0.02 + Math.sin(t * 0.7 + phase) * 0.03;
  person.head.rotation.y = Math.sin(t * 0.42 + phase * 1.3) * 0.12;
  person.head.rotation.z = Math.sin(t * 0.31 + phase) * 0.02;

  if (state === 'working') {
    person.torsoPivot.rotation.x = 0.08;
    person.head.rotation.x = 0.12 + Math.sin(t * 0.9 + phase) * 0.03;
    person.head.rotation.y = Math.sin(t * 0.5 + phase) * 0.07;
    const tapL = Math.sin(t * 9 + phase) * 0.05;
    const tapR = Math.sin(t * 9 + phase + 1.9) * 0.05;
    person.armL.shoulder.rotation.set(-0.34 + tapL * 0.4, 0, -0.12);
    person.armL.elbow.rotation.set(-1.5 + tapL, 0, 0);
    person.armR.shoulder.rotation.set(-0.34 + tapR * 0.4, 0, 0.12);
    person.armR.elbow.rotation.set(-1.5 + tapR, 0, 0);
  } else if (state === 'awaiting_approval' || state === 'needs_decision') {
    // leaning back, hands off the keyboard, looking around — reads as "waiting on a decision"
    person.torsoPivot.rotation.x = -0.16;
    person.head.rotation.x = -0.06 + Math.sin(t * 0.8 + phase) * 0.03;
    person.head.rotation.y = Math.sin(t * 0.35 + phase) * 0.28;
    person.head.rotation.z = 0.04;
    person.armL.shoulder.rotation.set(-0.42, 0, -0.2);
    person.armL.elbow.rotation.set(-1.2, 0, 0);
    person.armR.shoulder.rotation.set(-0.4, 0, 0.22);
    person.armR.elbow.rotation.set(-1.25, 0, 0);
  } else if (state === 'done') {
    person.torsoPivot.rotation.x = -0.06;
    person.head.rotation.x = -0.02;
    person.armL.shoulder.rotation.set(-0.36, 0, -0.12);
    person.armL.elbow.rotation.set(-1.45, 0, 0);
    person.armR.shoulder.rotation.set(-0.36, 0, 0.12);
    person.armR.elbow.rotation.set(-1.45, 0, 0);
  } else {
    person.armL.shoulder.rotation.set(-0.5, 0, -0.14);
    person.armL.elbow.rotation.set(-1.1, 0, 0);
    person.armR.shoulder.rotation.set(-0.5, 0, 0.14);
    person.armR.elbow.rotation.set(-1.1, 0, 0);
  }
}

const DEBUG = ['1', 'fps'].includes(new URLSearchParams(location.search).get('debug'));
const fpsEl = (() => {
  if (!DEBUG) return null;
  const el = document.createElement('div');
  el.id = 'fps';
  el.dir = 'ltr';
  el.style.cssText = 'position:fixed;bottom:104px;right:10px;z-index:99;font:11px/1.2 ui-monospace,monospace;color:#FCC603;background:rgba(14,15,20,.72);padding:4px 7px;border-radius:6px;pointer-events:none';
  el.textContent = '-- fps';
  document.body.appendChild(el);
  return el;
})();
let fpsFrames = 0, fpsLast = performance.now();

// View culling, applied on every render path (the animation loop and the headless frame hook):
// from above the ceiling sits between the camera and the room, and the far meeting room and play
// corner are behind the back wall from eye level. Neither is drawn where it cannot be seen.
function applyViewCulling(cam) {
  const aboveCeiling = cam.position.y > 4.6;
  ceiling.visible = !aboveCeiling;
  archRoot.visible = !aboveCeiling;
  if (farRooms) farRooms.visible = cam.position.y > 3.2;
}
const _render = renderer.render.bind(renderer);
renderer.render = (sc, cam) => { applyViewCulling(cam); return _render(sc, cam); };

function animate() {
  const dt = Math.min(clock.getDelta(), 0.05);
  updateWalker(dt);
  const t = clock.elapsedTime;
  if (fpsEl) {
    fpsFrames += 1;
    const now = performance.now();
    if (now - fpsLast > 500) {
      const fps = (fpsFrames * 1000) / (now - fpsLast);
      fpsEl.textContent = renderer.info.render.calls + ' calls · ' + (renderer.info.render.triangles / 1000).toFixed(0) + 'k tris';
      fpsFrames = 0; fpsLast = now;
    }
  }

  // camera tween
  if (camAnim) {
    camAnim.t = Math.min(1, camAnim.t + dt / camAnim.dur);
    const k = easeInOut(camAnim.t);
    camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, k);
    controls.target.lerpVectors(camAnim.fromTarget, camAnim.toTarget, k);
    camera.lookAt(controls.target);
    if (camAnim.t >= 1) {
      controls.enabled = true;
      controls.autoRotate = !focusedId;
      camAnim = null;
    }
  } else {
    controls.update();
  }

  for (const m of mixers) m.update(dt);
  for (const desk of DESKS) {
    if (desk.person.group.visible) posePerson(desk, t);
    // hands on the keys: a small forearm/spine motion, applied as a delta over whatever the
    // clip wrote this frame and taken back off before the next one so it never accumulates
    if (desk.typeBones) {
      const tb = desk.typeBones;
      const k = desk.emp.state === 'working' ? 1 : 0.22;
      tb.fore.forEach((b, i) => {
        const prev = b.userData.typo || 0;
        const off = Math.sin(t * (8.5 + i * 1.7) + tb.phase) * 0.032 * k
                  + Math.sin(t * (3.1 + i) + tb.phase) * 0.012 * k;
        b.rotation.x += off - prev;
        b.userData.typo = off;
      });
      if (tb.spine) {
        const prevS = tb.spine.userData.typo || 0;
        const offS = Math.sin(t * 2.6 + tb.phase) * 0.010 * k;
        tb.spine.rotation.x += offS - prevS;
        tb.spine.userData.typo = offS;
      }
    }
    // Motion per state, carried on the instance colour so it costs nothing: working breathes,
    // waiting blinks, a fault flashes fast, and an empty seat is still and dim.
    if (ringInst && ringInst.instanceColor) {
      const kind = desk.emp.kind || kindOfEmp(desk.emp);
      let k = 0.3;
      if (kind === 'working') k = 0.68 + 0.32 * (0.5 + 0.5 * Math.sin(t * 2.1 + desk.index * 1.7));
      else if (kind === 'waiting') k = Math.sin(t * 3.4) > 0 ? 1 : 0.18;
      else if (kind === 'fault') k = Math.sin(t * 12) > 0 ? 1 : 0.12;
      ringInst.setColorAt(desk.index, new THREE.Color(KIND_COLOR[kind] || 0x6b7280).multiplyScalar(k));
      ringInst.instanceColor.needsUpdate = true;
    }
    // screen glow follows the same kind
    const glowTarget = desk.emp.kind === 'nodata' ? 0.3 : desk.emp.kind === 'waiting' ? 1.1 : 1.5;
    desk.glow.intensity = glowTarget;   // set, never eased: no brightness animates over time
  }

  updateChips();
  layoutTags();

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

// ---------------------------------------------------------------- boot
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  const hv = homeView();
  HOME_POS = hv.pos;
  HOME_TARGET = hv.target;
  buildMobileStrip();
  if (!focusedId && !camAnim) {
    camera.position.copy(HOME_POS);
    controls.target.copy(HOME_TARGET);
    controls.update();
  }
});

// ---------------------------------------------------------------- mobile employee strip
const strip = document.createElement('div');
strip.className = 'emp-strip';
strip.id = 'empStrip';
document.body.appendChild(strip);

function buildMobileStrip() {
  if (PUBLIC_MODE) { const el = document.getElementById('mstrip'); if (el) el.style.display = 'none'; return; }
  if (window.innerWidth > 720) { strip.style.display = 'none'; return; }
  strip.style.display = 'flex';
  strip.innerHTML = '';
  const emps = latestState ? latestState.employees : [];
  emps.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emp-pill' + (focusedId === e.employee_id ? ' on' : '');
    b.innerHTML = `<i style="background:${STATE_CSS[e.state] || '#7A8494'}"></i><span>${e.name}</span>`;
    b.addEventListener('click', () => focusEmployee(e.employee_id));
    strip.appendChild(b);
  });
}

document.getElementById('refreshBtn').addEventListener('click', () => sync(false));

loadManifest().then(preloadSeats).then(addWalker).then(addMeetingPeople).then(() => sync(true)).then(() => {
  animate();
  setInterval(() => sync(false), 6000);
});

// debug hook for screenshots
window.__peto = { controls, scene, camera, renderer, ceiling, archRoot, focusEmployee, goHome, get mixers() { return mixers; }, get decisionWaiting() { return DECISION.on; }, setDecisionLight,
  // headless proof hook: step every mixer by a fixed amount and redraw, so a frame pair
  // does not depend on requestAnimationFrame being un-throttled
  advance(seconds) {
    for (const m of mixers) m.update(Number(seconds) || 0);
    scene.updateMatrixWorld(true);
    renderer.render(scene, camera);
    return mixers.length;
  },
  snapshot() {
    const v = new THREE.Vector3();
    return DESKS.map((d) => {
      const row = { id: d.emp.employee_id, head: null, lhand: null, rhand: null };
      const root = d.modelRoot || d.person.group;
      const head = firstBone(root, /head/i) || d.person.head;
      if (head) { head.getWorldPosition(v); row.head = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]; }
      const l = firstBone(root, /l_hand|lhand|left_hand/i);
      const r = firstBone(root, /r_hand|rhand|right_hand/i);
      if (l) { l.getWorldPosition(v); row.lhand = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]; }
      if (r) { r.getWorldPosition(v); row.rhand = [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]; }
      return row;
    });
  },
  setCam(px, py, pz, tx, ty, tz) { camAnim = null; controls.autoRotate = false; camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); camera.lookAt(tx, ty, tz); return 'ok'; }, instantFocus(id) { focusEmployee(id); if (camAnim) { camAnim.t = 0.999; } }, get desks() { return DESKS; }, get walker() { return WALKER.group ? { x: +WALKER.group.position.x.toFixed(3), z: +WALKER.group.position.z.toFixed(3), dir: WALKER.dir } : null; }, get camAnim() { return camAnim; }, get focusedId() { return focusedId; } };
