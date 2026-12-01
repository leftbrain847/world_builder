// A 1920s light truck (Model-T-era pickup), modelled from primitives with real curvature: spoked wooden wheels,
// swept fenders, brass radiator, louvred hood, open cab, plank bed. Origin at ground centre, front toward +z.
import * as THREE from 'three';

function sweep(shape, pts, steps = 40) {
  return new THREE.ExtrudeGeometry(shape, { steps, bevelEnabled: false, extrudePath: new THREE.CatmullRomCurve3(pts) });
}
function rect(w, h) { const s = new THREE.Shape(); s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2); s.lineTo(-w / 2, h / 2); s.lineTo(-w / 2, -h / 2); return s; }
function roundRect(w, h, r) { const s = new THREE.Shape(); s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r); s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2); return s; }

export function makeTruck(M, o = {}) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: o.color ?? 0x1d2420, roughness: 0.42, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.35 });
  const dusty = paint.clone(); dusty.roughness = 0.7; dusty.clearcoat = 0.15; dusty.color.multiplyScalar(1.25);
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.55 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x181614, roughness: 0.92 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb08a4a, roughness: 0.32, metalness: 1 });
  const nickel = new THREE.MeshStandardMaterial({ color: 0xc9c6bd, roughness: 0.25, metalness: 1 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.18, envMapIntensity: 1.2 });
  const wood = M.wood3, woodSpoke = M.door;
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  const track = 0.72, wb = 1.25, R = 0.38;
  // wheels
  const wheel = (x, z) => {
    const w = new THREE.Group(); w.position.set(x, R, z); g.add(w);
    const t = new THREE.Mesh(new THREE.TorusGeometry(R - 0.045, 0.05, 14, 40), rubber); t.rotation.y = Math.PI / 2; w.add(t);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R - 0.1, 0.018, 8, 40), black); rim.rotation.y = Math.PI / 2; w.add(rim);
    const felloe = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.1, R - 0.1, 0.05, 40, 1, true), woodSpoke); felloe.rotation.z = Math.PI / 2; w.add(felloe);
    for (let i = 0; i < 12; i++) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, R - 0.12, 8), woodSpoke); const a = (i / 12) * Math.PI * 2; s.position.set(0, Math.cos(a) * (R - 0.12) / 2, Math.sin(a) * (R - 0.12) / 2); s.rotation.x = a; w.add(s); }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 20), nickel); hub.rotation.z = Math.PI / 2; w.add(hub);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), brass); cap.rotation.z = -Math.sign(x) * Math.PI / 2; cap.position.x = Math.sign(x) * 0.07; w.add(cap);
    w.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; });
    return w;
  };
  const wheels = [wheel(track, wb), wheel(-track, wb), wheel(track, -wb), wheel(-track, -wb)];
  // frame + axles
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.06, 0.1, 3.3), black, s * 0.38, 0.5, -0.05);
  add(new THREE.CylinderGeometry(0.03, 0.03, track * 2, 10), black, 0, R, wb, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.04, 0.04, track * 2, 10), black, 0, R, -wb, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.12, 0.12, 0.25, 16), black, 0, R, -wb, 0, 0, Math.PI / 2); // differential
  // fenders: thin curved sheet swept over each wheel and down into the running board
  const fShape = roundRect(0.24, 0.012, 0.005);
  for (const s of [-1, 1]) {
    const fx = s * track;
    const front = [new THREE.Vector3(fx, 0.62, wb + 0.52), new THREE.Vector3(fx, 0.78, wb + 0.32), new THREE.Vector3(fx, 0.84, wb), new THREE.Vector3(fx, 0.78, wb - 0.3), new THREE.Vector3(fx, 0.6, wb - 0.5), new THREE.Vector3(fx, 0.47, wb - 0.72)];
    add(sweep(fShape, front), paint, 0, 0, 0);
    add(new THREE.BoxGeometry(0.26, 0.02, 1.05), black, fx, 0.46, 0.0);                            // running board
    add(new THREE.BoxGeometry(0.26, 0.008, 1.0), M.rubberMat || rubber, fx, 0.475, 0.0);
    const rear = [new THREE.Vector3(fx, 0.47, -wb + 0.75), new THREE.Vector3(fx, 0.62, -wb + 0.45), new THREE.Vector3(fx, 0.82, -wb + 0.12), new THREE.Vector3(fx, 0.82, -wb - 0.18), new THREE.Vector3(fx, 0.66, -wb - 0.5)];
    add(sweep(fShape, rear), paint, 0, 0, 0);
  }
  // radiator: brass shell, dark core
  add(new THREE.BoxGeometry(0.56, 0.62, 0.1), brass, 0, 0.98, wb + 0.25);
  add(new THREE.BoxGeometry(0.46, 0.52, 0.02), black, 0, 0.98, wb + 0.31);
  for (let i = 0; i < 14; i++) add(new THREE.BoxGeometry(0.46, 0.006, 0.01), nickel, 0, 0.75 + i * 0.035, wb + 0.322);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 12), brass, 0, 1.31, wb + 0.25); // filler cap
  // hood with a rounded section and louvres
  const hood = new THREE.Shape(); hood.moveTo(-0.27, 0); hood.lineTo(-0.27, 0.42); hood.quadraticCurveTo(-0.27, 0.52, -0.15, 0.53); hood.lineTo(0.15, 0.53); hood.quadraticCurveTo(0.27, 0.52, 0.27, 0.42); hood.lineTo(0.27, 0); hood.lineTo(-0.27, 0);
  const hg = new THREE.ExtrudeGeometry(hood, { depth: 0.85, bevelEnabled: false }); hg.translate(0, 0.72, wb + 0.2 - 0.85);
  add(hg, paint, 0, 0, 0);
  for (const s of [-1, 1]) for (let i = 0; i < 10; i++) add(new THREE.BoxGeometry(0.012, 0.16, 0.035), black, s * 0.272, 0.96, wb - 0.55 + i * 0.07);
  // headlamps: lathe bowls with glass
  const lampProfile = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI / 2; lampProfile.push(new THREE.Vector2(Math.sin(a) * 0.1, -Math.cos(a) * 0.08)); }
  for (const s of [-1, 1]) {
    const l = add(new THREE.LatheGeometry(lampProfile, 24), black, s * 0.42, 1.0, wb + 0.38, -Math.PI / 2, 0, 0);
    add(new THREE.CircleGeometry(0.098, 24), glass, s * 0.42, 1.0, wb + 0.381);
    add(new THREE.TorusGeometry(0.1, 0.008, 6, 24), nickel, s * 0.42, 1.0, wb + 0.382);
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6), black, s * 0.42, 0.82, wb + 0.32, 0.2, 0, 0); // lamp bracket
  }
  // cowl + cab
  const cabZ = wb - 0.75;
  add(new THREE.BoxGeometry(0.98, 0.55, 0.25), paint, 0, 0.98, cabZ);
  const cab = new THREE.Shape(); cab.moveTo(-0.5, 0); cab.lineTo(0.5, 0); cab.lineTo(0.5, 1.15); cab.lineTo(-0.5, 1.15); cab.lineTo(-0.5, 0);
  const win = new THREE.Path(); win.moveTo(-0.4, 0.55); win.lineTo(0.4, 0.55); win.lineTo(0.4, 1.02); win.lineTo(-0.4, 1.02); win.lineTo(-0.4, 0.55); cab.holes.push(win);
  const back = new THREE.ExtrudeGeometry(cab, { depth: 0.04, bevelEnabled: false }); back.translate(0, 0.72, cabZ - 1.0);
  add(back, dusty, 0, 0, 0);
  add(new THREE.BoxGeometry(1.08, 0.05, 1.2), black, 0, 1.92, cabZ - 0.45);                        // roof
  for (const [x, z] of [[-0.5, cabZ + 0.1], [0.5, cabZ + 0.1], [-0.5, cabZ - 1.0], [0.5, cabZ - 1.0]]) add(new THREE.BoxGeometry(0.04, 1.08, 0.04), black, x, 1.38, z);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.04, 0.45, 0.65), dusty, s * 0.5, 0.95, cabZ - 0.6);   // low doors
  add(new THREE.BoxGeometry(0.86, 0.4, 0.02), glass, 0, 1.3, cabZ + 0.11);                         // windscreen
  add(new THREE.BoxGeometry(0.9, 0.03, 0.03), nickel, 0, 1.1, cabZ + 0.12);
  add(new THREE.BoxGeometry(0.9, 0.12, 0.4), M.leather || black, 0, 0.92, cabZ - 0.8);              // seat
  add(new THREE.BoxGeometry(0.9, 0.42, 0.1), M.leather || black, 0, 1.12, cabZ - 0.98);
  const sw = add(new THREE.TorusGeometry(0.16, 0.012, 8, 28), black, 0.2, 1.18, cabZ - 0.2, -0.9, 0, 0);
  add(new THREE.CylinderGeometry(0.015, 0.015, 0.55, 8), black, 0.2, 1.0, cabZ - 0.05, -0.75, 0, 0);
  // bed: planks with stake sides
  const bedZ = cabZ - 1.05 - 0.85;
  add(new THREE.BoxGeometry(1.24, 0.05, 1.7), wood, 0, 0.66, bedZ);
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.04, 0.32, 1.7), wood, s * 0.62, 0.84, bedZ);
    for (let i = 0; i < 4; i++) add(new THREE.BoxGeometry(0.05, 0.38, 0.05), black, s * 0.645, 0.84, bedZ - 0.75 + i * 0.5);
  }
  add(new THREE.BoxGeometry(1.24, 0.32, 0.04), wood, 0, 0.84, bedZ - 0.85);
  add(new THREE.BoxGeometry(0.1, 0.05, 0.02), M.plate || nickel, 0, 0.62, bedZ - 0.88);
  // tail light
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12), new THREE.MeshStandardMaterial({ color: 0x7a0e0a, roughness: 0.3, emissive: 0x200000 }), -0.55, 0.62, bedZ - 0.87, Math.PI / 2, 0, 0);
  if (o.cargo) o.cargo(g, bedZ);
  g.userData.wheels = wheels;
  return g;
}
