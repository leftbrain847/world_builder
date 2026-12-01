// The city as a tilt-shift diorama. A tilted orthographic camera with no yaw keeps the map maths the 2D layer uses:
// a ground point (x, y) lands at screen (ox + x*s, oy + y*s*k) with k = sin(pitch). So taps, drags, rings and labels
// on the 2D canvas above stay exactly where they were. This module only draws; it never changes the world.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const CITY3D = {
  pitchDeg: 38, // camera tilt: 90 is straight down; low enough that facades, not roofs, fill the view
  personHeight: 1.05, // in map cells; a little big, like a model railway figure, so people read on a phone
  heights: { home: 1.5, work: 2.1, civic: 3.0, tall: 2.6 }, // building heights in cells
  tilt: { band: 0.16, amount: 2.6 }, // tilt-shift: sharp band half-height (0..1 of screen) and blur strength
  shadowMap: 2048,
  maxPeople: 240,
  dprCap: 2,
};

// ---------------------------------------------------------------- painted textures (seeded: every load looks the same)
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const shade = (hex, k) => { const c = new THREE.Color(hex); c.offsetHSL(0, 0, k); return '#' + c.getHexString(); };
function texture(c, rx = 1, ry = 1, color = true) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4; if (color) t.colorSpace = THREE.SRGBColorSpace; return t; }

function brickCanvas(base, mortar) {
  const [c, g] = canvas(256, 256); g.fillStyle = mortar; g.fillRect(0, 0, 256, 256);
  for (let r = 0; r * 12 < 256; r++) for (let x = -32; x < 288; x += 32) { g.fillStyle = shade(base, (rnd() - 0.5) * 0.14); g.fillRect(x + (r % 2) * 16 + 1, r * 12 + 1, 30, 10); }
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(0,0,0,0.15)'); gr.addColorStop(0.2, 'rgba(0,0,0,0)'); gr.addColorStop(0.85, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(30,20,10,0.25)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return c;
}
// one storey of facade: a row of sash windows over wall; lit windows are drawn into a separate glow map
function facade(base, mortar, opts = {}) {
  const [c, g] = canvas(128, 128), [e, eg] = canvas(128, 128);
  g.drawImage(brickCanvas(base, mortar), 0, 0, 128, 128);
  eg.fillStyle = '#000'; eg.fillRect(0, 0, 128, 128);
  // window: frame, two panes, sill
  g.fillStyle = opts.frame ?? '#e9e1cf'; g.fillRect(36, 26, 56, 70);
  const lit = opts.lit;
  g.fillStyle = '#26323a'; g.fillRect(42, 32, 20, 58); g.fillRect(66, 32, 20, 58);
  g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(42, 32, 8, 58);
  if (lit) { eg.fillStyle = '#ffc874'; eg.fillRect(42, 32, 20, 58); eg.fillRect(66, 32, 20, 58); }
  g.fillStyle = opts.frame ?? '#e9e1cf'; g.fillRect(32, 96, 64, 6); g.fillRect(34, 20, 60, 6);
  return [c, e];
}
function cobbles() {
  const [c, g] = canvas(256, 256); g.fillStyle = '#4a453f'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 14) for (let x = -(y % 28 ? 9 : 0); x < 256; x += 18) { g.fillStyle = shade('#7a746c', (rnd() - 0.5) * 0.12); g.beginPath(); g.roundRect(x + 1, y + 1, 16, 12, 4); g.fill(); }
  return c;
}
function signTex(text, bg = '#1d1b17', fg = '#f3e6c4') {
  const [c, g] = canvas(512, 96); g.fillStyle = bg; g.fillRect(0, 0, 512, 96); g.strokeStyle = '#d9b45b'; g.lineWidth = 6; g.strokeRect(6, 6, 500, 84);
  g.font = '700 54px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fg; g.fillText(text, 256, 52);
  return texture(c);
}

const TiltShader = {
  uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2(1, 0) }, res: { value: new THREE.Vector2(1, 1) }, focus: { value: 0.55 }, band: { value: 0.16 }, amount: { value: 2.6 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 dir,res; uniform float focus,band,amount; varying vec2 vUv;
  void main(){ float b = smoothstep(band, band+.3, abs(vUv.y-focus))*amount; vec3 c = vec3(0.); float w=0.;
    for (int i=-5;i<=5;i++){ float k = exp(-float(i*i)/12.); c += texture2D(tDiffuse, vUv + dir*float(i)*b/res).rgb*k; w+=k; }
    gl_FragColor = vec4(c/w,1.); }`,
};
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 1.25 }, contrast: { value: 1.06 }, vignette: { value: 0.25 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat,contrast,vignette; varying vec2 vUv;
  void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(.299,.587,.114)); c = mix(vec3(l), c, sat); c = (c-.5)*contrast+.5; vec2 q = vUv-.5; c *= 1.-vignette*dot(q,q)*1.6; gl_FragColor = vec4(clamp(c,0.,1.),1.); }`,
};

export function createCity3D(host, world, opts) {
  seed = 1924;
  const C = { ...CITY3D, ...(opts.config ?? {}) };
  const theta = (C.pitchDeg * Math.PI) / 180, k = Math.sin(theta), kc = Math.cos(theta);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const dpr = Math.min(C.dprCap, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const el = renderer.domElement; el.className = 'city3d';
  host.insertBefore(el, host.firstChild);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0e3a34');
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const D = 150; // camera distance back along the view direction
  cam.up.set(0, kc, -k);
  let L = world.land; const W = L.w, H = L.h; // L follows whichever world object is current

  // ---- ground: grass and dirt by height, river cells recoloured as the water rises
  const ground = new THREE.PlaneGeometry(W, H, W, H); ground.rotateX(-Math.PI / 2); ground.translate(W / 2, 0, H / 2);
  const gcol = new Float32Array(ground.attributes.position.count * 3); ground.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
  const groundMesh = new THREE.Mesh(ground, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })); groundMesh.receiveShadow = true; scene.add(groundMesh);
  let lastLevel = null;
  const grass = new THREE.Color('#9bb07a'), dirt = new THREE.Color('#c9bb94'), deep = new THREE.Color('#2f5f78'), shallow = new THREE.Color('#5d93a8');
  function paintGround() {
    const p = ground.attributes.position, c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = Math.min(W - 1, Math.max(0, Math.floor(p.getX(i)))), z = Math.min(H - 1, Math.max(0, Math.floor(p.getZ(i))));
      const h = L.height[z * W + x];
      if (h < L.level) c.copy(shallow).lerp(deep, Math.min(1, (L.level - h) * 8)); else c.copy(grass).lerp(dirt, Math.min(1, h / 0.95) * 0.6);
      gcol.set([c.r, c.g, c.b], i * 3);
    }
    ground.attributes.color.needsUpdate = true;
    lastLevel = L.level;
  }
  paintGround();
  // a glossy water sheet over the river cells, so water catches the light
  const water = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: '#4f86a0', roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.0 }));
  water.rotation.x = -Math.PI / 2; water.position.set(W / 2, 0.02, H / 2); scene.add(water);

  // ---- streets: cobbled strips where the 2D map drew them
  const cob = texture(cobbles(), 1, 1);
  const streetM = (len, wid, horiz) => { const t = cob.clone(); t.needsUpdate = true; t.repeat.set(horiz ? len / 1.2 : wid / 1.2, horiz ? wid / 1.2 : len / 1.2); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }); };
  for (const x of opts.streetsX ?? []) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, H), streetM(H, 1.1, false)); m.rotation.x = -Math.PI / 2; m.position.set(x + 0.45, 0.015, H / 2); m.receiveShadow = true; scene.add(m); }
  for (const y of opts.streetsY ?? []) { const m = new THREE.Mesh(new THREE.PlaneGeometry(W - 4, 1.1), streetM(W - 4, 1.1, true)); m.rotation.x = -Math.PI / 2; m.position.set(4 + (W - 4) / 2, 0.016, y + 0.45); m.receiveShadow = true; scene.add(m); }

  // ---- buildings
  const fill = opts.placeFill ?? {}, short = opts.short ?? {};
  const facades = new Map();
  function facadeMat(col, lit) {
    const key = col + lit;
    if (!facades.has(key)) {
      const [c, e] = facade(col, '#b8a993', { lit });
      facades.set(key, new THREE.MeshStandardMaterial({ map: texture(c), emissive: new THREE.Color('#ffb85c'), emissiveMap: texture(e), emissiveIntensity: 0, roughness: 0.85 }));
    }
    return facades.get(key);
  }
  const roofM = new THREE.MeshStandardMaterial({ color: '#4a4540', roughness: 0.9 });
  const trimM = new THREE.MeshStandardMaterial({ color: '#d9cfb8', roughness: 0.8 });
  const buildings = [];
  function addBox(w, h, d, mat, x, y, z, parent = scene) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y + h / 2, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; }
  for (const p of world.places) {
    const g = new THREE.Group(); scene.add(g);
    const cx = p.x + p.w / 2, cz = p.y + p.h / 2;
    const home = p.props.includes('home'), civic = p.props.includes('civic') || p.key === 'bank' || p.key === 'clarion' || p.key === 'church';
    const open = p.key === 'park' || p.key === 'docks' || p.key === 'railyard' || p.key === 'market';
    const col = fill[p.key] ?? '#8a5a40';
    const rec = { idx: world.places.indexOf(p), p, g, front: [], fire: null };
    if (p.key === 'park') {
      const lawn = new THREE.Mesh(new THREE.BoxGeometry(p.w - 0.2, 0.08, p.h - 0.2), new THREE.MeshStandardMaterial({ color: '#5f9a4e', roughness: 1 })); lawn.position.set(cx, 0.04, cz); lawn.receiveShadow = true; g.add(lawn);
      const leaf = new THREE.MeshStandardMaterial({ color: '#3f7a3a', roughness: 0.9 }), trunk = new THREE.MeshStandardMaterial({ color: '#5a4030' });
      for (let i = 0; i < 9; i++) { const tx = p.x + 0.8 + rnd() * (p.w - 1.6), tz = p.y + 0.8 + rnd() * (p.h - 1.6); addBox(0.12, 0.6, 0.12, trunk, tx, 0, tz, g); const crown = new THREE.Mesh(new THREE.SphereGeometry(0.45 + rnd() * 0.2, 10, 8), leaf); crown.position.set(tx, 0.95, tz); crown.castShadow = true; g.add(crown); }
      const path = new THREE.Mesh(new THREE.BoxGeometry(p.w - 0.4, 0.09, 0.5), new THREE.MeshStandardMaterial({ color: '#d8c9a3' })); path.position.set(cx, 0.045, cz); g.add(path);
    } else if (p.key === 'docks') {
      addBox(p.w, 0.25, p.h, new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 0.9 }), cx, 0, cz, g);
      for (let i = 0; i < 6; i++) addBox(0.6, 0.5, 0.6, new THREE.MeshStandardMaterial({ color: ['#9a6f45', '#6a4a30', '#a8452d'][i % 3] }), p.x + 0.8 + (i % 3) * 1.4, 0.25, p.y + 1.5 + Math.floor(i / 3) * 1.4, g);
      addBox(0.2, 2.6, 0.2, new THREE.MeshStandardMaterial({ color: '#2a2622' }), p.x + p.w - 1, 0.25, p.y + 1, g); // crane
      addBox(2.2, 0.15, 0.15, new THREE.MeshStandardMaterial({ color: '#2a2622' }), p.x + p.w - 1.8, 2.7, p.y + 1, g);
    } else if (p.key === 'railyard') {
      addBox(p.w, 0.1, p.h, new THREE.MeshStandardMaterial({ color: '#6a6258', roughness: 1 }), cx, 0, cz, g);
      for (const dz of [2, 4.5]) addBox(p.w, 0.06, 0.08, new THREE.MeshStandardMaterial({ color: '#8a8a90', metalness: 0.8, roughness: 0.4 }), cx, 0.1, p.y + dz, g);
      addBox(4, 1.1, 0.9, new THREE.MeshStandardMaterial({ color: '#7a2a20', roughness: 0.7 }), cx - 0.5, 0.15, p.y + 2, g);
      addBox(2.5, 1.3, 0.9, new THREE.MeshStandardMaterial({ color: '#1d1d1f', roughness: 0.5, metalness: 0.4 }), cx + 2.6, 0.15, p.y + 2, g);
    } else if (p.key === 'market') {
      addBox(p.w, 0.1, p.h, new THREE.MeshStandardMaterial({ color: '#c9b896' }), cx, 0, cz, g);
      const awn = ['#b8352a', '#2f5a44', '#d9a43a', '#2e4a6a'];
      for (let i = 0; i < 4; i++) { const sx = p.x + 0.7 + (i % 2) * (p.w / 2), sz = p.y + 0.8 + Math.floor(i / 2) * (p.h / 2); addBox(1.6, 0.6, 1.0, new THREE.MeshStandardMaterial({ color: '#7a5a3a' }), sx + 0.4, 0.1, sz + 0.3, g); const a = addBox(1.9, 0.08, 1.3, new THREE.MeshStandardMaterial({ color: awn[i] }), sx + 0.4, 1.25, sz + 0.3, g); a.rotation.x = 0.25; }
    } else {
      const h = home ? C.heights.home : civic ? C.heights.civic : p.key === 'ironworks' ? C.heights.tall : C.heights.work;
      const lit = !home || rnd() < 0.7;
      const mat = facadeMat(civic ? '#b8ac94' : home ? shade(col, 0.12) : col, lit);
      const fm = mat.clone(); fm.map = mat.map.clone(); fm.map.needsUpdate = true; fm.emissiveMap = mat.emissiveMap.clone(); fm.emissiveMap.needsUpdate = true;
      const floors = Math.max(1, Math.round(h / 0.75));
      fm.map.repeat.set(Math.max(1, Math.round(p.w * 0.9)), floors); fm.emissiveMap.repeat.copy(fm.map.repeat);
      const side = new THREE.MeshStandardMaterial({ color: shade(civic ? '#b8ac94' : col, -0.08), roughness: 0.9 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(p.w - 0.3, h, p.h - 0.3), [side, side, roofM, roofM, fm, side]);
      body.position.set(cx, h / 2, cz); body.castShadow = body.receiveShadow = true; g.add(body);
      // roof: dark tar with a pale cornice only along the street front
      addBox(p.w - 0.3, 0.06, p.h - 0.3, roofM, cx, h, cz, g);
      addBox(p.w - 0.1, 0.16, 0.22, trimM, cx, h - 0.02, p.y + p.h - 0.18, g);
      if (home) for (let i = 0; i < p.w - 1; i++) addBox(0.25, 0.35, 0.25, new THREE.MeshStandardMaterial({ color: '#6a3a2a' }), p.x + 0.8 + i, h + 0.12, p.y + 0.8, g); // chimneys
      if (civic) { for (let i = 0; i < 3; i++) addBox((p.w - 0.3) * (0.55 - i * 0.14), 0.22, 0.6, trimM, cx, h + 0.12 + i * 0.22, p.y + p.h - 0.6, g); }
      if (p.key === 'church') { addBox(1.1, 2.2, 1.1, trimM, cx, h, cz, g); const spire = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.8, 4), new THREE.MeshStandardMaterial({ color: '#5e3b55' })); spire.position.set(cx, h + 3.1, cz); spire.rotation.y = Math.PI / 4; spire.castShadow = true; g.add(spire); }
      if (p.key === 'ironworks') for (let i = 0; i < 3; i++) addBox(0.5, 2.0, 0.5, new THREE.MeshStandardMaterial({ color: '#5a3a2e' }), p.x + 1.5 + i * 2.5, h, p.y + 1.2, g);
      if (!home) { const sign = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(p.w - 0.6, 4.5), 0.55), new THREE.MeshStandardMaterial({ map: signTex((short[p.key] ?? p.name).toUpperCase(), shade(col, -0.2)), roughness: 0.6 })); sign.position.set(cx, Math.min(h - 0.4, 1.35), p.y + p.h - 0.14); g.add(sign); }
      // an awning over the door of shops and the diner
      if (p.props.includes('food') || p.props.includes('leisure')) { const a = addBox(Math.min(p.w - 0.8, 3), 0.06, 0.6, new THREE.MeshStandardMaterial({ color: p.key === 'diner' ? '#b8352a' : '#2f5a44' }), cx, 0.95, p.y + p.h - 0.05, g); a.rotation.x = 0.3; }
      rec.front.push(fm); rec.body = body; rec.h = h;
    }
    // fire: a glow and a column of smoke while it burns
    const smoke = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 1.0, 4, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#3a3430', transparent: true, opacity: 0, depthWrite: false })); smoke.position.set(cx, 4, cz); g.add(smoke);
    rec.smoke = smoke; rec.cx = cx; rec.cz = cz;
    buildings.push(rec);
  }

  // a few fire lights that go wherever something is burning (lights cost every pixel, so never one per building)
  const firePool = Array.from({ length: C.fireLights ?? 3 }, () => { const l = new THREE.PointLight('#ff7a30', 0, 6, 2); scene.add(l); return l; });

  // ---- people: one instanced body, head and hat for the whole city (cheap on phones)
  const ph = C.personHeight;
  const bodyGeo = new THREE.CapsuleGeometry(ph * 0.16, ph * 0.42, 4, 10); bodyGeo.translate(0, ph * 0.37, 0);
  const headGeo = new THREE.SphereGeometry(ph * 0.12, 12, 10); headGeo.translate(0, ph * 0.8, 0);
  const hatGeo = new THREE.CylinderGeometry(ph * 0.1, ph * 0.14, ph * 0.08, 12); hatGeo.translate(0, ph * 0.93, 0);
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), C.maxPeople);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), C.maxPeople);
  const hats = new THREE.InstancedMesh(hatGeo, new THREE.MeshStandardMaterial({ color: '#2a2420', roughness: 0.8 }), C.maxPeople);
  for (const m of [bodies, heads, hats]) { m.castShadow = true; m.receiveShadow = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
  const skins = ['#e8c0a0', '#d9a582', '#c08a64', '#8a5a3c', '#f0cdb0'].map((c) => new THREE.Color(c));
  const tmp = new THREE.Object3D();
  const jobCols = new Map(); const jobCol = (hex) => jobCols.get(hex) ?? jobCols.set(hex, new THREE.Color(hex)).get(hex);
  const WHITE = new THREE.Color('#ffffff'), SHUT = new THREE.Color('#8a8078'), WET = new THREE.Color('#9ab8c8');
  const P = [0, 0, false, false]; // reused per person: x, y, moving, lifted

  // ---- light: sun by hour, sky fill, warm windows after dark
  const hemi = new THREE.HemisphereLight('#cfe0ff', '#6a5a40', 1.1); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffe2b8', 2.6); sun.castShadow = true;
  sun.shadow.mapSize.set(C.shadowMap, C.shadowMap); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 160 });
  sun.target.position.set(W / 2, 0, H / 2); scene.add(sun, sun.target);

  // ---- finishing: tilt-shift and a gentle grade
  const comp = new EffectComposer(renderer);
  comp.addPass(new RenderPass(scene, cam));
  comp.addPass(new OutputPass());
  const tilts = [[1, 0], [0, 1]].map((d) => { const t = new ShaderPass(TiltShader); t.uniforms.dir.value.set(...d); t.uniforms.band.value = C.tilt.band; t.uniforms.amount.value = C.tilt.amount; comp.addPass(t); return t; });
  comp.addPass(new ShaderPass(GradeShader));

  let size = [0, 0];
  function resize(w, h) {
    if (w === size[0] && h === size[1]) return; size = [w, h];
    renderer.setSize(w, h, false); el.style.width = w + 'px'; el.style.height = h + 'px';
    comp.setSize(w, h);
    for (const t of tilts) t.uniforms.res.value.set(w * dpr, h * dpr);
  }
  // the 2D view (s, ox, oy in CSS px) becomes the orthographic frustum, so both layers agree to the pixel
  function frame(view) {
    resize(Math.round(view.w), Math.round(view.h));
    cam.position.set(0, D * k, D * kc); cam.lookAt(0, 0, 0);
    cam.left = -view.ox / view.s; cam.right = (view.w - view.ox) / view.s;
    cam.top = view.oy / view.s; cam.bottom = -(view.h - view.oy) / view.s;
    cam.near = 1; cam.far = D * 2.5; cam.updateProjectionMatrix();
  }

  return {
    k, kc,
    // world-space height to screen pixels (for drawing a tag above a head)
    heightPx: (h, view) => h * kc * view.s,
    personHeight: ph,
    render(w, view, t, posOf, focusY) {
      frame(view);
      if (w.land !== L) { L = w.land; lastLevel = null; }
      if (w.land.level !== lastLevel) paintGround();
      water.material.opacity = Math.min(0.55, Math.max(0, (w.land.level - w.land.baseLevel) * 10));
      // daylight from the hour: sun arcs east to west, dims to moonlight at night
      const hour = opts.hourOf(w.tick) + (w.tick % 6) / 6;
      const day = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
      const ang = ((hour - 6) / 12) * Math.PI;
      sun.position.set(W / 2 - Math.cos(ang) * 40, 8 + day * 40, H / 2 + 24);
      // night stays readable: blue moonlight and sky fill instead of black
      sun.intensity = 0.7 + day * 2.2; sun.color.set(day < 0.15 ? '#9fb4e8' : day < 0.35 ? '#ffb27a' : '#ffe8c8');
      hemi.intensity = 0.9 + day * 0.4; hemi.color.set(day < 0.2 ? '#8aa0d8' : '#cfe0ff');
      scene.background.set(day < 0.2 ? '#0b1d1a' : '#0e3a34');
      const night = 1 - Math.min(1, day * 3);
      let fires = 0;
      for (const l of firePool) l.intensity = 0;
      for (const b of buildings) {
        b.p = w.places[b.idx] ?? b.p; // the world object is replaced on load, rebuild and shared cities
        for (const m of b.front) m.emissiveIntensity = night * 1.4;
        const burning = b.p.burning > 0, flick = burning ? 0.7 + 0.3 * Math.sin(t / 90 + b.p.id) : 0;
        if (burning && fires < firePool.length) { const l = firePool[fires++]; l.position.set(b.cx, 1.5, b.cz); l.intensity = 18 * flick; }
        b.smoke.material.opacity = burning ? 0.45 : 0; b.smoke.position.y = 4 + Math.sin(t / 700) * 0.2;
        if (b.body) b.body.material[4].color.copy(b.p.closed ? SHUT : b.p.flooded ? WET : WHITE);
      }
      // people
      let n = 0;
      for (const b of w.beings) {
        if (b.gone || n >= C.maxPeople) continue;
        const [x, y, moving, lifted] = posOf(b, P);
        if (lifted) continue;
        const bob = moving ? Math.abs(Math.sin(t / 140 + b.id)) * 0.06 : 0;
        const sc = (b.age < 16 ? 0.7 : 1) * (b.id === w.possessed ? 1.15 : 1);
        tmp.position.set(x, bob, y); tmp.rotation.set(0, 0, 0); tmp.scale.setScalar(sc); tmp.updateMatrix();
        bodies.setMatrixAt(n, tmp.matrix); heads.setMatrixAt(n, tmp.matrix); hats.setMatrixAt(n, tmp.matrix);
        bodies.setColorAt(n, jobCol(opts.jobColor(b)));
        heads.setColorAt(n, skins[b.id % skins.length]);
        n++;
      }
      for (const m of [bodies, heads, hats]) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      for (const tt of tilts) tt.uniforms.focus.value = focusY ?? 0.55;
      comp.render();
    },
    dispose() { renderer.dispose(); el.remove(); },
  };
}
