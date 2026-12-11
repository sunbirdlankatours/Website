// Gini Raksha mask try-on.
// Moves the mask in 3D with Three.js and fits it to your face with Google's
// MediaPipe face tracking. The mask is a flat drawing in pieces (gini-*.webp),
// traced from a photo of a real one: sketches/mask-trace (trace.py, web.py). Everything runs in the browser: camera frames and
// photos are never uploaded anywhere.
import * as THREE from 'three';

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const BRAND_URL = 'sunbirdtours.lk/mask';
const MASK_NAME = 'Gini Raksha';
const SHARE_TEXT = 'I tried on the Gini Raksha, Sri Lanka\'s fire demon mask. Try it:';

// Where each piece sits in the traced photo, in its pixels: left, top, right, bottom (printed by web.py).
const PIECES = {
  head: [206, 30, 402, 526],
  jaw: [243, 459, 364, 550],
  mouth: [241, 459, 367, 543],
  'wing-l': [41, 166, 215, 441],
  'wing-r': [395, 165, 571, 442],
};
// One pixel of the photo is UNIT mask units, and the mask hangs from the point ORIGIN (between the eyes, a little under
// their middle, so that its mouth comes closer to yours). At this size its eyes sit over the corners of your eyes.
const UNIT = 2.15, ORIGIN = [306.9, 363];
const JAW_DROP = 64;       // how far the jaw drops when the mouth is wide open
const EYE_SPAN = 218;      // mask units between the outer corners of your eyes (a little under the mask's own, so it covers your cheeks)
const WING_REST = 0.35;    // how far the wings are swept back (radians); drawn that much wider, so from the front they match the photo
const WING_OPEN = 0.3;     // how far they swing forward as the mouth opens

const $ = (id) => document.getElementById(id);
const stage = $('stage'), canvas = $('view'), video = $('cam');
const hero = $('mask'), nameEl = hero.querySelector('.mk-name');   // the page's first screen (build.py mask_page)
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pageURL = new URL('./', location.href).href;
const track = (name) => { try { if (window.gtag) window.gtag('event', name); } catch (e) { /* analytics is optional */ } };

// ------------------------------------------------------------------ messages
let toastTimer = 0;
function showToast(msg, ms = 7000) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function hideToast() { $('toast').hidden = true; }
function showLoading(text) { $('loadingText').textContent = text; $('loading').hidden = false; }
function hideLoading() { $('loading').hidden = true; }
let hintText = '';
function setHint(text) { if (text !== hintText) { hintText = text; $('hint').textContent = text; } }

// ------------------------------------------------------------------ renderer
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
} catch (e) {
  showToast('This browser can\'t show 3D graphics, so the mask can\'t load here. Please try another browser.', 1e9);
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -10000, 10000);

const U = { time: { value: 0 }, fire: { value: 0 } };

// The carving sways a little, more the further it is from where it's fixed, and more when breathing fire: the crown
// from the brow up (wobble.up), a wing outwards from its peg.
function material(map, wobble) {
  const m = new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  if (wobble) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.time;
      sh.uniforms.uFire = U.fire;
      sh.uniforms.uBase = { value: new THREE.Vector2(wobble.x, wobble.y) };
      sh.uniforms.uReach = { value: wobble.reach };
      sh.vertexShader = 'uniform float uTime;\nuniform float uFire;\nuniform vec2 uBase;\nuniform float uReach;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          float k = clamp(${wobble.up ? '(position.y - uBase.y)' : 'length(position.xy - uBase)'} / uReach, 0.0, 1.0);
          k *= k;
          float amp = 2.5 + 12.0 * uFire;
          transformed.x += sin(uTime * 3.1 + position.y * 0.018 + position.x * 0.011) * amp * k;
          transformed.y += sin(uTime * 4.3 + position.x * 0.025) * amp * 0.5 * k;`);
    };
    m.customProgramCacheKey = () => 'wobble' + (wobble.up ? 'Up' : 'Out');
  }
  return m;
}

// The face bends back at the sides, and the chin a little too, like the real carving (its crown goes straight up).
const curve = (x, y) => -58 * (x / 200) ** 2 - 20 * (Math.min(0, y) / 300) ** 2;

function plane(map, w, h, x, y, z, { seg = [1, 1], curved = false, wobble = null, order = 0 } = {}) {
  const g = new THREE.PlaneGeometry(w, h, seg[0], seg[1]);
  if (curved) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, curve(p.getX(i) + x, p.getY(i) + y));
  }
  const mesh = new THREE.Mesh(g, material(map, wobble));
  mesh.position.set(x, y, z);
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  return mesh;
}

// One piece of the mask: its picture on a plane, placed as in the photo. (The page's version stamp, "?v=", is on this
// script's own address, so a changed picture is fetched again.)
async function piece(name, { x = 0, y = 0, ...opts } = {}) {
  const img = new Image();
  img.src = new URL(`./gini-${name}.webp`, import.meta.url).href + new URL(import.meta.url).search;
  await img.decode();
  const t = new THREE.Texture(img);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  const [x0, y0, x1, y1] = PIECES[name];
  return plane(t, (x1 - x0) * UNIT, (y1 - y0) * UNIT, ((x0 + x1) / 2 - ORIGIN[0]) * UNIT - x, (ORIGIN[1] - (y0 + y1) / 2) * UNIT - y, 0, opts);
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(255,170,60,.9)');
  r.addColorStop(0.25, 'rgba(255,110,30,.35)');
  r.addColorStop(0.6, 'rgba(255,70,20,.07)');
  r.addColorStop(1, 'rgba(255,60,20,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ the mask
const mask = new THREE.Group();
mask.matrixAutoUpdate = false;
mask.visible = false;
scene.add(mask);
const wings = [];
let jaw = null, glow = null, built = false;

async function buildMask() {
  // where each wing's peg meets it, and the wing swings round (in the photo, then in mask units)
  const pegs = [[207.6, 362], [399.5, 363]].map(([x, y]) => [(x - ORIGIN[0]) * UNIT, (ORIGIN[1] - y) * UNIT]);
  const wing = (name, i) => {
    const [x0, y0, x1, y1] = PIECES[name], [px, py] = pegs[i];
    const cx = ((x0 + x1) / 2 - ORIGIN[0]) * UNIT, cy = (ORIGIN[1] - (y0 + y1) / 2) * UNIT;
    return piece(name, { x: px, y: py, seg: [20, 24], wobble: { x: px - cx, y: py - cy, reach: 420 }, order: 1 });
  };
  const headMid = (ORIGIN[1] - (PIECES.head[1] + PIECES.head[3]) / 2) * UNIT;
  const [head, jawP, mouth, wingL, wingR] = await Promise.all([
    piece('head', { seg: [24, 40], curved: true, wobble: { x: 0, y: 230 - headMid, reach: 520, up: true }, order: 5 }),
    piece('jaw', { seg: [20, 12], curved: true, order: 4 }),
    piece('mouth', { seg: [20, 12], curved: true, order: 3 }),
    wing('wing-l', 0), wing('wing-r', 1)]);

  glow = plane(glowTexture(), 1500, 1500, 0, 330, -80, { order: 0 });
  // Plain "over" blending that also keeps the see-through canvas's own alpha right. Additive blending squared the
  // alpha, so the glow's faint outer part came out as fully see-through and was cut off in a hard circle.
  Object.assign(glow.material, {
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  glow.material.opacity = 0;
  mask.add(glow);

  [wingL, wingR].forEach((m, i) => {
    const side = i ? 1 : -1, g = new THREE.Group();
    g.position.set(pegs[i][0], pegs[i][1], -60);
    g.scale.x = 1 / Math.cos(WING_REST);
    g.rotation.y = side * WING_REST;
    g.add(m);
    mask.add(g);
    wings.push({ g, side });
  });
  mask.add(mouth, jawP, head);
  jaw = jawP;
  jaw.userData.y = jaw.position.y;
  built = true;
}

// ------------------------------------------------------------------ fire
const MAXP = 420;
const pPos = new Float32Array(MAXP * 3), pVel = new Float32Array(MAXP * 2);
const pSize = new Float32Array(MAXP), pLife = new Float32Array(MAXP).fill(1);
const pAge = new Float32Array(MAXP), pMax = new Float32Array(MAXP).fill(1);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
pGeo.setAttribute('aLife', new THREE.BufferAttribute(pLife, 1));
const pMat = new THREE.ShaderMaterial({
  uniforms: { uScale: { value: 1 } },
  vertexShader: `
    attribute float aSize; attribute float aLife; uniform float uScale; varying float vLife;
    void main() {
      vLife = aLife;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aLife >= 1.0 ? 0.0 : aSize * uScale * (1.0 - 0.45 * aLife);
    }`,
  fragmentShader: `
    varying float vLife;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0) discard;
      float a = pow(1.0 - d, 1.8) * pow(1.0 - vLife, 1.2) * 0.56;
      vec3 hot = vec3(1.0, 0.86, 0.42), mid = vec3(1.0, 0.62, 0.12), cool = vec3(0.85, 0.12, 0.06);
      vec3 c = vLife < 0.35 ? mix(hot, mid, vLife / 0.35) : mix(mid, cool, (vLife - 0.35) / 0.65);
      gl_FragColor = vec4(c * a, a);
    }`,
  transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
});
const points = new THREE.Points(pGeo, pMat);
points.frustumCulled = false;
points.renderOrder = 10;
scene.add(points);

const tmpV = new THREE.Vector3(), upV = new THREE.Vector3();
let pNext = 0;
function emit(s) {
  const i = pNext;
  pNext = (pNext + 1) % MAXP;
  let x, y;
  if (Math.random() < 0.68) { // from the top of the crown
    x = (Math.random() * 2 - 1) * 215;
    y = 500 + Math.random() * 230 - Math.abs(x) * 0.35;
  } else { // from the wings
    x = (Math.random() < 0.5 ? -1 : 1) * (290 + Math.random() * 230);
    y = 60 + Math.random() * 240;
  }
  tmpV.set(x, y, -40).applyMatrix4(mask.matrix);
  upV.set(0, 1, 0).applyQuaternion(cur.quat);
  const speed = (240 + Math.random() * 300) * s;
  pPos[i * 3] = tmpV.x; pPos[i * 3 + 1] = tmpV.y; pPos[i * 3 + 2] = 0;
  pVel[i * 2] = upV.x * 0.5 * speed + (Math.random() - 0.5) * 120 * s;
  pVel[i * 2 + 1] = (0.5 + upV.y * 0.5) * speed;
  pSize[i] = (110 + Math.random() * 130) * s;
  pAge[i] = 0;
  pMax[i] = 0.5 + Math.random() * 0.5;
  pLife[i] = 0;
}
function updateParticles(dt) {
  for (let i = 0; i < MAXP; i++) {
    if (pLife[i] >= 1) continue;
    pAge[i] += dt;
    const life = pAge[i] / pMax[i];
    if (life >= 1) { pLife[i] = 1; continue; }
    pLife[i] = life;
    pPos[i * 3] += pVel[i * 2] * dt;
    pPos[i * 3 + 1] += pVel[i * 2 + 1] * dt;
    pVel[i * 2] *= 0.97;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.aSize.needsUpdate = true;
  pGeo.attributes.aLife.needsUpdate = true;
}

// ------------------------------------------------------------------ fitting the mask to a face
const cur = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), s: 1, ready: false };
const tgt = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), s: 1 };
const scaleV = new THREE.Vector3();

function applyPose(snap) {
  if (snap || !cur.ready) {
    cur.pos.copy(tgt.pos); cur.quat.copy(tgt.quat); cur.s = tgt.s; cur.ready = true;
  } else {
    // Smooth out jitter, but follow quick head movements straight away.
    const d = cur.pos.distanceTo(tgt.pos) / (cur.s * 60 + 1e-6);
    const a = Math.min(1, 0.45 + d * 0.6);
    cur.pos.lerp(tgt.pos, a);
    cur.quat.slerp(tgt.quat, a);
    cur.s += (tgt.s - cur.s) * a;
  }
  mask.matrix.compose(cur.pos, cur.quat, scaleV.setScalar(cur.s));
  mask.matrixWorldNeedsUpdate = true;
}

// Landmark numbers come from MediaPipe's face mesh: 33/263 outer eye corners,
// 133/362 inner eye corners, 10 top of the forehead, 152 chin.
const P = [0, 1, 2, 3].map(() => new THREE.Vector3());
const ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3(), basis = new THREE.Matrix4();
function poseFromLandmarks(lm, w, h) {
  const at = (i, out) => out.set(lm[i].x * w, (1 - lm[i].y) * h, -lm[i].z * w);
  const e1 = at(33, P[0]), e2 = at(263, P[1]);
  ax.subVectors(e2, e1);
  const span = ax.length();
  ax.normalize();
  ay.subVectors(at(10, P[2]), at(152, P[3]));
  ay.addScaledVector(ax, -ay.dot(ax)).normalize();
  az.crossVectors(ax, ay);
  basis.makeBasis(ax, ay, az);
  tgt.quat.setFromRotationMatrix(basis);
  tgt.s = span / EYE_SPAN;
  tgt.pos.copy(e1).add(e2).add(at(133, P[2])).add(at(362, P[3])).multiplyScalar(0.25);
  tgt.pos.addScaledVector(az, 25 * tgt.s);
}
function jawFrom(res) {
  const cats = res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories;
  const c = cats && cats.find((x) => x.categoryName === 'jawOpen');
  return c ? c.score : 0;
}

// ------------------------------------------------------------------ view
// World units are image pixels (y up). The camera shows the part of the image
// that fits the screen: "cover" for the live camera, "contain" for photos.
// Photos are drawn on this background plane. The live camera is not: the <video>
// element shows it (mirrored with CSS) and the canvas on top only draws the mask.
const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
bg.renderOrder = -10;
bg.visible = false;
bg.frustumCulled = false;
scene.add(bg);
function setBackground(tex, w, h) {
  const old = bg.material.map;
  if (old && old !== tex) old.dispose();
  bg.material.map = tex || null;
  bg.material.needsUpdate = true;
  bg.visible = !!tex;
  if (tex) { bg.scale.set(w, h, 1); bg.position.set(w / 2, h / 2, -5000); }
}

let world = { w: 1, h: 1, fit: 'cover', mirror: false };
let viewK = 1, spot = { x: 0, y: 0, w: 1, h: 1 }, crop = { x: 0, y: 0, w: 1, h: 1 };
function setView(w, h, fit, mirror) { world = { w, h, fit, mirror }; layout(); }
function layout() {
  const cw = stage.clientWidth || 1, ch = stage.clientHeight || 1;
  renderer.setSize(cw, ch, false);
  if (stage.dataset.mode === 'intro') world = { w: cw, h: ch, fit: 'cover', mirror: false };
  const { w, h, fit, mirror } = world;
  const k = fit === 'cover' ? Math.max(cw / w, ch / h) : Math.min(cw / w, ch / h);
  const vw = cw / k, vh = ch / k, x0 = (w - vw) / 2, y0 = (h - vh) / 2;
  camera.left = mirror ? x0 + vw : x0;
  camera.right = mirror ? x0 : x0 + vw;
  camera.top = h - y0;
  camera.bottom = h - y0 - vh;
  camera.updateProjectionMatrix();
  viewK = k;
  crop = { x: x0, y: y0, w: vw, h: vh }; // visible part of the image (y down), same as CSS object-fit: cover
  pMat.uniforms.uScale.value = k * renderer.getPixelRatio();
  if (stage.dataset.mode === 'intro') placeName();
}
// Where the mask goes on the first screen (the empty box over the buttons), and from that where its name goes: one
// word on each side, level with the mouth. Measured without transforms, which move things as the page opens or scrolls.
function placeName() {
  const el = $('maskSpot');
  let x = 0, y = 0;
  for (let e = el; e && e !== hero; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
  spot = { x, y, w: el.offsetWidth, h: el.offsetHeight };
  const s = introScale();
  // the name starts just under the wings, beside the jaw, and is sized with the mask
  hero.style.setProperty('--mk-y', (spot.y + spot.h / 2 + (MASK_MID + WINGS_END) * s).toFixed(1) + 'px');
  hero.style.setProperty('--mk-gap', (430 * s).toFixed(1) + 'px');
  hero.style.setProperty('--mk-size', (245 * s).toFixed(1) + 'px');
  hero.style.setProperty('--mk-top', spot.y.toFixed(1) + 'px');   // the fire dies down above this, off the menu
}
// The mask is about 1170 units tall with its mouth open (from the tips of its crown to its tongue, its middle MASK_MID
// above the point it hangs from) and 1130 wide; its wings end WINGS_END under that point.
const MASK_MID = 126, WINGS_END = 150;
const introScale = () => Math.max(0.05, Math.min(spot.h / 1190, (spot.w * 1.04) / 1130));
const resized = new ResizeObserver(() => layout());
resized.observe(stage);
resized.observe($('maskSpot'));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => layout());

// As the page scrolls, the mask and its name float up a little slower than the page and fade, like the words in the
// middle of every first screen (site.js), and off the screen the mask isn't drawn at all.
let onScreen = true, drifted = -1;
new IntersectionObserver((seen) => { onScreen = seen[seen.length - 1].isIntersecting; }).observe(hero);
function drift() {
  if (reduceMotion || stage.dataset.mode !== 'intro') return;
  const y = Math.max(0, Math.min(window.scrollY, hero.offsetHeight));
  if (y === drifted) return;
  drifted = y;
  for (const el of [canvas, nameEl]) {
    el.style.transform = y ? `translate3d(0,${(y * 0.24).toFixed(1)}px,0)` : '';
    el.style.opacity = y ? Math.max(0, 1 - (y / hero.offsetHeight) * 1.6).toFixed(3) : '';
  }
}

// ------------------------------------------------------------------ start screen preview
const eul = new THREE.Euler();
let jawRaw = 0, jawOpen = 0, fireAmt = 0, fireOn = false;
function idle(t) {
  const s = introScale();
  const cx = spot.x + spot.w / 2, cy = spot.y + spot.h / 2;
  tgt.pos.set(cx, world.h - cy - MASK_MID * s, 0);
  const m = reduceMotion ? 0.3 : 1;
  tgt.quat.setFromEuler(eul.set(Math.sin(t * 0.45) * 0.07 * m, Math.sin(t * 0.6) * 0.4 * m, Math.sin(t * 0.5) * 0.05 * m));
  tgt.s = s;
  applyPose(true);
  const phase = t % 6.5;
  jawRaw = !reduceMotion && phase > 4 && phase < 5.8 ? 0.9 : 0;
  mask.visible = built;
}

// ------------------------------------------------------------------ face tracking
let landmarker = null, lmPromise = null, runningMode = 'VIDEO';
function loadLandmarker() {
  if (!lmPromise) {
    lmPromise = (async () => {
      const vision = await import(`${MP}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${MP}/wasm`);
      const make = (delegate) => vision.FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
      });
      try { landmarker = await make('GPU'); } catch (e) { landmarker = await make('CPU'); }
      runningMode = 'VIDEO';
      return landmarker;
    })();
    lmPromise.catch(() => { lmPromise = null; });
  }
  return lmPromise;
}
async function useMode(m) {
  if (runningMode !== m) { await landmarker.setOptions({ runningMode: m }); runningMode = m; }
}

let stream = null, lastVideoTime = -1, lastFaceAt = 0, firedOnce = false;
function trackFrame(now) {
  if (!landmarker || runningMode !== 'VIDEO' || video.readyState < 2) return;
  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    let res = null;
    try { res = landmarker.detectForVideo(video, now); } catch (e) { res = null; }
    const lm = res && res.faceLandmarks && res.faceLandmarks[0];
    if (lm) {
      poseFromLandmarks(lm, video.videoWidth, video.videoHeight);
      applyPose(!mask.visible);
      jawRaw = jawFrom(res);
      lastFaceAt = now;
      mask.visible = built;
    }
  }
  if (now - lastFaceAt > 400) { mask.visible = false; jawRaw = 0; }
  if (!mask.visible) setHint('Look at the camera');
  else if (!firedOnce) setHint('Open your mouth wide to breathe fire');
  else setHint('');
}

function cameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera access is blocked. Allow the camera for this website in your browser settings, or tap “Use a photo” instead.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'We couldn\'t find a camera on this device. Tap “Use a photo” instead.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Your camera is busy in another app. Close that app and try again.';
  return 'The face tracking couldn\'t load. Check your internet connection and try again.';
}

async function startCamera() {
  hideToast();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast(window.isSecureContext
      ? 'This browser can\'t open the camera. Tap “Use a photo” instead.'
      : 'The camera only works on a secure (https) page. Tap “Use a photo” instead.');
    return;
  }
  showLoading('Starting the camera…');
  try {
    const camP = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } });
    const lmP = loadLandmarker();
    stream = await camP;
    showLoading('Loading face tracking…');
    await lmP;
    await useMode('VIDEO');
    video.srcObject = stream;
    await video.play();
    if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
    setBackground(null);
    enterLive('camera');
    setView(video.videoWidth, video.videoHeight, 'cover', true);
    track('mask_camera_start');
  } catch (e) {
    stopCamera();
    showToast(cameraError(e));
  } finally {
    hideLoading();
  }
}
// Phones can swap the camera's width and height when rotated.
video.addEventListener('resize', () => {
  if (stage.dataset.mode !== 'camera' || !video.videoWidth) return;
  setView(video.videoWidth, video.videoHeight, 'cover', true);
});
function stopCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
}

// ------------------------------------------------------------------ photos
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}
async function usePhoto(file) {
  hideToast();
  showLoading('Finding your face…');
  try {
    let img;
    try { img = await loadImage(file); } catch (e) { showToast('That photo couldn\'t be opened. Try a JPG or PNG photo.'); return; }
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    await loadLandmarker();
    await useMode('IMAGE');
    const res = landmarker.detect(c);
    stopCamera();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    setBackground(tex, c.width, c.height);
    enterLive('photo');
    setView(c.width, c.height, 'contain', false);
    const lm = res.faceLandmarks && res.faceLandmarks[0];
    if (lm) {
      poseFromLandmarks(lm, c.width, c.height);
      applyPose(true);
      jawRaw = jawFrom(res);
      mask.visible = built;
      setHint('Tap the flame for fire');
    } else {
      mask.visible = false;
      jawRaw = 0;
      setHint('');
      showToast('We couldn\'t find a face in that photo. Try one where your face is clear and looking at the camera.');
    }
    track('mask_photo_used');
  } catch (e) {
    showToast('The face tracking couldn\'t load. Check your internet connection and try again.');
  } finally {
    hideLoading();
  }
}

// ------------------------------------------------------------------ modes
// The camera (or photo) covers the whole page: a point on the visitor's path (site.js "the path"), so the phone's Back
// button and the × both bring back the page as it was. With a finished photo open, Back closes that first.
function shutLive(leaving) {
  if ($('result').open) {
    $('result').close();
    if (!leaving) return false;
  }
  exitLive();
  return true;
}
function enterLive(mode) {
  stage.dataset.mode = mode;
  document.documentElement.classList.add('mk-on');
  if (window.SBPath) window.SBPath.open('mask', shutLive);
  $('live').hidden = false;
  mask.visible = false;
  cur.ready = false;
  jawRaw = 0;
  firedOnce = false;
  setFire(false);
  clearFire();
  setHint('');
}
function exitLive() {
  stopCamera();
  stage.dataset.mode = 'intro';
  document.documentElement.classList.remove('mk-on');
  $('live').hidden = true;
  setBackground(null);
  setFire(false);
  clearFire();
  setHint('');
  hideToast();
  drifted = -1;
  layout();
}
function closeLive() {
  if (stage.dataset.mode === 'intro') return;
  exitLive();
  if (window.SBPath) window.SBPath.close('mask');
  $('startCam').focus({ preventScroll: true });
}
function setFire(on) {
  fireOn = on;
  $('fireBtn').setAttribute('aria-pressed', String(on));
}
// Sparks from the start-screen demo would otherwise drift over the camera view.
function clearFire() {
  pLife.fill(1);
  emitAcc = 0;
  fireAmt = 0;
  jawOpen = 0;
}

// ------------------------------------------------------------------ taking the photo
const logo = new Image();
logo.src = new URL('../img/logo-white.png', import.meta.url).href;

function copyCanvas(src) {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  out.getContext('2d').drawImage(src, 0, 0);
  return out;
}
function snapshot() {
  if (stage.dataset.mode === 'photo') {
    // Render the photo at its own size rather than the screen's.
    const pr = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(world.w, world.h, false);
    camera.left = 0; camera.right = world.w; camera.top = world.h; camera.bottom = 0;
    camera.updateProjectionMatrix();
    pMat.uniforms.uScale.value = 1;
    renderer.render(scene, camera);
    const out = copyCanvas(renderer.domElement);
    renderer.setPixelRatio(pr);
    layout();
    return out;
  }
  // Live camera: the video frame (mirrored, cropped like the screen) with the mask on top.
  renderer.render(scene, camera);
  const src = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const g = out.getContext('2d');
  g.save();
  g.translate(out.width, 0);
  g.scale(-1, 1);
  g.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);
  g.restore();
  g.drawImage(src, 0, 0);
  return out;
}
function brand(g, w, h) {
  const u = Math.min(w, h) / 100;
  const band = Math.max(60, u * 17);
  const grad = g.createLinearGradient(0, h - band * 1.7, 0, h);
  grad.addColorStop(0, 'rgba(6,14,22,0)');
  grad.addColorStop(1, 'rgba(6,14,22,.86)');
  g.fillStyle = grad;
  g.fillRect(0, h - band * 1.7, w, band * 1.7);
  const lh = band * 0.5, lw = (lh * 480) / 176, pad = Math.max(14, u * 4);
  if (logo.complete && logo.naturalWidth) g.drawImage(logo, pad, h - pad - lh, lw, lh);
  // on the right the mask's name in the site's big serif, and under it where to find it
  g.fillStyle = '#fff';
  g.textAlign = 'right';
  g.textBaseline = 'alphabetic';
  g.font = `400 ${Math.round(lh * 0.62)}px "Instrument Serif", Georgia, serif`;
  g.fillText(MASK_NAME, w - pad, h - pad - lh * 0.47);
  g.font = `500 ${Math.round(lh * 0.27)}px Inter, system-ui, sans-serif`;
  g.fillText(BRAND_URL, w - pad, h - pad - lh * 0.06);
}
function flash() {
  if (reduceMotion) return;
  const f = document.createElement('div');
  f.className = 'mk-flash';
  stage.appendChild(f);
  setTimeout(() => f.remove(), 400);
}

let resultURL = null, resultFile = null, saving = false;
async function takePhoto() {
  if (saving || $('result').open) return; // saving a big photo can take a moment on phones
  saving = true;
  // the photo's lettering, if the page hasn't needed it yet (it waits at most a moment)
  if (document.fonts) await Promise.race([
    Promise.all([document.fonts.load('400 40px "Instrument Serif"'), document.fonts.load('500 20px Inter')]),
    new Promise((r) => setTimeout(r, 400)),
  ]).catch(() => {});
  const out = snapshot();
  brand(out.getContext('2d'), out.width, out.height);
  flash();
  const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.92));
  saving = false;
  if (!blob) { showToast('Sorry, the photo couldn\'t be saved. Please try again.'); return; }
  if (resultURL) URL.revokeObjectURL(resultURL);
  resultURL = URL.createObjectURL(blob);
  resultFile = new File([blob], 'sunbird-gini-raksha.jpg', { type: 'image/jpeg' });
  $('resultImg').src = resultURL;
  $('saveBtn').href = resultURL;
  // the main button (the yellow one) is Share where the device can share a photo, else Save
  const share = !!(navigator.canShare && navigator.canShare({ files: [resultFile] }));
  $('shareBtn').hidden = !share;
  $('saveBtn').classList.toggle('gold', !share);
  $('result').showModal();
  track('mask_photo_taken');
}

// ------------------------------------------------------------------ main loop
let last = performance.now(), emitAcc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (stage.dataset.mode === 'intro') {
    if (!onScreen) { last = now; return; }
    drift();
  }
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  U.time.value = now / 1000;
  const mode = stage.dataset.mode;
  if (mode === 'intro') idle(now / 1000);
  else if (mode === 'camera') trackFrame(now);

  const open = Math.min(1, Math.max(0, (jawRaw - 0.08) / 0.42));
  jawOpen += (open - jawOpen) * Math.min(1, dt * 18);
  if (jaw) jaw.position.y = jaw.userData.y - jawOpen * JAW_DROP;
  // the wings swing forward as the mouth opens, and stir a little
  for (const w of wings) w.g.rotation.y = w.side * (WING_REST - WING_OPEN * jawOpen + (reduceMotion ? 0 : Math.sin(now / 520 + w.side) * (0.03 + 0.05 * fireAmt)));

  // a smaller fire on the first screen, where it only shows what's coming
  // (once lit, it stays lit until the mouth is well closed, so it doesn't flicker)
  const want = mask.visible && (fireOn || jawOpen > (fireAmt > 0.3 ? 0.35 : 0.55)) ? (mode === 'intro' ? 0.85 : 1) : 0;
  fireAmt += (want - fireAmt) * Math.min(1, dt * (want ? 8 : 3));
  if (fireAmt > 0.6 && mode === 'camera') firedOnce = true;
  U.fire.value = fireAmt;
  if (glow) glow.material.opacity = fireAmt * 0.7;
  if (mask.visible && fireAmt > 0.05) {
    emitAcc += fireAmt * 300 * dt;
    while (emitAcc >= 1) { emit(cur.s * (mode === 'intro' ? 0.72 : 1)); emitAcc -= 1; }
  }
  updateParticles(dt);
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ buttons
$('startCam').addEventListener('click', startCamera);
$('pickPhoto').addEventListener('click', () => $('photoInput').click());
$('photoInput').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (file) usePhoto(file);
});
$('closeBtn').addEventListener('click', closeLive);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('result').open) closeLive(); });
$('shutter').addEventListener('click', takePhoto);
$('fireBtn').addEventListener('click', () => setFire(!fireOn));
$('againBtn').addEventListener('click', () => $('result').close());
$('saveBtn').addEventListener('click', () => track('mask_photo_saved'));
$('shareBtn').addEventListener('click', async () => {
  try {
    await navigator.share({ files: [resultFile], text: `${SHARE_TEXT} ${pageURL}` });
    track('mask_photo_shared');
  } catch (e) { /* the person closed the share sheet */ }
});
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => {
    const r = d.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside || e.target.hasAttribute('data-close')) d.close();
  });
}

layout();
requestAnimationFrame(frame);
buildMask().catch((e) => {
  console.error(e);
  showToast('The mask couldn\'t load. Please refresh the page.');
});
