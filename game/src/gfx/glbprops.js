// Low-poly props authored in Blender (tools/blender/props.py -> assets/models/props_roam.glb) as MeshBuilders of the
// chunk baker: the file is fetched once at import, parsed by hand (no GLTFLoader: the old GL path needs MeshBuilder
// vertices, not Three objects), meshes are cached per (prop, colours).
//   glbReady()                 -> true once props_roam.glb is parsed (false on a 404: procedural models stay)
//   glbEpoch()                 -> 0 until ready, then 1: part of the world signature (chunks rebuild when the file arrives)
//   glbHas(name)               -> the node exists
//   glbModel(name, A, B, o)    -> MeshBuilder (footprint space, y up) | null; A / B — ramps of materials 'A' / 'B';
//                                 o.rot (0..3 quarter turns about the cell centre), o.sx — no-op
// Materials are named by palette key: 'k<key>' = ramp GFX.ramps[key], 'g<key>' = the same, glowing; 'A' / 'B' = the caller's.
import { MeshBuilder } from './mesh.js';
import { ramp } from './models.js';

let nodes = null, epoch = 0;
const cache = new Map();

export const glbReady = () => nodes !== null;
export const glbEpoch = () => epoch;
export const glbHas = (name) => !!nodes && nodes.has(name);

const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function parse(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  let off = 12, json = null, bin = null;
  while (off < buf.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const body = buf.slice(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)); else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  const read = (ai) => {
    const a = json.accessors[ai], v = json.bufferViews[a.bufferView], n = NC[a.type], T = CT[a.componentType];
    const base = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || n * T.BYTES_PER_ELEMENT;
    const out = new T(a.count * n);
    if (stride === n * T.BYTES_PER_ELEMENT) return new T(bin, base, a.count * n);
    const dvb = new DataView(bin);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = a.componentType === 5126 ? dvb.getFloat32(base + i * stride + k * 4, true) : dvb.getUint16(base + i * stride + k * 2, true);
    return out;
  };
  const m = new Map();
  for (const nd of json.nodes) {
    if (nd.mesh === undefined) continue;
    const prims = json.meshes[nd.mesh].primitives.map((p) => ({
      mat: String(json.materials?.[p.material]?.name || 'k3').replace(/\.\d+$/, ''),
      pos: read(p.attributes.POSITION), nrm: p.attributes.NORMAL !== undefined ? read(p.attributes.NORMAL) : null,
      idx: p.indices !== undefined ? read(p.indices) : null,
    }));
    m.set(nd.name.replace(/\.\d+$/, ''), prims);
  }
  return m;
}

/** Fetch the file once (also callable explicitly, e.g. by tests); resolves true / false. */
export function loadProps(url = new URL('../../assets/models/props_roam.glb', import.meta.url).href) {
  loadProps.p ||= fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => { nodes = parse(b); cache.clear(); epoch = 1; return true; })
    .catch((e) => { nodes = null; console.warn('props_roam.glb:', e?.message || e); return false; });
  return loadProps.p;
}
if (typeof fetch === 'function' && typeof window !== 'undefined') loadProps();

const GLOW = new Map();
function rampOf(name, A, B) {
  if (name === 'A') return { r: A }; if (name === 'B') return { r: B };
  const k = name.slice(1);
  if (name[0] === 'g') {
    let g = GLOW.get(k);
    if (!g) { const r = ramp(k), c = r[1]; g = [c, c, c]; GLOW.set(k, g); }
    return { r: g, glow: true };
  }
  return { r: ramp(k) };
}

export function glbModel(name, A, B, o = {}) {
  if (!nodes || !nodes.has(name)) return null;
  const rot = (o.rot || 0) & 3, key = `${name}|${A?.[1]}|${B?.[1]}|${rot}`;
  let mb = cache.get(key);
  if (mb) return mb;
  mb = new MeshBuilder();
  const R = (x, z) => (rot === 0 ? [x, z] : rot === 1 ? [1 - z, x] : rot === 2 ? [1 - x, 1 - z] : [z, 1 - x]); // quarter turns about (0.5, 0.5)
  for (const p of nodes.get(name)) {
    const { r, glow } = rampOf(p.mat, A || ramp('3'), B || ramp('4'));
    const base = mb.n;
    for (let i = 0; i < p.pos.length; i += 3) {
      const [x, z] = R(p.pos[i], p.pos[i + 2]), y = p.pos[i + 1];
      let nx = p.nrm ? p.nrm[i] : 0, nz = p.nrm ? p.nrm[i + 2] : 0; const ny = p.nrm ? p.nrm[i + 1] : 1;
      if (rot) { const [rx, rz] = R(nx + 0.5, nz + 0.5); nx = rx - 0.5; nz = rz - 0.5; }
      // contact AO at the foot (like MeshBuilder.box: sides darker near the ground), none on glow
      mb.vert([x, y, z], [nx, ny, nz], r, { ao: glow ? 0 : Math.max(0, 0.5 - y * 1.6), glow });
    }
    const idx = p.idx || Array.from({ length: p.pos.length / 3 }, (_, i) => i);
    for (let i = 0; i < idx.length; i += 3) mb.tri3(base + idx[i], base + idx[i + 1], base + idx[i + 2]);
  }
  cache.set(key, mb);
  return mb;
}
