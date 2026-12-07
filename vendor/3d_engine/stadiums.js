/**
 * Stadiums: a bowl of stands round a field from a spec (specs.js, kind 'stadium'), with a crowd, floodlights, a roof,
 * video boards the game draws on, benches and goals; and lighting presets (day, late afternoon, overcast, floodlit
 * night) tuned to look right through look.js.
 *
 *   const field = buildField(fieldSpec, { device, renderer });
 *   const stadium = buildStadium(spec, { field: field.plan, device, renderer });
 *   scene.add(field.group, stadium.group);
 *   const light = lightVenue(scene, renderer, spec.light.time, stadium.plan);   // sky, sun or floodlights, environment
 *   const composer = makeComposer(renderer, scene, camera, w, h, { ao: false }, light.look);
 *   // every frame:
 *   stadium.update(dt);                   // crowd idle motion
 *   stadium.cheer(0.8);                   // 0 calm .. 1 on their feet, arms up (eases there)
 *   const b = stadium.boards[0];          // { canvas, texture, w, h, end }: draw the score, then b.texture.needsUpdate = true
 *   stadium.stats;                        // { tris, draws, budget, device, over, capacity, crowd }
 *   stadium.dispose(); light.dispose();
 *
 * The crowd costs one quad per row piece, not one per person: a shader draws every seat's fan (team colours or
 * their own clothes, skin, a bob, standing and arms up on a cheer) from a hash of the seat, and fades to a soft
 * coloured texture where a seat is smaller than a few pixels, so 60,000 fans don't shimmer on a phone. Stands,
 * towers and goals are merged per material. Phone triangle and texture budgets in STADIUM.budget.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { BUDGETS, PHONE } from './budget.js';
import { planStadium, runLength } from './stadium_plan.js';
import { resolveColor, clampToSchema } from './specs.js';

export { planStadium, bowlPath, runLength, checkStadiumSpec, STADIUM_PLAN } from './stadium_plan.js';

export const STADIUM = {
  budget: { phone: { tris: 60000, board_px: 512 }, desktop: { tris: 240000, board_px: 1024 } },
  crowd: {
    card: 1.7, // m: the height of a row's crowd card (room to stand)
    inset: 0.3, // m from a row's front edge to where the fans sit
    far: [0.35, 0.8], // seat footprint (share of a pixel per seat... see shader): blend to the soft far look between these
    clothes: [0xe8e6e1, 0x2b2b2d, 0x6b6f76, 0x3c4f7a, 0x7a3a2e, 0xb9a27a, 0x41583b, 0xd8d0b8, 0x1d1f26, 0x8b8d90], // non-team colours
    skin: [0xf1c9a5, 0xe0ac86, 0xc68a62, 0x9a6440, 0x6b4428, 0x4a2e1c],
  },
  colors: { apron: 0x4d4f52, ground: 0x3b3d3f, glass: 0x1a2430, pole: 0x9ea2a8, lamp: 0xfff6e0, bench: 0x30343a, board_frame: 0x15171a, net: 0xf2f2f2 },
  ribbon: { height: 0.9, emissive: 1.4 }, // m tall lit band on each upper tier's face
  ground_margin: 60, // m of ground round the stadium
  pole: { r: 0.7, segments: 8 },
  post: { r: 0.09, segments: 10 }, // goal uprights (m)
  board_font: 'bold {px}px "Helvetica Neue", Arial, "Liberation Sans", sans-serif',
};

/**
 * Lighting presets: a sky (three's Sky, turned into an environment map) or a night gradient, the sun or floodlights,
 * tone mapping exposure and the look.js settings that suit them.
 */
export const VENUE_LIGHT = {
  day: { sky: { turbidity: 2.2, rayleigh: 2.2, mie: 0.003, mieG: 0.8, elevation: 50, azimuth: 205 }, background: 0.55, sun: { color: 0xfff4e2, intensity: 2.6 }, hemi: { sky: 0xd2e3ff, ground: 0x4b5a3c, intensity: 0.45 }, env: 0.55, exposure: 0.62, look: { bloom: { strength: 0.12, radius: 0.4, threshold: 0.95 }, grade: { sat: 1.05, contrast: 1.06, warm: 0.02, vig: 0.22 } } },
  golden: { sky: { turbidity: 6, rayleigh: 2.4, mie: 0.005, mieG: 0.86, elevation: 14, azimuth: 250 }, background: 0.6, sun: { color: 0xffc98a, intensity: 2.4 }, hemi: { sky: 0xb9c8e8, ground: 0x4a4434, intensity: 0.8 }, env: 0.9, exposure: 0.66, look: { bloom: { strength: 0.16, radius: 0.5, threshold: 0.9 }, grade: { sat: 1.08, contrast: 1.08, warm: 0.05, vig: 0.26 } } },
  overcast: { sky: { turbidity: 18, rayleigh: 0.4, mie: 0.02, mieG: 0.6, elevation: 45, azimuth: 200 }, background: 0.5, sun: { color: 0xe8ecf2, intensity: 0.6 }, hemi: { sky: 0xdfe4ea, ground: 0x4a4f48, intensity: 1.0 }, env: 0.8, exposure: 0.85, look: { bloom: { strength: 0.08, radius: 0.4, threshold: 0.97 }, grade: { sat: 0.94, contrast: 1.03, warm: 0.0, vig: 0.2 } } },
  // studio: a flat background color, no sky or environment map, neutral white fill and one white key light with
  // shadows: light figures on a dark field read cleanly (a game's dark looks). Override `background` for another shade.
  studio: { background: 0x07080a, key: { color: 0xffffff, intensity: 2.6, elevation: 50, azimuth: 205 }, hemi: { sky: 0xffffff, ground: 0xffffff, intensity: 1.2 }, env: 0, exposure: 0.62, look: { bloom: { strength: 0.06, radius: 0.4, threshold: 0.97 }, grade: { sat: 1.0, contrast: 1.04, warm: 0.0, vig: 0.18 } } },
  night: { background: [0x05070c, 0x16202e], floods: { color: 0xf4f6ff, intensity: 0.9, count: 4, shadow: 1 }, hemi: { sky: 0x9fb2d6, ground: 0x2a3326, intensity: 0.35 }, env: 0.25, exposure: 1.0, look: { bloom: { strength: 0.32, radius: 0.55, threshold: 0.82 }, grade: { sat: 1.04, contrast: 1.1, warm: -0.01, vig: 0.32 } } },
};

const hasCanvas = () => typeof document !== 'undefined' && typeof document.createElement === 'function';
const col = (v, d) => resolveColor(v) ?? d;
const _plain = new Map();
const plain = (hex, o = {}) => { const k = `${hex}:${JSON.stringify(o)}`; if (!_plain.has(k)) { const m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85, metalness: 0, ...o }); m.name = `stadium_${hex.toString(16)}`; _plain.set(k, m); } return _plain.get(k); };

// --- geometry helpers ----------------------------------------------------------------------------------------------

/** Triangles of quads (a, b, c, d corners as [x, y, z]) with flat normals, each turned to face `want` ([x, y, z]). */
function quadSoup() {
  const pos = [], uv = [], extra = [];
  return {
    quad(a, b, c, d, want, uvs = null, row = 0) {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const flip = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0, U = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
      const tri = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3], P = [a, b, c, d];
      for (const i of tri) { pos.push(...P[i]); uv.push(...U[i]); extra.push(row); }
    },
    geometry(withRow = false) {
      if (!pos.length) return null;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      if (withRow) g.setAttribute('aRow', new THREE.Float32BufferAttribute(extra, 1));
      g.computeVertexNormals(); g.computeBoundingSphere(); return g;
    },
  };
}
const at = (p, o, y) => [p.x + p.nx * o, y, p.z + p.nz * o];
/** Sweep a profile segment (offset o0 at height y0 to o1 at y1) along every run: one quad per run piece. */
function sweep(soup, runs, o0, y0, o1, y1, want, uvFn = null, row = 0) {
  for (const run of runs) {
    let s = 0;
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1], b = run[i], len = Math.hypot(b.x + b.nx * o0 - a.x - a.nx * o0, b.z + b.nz * o0 - a.z - a.nz * o0);
      const w = want === 'in' ? [-(a.nx + b.nx) / 2, 0, -(a.nz + b.nz) / 2] : want === 'out' ? [(a.nx + b.nx) / 2, 0, (a.nz + b.nz) / 2] : want === 'down' ? [0, -1, 0] : [0, 1, 0];
      soup.quad(at(a, o0, y0), at(b, o0, y0), at(b, o1, y1), at(a, o1, y1), w, uvFn ? uvFn(s, s + len) : null, row);
      s += len;
    }
  }
}

// --- the crowd shader ----------------------------------------------------------------------------------------------

const CROWD_VERT_DECL = 'attribute float aRow;\nvarying float vRow;\nvarying vec2 vCrowd;\n';
const CROWD_VERT_BODY = 'vRow = aRow; vCrowd = uv;\n';
const CROWD_FRAG_DECL = /* glsl */`
varying float vRow;
varying vec2 vCrowd;
uniform float uTime, uCheer, uFill, uHome, uTeamShare, uMotion, uSeatW, uCardH, uFar0, uFar1;
uniform vec3 uHomeColor, uAwayColor, uSeatColor;
uniform vec3 uClothes[10];
uniform vec3 uSkin[6];
float ch(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float box(vec2 p, vec2 c, vec2 h, float r) { vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
`;
const CROWD_FRAG_BODY = /* glsl */`
{
  float u = vCrowd.x / uSeatW, seat = floor(u), fu = (fract(u) - 0.5) * uSeatW; // metres across the seat
  float y = vCrowd.y * uCardH;
  vec2 id = vec2(seat, vRow);
  float h0 = ch(id), h1 = ch(id + 17.3), h2 = ch(id + 41.7), h3 = ch(id + 7.1);
  float block = ch(floor(id / vec2(14.0, 6.0)) + 3.3); // fans sit in groups: a block is mostly one team
  bool home = (block < uHome) ? (h3 < 0.92) : (h3 < 0.12);
  vec3 team = home ? uHomeColor : uAwayColor;
  vec3 shirt = h1 < uTeamShare ? team * (0.85 + 0.3 * h2) : uClothes[int(h2 * 9.99)];
  vec3 skin = uSkin[int(h1 * 5.99)];
  bool present = h0 < uFill;
  // motion: a slow bob and sway; on a cheer some stand and raise their arms
  float t = uTime * (0.7 + 0.6 * h2) + h0 * 40.0;
  float standing = clamp((uCheer - 0.25 - 0.5 * h3) * 3.0, 0.0, 1.0);
  float lift = standing * 0.42 + uMotion * 0.025 * sin(t * 1.3) + uCheer * 0.05 * abs(sin(t * 6.0 + h1 * 6.0));
  float sway = uMotion * 0.035 * sin(t * 0.9 + h3 * 6.0);
  vec2 p = vec2(fu - sway, y - lift);
  float headY = 1.02 + 0.08 * h2, dHead = length(p - vec2(0.0, headY)) - 0.105;
  float dBody = box(p, vec2(0.0, 0.72), vec2(0.17 + 0.03 * h1, 0.24), 0.07);
  float arms = standing * step(0.45, h1);
  float dArm = min(box(p, vec2(-0.2, headY + 0.08), vec2(0.035, 0.22 * arms + 0.001), 0.03), box(p, vec2(0.2, headY + 0.08), vec2(0.035, 0.22 * arms + 0.001), 0.03));
  if (arms < 0.5) dArm = 1.0;
  float dSeat = box(vec2(fu, y), vec2(0.0, 0.62), vec2(0.2, 0.2), 0.04); // an empty seat's back
  float fw = max(fwidth(vCrowd.x) / uSeatW, 1e-4);
  float far = smoothstep(uFar0, uFar1, fw);
  vec3 c; float a;
  if (present) {
    float d = min(min(dHead, dBody), dArm);
    float aa = max(fwidth(y), 1e-4);
    a = 1.0 - smoothstep(-aa, aa, d);
    c = dHead < min(dBody, dArm) ? skin : (dArm < dBody ? mix(shirt, skin, 0.5) : shirt);
  } else {
    a = 1.0 - smoothstep(0.0, 0.01, dSeat); c = uSeatColor;
  }
  // far away: a soft band in the block's average colour, no per-seat detail to shimmer
  vec3 avg = mix(mix(home ? uHomeColor : uAwayColor, uClothes[3], 1.0 - uTeamShare) * 0.9, uSeatColor, 1.0 - uFill);
  float band = (1.0 - smoothstep(1.05 + 0.4 * uCheer, 1.25 + 0.4 * uCheer, y)) * step(0.3, y);
  c = mix(c, mix(avg, c, 0.35), far);
  a = mix(a, band, far);
  if (a < 0.5) discard;
  diffuseColor.rgb = c;
}
`;

function crowdMaterial(spec, cfg) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: THREE.DoubleSide }); m.name = 'stadium_crowd';
  const C = STADIUM.crowd, cl = (hex) => new THREE.Color(hex);
  const u = {
    uTime: { value: 0 }, uCheer: { value: 0 }, uFill: { value: spec.crowd.fill }, uHome: { value: spec.crowd.home }, uTeamShare: { value: spec.crowd.colors },
    uMotion: { value: spec.crowd.motion }, uSeatW: { value: spec.bowl.seat_width }, uCardH: { value: C.card }, uFar0: { value: C.far[0] }, uFar1: { value: C.far[1] },
    uHomeColor: { value: cl(col(spec.crowd.home_color, 0x14305e)) }, uAwayColor: { value: cl(col(spec.crowd.away_color, 0x8c1d24)) }, uSeatColor: { value: cl(col(spec.bowl.seats, 0x24324f)) },
    uClothes: { value: C.clothes.map(cl) }, uSkin: { value: C.skin.map(cl) },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${CROWD_VERT_DECL}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${CROWD_VERT_BODY}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${CROWD_FRAG_DECL}`).replace('#include <map_fragment>', CROWD_FRAG_BODY);
  };
  m.customProgramCacheKey = () => 'stadium_crowd';
  return { material: m, uniforms: u };
}

// --- boards --------------------------------------------------------------------------------------------------------

/** The default board picture: the stadium's name on a dark screen (the game redraws it). */
export function drawBoardDefault(canvas, text = '') {
  const x = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#10161f'); g.addColorStop(1, '#070a0e'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  x.fillStyle = '#e9eef5'; x.textAlign = 'center'; x.textBaseline = 'middle';
  let px = Math.round(h * 0.42); x.font = STADIUM.board_font.replace('{px}', px);
  const tw = x.measureText(text).width; if (tw > w * 0.9) { px = Math.max(8, Math.floor((px * w * 0.9) / tw)); x.font = STADIUM.board_font.replace('{px}', px); }
  x.fillText(text, w / 2, h / 2);
}

// --- the builder ---------------------------------------------------------------------------------------------------

/**
 * Build a stadium. opts: { field: a field plan (planField / field.plan; sizes the bowl), device, renderer,
 * boardText (the default board picture's words), stands (default true; false: no bowl: no ground, apron, stands,
 * crowd, roof, lights, boards or benches, only the goals, while `plan` is the full plan so cameras rig the same) }.
 */
export function buildStadium(input, opts = {}) {
  const spec = clampToSchema({ ...(input || {}), kind: 'stadium' }), device = opts.device || (PHONE ? 'phone' : 'desktop');
  const plan = planStadium(spec, opts.field || null, { device }), S = STADIUM, budget = S.budget[device] || S.budget.desktop;
  const group = new THREE.Group(); group.name = `stadium_${spec.id}`;
  const own = []; let tris = 0, draws = 0;
  const add = (geo, mat, name, { shadow = true, receive = true } = {}) => {
    if (!geo) return null; const m = new THREE.Mesh(geo, mat); m.name = name; m.castShadow = shadow; m.receiveShadow = receive; group.add(m);
    tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3; draws++; return m;
  };
  const B = spec.bowl, runs = plan.runs, stands = opts.stands !== false;
  const concrete = plain(col(B.color, 0x8e9094)), seats = plain(col(B.seats, 0x24324f), { roughness: 0.7 });

  const parts = { steel: [], lamps: [], roof: [] };
  let cm = null, lampMat = null;
  if (stands) {
    // the ground round everything, and the apron between the turf and the pitch wall (just under the turf)
    {
      const r = plan.back + B.setback + S.ground_margin, T = opts.field?.turf || { minX: -37.2, maxX: 37.2, minZ: -64, maxZ: 64 };
      add(new THREE.PlaneGeometry((T.maxX - T.minX) + 2 * r, (T.maxZ - T.minZ) + 2 * r).rotateX(-Math.PI / 2).translate(0, -0.03, 0), plain(S.colors.ground, { roughness: 1 }), 'stadium_ground', { shadow: false });
      const apron = quadSoup(); sweep(apron, runs, -B.setback - 0.01, -0.012, 0, -0.012, 'up');
      add(apron.geometry(), plain(S.colors.apron, { roughness: 0.95 }), 'stadium_apron', { shadow: false });
    }
    // stands: treads (seats), risers, the pitch wall, tier faces, soffits, suites, back walls
    const treads = quadSoup(), walls = quadSoup(), glass = quadSoup(), ribbon = quadSoup(), crowd = quadSoup();
    let rowId = 0;
    plan.tiers.forEach((t, ti) => {
      if (ti === 0) sweep(walls, runs, 0, 0, 0, t.base, 'in'); // the pitch wall
      else {
        const below = plan.tiers[ti - 1], F = 2.4, under = t.base - F;
        sweep(walls, runs, t.front, under, t.front, t.base, 'in'); // the tier's face
        sweep(ribbon, runs, t.front - 0.02, t.base - F * 0.5 - S.ribbon.height / 2, t.front - 0.02, t.base - F * 0.5 + S.ribbon.height / 2, 'in');
        sweep(walls, runs, t.front, under, t.back, under, 'down'); // its underside
        const ySuite = below.top + 1.2; // suites at the back of the tier below, up to the underside
        if (under > ySuite) { sweep(walls, runs, below.back, below.top, below.back, ySuite, 'in'); sweep(glass, runs, below.back + 0.3, ySuite, below.back + 0.3, under, 'in'); }
      }
      for (let r = 0; r < t.rows; r++) {
        const o = t.front + r * B.row_depth, y = t.base + r * t.rise;
        sweep(treads, runs, o, y, o + B.row_depth, y, 'up');
        if (r > 0) sweep(walls, runs, o, y - t.rise, o, y, 'in'); // riser
        const oc = o + S.crowd.inset;
        sweep(crowd, runs, oc, y, oc, y + S.crowd.card, 'in', (s0, s1) => [[s0 + oc * 0, 0], [s1, 0], [s1, 1], [s0, 1]], rowId++);
      }
      sweep(walls, runs, t.back, t.top, t.back, t.top + (ti === plan.tiers.length - 1 ? 1.2 : 0.4), 'in'); // back rail / parapet
    });
    const top = plan.tiers.at(-1);
    sweep(walls, runs, top.back + 0.3, 0, top.back + 0.3, plan.height, 'out'); // the outer wall
    sweep(walls, runs, top.back, plan.height, top.back + 0.3, plan.height, 'up');
    add(treads.geometry(), seats, 'stadium_seats');
    add(walls.geometry(), concrete, 'stadium_concrete');
    add(glass.geometry(), plain(S.colors.glass, { roughness: 0.15, metalness: 0.6 }), 'stadium_suites', { shadow: false });
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: col(B.ribbon, 0x14305e), emissiveIntensity: S.ribbon.emissive, roughness: 0.5 }); ribbonMat.name = 'stadium_ribbon'; own.push(ribbonMat);
    add(ribbon.geometry(), ribbonMat, 'stadium_ribbon', { shadow: false });
    cm = crowdMaterial(spec); own.push(cm.material);
    add(crowd.geometry(true), cm.material, 'stadium_crowd', { shadow: false });

    // roof canopy, lamp heads, towers
    lampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: S.colors.lamp, emissiveIntensity: spec.light.time === 'night' ? 6 : 0.6, roughness: 0.4 }); lampMat.name = 'stadium_lamps'; own.push(lampMat);
    if (plan.roof) {
      const R = plan.roof, rs = quadSoup();
      sweep(rs, runs, R.from, R.y, R.to, R.y, 'down'); sweep(rs, runs, R.from, R.y + 1.2, R.to, R.y + 1.2, 'up'); sweep(rs, runs, R.from, R.y, R.from, R.y + 1.2, 'in');
      parts.roof.push(rs.geometry());
      // columns from the back of the stands up to the roof
      const cols = []; for (const run of runs) for (let i = 0; i < run.length; i += Math.max(1, Math.floor(run.length / 10))) cols.push(run[i]);
      for (const p of cols) parts.steel.push(new THREE.CylinderGeometry(0.5, 0.5, R.y - plan.height + 2, 6).translate(...at(p, R.to - 0.5, (R.y + plan.height) / 2)));
    }
    const towerHead = new THREE.BoxGeometry(12, 6, 0.8);
    for (const L of plan.lights) {
      const dir = new THREE.Vector3(L.aim.x - L.x, L.aim.y - L.y, L.aim.z - L.z).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir), m4 = new THREE.Matrix4().compose(new THREE.Vector3(L.x, L.y, L.z), q, new THREE.Vector3(1, 1, 1));
      if (spec.lights.kind === 'towers') {
        parts.steel.push(new THREE.CylinderGeometry(S.pole.r * 0.7, S.pole.r, L.y, S.pole.segments).translate(L.x, L.y / 2, L.z));
        parts.steel.push(towerHead.clone().applyMatrix4(m4));
        parts.lamps.push(new THREE.PlaneGeometry(11, 5).translate(0, 0, 0.45).applyMatrix4(m4));
      } else {
        parts.lamps.push(new THREE.PlaneGeometry(6, 1.2).translate(0, 0, 0.1).applyMatrix4(m4));
        if (!plan.roof) parts.steel.push(new THREE.BoxGeometry(6.4, 1.6, 0.4).applyMatrix4(m4));
      }
    }
  }
  // goals
  const goalMat = plain(col(spec.goals.color, 0xf2d43a), { roughness: 0.45, metalness: 0.2 }), goalParts = [], netParts = [];
  const P = S.post;
  for (const g of plan.goals) {
    const rot = new THREE.Matrix4().makeRotationY(g.facing).setPosition(g.x, 0, g.z), hw = g.width / 2;
    const cyl = (r, h, x, y, z, rx = 0, rz = 0) => new THREE.CylinderGeometry(r, r, h, P.segments).rotateX(rx).rotateZ(rz).translate(x, y, z).applyMatrix4(rot);
    if (g.kind === 'posts') {
      // a gooseneck: a padded post behind the line, an arm forward over the line, the crossbar and two uprights
      goalParts.push(cyl(P.r * 1.8, g.crossbar - 0.5, 0, (g.crossbar - 0.5) / 2, -g.depth));
      goalParts.push(cyl(P.r * 1.2, g.depth, 0, g.crossbar - 0.4, -g.depth / 2, Math.PI / 2));
      goalParts.push(cyl(P.r * 1.2, 0.4, 0, g.crossbar - 0.2, 0));
      goalParts.push(cyl(P.r, g.width, 0, g.crossbar, 0, 0, Math.PI / 2));
      for (const s of [-1, 1]) goalParts.push(cyl(P.r * 0.8, g.upright, s * hw, g.crossbar + g.upright / 2, 0));
    } else if (g.kind === 'net') {
      for (const s of [-1, 1]) goalParts.push(cyl(P.r * 0.7, g.crossbar, s * hw, g.crossbar / 2, 0));
      goalParts.push(cyl(P.r * 0.7, g.width, 0, g.crossbar, 0, 0, Math.PI / 2));
      const n = quadSoup(), d = -g.depth, v = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(rot).toArray();
      n.quad(v(-hw, g.crossbar, 0), v(hw, g.crossbar, 0), v(hw, 0, d), v(-hw, 0, d), [0, 1, 0]);
      for (const s of [-1, 1]) n.quad(v(s * hw, 0, 0), v(s * hw, g.crossbar, 0), v(s * hw, 0, d), v(s * hw, 0, d), [s, 0, 0]);
      netParts.push(n.geometry());
    }
  }
  if (goalParts.length) add(mergeGeometries(goalParts.map((g) => g.toNonIndexed())), goalMat, 'stadium_goals');
  if (netParts.length) { const nm = new THREE.MeshStandardMaterial({ color: S.colors.net, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, roughness: 1 }); own.push(nm); add(mergeGeometries(netParts), nm, 'stadium_nets', { shadow: false }); }
  // benches
  const benchParts = (stands ? plan.benches : []).map((b) => new THREE.BoxGeometry(b.length, 0.9, 0.7).translate(0, 0.45, 0).rotateY(b.facing).translate(b.x, 0, b.z));
  if (benchParts.length) add(mergeGeometries(benchParts), plain(S.colors.bench, { roughness: 0.6 }), 'stadium_benches');
  if (parts.roof.length) add(mergeGeometries(parts.roof), plain(col(spec.roof.color, 0xd8dadd), { roughness: 0.7 }), 'stadium_roof');
  if (parts.steel.length) add(mergeGeometries(parts.steel.map((g) => (g.index ? g.toNonIndexed() : g))), plain(S.colors.pole, { roughness: 0.5, metalness: 0.5 }), 'stadium_steel');
  if (parts.lamps.length) add(mergeGeometries(parts.lamps), lampMat, 'stadium_lamp_heads', { shadow: false });

  // video boards: a frame and a screen showing a canvas the game draws on
  const boards = [];
  for (const b of stands ? plan.boards : []) {
    const frame = new THREE.BoxGeometry(b.w + 1, b.h + 1, 1.2).translate(0, 0, -0.7);
    const legs = b.open ? [-1, 1].map((s) => new THREE.BoxGeometry(0.8, b.y - b.h / 2, 0.8).translate(s * b.w * 0.3, -(b.y - b.h / 2) / 2 - b.h / 2, -0.7)) : [new THREE.BoxGeometry(b.w * 0.6, 2, 2).translate(0, -b.h / 2 - 1, -1)];
    const geo = mergeGeometries([frame, ...legs].map((g) => g.toNonIndexed())).rotateY(b.facing).translate(b.x, b.y, b.z);
    add(geo, plain(S.colors.board_frame, { roughness: 0.6 }), `stadium_board_${b.end}`);
    let canvas = null, texture = null;
    if (hasCanvas()) {
      canvas = document.createElement('canvas'); canvas.width = budget.board_px; canvas.height = Math.max(16, Math.round(budget.board_px * b.h / b.w));
      drawBoardDefault(canvas, opts.boardText ?? '');
      texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.userData.keep = true; texture.anisotropy = 4; own.push(texture);
    }
    const sm = new THREE.MeshBasicMaterial({ color: 0xffffff, map: texture, toneMapped: false }); sm.name = `stadium_screen_${b.end}`; own.push(sm);
    const screen = add(new THREE.PlaneGeometry(b.w, b.h).rotateY(b.facing).translate(b.x, b.y, b.z), sm, `stadium_screen_${b.end}`, { shadow: false, receive: false });
    boards.push({ end: b.end, w: b.w, h: b.h, canvas, texture, mesh: screen });
  }

  let cheerNow = 0, cheerTo = 0;
  const stats = { get tris() { return Math.round(tris); }, get draws() { return draws; }, budget: budget.tris, device, capacity: plan.capacity, crowd: stands ? Math.round(plan.capacity * spec.crowd.fill) : 0, get over() { return tris > budget.tris; } };
  return {
    group, plan, spec, stats, boards, crowdUniforms: cm?.uniforms ?? null, stands,
    /** Crowd idle motion and cheering: call every frame. */
    update(dt) { if (!cm) return; cm.uniforms.uTime.value += dt; cheerNow += (cheerTo - cheerNow) * (1 - Math.exp(-dt * 3)); cm.uniforms.uCheer.value = cheerNow; },
    /** 0 calm .. 1 on their feet with arms up; eases there. now: jump. */
    cheer(level, now = false) { cheerTo = Math.max(0, Math.min(1, level)); if (now && cm) { cheerNow = cheerTo; cm.uniforms.uCheer.value = cheerNow; } },
    /** Floodlight lamps on (night) or dim (day). */
    lampsOn(on) { if (lampMat) lampMat.emissiveIntensity = on ? 6 : 0.6; },
    dispose() {
      group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      for (const x of own) x.dispose();
      group.clear();
    },
  };
}

// --- lighting ------------------------------------------------------------------------------------------------------

/**
 * Light a venue: sky or night background, environment map, sun or floodlights, tone mapping; or the studio (a flat
 * background color, no environment map, one key light). preset: a VENUE_LIGHT name or object. plan: a stadium plan
 * (floodlights come from its lights; shadows cover its size). Returns { look, sun, lights, dispose } (look: settings
 * for makeComposer).
 */
export function lightVenue(scene, renderer, preset = 'day', plan = null, { device = PHONE ? 'phone' : 'desktop' } = {}) {
  const P = typeof preset === 'string' ? VENUE_LIGHT[preset] || VENUE_LIGHT.day : preset, added = [], own = [];
  const size = plan ? plan.back + 90 : 120, shadowPx = (BUDGETS[device] || BUDGETS.desktop).shadow;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = P.exposure; renderer.shadowMap.enabled = true;
  const hemi = new THREE.HemisphereLight(P.hemi.sky, P.hemi.ground, P.hemi.intensity); scene.add(hemi); added.push(hemi);
  let pmrem = null, env = null, sun = null; const lights = [];
  const shadowed = (l) => { l.castShadow = true; l.shadow.mapSize.setScalar(shadowPx); Object.assign(l.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 1, far: size * 4 }); l.shadow.bias = -0.0004; l.shadow.normalBias = 0.05; l.shadow.camera.updateProjectionMatrix(); };
  if (P.key) {
    // studio: a flat color behind everything, no environment map (nothing tints the field or the figures)
    scene.background = new THREE.Color(P.background ?? 0x000000); scene.environment = null; scene.backgroundIntensity = 1;
    const k = P.key, dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - (k.elevation ?? 50)), THREE.MathUtils.degToRad(k.azimuth ?? 205));
    sun = new THREE.DirectionalLight(k.color ?? 0xffffff, k.intensity ?? 2); sun.position.copy(dir).multiplyScalar(size * 2); shadowed(sun); scene.add(sun, sun.target); added.push(sun, sun.target); lights.push(sun);
  } else if (P.sky) {
    pmrem = new THREE.PMREMGenerator(renderer);
    const sky = new Sky(), s = P.sky, u = sky.material.uniforms; sky.scale.setScalar(1000);
    u.turbidity.value = s.turbidity; u.rayleigh.value = s.rayleigh; u.mieCoefficient.value = s.mie; u.mieDirectionalG.value = s.mieG;
    const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - s.elevation), THREE.MathUtils.degToRad(s.azimuth)); u.sunPosition.value.copy(dir);
    const skyScene = new THREE.Scene(); skyScene.add(sky);
    env = pmrem.fromScene(skyScene, 0, 0.1, 2000).texture; sky.geometry.dispose(); sky.material.dispose();
    scene.background = env; scene.environment = env; scene.backgroundIntensity = P.background ?? 1;
    sun = new THREE.DirectionalLight(P.sun.color, P.sun.intensity); sun.position.copy(dir).multiplyScalar(size * 2); shadowed(sun); scene.add(sun, sun.target); added.push(sun, sun.target); lights.push(sun);
  } else {
    // night: a dark gradient sky, floodlights from the stadium's lamp positions
    pmrem = new THREE.PMREMGenerator(renderer);
    const bgScene = new THREE.Scene(), c = new THREE.Color(), top = new THREE.Color(P.background[0]), hor = new THREE.Color(P.background[1]);
    const g = new THREE.SphereGeometry(500, 32, 16), cols = []; const pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) { const t = Math.max(0, pa.getY(i) / 500); c.copy(hor).lerp(top, Math.pow(t, 0.5)); cols.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const dome = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })); bgScene.add(dome);
    env = pmrem.fromScene(bgScene, 0, 0.1, 2000).texture; g.dispose(); dome.material.dispose();
    scene.background = env; scene.environment = env; scene.backgroundIntensity = 1;
    const spots = (plan?.lights?.length ? plan.lights : [{ x: -90, y: 50, z: -90 }, { x: 90, y: 50, z: -90 }, { x: -90, y: 50, z: 90 }, { x: 90, y: 50, z: 90 }]);
    const pick = spots.length <= P.floods.count ? spots : Array.from({ length: P.floods.count }, (_, i) => spots[Math.floor((i * spots.length) / P.floods.count)]);
    pick.forEach((s, i) => { const l = new THREE.DirectionalLight(P.floods.color, P.floods.intensity); l.position.set(s.x, s.y, s.z); if (i < P.floods.shadow) shadowed(l); scene.add(l, l.target); added.push(l, l.target); lights.push(l); });
  }
  if ('environmentIntensity' in scene) scene.environmentIntensity = P.env; // three r163+; earlier: per-material envMapIntensity
  else scene.traverse((o) => { for (const m of [].concat(o.material || [])) if (m.isMeshStandardMaterial) m.envMapIntensity = P.env; });
  if (env) own.push(env); pmrem?.dispose();
  const flat = scene.background?.isColor ? scene.background : null;
  return {
    look: { ao: { radius: 1.4, distanceExponent: 1.6, thickness: 2.5, scale: 3.2, distanceFallOff: 1.0, samples: 16 }, ...P.look },
    sun, lights, envIntensity: P.env,
    dispose() { for (const o of added) scene.remove(o); for (const t of own) t.dispose(); if (env && scene.background === env) scene.background = null; if (env && scene.environment === env) scene.environment = null; if (flat && scene.background === flat) scene.background = null; },
  };
}
