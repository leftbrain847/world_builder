// glTF from bytes, with no loader: the subset this engine's own assets use (players.py, tools/football/motions.mjs),
// parsed with three's core classes only. Nothing here can make a request: external buffers come through the caller's
// `read`, embedded ones from data: URIs or a GLB's binary chunk. Games that bundle their files and must ship no
// network code (an offline app build) load figures and motion through this; three's GLTFLoader (which carries
// FileLoader's request code) is only used by the URL defaults in src/asset_urls.js.
//
//   const { scene, animations } = await parseGltf(bytes, { read, base });   // bytes: .gltf JSON text, a GLB, or the JSON object
//
// Supported: nodes (TRS or matrix), skins (joints become Bones), triangle meshes (one primitive per node becomes the
// node; several become a group), every accessor type including normalized ints (KHR_mesh_quantization), interleaved
// buffer views, sparse accessors, animations on translation / rotation / scale (LINEAR, STEP; CUBICSPLINE keeps its
// values and plays linear). Not supported (throws): materials with textures, morph targets, cameras, lights, other
// required extensions. Meshes get a plain MeshStandardMaterial (figures set their own).
import * as THREE from 'three';

export const GLTF = {
  /** Required extensions this parser understands. */
  extensions: ['KHR_mesh_quantization'],
};

const COMPONENTS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const ATTRIBUTES = { POSITION: 'position', NORMAL: 'normal', TANGENT: 'tangent', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', COLOR_0: 'color', JOINTS_0: 'skinIndex', WEIGHTS_0: 'skinWeight' };
const PATHS = { translation: 'position', rotation: 'quaternion', scale: 'scale' };
const GLB_MAGIC = 0x46546c67;

const toBuffer = (b) => (b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

/** A data: URI's payload as bytes (base64 or percent-encoded). */
export function dataUriBytes(uri) {
  const comma = uri.indexOf(','), head = uri.slice(0, comma), body = uri.slice(comma + 1);
  if (!/;base64$/i.test(head)) return new TextEncoder().encode(decodeURIComponent(body)).buffer;
  const s = atob(body), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** Split a GLB into { json, bin }. */
export function readGlb(buf) {
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
  let json = null, bin = null;
  for (let p = 12; p < dv.byteLength;) {
    const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true), start = p + 8;
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, start, len)));
    else if (type === 0x004e4942) bin = buf.slice(start, start + len);
    p = start + len;
  }
  return { json, bin };
}

/** three's own name rules (PropertyBinding.sanitizeNodeName), unique within one file, so tracks bind as GLTFLoader's do. */
function namer() {
  const used = new Map();
  return (name) => {
    const s = THREE.PropertyBinding.sanitizeNodeName(name || ''); const n = used.get(s) || 0; used.set(s, n + 1);
    return n ? `${s}_${n}` : s;
  };
}

/**
 * Parse a glTF. data: an ArrayBuffer (GLB or the .gltf's JSON text), a string of JSON, or the JSON object. o: { read:
 * async (url) => ArrayBuffer for external buffers, base: what their relative URIs resolve against, bin: an
 * ArrayBuffer for buffer 0 when the caller already has it }. -> { scene, scenes, animations, json }.
 */
export async function parseGltf(data, o = {}) {
  let json, glbBin = null;
  if (typeof data === 'string') json = JSON.parse(data);
  else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    const buf = toBuffer(data);
    if (buf.byteLength >= 4 && new DataView(buf).getUint32(0, true) === GLB_MAGIC) ({ json, bin: glbBin } = readGlb(buf));
    else json = JSON.parse(new TextDecoder().decode(buf));
  } else json = data;
  for (const e of json.extensionsRequired || []) if (!GLTF.extensions.includes(e)) throw new Error(`glTF extension ${e} is not supported`);
  const buffers = await Promise.all((json.buffers || []).map(async (b, i) => {
    if (i === 0 && o.bin) return toBuffer(o.bin);
    if (b.uri == null) { if (!glbBin) throw new Error(`glTF buffer ${i} has no data`); return glbBin; }
    if (b.uri.startsWith('data:')) return dataUriBytes(b.uri);
    if (!o.read) throw new Error(`glTF buffer ${b.uri} needs a read function`);
    return toBuffer(await o.read((o.base || '') + b.uri));
  }));
  return buildGltf(json, buffers);
}

/** The scene and clips of a glTF whose buffers are already in hand (synchronous). */
export function buildGltf(json, buffers) {
  const views = json.bufferViews || [], accessorsDef = json.accessors || [];
  const cache = new Map(), interleaved = new Map();
  const typed = (Ctor, buf, offset, count) => new Ctor(buf, offset, count);
  const accessor = (i) => {
    if (cache.has(i)) return cache.get(i);
    const a = accessorsDef[i], Ctor = COMPONENTS[a.componentType], size = SIZES[a.type], el = Ctor.BYTES_PER_ELEMENT;
    let out;
    if (a.bufferView == null) out = { array: new Ctor(a.count * size), size, normalized: !!a.normalized };
    else {
      const v = views[a.bufferView], buf = buffers[v.buffer], offset = (v.byteOffset || 0) + (a.byteOffset || 0);
      if (v.byteStride && v.byteStride !== el * size) {
        // interleaved: one InterleavedBuffer per view and component type, as GLTFLoader builds it
        const key = `${a.bufferView}|${a.componentType}|${Math.floor((a.byteOffset || 0) / v.byteStride)}`; let ib = interleaved.get(key);
        if (!ib) {
          const start = (v.byteOffset || 0) + Math.floor((a.byteOffset || 0) / v.byteStride) * v.byteStride;
          ib = new THREE.InterleavedBuffer(typed(Ctor, buf, start, (a.count * v.byteStride) / el), v.byteStride / el); interleaved.set(key, ib);
        }
        out = { interleaved: ib, offset: ((a.byteOffset || 0) % v.byteStride) / el, size, normalized: !!a.normalized };
      } else {
        // aligned views are used in place; an unaligned one is copied
        out = { array: offset % el ? new Ctor(buf.slice(offset, offset + a.count * size * el)) : typed(Ctor, buf, offset, a.count * size), size, normalized: !!a.normalized };
      }
    }
    if (a.sparse) {
      const s = a.sparse, iv = views[s.indices.bufferView], vv = views[s.values.bufferView];
      const idx = typed(COMPONENTS[s.indices.componentType], buffers[iv.buffer], (iv.byteOffset || 0) + (s.indices.byteOffset || 0), s.count);
      const val = typed(Ctor, buffers[vv.buffer], (vv.byteOffset || 0) + (s.values.byteOffset || 0), s.count * size);
      const dense = out.interleaved ? deinterleave(out, a.count, Ctor) : new Ctor(out.array);
      for (let k = 0; k < s.count; k++) for (let c = 0; c < size; c++) dense[idx[k] * size + c] = val[k * size + c];
      out = { array: dense, size, normalized: !!a.normalized };
    }
    cache.set(i, out); return out;
  };
  const attribute = (i) => {
    const a = accessor(i);
    return a.interleaved ? new THREE.InterleavedBufferAttribute(a.interleaved, a.size, a.offset, a.normalized) : new THREE.BufferAttribute(a.array, a.size, a.normalized);
  };
  // a float copy of an accessor (normalized ints scaled to -1..1 or 0..1), for matrices and animation values
  const floats = (i) => {
    const a = accessor(i), d = accessorsDef[i], src = a.interleaved ? deinterleave(a, d.count, COMPONENTS[d.componentType]) : a.array;
    if (src instanceof Float32Array) return src;
    const out = new Float32Array(src.length), s = a.normalized ? normScale(src) : 1;
    for (let k = 0; k < src.length; k++) out[k] = a.normalized ? Math.max(src[k] / s, -1) : src[k];
    return out;
  };

  const unique = namer();
  const jointSet = new Set(); for (const s of json.skins || []) for (const j of s.joints) jointSet.add(j);
  const material = new THREE.MeshStandardMaterial();
  const nodes = (json.nodes || []).map((def, i) => {
    const name = def.name ? unique(def.name) : '';
    let obj;
    if (def.mesh != null) obj = meshOf(json.meshes[def.mesh], def.skin != null);
    else obj = jointSet.has(i) ? new THREE.Bone() : new THREE.Object3D();
    if (def.name) { obj.name = name; obj.userData.name = def.name; }
    if (def.matrix) new THREE.Matrix4().fromArray(def.matrix).decompose(obj.position, obj.quaternion, obj.scale);
    else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    return obj;
  });
  function meshOf(def, skinned) {
    const parts = def.primitives.map((p) => {
      if ((p.mode ?? 4) !== 4) throw new Error(`glTF primitive mode ${p.mode} is not supported`);
      if (p.targets) throw new Error('glTF morph targets are not supported');
      const g = new THREE.BufferGeometry();
      for (const [k, i] of Object.entries(p.attributes)) g.setAttribute(ATTRIBUTES[k] || k.toLowerCase(), attribute(i));
      if (p.indices != null) g.setIndex(attribute(p.indices));
      const m = skinned ? new THREE.SkinnedMesh(g, material) : new THREE.Mesh(g, material);
      if (skinned && g.attributes.skinWeight && !g.attributes.skinWeight.normalized) m.normalizeSkinWeights();
      return m;
    });
    if (parts.length === 1) return parts[0];
    const group = new THREE.Group(); parts.forEach((m) => group.add(m)); return group;
  }
  (json.nodes || []).forEach((def, i) => { for (const c of def.children || []) nodes[i].add(nodes[c]); });
  const scenes = (json.scenes || []).map((s) => {
    const g = new THREE.Group(); if (s.name) g.name = unique(s.name);
    for (const n of s.nodes || []) g.add(nodes[n]);
    return g;
  });
  const scene = scenes[json.scene ?? 0] || new THREE.Group();
  for (const g of scenes) g.updateMatrixWorld(true);
  // skins: bind after the hierarchy is in place, with each skin's inverse binds (identity when none)
  (json.nodes || []).forEach((def, i) => {
    if (def.skin == null) return;
    const skin = json.skins[def.skin], ibm = skin.inverseBindMatrices != null ? floats(skin.inverseBindMatrices) : null;
    const bones = skin.joints.map((j) => nodes[j]), inverses = skin.joints.map((_, k) => (ibm ? new THREE.Matrix4().fromArray(ibm, k * 16) : new THREE.Matrix4()));
    const targets = nodes[i].isGroup ? nodes[i].children : [nodes[i]];
    for (const m of targets) if (m.isSkinnedMesh) m.bind(new THREE.Skeleton(bones, inverses), m.matrixWorld);
  });
  const animations = (json.animations || []).map((a, k) => {
    const tracks = [];
    for (const ch of a.channels) {
      const s = a.samplers[ch.sampler], target = nodes[ch.target.node], prop = PATHS[ch.target.path];
      if (!target || !prop) continue;
      const times = floats(s.input); let values = floats(s.output);
      const n = SIZES[accessorsDef[s.output].type];
      if (s.interpolation === 'CUBICSPLINE') { // in-tangent, value, out-tangent per key: keep the values
        const v = new Float32Array(times.length * n);
        for (let t = 0; t < times.length; t++) for (let c = 0; c < n; c++) v[t * n + c] = values[(t * 3 + 1) * n + c];
        values = v;
      }
      const Track = prop === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
      const interp = s.interpolation === 'STEP' ? THREE.InterpolateDiscrete : THREE.InterpolateLinear;
      tracks.push(new Track(`${target.name || target.uuid}.${prop}`, Float32Array.from(times), Float32Array.from(values), interp));
    }
    return new THREE.AnimationClip(a.name || `animation_${k}`, undefined, tracks);
  });
  scene.animations = animations;
  return { scene, scenes, animations, json };
}

function normScale(a) {
  return a instanceof Int8Array ? 127 : a instanceof Uint8Array ? 255 : a instanceof Int16Array ? 32767 : a instanceof Uint16Array ? 65535 : a instanceof Uint32Array ? 4294967295 : 1;
}

function deinterleave(a, count, Ctor) {
  const ib = a.interleaved, out = new Ctor(count * a.size);
  for (let i = 0; i < count; i++) for (let c = 0; c < a.size; c++) out[i * a.size + c] = ib.array[i * ib.stride + a.offset + c];
  return out;
}
