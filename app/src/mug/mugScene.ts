// Floating mug — the brand metaphor as a toy: the Handle is the person, the coffee is the work,
// and when you tip it too far it spills and leaves rings on the drafting paper.
//
// Plain Three.js, dynamically imported by <FloatingMug/> so the landing bundle never pays for it.
// Liquid is a world-horizontal disc clipped to the mug's interior in the fragment shader; a
// spill is "the liquid plane is above the lowest point of the rim". Deterministic for QA:
// pump(n, dt) advances the simulation without requestAnimationFrame.
import * as THREE from 'three';

export type MugTheme = 'light' | 'dark';

export interface MugSceneOptions {
  theme: MugTheme;
  reducedMotion: boolean;
}

export interface MugStats {
  ready: boolean;
  frames: number;
  spills: number;        // spill events (a spill starts when liquid crosses the rim after a dry spell)
  droplets: number;      // airborne droplets right now
  landed: number;        // droplets that hit the paper
  stains: number;
  rings: number;
  fill: number;          // 0..1
  tilt: number;          // rad, combined
  spilling: boolean;
  triangles: number;
  calls: number;
}

export interface MugScene {
  setTheme(t: MugTheme): void;
  /** Advance n frames of dt seconds (also renders). */
  pump(n: number, dt?: number): void;
  /** Live scene references — QA/dev hook, not part of the public surface. */
  debug: { scene: THREE.Scene; renderer: THREE.WebGLRenderer; mug: THREE.Group; ceramic: THREE.MeshPhysicalMaterial; coffeeMat: THREE.MeshPhysicalMaterial; camera: THREE.PerspectiveCamera };
  /** Numeric probe of the liquid plane vs the mug — QA hook. */
  probe(): { planeNormal: [number, number, number]; mugTilt: number; liquidY: number; maxOver: number; rimLow: [number, number, number] };
  /** Force a tilt (radians) — for QA and for the "nudge" button. */
  tilt(pitch: number, roll: number): void;
  stats(): MugStats;
  dispose(): void;
}

/* ---------- studio environment: a grey room with three bright softbox panels ----------
 * Baked into a PMREM env map, so the ceramic picks up long glazed streaks and the coffee gets its
 * glint — without shipping a single light-texture table (the RectAreaLight LTC tables alone are
 * ~250 KB of JS literals). */
function buildStudioEnv() {
  const room = new THREE.Scene();
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(40, 40, 40),
    new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(0.32), side: THREE.BackSide }),
  );
  room.add(wall);
  const panel = (w: number, h: number, x: number, y: number, z: number, k: number, tint: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 1.2, 0);
    room.add(m);
  };
  panel(3, 4.5, 8, 1.6, 5.5, 22, 0xfff4e6);    // low right → the streak down the body
  panel(2.5, 3.5, -8, 6, 8, 9, 0xdfe8ff);      // left fill
  panel(1.3, 1.8, -1, 6, -6.7, 45, 0xffd9a8);  // high behind → the glint on the coffee
  return room;
}

/* ---------- mug dimensions (local units; 1 ≈ 4 cm) ---------- */
const INNER_R = 0.92;
const RIM_Y = 1.7;
const BOTTOM_Y = 0.14;           // inner floor
const HOVER_Y = 0.55;            // the mug floats this far above the paper
const MAX_FILL = 0.86;           // fraction of the interior height
const MIN_FILL = 0.22;
const GROUND_Y = 0;
const GRAVITY = 21;              // units/s² — floaty on purpose
const MAX_TILT = 1.25;           // rad, clamp for drag

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** mulberry32 — every random draw in the scene goes through this, so a QA run is reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(0xc0ffee);

function liquidY(fill: number) {
  return BOTTOM_Y + fill * (RIM_Y - BOTTOM_Y - 0.08);
}

/* ---------- materials + geometry ---------- */
function buildMug() {
  const group = new THREE.Group();

  // Closed profile: centre of the base → outer wall → lip → inner wall → inner floor.
  const profile: [number, number][] = [
    [0, 0.0], [0.6, 0.0], [0.92, 0.02], [1.0, 0.1], [1.04, 0.3], [1.09, 0.7], [1.11, 1.0], [1.09, 1.3],
    [1.05, 1.55], [1.03, 1.64], [1.01, RIM_Y], [0.94, 1.68], [INNER_R, 1.6], [INNER_R, 0.9], [INNER_R, 0.22],
    [0.64, BOTTOM_Y], [0, BOTTOM_Y],
  ];
  const body = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 80);
  body.computeVertexNormals();
  const ceramic = new THREE.MeshPhysicalMaterial({
    color: 0xefe8dc, roughness: 0.2, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.06,
    ior: 1.8, envMapIntensity: 1.0, side: THREE.DoubleSide,
  });
  const bodyMesh = new THREE.Mesh(body, ceramic);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Handle — the person. A D-shaped tube anchored into the wall on +x.
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.98, 1.42, 0), new THREE.Vector3(1.6, 1.36, 0), new THREE.Vector3(1.82, 0.88, 0),
    new THREE.Vector3(1.6, 0.42, 0), new THREE.Vector3(0.98, 0.34, 0),
  ]);
  const handleGeo = new THREE.TubeGeometry(curve, 40, 0.125, 16, false);
  const handle = new THREE.Mesh(handleGeo, ceramic);
  handle.castShadow = true;
  group.add(handle);

  return { group, ceramic };
}

/* ---------- coffee surface: horizontal disc clipped to the mug interior ---------- */
function buildCoffee() {
  const geo = new THREE.CircleGeometry(1.4, 72);
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x2a1206, roughness: 0.16, metalness: 0.0, clearcoat: 0.7, clearcoatRoughness: 0.12,
    sheen: 0.15, sheenColor: new THREE.Color(0xa06a3a), sheenRoughness: 0.45,
    envMapIntensity: 1.0, side: THREE.DoubleSide,
  });
  // Clip in mug-local space + a faint crema swirl. Cache key is mandatory or three reuses the plain program.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMugInv = { value: new THREE.Matrix4() };
    shader.uniforms.uTime = { value: 0 };
    shader.uniforms.uInnerR = { value: INNER_R - 0.006 };
    shader.uniforms.uBottomY = { value: BOTTOM_Y };
    shader.uniforms.uRimY = { value: RIM_Y };
    shader.uniforms.uCrest = { value: 0 };
    shader.uniforms.uCrestR = { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uMugInv; varying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = (uMugInv * modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uInnerR; uniform float uBottomY; uniform float uRimY; uniform float uCrest; uniform float uCrestR; varying vec3 vLocal;')
      .replace('#include <dithering_fragment>', `
        if (length(vLocal.xz) > uInnerR + uCrestR || vLocal.y < uBottomY || vLocal.y > uRimY + uCrest) discard;
        float swirl = sin(vLocal.x * 7.0 + uTime * 0.6) * cos(vLocal.z * 6.0 - uTime * 0.45);
        gl_FragColor.rgb *= 0.94 + 0.06 * swirl;
        // darker toward the wall (a hint of depth / meniscus)
        gl_FragColor.rgb *= 0.78 + 0.22 * smoothstep(uInnerR, uInnerR * 0.55, length(vLocal.xz));
        // warm grazing sheen — what makes a dark liquid read as wet
        float ndv = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
        gl_FragColor.rgb += vec3(0.30, 0.17, 0.08) * pow(1.0 - ndv, 2.6);
        #include <dithering_fragment>`);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => 'coffee-clip-v2';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2; // horizontal
  mesh.renderOrder = 2;
  return { mesh, mat };
}

/* ---------- droplets (instanced) ---------- */
interface Drop { alive: boolean; p: THREE.Vector3; v: THREE.Vector3; r: number; }
function buildDroplets(n: number) {
  const geo = new THREE.SphereGeometry(1, 8, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0x3d2210, roughness: 0.55, metalness: 0.0 });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  const drops: Drop[] = Array.from({ length: n }, () => ({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: 0.04 }));
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
  return { mesh, drops };
}

/* ---------- stains on the paper ---------- */
interface Stain { mesh: THREE.Mesh; born: number; }
function buildStainGroup() {
  const group = new THREE.Group();
  group.position.y = GROUND_Y;
  const stains: Stain[] = [];
  const blobGeo = new THREE.CircleGeometry(1, 28);
  const ringGeo = new THREE.RingGeometry(0.9, 1.0, 64);
  const washGeo = new THREE.CircleGeometry(1, 40);
  return { group, stains, blobGeo, ringGeo, washGeo };
}

export function createMugScene(canvas: HTMLCanvasElement, opts: MugSceneOptions): MugScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  // high enough to see into the cup (the coffee surface is the whole point) and far enough
  // that the paper in front of the mug — where the spills land — stays in frame
  camera.position.set(1.0, 5.6, 6.9);
  camera.lookAt(0, 0.85, 0.9);

  // Studio reflections baked to an env map (no HDR file to download) + a key light for the shadow.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(buildStudioEnv(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 1.0;

  const hemi = new THREE.HemisphereLight(0xfff6e8, 0x5a4a3a, 0.22);
  scene.add(hemi);
  // key light from above-front: the shadow lands right under the mug, soft-edged
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
  key.position.set(3.2, 6.5, 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 3;
  key.shadow.camera.near = 1; key.shadow.camera.far = 20;
  key.shadow.camera.left = -3; key.shadow.camera.right = 3; key.shadow.camera.top = 3; key.shadow.camera.bottom = -3;
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc9d8ff, 0.28);
  fill.position.set(-4, 3, -3);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-3, 3.5, -4);
  scene.add(rim);
  // The paper: only its shadow + the stains are visible (canvas is transparent).
  const shadowMat = new THREE.ShadowMaterial({ opacity: 0.22, color: 0x2a1a0c });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y;
  ground.receiveShadow = true;
  scene.add(ground);

  const contactTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(30,18,8,0.55)');
    grad.addColorStop(0.45, 'rgba(30,18,8,0.22)');
    grad.addColorStop(1, 'rgba(30,18,8,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 3.0),
    new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false, opacity: 0.55 }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.003;
  contact.renderOrder = 1;
  scene.add(contact);

  const { group: mug, ceramic } = buildMug();
  mug.position.set(0, HOVER_Y, 0);
  scene.add(mug);
  const { mesh: coffee, mat: coffeeMat } = buildCoffee();
  // the liquid gets its own, brighter reflection of the room so it reads as wet, without washing out the ceramic
  coffeeMat.envMap = envTex;
  coffeeMat.envMapIntensity = 1.0;
  scene.add(coffee);
  const dropSystem = buildDroplets(160);
  scene.add(dropSystem.mesh);
  const rivulet = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.035, 1, 10, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x3d2210, roughness: 0.3, metalness: 0.0, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
  );
  rivulet.visible = false;
  rivulet.castShadow = false;
  scene.add(rivulet);
  // a streak of coffee running down the outer wall from the lip — ties the surface to the stream
  const lipRun = new THREE.Mesh(
    new THREE.PlaneGeometry(0.11, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x2a1206, roughness: 0.25, metalness: 0.0, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
  );
  lipRun.visible = false;
  mug.add(lipRun);
  const stainSys = buildStainGroup();
  scene.add(stainSys.group);

  /* ---------- state ---------- */
  const state = {
    theme: opts.theme,
    reducedMotion: opts.reducedMotion,
    yaw: 0.35, pitch: 0, roll: 0,
    vyaw: 0, vpitch: 0, vroll: 0,
    fill: MAX_FILL,
    slosh: new THREE.Vector2(), sloshV: new THREE.Vector2(),   // liquid plane tilt (x, z)
    spilling: false, wasSpilling: false, spills: 0, landed: 0,
    time: 0, frames: 0,
    dragging: false, lastX: 0, lastY: 0,
    visible: true, running: false,
    spawnCarry: 0,
    lastTilt: 0, lastOver: 0,
  };

  /* ---------- theme ---------- */
  const stainsMatLight = new THREE.MeshBasicMaterial({ color: 0x5a3a22, transparent: true, opacity: 0.46, depthWrite: false });
  const washMatLight = new THREE.MeshBasicMaterial({ color: 0x4a2a12, transparent: true, opacity: 0.16, depthWrite: false });
  const stainsMatDark = new THREE.MeshBasicMaterial({ color: 0x8a5a30, transparent: true, opacity: 0.45, depthWrite: false });
  const washMatDark = new THREE.MeshBasicMaterial({ color: 0x8a5a30, transparent: true, opacity: 0.14, depthWrite: false });
  const ringMatLight = new THREE.MeshBasicMaterial({ color: 0x6a4426, transparent: true, opacity: 0.3, depthWrite: false });
  const ringMatDark = new THREE.MeshBasicMaterial({ color: 0x8a5a30, transparent: true, opacity: 0.3, depthWrite: false });
  let stainMat = state.theme === 'dark' ? stainsMatDark : stainsMatLight;
  let washMat = state.theme === 'dark' ? washMatDark : washMatLight;

  function setTheme(t: MugTheme) {
    state.theme = t;
    shadowMat.opacity = t === 'dark' ? 0.5 : 0.2;
    contact.material.opacity = t === 'dark' ? 0.7 : 0.5;
    shadowMat.color.set(t === 'dark' ? 0x000000 : 0x2a1a0c);
    hemi.intensity = t === 'dark' ? 0.3 : 0.22;
    scene.environmentIntensity = t === 'dark' ? 1.3 : 1.0;
    rim.intensity = t === 'dark' ? 1.1 : 0.8;
    key.intensity = t === 'dark' ? 2.0 : 2.4;
    ceramic.color.set(t === 'dark' ? 0xe2d9cb : 0xe9e1d4);
    stainMat = t === 'dark' ? stainsMatDark : stainsMatLight;
    washMat = t === 'dark' ? washMatDark : washMatLight;
    for (const s of stainSys.stains) {
      const isWash = s.mesh.userData.wash === true;
      const isRing = s.mesh.geometry === stainSys.ringGeo;
      s.mesh.material = isWash ? washMat : isRing ? (t === 'dark' ? ringMatDark : ringMatLight) : stainMat;
    }
  }
  setTheme(opts.theme);

  /* ---------- sizing ---------- */
  function resize() {
    const w = Math.max(1, canvas.clientWidth || canvas.parentElement?.clientWidth || 1);
    const h = Math.max(1, canvas.clientHeight || canvas.parentElement?.clientHeight || 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(() => resize());
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  /* ---------- pointer: rotate the model under the hand ---------- */
  const canvasPoint = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    state.dragging = true;
    const p = canvasPoint(e); state.lastX = p.x; state.lastY = p.y;
    state.vyaw = state.vpitch = state.vroll = 0;
    canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    if (!state.dragging) return;
    const p = canvasPoint(e);
    const dx = p.x - state.lastX, dy = p.y - state.lastY;
    state.lastX = p.x; state.lastY = p.y;
    const k = 0.0055;
    state.roll = clamp(state.roll + dx * k, -MAX_TILT, MAX_TILT);
    state.pitch = clamp(state.pitch + dy * k, -MAX_TILT, MAX_TILT);
    // velocity in rad/s (assume ~60 Hz while dragging; clamped so a flick is lively but bounded)
    state.vroll = clamp(dx * k * 60, -6, 6);
    state.vpitch = clamp(dy * k * 60, -6, 6);
    e.preventDefault();
  };
  const onUp = (e: PointerEvent) => {
    if (!state.dragging) return;
    state.dragging = false;
    canvas.releasePointerCapture?.(e.pointerId);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', onUp as EventListener);

  /* ---------- simulation ---------- */
  const rimLocal = Array.from({ length: 36 }, (_, i) => {
    const a = (i / 36) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * INNER_R, RIM_Y, Math.sin(a) * INNER_R);
  });
  const tmpV = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const discNormal = new THREE.Vector3(0, 0, 1);   // CircleGeometry faces +z before rotation
  const planeNormal = new THREE.Vector3(0, 1, 0);
  const spillPoint = new THREE.Vector3();
  const spillDir = new THREE.Vector3();
  const spillPointB = new THREE.Vector3();
  const spillDirB = new THREE.Vector3();
  const jetEnd = new THREE.Vector3();
  const inst = new THREE.Matrix4();
  const upVec = new THREE.Vector3(0, 1, 0);
  const tmpV2 = new THREE.Vector3();

  function spawnDroplet(intensity: number) {
    const d = dropSystem.drops.find((x) => !x.alive);
    if (!d) return;
    d.alive = true;
    d.r = 0.018 + rng() * 0.026;
    const t = rng();
    // the jet breaks up below the ribbon: droplets leave from the ribbon's end, already moving down
    d.p.copy(jetEnd).addScaledVector(spillDir, (rng() - 0.5) * 0.05);
    d.p.x += (rng() - 0.5) * 0.05; d.p.z += (rng() - 0.5) * 0.05;
    const speed = 0.9 + rng() * 0.6 * (0.6 + intensity);
    d.v.copy(spillDir).lerp(spillDirB, t * 0.5).normalize().multiplyScalar(speed * 0.35);
    d.v.y = -speed;
    d.v.x += (rng() - 0.5) * 0.15;
    d.v.z += (rng() - 0.5) * 0.15;
  }

  function addBlob(x: number, z: number, radiusScale: number, y: number) {
    const blob = new THREE.Mesh(stainSys.blobGeo, stainMat);
    blob.rotation.x = -Math.PI / 2;
    blob.rotation.z = rng() * Math.PI;
    blob.scale.set(radiusScale * (1 + rng() * 0.6), radiusScale * (0.7 + rng() * 0.5), 1);
    blob.position.set(x, y, z);
    blob.renderOrder = 3;
    blob.userData.wash = false;
    stainSys.group.add(blob);
    stainSys.stains.push({ mesh: blob, born: state.time });
  }
  function addStain(x: number, z: number, radiusScale: number, makeRing: boolean) {
    // a landing makes a little cluster of overlapping blobs — an irregular puddle, not an icon
    const n = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      addBlob(x + (rng() - 0.5) * radiusScale * 1.6, z + (rng() - 0.5) * radiusScale * 1.6,
        radiusScale * (0.5 + rng() * 0.5), 0.004 + stainSys.stains.length * 0.0004);
    }
    if (makeRing) {
      // the ring a puddle leaves at its edge: a thin, slightly oval dark line over a faint wash
      const y = 0.004 + stainSys.stains.length * 0.0004;
      const rr = radiusScale * (2.4 + rng() * 0.8);
      const wash = new THREE.Mesh(stainSys.washGeo, washMat);
      wash.rotation.x = -Math.PI / 2;
      wash.scale.set(rr * (1 + rng() * 0.12), rr * (0.9 + rng() * 0.15), 1);
      wash.position.set(x, y - 0.001, z);
      wash.renderOrder = 3;
      wash.userData.wash = true;
      stainSys.group.add(wash);
      stainSys.stains.push({ mesh: wash, born: state.time });
      const ring = new THREE.Mesh(stainSys.ringGeo, state.theme === 'dark' ? ringMatDark : ringMatLight);
      ring.rotation.x = -Math.PI / 2;
      ring.rotation.z = rng() * Math.PI;
      ring.scale.copy(wash.scale);
      ring.position.set(x, y + 0.0005, z);
      ring.renderOrder = 3;
      ring.userData.wash = false;
      stainSys.group.add(ring);
      stainSys.stains.push({ mesh: ring, born: state.time });
    }
    // cap: retire the oldest
    while (stainSys.stains.length > 90) {
      const old = stainSys.stains.shift();
      if (old) stainSys.group.remove(old.mesh);
    }
  }

  function step(dt: number) {
    state.time += dt;
    state.frames++;

    // idle float + slow drift (never while dragging)
    const bob = state.reducedMotion ? 0 : Math.sin(state.time * 1.1) * 0.06;
    if (!state.dragging) {
      state.yaw += (state.reducedMotion ? 0 : 0.12 * Math.cos(state.time * 0.3)) * dt + state.vyaw * dt;
      // spring back to upright when released, carrying momentum → overshoot → slosh
      const k = 7.5, c = 3.6;
      state.vpitch += (-k * state.pitch - c * state.vpitch) * dt;
      state.vroll += (-k * state.roll - c * state.vroll) * dt;
      state.pitch = clamp(state.pitch + state.vpitch * dt, -MAX_TILT, MAX_TILT);
      state.roll = clamp(state.roll + state.vroll * dt, -MAX_TILT, MAX_TILT);
    }
    mug.rotation.set(state.pitch, state.yaw, state.roll, 'YXZ');
    mug.position.y = HOVER_Y + bob;
    contact.position.x = mug.position.x; contact.position.z = mug.position.z;
    mug.updateMatrixWorld(true);

    // slosh: the liquid plane lags behind angular velocity (x↔roll, z↔pitch)
    const tx = clamp(-state.vroll * 0.035, -0.22, 0.22);
    const tz = clamp(state.vpitch * 0.035, -0.22, 0.22);
    state.sloshV.x += ((tx - state.slosh.x) * 38 - state.sloshV.x * 5.5) * dt;
    state.sloshV.y += ((tz - state.slosh.y) * 38 - state.sloshV.y * 5.5) * dt;
    state.slosh.x += state.sloshV.x * dt;
    state.slosh.y += state.sloshV.y * dt;
    planeNormal.set(state.slosh.x, 1, state.slosh.y).normalize();

    // liquid surface: horizontal-ish plane through the liquid centre, clipped to the interior
    const ly = liquidY(state.fill);
    tmpV.set(0, ly, 0).applyMatrix4(mug.matrixWorld);
    coffee.position.copy(tmpV);
    if (state.spilling) coffee.position.y += 0.025;   // the surface bulges over the lip as it goes
    coffee.quaternion.setFromUnitVectors(discNormal, planeNormal);
    coffee.updateMatrixWorld(true);
    const shader = coffeeMat.userData.shader as { uniforms: Record<string, THREE.IUniform> } | undefined;
    if (shader) {
      tmpM.copy(mug.matrixWorld).invert();
      (shader.uniforms.uMugInv.value as THREE.Matrix4).copy(tmpM);
      shader.uniforms.uTime.value = state.time;
      shader.uniforms.uCrest.value = state.spilling ? 0.4 : 0;   // no rim-plane cut while it pours: the surface runs over the lip
      shader.uniforms.uCrestR.value = state.spilling ? 0.12 : 0;
    }

    // spill test: the plane's height at the lowest rim point vs that rim point's height
    let minY = Infinity, minY2 = Infinity;
    for (const r of rimLocal) {
      tmpV.copy(r).applyMatrix4(mug.matrixWorld);
      const planeYHere = coffee.position.y - (planeNormal.x * (tmpV.x - coffee.position.x) + planeNormal.z * (tmpV.z - coffee.position.z)) / planeNormal.y;
      const over = planeYHere - tmpV.y;
      if (over > 0 && tmpV.y < minY) { minY2 = minY; spillPointB.copy(spillPoint); spillDirB.copy(spillDir); minY = tmpV.y; spillPoint.copy(tmpV); spillDir.copy(r).setY(0).normalize().applyQuaternion(mug.getWorldQuaternion(tmpQ)); }
      else if (over > 0 && tmpV.y < minY2) { minY2 = tmpV.y; spillPointB.copy(tmpV); spillDirB.copy(r).setY(0).normalize().applyQuaternion(mug.getWorldQuaternion(tmpQ)); }
    }
    // how far the liquid sits above the lowest rim, anywhere on the rim
    let maxOver = 0;
    for (const r of rimLocal) {
      tmpV.copy(r).applyMatrix4(mug.matrixWorld);
      const planeYHere = coffee.position.y - (planeNormal.x * (tmpV.x - coffee.position.x) + planeNormal.z * (tmpV.z - coffee.position.z)) / planeNormal.y;
      maxOver = Math.max(maxOver, planeYHere - tmpV.y);
    }
    state.lastOver = maxOver;
    state.spilling = maxOver > 0.004 && state.fill > MIN_FILL;
    if (state.spilling) {
      if (!state.wasSpilling) state.spills++;
      const intensity = clamp(maxOver / 0.35, 0.1, 1.5);
      state.spawnCarry += (70 + 150 * intensity) * dt;
      while (state.spawnCarry >= 1) { state.spawnCarry -= 1; spawnDroplet(intensity); }
      state.fill = Math.max(MIN_FILL, state.fill - 0.09 * intensity * dt);
    } else if (state.fill < MAX_FILL && Math.abs(state.pitch) < 0.5 && Math.abs(state.roll) < 0.5) {
      state.fill = Math.min(MAX_FILL, state.fill + 0.035 * dt); // quietly refills while upright
    }
    state.wasSpilling = state.spilling;

    // the rivulet hangs from the low lip while it pours
    if (state.spilling) {
      rivulet.visible = true;
      // the jet runs from the lip to just above the paper, thinning as it falls
      const len = Math.max(0.3, spillPoint.y - 0.07);
      rivulet.scale.set(1, len, 1);
      tmpV.copy(spillDir).multiplyScalar(0.45).setY(-1).normalize();   // mostly down, a little outward
      rivulet.quaternion.setFromUnitVectors(upVec, tmpV.clone().negate());
      rivulet.position.copy(spillPoint).addScaledVector(spillDir, 0.11).addScaledVector(tmpV, len * 0.5 - 0.05);
      jetEnd.copy(spillPoint).addScaledVector(spillDir, 0.11).addScaledVector(tmpV, len);
      // the runner sits on the outer wall under the pour point (mug-local)
      tmpV.copy(spillPoint).applyMatrix4(tmpM.copy(mug.matrixWorld).invert());
      const ang = Math.atan2(tmpV.z, tmpV.x);
      lipRun.visible = true;
      lipRun.position.set(Math.cos(ang) * 1.045, RIM_Y - 0.2, Math.sin(ang) * 1.045);
      lipRun.rotation.set(0, Math.PI / 2 - ang, 0);
    } else {
      rivulet.visible = false;
      lipRun.visible = false;
    }

    // droplets: gravity, land on the paper → stain
    let airborne = 0;
    for (let i = 0; i < dropSystem.drops.length; i++) {
      const d = dropSystem.drops[i];
      if (!d.alive) continue;
      d.v.y -= GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y <= GROUND_Y + d.r * 0.3) {
        d.alive = false;
        state.landed++;
        if (Math.abs(d.p.x) < 7 && Math.abs(d.p.z) < 7) {
          // every ninth landing dries into a ring — the brand mark
          const near = state.landed % 9 === 0;
          addStain(d.p.x, d.p.z, near ? 0.075 : d.r * (1.6 + rng() * 0.8), near);
        }
        inst.makeScale(0, 0, 0);
      } else {
        airborne++;
        const sp = d.v.length();
        if (sp > 0.05) tmpQ.setFromUnitVectors(upVec, tmpV2.copy(d.v).multiplyScalar(1 / sp)); else tmpQ.identity();
        inst.compose(d.p, tmpQ, tmpV.set(d.r, d.r * (1 + Math.min(sp, 4) * 0.12), d.r));
      }
      dropSystem.mesh.setMatrixAt(i, inst);
    }
    dropSystem.mesh.instanceMatrix.needsUpdate = true;

    // fade the oldest stains a little so the paper never goes solid brown
    // old stains settle lighter (per-mesh clone so shared materials are untouched)
    for (const s of stainSys.stains) {
      const age = state.time - s.born;
      if (age > 40) {
        if (!s.mesh.userData.own) { s.mesh.material = (s.mesh.material as THREE.Material).clone(); s.mesh.userData.own = true; }
        const m = s.mesh.material as THREE.MeshBasicMaterial;
        m.opacity = Math.max(0.1, m.opacity - dt * 0.012);
      }
    }

    state.lastTilt = Math.hypot(state.pitch, state.roll);
  }

  function render() {
    renderer.render(scene, camera);
  }

  let raf = 0;
  let last = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    if (!state.running) return;
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
    last = now;
    step(dt);
    render();
  }
  function start() {
    if (state.running) return;
    state.running = true; last = 0;
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    state.running = false;
    cancelAnimationFrame(raf);
  }
  const io = new IntersectionObserver(([e]) => {
    if (e.isIntersecting && document.visibilityState === 'visible') start(); else stop();
  }, { rootMargin: '200px' });
  io.observe(canvas);
  const onVis = () => (document.visibilityState === 'visible' ? start() : stop());
  document.addEventListener('visibilitychange', onVis);

  // first frame now, so the mug is there even before the observer fires
  step(1 / 60); render();

  const api: MugScene = {
    debug: { scene, renderer, mug, ceramic, coffeeMat, camera },
    setTheme,
    pump(n, dt = 1 / 60) { for (let i = 0; i < n; i++) step(dt); render(); },
    probe() {
      return {
        planeNormal: [planeNormal.x, planeNormal.y, planeNormal.z],
        mugTilt: state.lastTilt, liquidY: coffee.position.y, maxOver: state.lastOver,
        rimLow: [spillPoint.x, spillPoint.y, spillPoint.z],
      };
    },
    tilt(pitch, roll) { state.pitch = clamp(pitch, -MAX_TILT, MAX_TILT); state.roll = clamp(roll, -MAX_TILT, MAX_TILT); state.vpitch = 0; state.vroll = 0; },
    stats() {
      return {
        ready: true, frames: state.frames, spills: state.spills,
        droplets: dropSystem.drops.filter((d) => d.alive).length, landed: state.landed,
        stains: stainSys.stains.length, rings: stainSys.stains.filter((s) => s.mesh.geometry === stainSys.ringGeo).length,
        fill: state.fill, tilt: state.lastTilt, spilling: state.spilling,
        triangles: renderer.info.render.triangles, calls: renderer.info.render.calls,
      };
    },
    dispose() {
      stop(); io.disconnect(); ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onUp as EventListener);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
      });
      envTex.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
  return api;
}
