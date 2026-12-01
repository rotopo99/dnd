// 3D world map (Three.js; scenes/world-map.js draws the 2D overlay on top): the canon map (assets/world-map.jpg) on a
// terrain mesh with relief from the image (navy = flat water with a slow shimmer, land steps up from the coast; dark brown
// areas = mountains, grey-ish = hills, the rest plains; per-pixel toon hillshading from a height texture), node markers
// (Blender low-poly GLB models of assets/models/map_markers.glb, instanced by shape, outline hulls; procedural stand-ins
// while loading), route ribbons draped on the terrain (dash by kind),
// fog of war from discovered / visited nodes, a hero figurine (GLB hero of the save, a pin while loading), night light.
// One view per Three engine and context generation (built once, kept between map visits).
//   worldMap3d(E, mapSpace, imgUrl) -> V {
//     ready, setView(area, cam {x, y, z}, fitZ, maxZ), project(mx, my, h = 0) -> {x, y} (canvas px), nodeScreen(mx, my),
//     unproject(sx, sy) -> {x, y} map | null, pick(sx, sy) -> node id | null, markerPx(), heightAt(mx, my),
//     setNodes([{id, x, y, icon, frame, hover}]), setRoutes([{ax, ay, bx, by, color, w, dash, path}]),
//     setFog([{x, y, r}]), setHero(x, y, hero | null), render({night, area}), dispose() }
// Render on demand: only when the view / state / context changes, water at GFX.worldMap.q[level].waterFps.
// Numbers: data/gfx.js GFX.worldMap. 1 world unit = 1 MAP_SPACE px; world x = mx - W/2, z = my - H/2 (north = -z).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GFX } from '../data/gfx.js';
import { C } from '../ui/draw.js';
import { gfxQuality } from '../gfx/quality.js';
import { gfxPrefs } from '../gfx/settings.js';
import { loadGLB } from './models.js';
import { MODEL_DIR, assembleCharacter, heroSpec, toonify, toonRamp, disposeCharacter } from './character.js';

const G = GFX.worldMap;
const col = (k) => new THREE.Color(C[k] || k);
const views = new WeakMap(); // engine -> view
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const sstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function worldMap3d(E, MS, url) {
  let V = views.get(E);
  if (V && V.gen !== E.gen) { V.dispose(); V = null; }
  if (!V) { V = createView(E, MS, url); views.set(E, V); }
  return V;
}

// ---------------------------------------------------------------- marker shapes (height ~1, base at y = 0)
function shapes() {
  const at = (g, y, rx = 0, ry = 0) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); g.translate(0, y, 0); return g; };
  const m = (...g) => { const r = mergeGeometries(g.map((x) => x.toNonIndexed())); r.computeVertexNormals(); return r; };
  const spike = new THREE.OctahedronGeometry(0.36); spike.scale(1, 1.5, 1);
  return {
    ped: m(at(new THREE.CylinderGeometry(0.5, 0.56, 0.12, 10), 0.06)),
    tower: m(at(new THREE.CylinderGeometry(0.2, 0.28, 0.8, 6), 0.52), at(new THREE.ConeGeometry(0.32, 0.36, 6), 1.1)),
    house: m(at(new THREE.BoxGeometry(0.62, 0.4, 0.5), 0.32), at(new THREE.ConeGeometry(0.5, 0.34, 4), 0.69, 0, Math.PI / 4)),
    tent: m(at(new THREE.ConeGeometry(0.46, 0.64, 5), 0.44)),
    tree: m(at(new THREE.CylinderGeometry(0.07, 0.09, 0.26, 5), 0.25), at(new THREE.ConeGeometry(0.38, 0.74, 6), 0.75)),
    dome: m(at(new THREE.SphereGeometry(0.42, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), 0.12)),
    spike: m(at(spike, 0.66)),
    monolith: m(at(new THREE.BoxGeometry(0.24, 0.86, 0.14), 0.55)),
    mast: m(at(new THREE.CylinderGeometry(0.04, 0.05, 0.8, 5), 0.52), at(new THREE.OctahedronGeometry(0.17), 0.98)),
    buoy: m(at(new THREE.CylinderGeometry(0.22, 0.28, 0.3, 8), 0.27), at(new THREE.ConeGeometry(0.16, 0.3, 8), 0.57)),
    orb: m(at(new THREE.SphereGeometry(0.26, 10, 7), 0.4)),
    pin: m(at(new THREE.ConeGeometry(0.2, 0.7, 8), 0.35, Math.PI), at(new THREE.SphereGeometry(0.26, 10, 8), 0.82)),
  };
}

const shapeRx = G.shapeBy.map(([re, shape, icons]) => [new RegExp(re, 'i'), shape, icons]);
/** Marker shape of a node: the kind's shape, a harbour town gets the pier, names refine it (factory / bunker / cyberspace crystal). */
function shapeOf(n, kind) {
  if (n.icon === 'fog' || !n.name) return kind;
  for (const [re, shape, icons] of shapeRx) if (icons.includes(n.icon) && re.test(n.name)) return shape;
  return n.port && n.icon === 'town' ? G.portShape : kind;
}

function hullMaterial(grow) {
  const m = new THREE.MeshBasicMaterial({ color: col('0'), side: THREE.BackSide, toneMapped: false });
  m.onBeforeCompile = (s) => {
    s.uniforms.uGrow = { value: grow };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uGrow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed += normalize(normal) * uGrow;');
  };
  m.customProgramCacheKey = () => 'wmHull';
  return m;
}

const TERRAIN_VS = `varying vec2 vM; varying vec3 vW; uniform vec2 uSize;
void main() { vM = vec2(position.x / uSize.x + 0.5, position.z / uSize.y + 0.5); vW = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const TERRAIN_FS = `uniform sampler2D uMap, uMask, uFog; uniform vec3 uMute, uTint, uFogCol, uWaterCol;
uniform float uMuteK, uNight, uTintK, uNightL, uTime, uWater;
varying vec2 vM; varying vec3 vW;
void main() {
  vec3 c = mix(texture2D(uMap, vM).rgb, uMute, uMuteK);
  vec2 lm2 = texture2D(uMask, vM).rg; // r = land, g = baked hillshade (x 0.5): toon steps of the key light on the relief, height tint
  float land = lm2.r, lm = smoothstep(0.35, 0.6, land);
  c *= lm2.g * 2.0;
  float w = 1.0 - smoothstep(0.3, 0.5, land);
  float wl = sin(vW.z * 0.3 + 3.0 * sin(vW.x * 0.025 + uTime * 0.5) + uTime * 0.9); // toon wave lines
  float wv = smoothstep(0.95, 0.995, wl) * (0.5 + 0.5 * sin(vW.x * 0.035 - vW.z * 0.01 - uTime * 0.4));
  c += w * uWater * wv * uWaterCol;
  c += (1.0 - lm) * smoothstep(0.2, 0.42, land) * vec3(0.05, 0.09, 0.11); // shallows along the coast
  c = mix(c, c * uNightL * mix(vec3(1.0), uTint, uTintK), uNight);
  c = mix(c, uFogCol, texture2D(uFog, vM).a);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const RIBBON_VS = `attribute vec2 aSide; attribute float aW; attribute float aD; attribute vec2 aDash; attribute vec3 color;
uniform float uPx; varying float vD; varying vec2 vDash; varying vec3 vC;
void main() { vec3 p = position; p.xz += aSide * aW * uPx; vD = aD; vDash = aDash; vC = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`;
const RIBBON_FS = `uniform float uZ, uNight; uniform sampler2D uFog; uniform vec2 uSize; varying float vD; varying vec2 vDash; varying vec3 vC;
void main() { if (vDash.x > 0.0 && mod(vD * uZ, vDash.x + vDash.y) > vDash.x) discard;
  gl_FragColor = vec4(vC * mix(1.0, 0.8, uNight), 1.0);
  #include <colorspace_fragment>
}`;

function createView(E, MS, url) {
  const MW = MS.w, MH = MS.h;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(G.fov, 1, 1, 10000);
  const ray = new THREE.Raycaster();
  const v3 = new THREE.Vector3(), v2 = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const owned = []; // disposables
  const own = (x) => { owned.push(x); return x; };
  const V = { gen: E.gen, ready: false, area: { x: 0, y: 0, w: 1, h: 1 }, z: 1, ver: 0, frame: -1, water: 0, figV: 0 };
  const parts = {};
  let hg = null, gw = 0, gh = 0, terrain = null, qLevel = null, mask = null, mapTex = null;

  // lights (markers / figurine; the terrain shades itself with the same key direction)
  const key = new THREE.DirectionalLight(0xffffff, 2.6), hemi = new THREE.HemisphereLight(col('5'), col('3'), 1.3);
  key.position.set(...G.keyDir).multiplyScalar(100);
  scene.add(key, hemi);
  const L = new THREE.Vector3(...G.keyDir).normalize();

  // fog of war: a small canvas in map space (veil alpha, cleared around nodes)
  const fogCv = document.createElement('canvas');
  fogCv.width = Math.ceil(MW / G.fog.res); fogCv.height = Math.ceil(MH / G.fog.res);
  const fogTex = own(new THREE.CanvasTexture(fogCv));
  fogTex.flipY = false;
  let fogSig = null;

  const TU = {
    uMap: { value: null }, uMask: { value: null },  uFog: { value: fogTex }, uSize: { value: new THREE.Vector2(MW, MH) },
    uMute: { value: col('0') }, uMuteK: { value: G.mute },
    uTint: { value: col(G.night.tint) }, uTintK: { value: G.night.tintK }, uNight: { value: 0 }, uNightL: { value: G.night.light },
    uFogCol: { value: col(G.fog.color) }, uTime: { value: 0 }, uWater: { value: 1 }, uWaterCol: { value: col(G.water.color).multiplyScalar(G.water.k) },
  };
  const terrainMat = own(new THREE.ShaderMaterial({ uniforms: TU, vertexShader: TERRAIN_VS, fragmentShader: TERRAIN_FS }));
  terrainMat.toneMapped = false;

  // markers: one instanced mesh (+ hull) per shape
  const SH = shapes();
  for (const g of Object.values(SH)) own(g);
  const CAP = 160;
  const toonMat = own(new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonRamp() }));
  toonMat.toneMapped = false;
  const hullMat = own(hullMaterial(G.marker.hull));
  const inst = {};
  for (const [k, g] of Object.entries(SH)) {
    if (k === 'pin') continue;
    const m = new THREE.InstancedMesh(g, toonMat, CAP), h = new THREE.InstancedMesh(g, hullMat, CAP);
    m.count = h.count = 0; m.frustumCulled = h.frustumCulled = false;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
    inst[k] = { m, h, ids: [] };
    scene.add(h, m);
  }
  // GLB markers (tools/blender/markers.py): one geometry per shape with vertex colours (material k<key>) + aAcc (1 = accent faces take
  // the instance colour) + aGlow (g<key> materials are self-lit); the loader fills `inst` when the file arrives
  const glbMat = own(new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonRamp(), vertexColors: true }));
  glbMat.toneMapped = false;
  glbMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAcc; attribute float aGlow; varying float vGlow;')
      .replace('#include <color_vertex>', 'vColor.rgb = mix(color.rgb, instanceColor.rgb, aAcc); vGlow = aGlow;\n#ifdef USE_COLOR_ALPHA\nvColor.a = 1.0;\n#endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * vColor.rgb * 0.85;');
  };
  glbMat.customProgramCacheKey = () => 'wmGlb';
  const pinMat = own(new THREE.MeshToonMaterial({ color: col(G.figure.pin), gradientMap: toonRamp() }));
  pinMat.toneMapped = false;
  const pin = new THREE.Group();
  pin.add(new THREE.Mesh(SH.pin, hullMat), new THREE.Mesh(SH.pin, pinMat));
  scene.add(pin);
  // beacon under the hero: a flat ring + a translucent light column, so the party is found at any zoom
  const ringMat = own(new THREE.MeshBasicMaterial({ color: col(G.figure.pin), transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  const beamMat = own(new THREE.MeshBasicMaterial({ color: col(G.figure.pin), transparent: true, opacity: G.figure.beamOpacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
  const beacon = new THREE.Group();
  const ringG = own(new THREE.RingGeometry(0.82, 1, 32).rotateX(-Math.PI / 2)), ringG2 = own(new THREE.RingGeometry(0.4, 0.5, 24).rotateX(-Math.PI / 2));
  const beamG = own(new THREE.CylinderGeometry(0.12, 0.7, 1, 18, 1, true).translate(0, 0.5, 0));
  const r1 = new THREE.Mesh(ringG, ringMat), r2 = new THREE.Mesh(ringG2, ringMat), beam = new THREE.Mesh(beamG, beamMat);
  r1.position.y = r2.position.y = 0.4; beam.scale.set(1, G.figure.beam / G.figure.ring, 1);
  beacon.add(r1, r2, beam); beacon.renderOrder = 2; beam.renderOrder = 2;
  scene.add(beacon);

  const addGlb = (name, geo) => {
    const hg2 = new THREE.BufferGeometry(); // outline hull: positions only, welded, smooth normals (no cracks on flat-shaded faces)
    hg2.setAttribute('position', geo.attributes.position.clone());
    const hull = mergeVertices(hg2, 1e-4); hull.computeVertexNormals();
    own(geo); own(hull);
    const m = new THREE.InstancedMesh(geo, glbMat, CAP), h = new THREE.InstancedMesh(hull, hullMat, CAP);
    m.count = h.count = 0; m.frustumCulled = h.frustumCulled = false;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
    inst[name] = { m, h, ids: [], glb: true };
    scene.add(h, m);
  };
  loadGLB(MODEL_DIR + G.glb).then((gltf) => {
    if (V.dead) return;
    gltf.scene.traverse((o) => {
      if (!o.isMesh || !o.parent) return;
      const name = o.parent.isScene ? o.name : o.parent.name || o.name;
      (parts[name] ||= []).push(o);
    });
    for (const [name, meshes] of Object.entries(parts)) {
      const gs = meshes.map((o) => {
        // Blender suffixes duplicate material names (k4.003): stripped
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(), mat = (o.material?.name || 'kA').replace(/\.\d+$/, ''), n = g.attributes.position.count, cl = new Float32Array(n * 3);
        const key = mat.slice(1), acc = mat === 'A' ? 1 : 0, glow = mat[0] === 'g' ? 1 : 0;
        if (!acc) tmpC.set(C[key] || '#ffffff'); else tmpC.set('#ffffff');
        for (let i = 0; i < n; i++) cl.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
        g.setAttribute('aAcc', new THREE.BufferAttribute(new Float32Array(n).fill(acc), 1));
        g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n).fill(glow), 1));
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aAcc', 'aGlow'].includes(k)) g.deleteAttribute(k);
        return g;
      });
      addGlb(name, mergeGeometries(gs));
    }
    nodeSig = ''; V.ver++; V.glb = true; // redraw the markers with the new shapes
  }).catch((e) => console.warn('map markers', e?.message || e));

  // routes: one ribbon mesh (under-strokes first, then the coloured strokes)
  const RU = { uPx: { value: 1 }, uZ: { value: 1 }, uNight: { value: 0 }, uFog: { value: fogTex }, uSize: TU.uSize };
  const ribbonMat = own(new THREE.ShaderMaterial({ uniforms: RU, vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  ribbonMat.toneMapped = false;
  const ribbon = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMat);
  ribbon.frustumCulled = false; ribbon.renderOrder = 1;
  scene.add(ribbon);
  let routeSig = null;

  // hero figurine
  const fig = { key: null, C: null, root: null, failed: new Set() };

  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpC = new THREE.Color();

  // ---------------------------------------------------------------- terrain from the image
  function heightGrid(img) {
    [gw, gh] = G.grid;
    const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, gw, gh);
    const px = cx.getImageData(0, 0, gw, gh).data;
    let land = new Float32Array(gw * gh), mt = new Float32Array(gw * gh), hl = new Float32Array(gw * gh);
    for (let i = 0; i < gw * gh; i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], lum = 0.3 * r + 0.59 * g + 0.11 * b;
      const isLand = !(b > r + G.waterB && lum < G.waterLum);
      land[i] = isLand ? 1 : 0;
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, Math.max(r, g, b));
      mt[i] = isLand ? 1 - sstep(G.mtLum[0], G.mtLum[1], lum) : 0; // dark brown = mountains
      hl[i] = isLand ? 1 - sstep(G.hillSat[0], G.hillSat[1], sat) : 0; // grey-ish = hills
    }
    const blur = (a, passes) => { // box blur 3x3
      for (let p = 0; p < passes; p++) {
        const o = new Float32Array(gw * gh);
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
          let s = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < gw && Y < gh) { s += a[Y * gw + X]; n++; } }
          o[y * gw + x] = s / n;
        }
        a = o;
      }
      return a;
    };
    land = blur(land, G.blur); mt = blur(mt, 3); hl = blur(hl, 2);
    const hash = (x, y) => { const h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0; return (h % 10007) / 10007; };
    const vnoise = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };
    hg = new Float32Array(gw * gh);
    const mk = new Uint8Array(gw * gh * 4);
    let hMax = 0;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x, n = 0.65 * vnoise(x / 9, y / 9) + 0.35 * vnoise(x / 3.5 + 17, y / 3.5 + 5);
      const ridge = 1 - Math.abs(2 * (0.6 * vnoise(x / 6 + 40, y / 6 + 9) + 0.4 * vnoise(x / 2.6 + 3, y / 2.6 + 71)) - 1); // ridged noise: crests
      const k = G.noise, m = clamp01(mt[i] * 1.15), h = clamp01(hl[i]) * (1 - m);
      const elev = G.plain * (1 - k + k * 2 * n) + G.hill * h * (0.5 + n) + G.mountain * m * (0.35 + 0.65 * ridge) * (0.7 + 0.5 * n);
      hg[i] = G.sea + (G.cliff - G.sea + elev) * sstep(0.42, 0.6, land[i]);
      hMax = Math.max(hMax, hg[i]);
      mk[i * 4] = mk[i * 4 + 1] = mk[i * 4 + 2] = Math.round(clamp01(land[i]) * 255); mk[i * 4 + 3] = 255;
    }
    // hillshading baked per grid cell (the key light is fixed): the normal from the height field -> toon steps -> mask.g
    const csx = MW / gw, csz = MH / gh, hAt = (x, y) => hg[Math.max(0, Math.min(gh - 1, y)) * gw + Math.max(0, Math.min(gw - 1, x))];
    const range = hMax - G.sea;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x, gx = ((hAt(x + 1, y) - hAt(x - 1, y)) / (2 * csx)) * G.slope, gz = ((hAt(x, y + 1) - hAt(x, y - 1)) / (2 * csz)) * G.slope;
      const nl = Math.hypot(gx, 1, gz), ndl = Math.max(0, (-gx * L.x + L.y - gz * L.z) / nl);
      const st = 0.5 * sstep(G.steps[0], G.steps[0] + 0.08, ndl) + 0.5 * sstep(G.steps[1], G.steps[1] + 0.08, ndl);
      const lm = sstep(0.35, 0.6, clamp01(land[i])), hn = (hg[i] - G.sea) / range;
      const shade = lm * (G.toon[0] + (G.toon[1] - G.toon[0]) * st) * (1 + G.heightTint * (hn * 2 - 0.5)) + (1 - lm);
      mk[i * 4 + 1] = Math.round(clamp01(shade / 2) * 255);
    }
    mask = own(new THREE.DataTexture(mk, gw, gh, THREE.RGBAFormat));
    mask.magFilter = mask.minFilter = THREE.LinearFilter; mask.needsUpdate = true;
    TU.uMask.value = mask;
  }
  V.heightAt = (mx, my) => {
    if (!hg) return 0;
    const fx = clamp01(mx / MW) * (gw - 1), fy = clamp01(my / MH) * (gh - 1), x0 = Math.min(gw - 2, Math.floor(fx)), y0 = Math.min(gh - 2, Math.floor(fy));
    const tx = fx - x0, ty = fy - y0, i = y0 * gw + x0;
    return (hg[i] * (1 - tx) + hg[i + 1] * tx) * (1 - ty) + (hg[i + gw] * (1 - tx) + hg[i + gw + 1] * tx) * ty;
  };
  function buildTerrain() {
    qLevel = gfxQuality();
    const [sx, sy] = G.q[qLevel].segs;
    const geo = new THREE.PlaneGeometry(MW, MH, sx, sy).rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, V.heightAt(p.getX(i) + MW / 2, p.getZ(i) + MH / 2));
    geo.computeVertexNormals();
    if (terrain) { terrain.geometry.dispose(); terrain.geometry = geo; return; }
    terrain = new THREE.Mesh(geo, terrainMat);
    terrain.frustumCulled = false;
    scene.add(terrain);
  }
  const img = new Image();
  img.onload = () => {
    if (V.dead) return;
    heightGrid(img);
    mapTex = own(new THREE.Texture(img));
    mapTex.colorSpace = THREE.SRGBColorSpace; mapTex.flipY = false; mapTex.anisotropy = 4; mapTex.needsUpdate = true;
    TU.uMap.value = mapTex;
    buildTerrain();
    V.ready = true;
  };
  img.src = url;

  // ---------------------------------------------------------------- camera / projection
  V.setView = (area, c, fitZ, maxZ) => {
    if (!(c.z > 0) || !(area.w > 0) || !(area.h > 0)) return;
    V.area = area; V.z = c.z;
    const t = clamp01(Math.log(Math.max(1e-3, c.z / fitZ)) / Math.log(Math.max(1.0001, maxZ / fitZ)));
    const pitch = THREE.MathUtils.degToRad(G.pitch[0] + (G.pitch[1] - G.pitch[0]) * t);
    const d = area.h / (2 * c.z * Math.tan(THREE.MathUtils.degToRad(G.fov) / 2));
    const tx = c.x - MW / 2, tz = c.y - MH / 2;
    cam.aspect = area.w / area.h; cam.near = Math.max(1, d * 0.2); cam.far = d * 3 + 3000;
    cam.position.set(tx, d * Math.sin(pitch), tz + d * Math.cos(pitch));
    cam.lookAt(tx, 0, tz);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  };
  V.shapes = () => Object.entries(inst).filter(([, s]) => s.m.count).map(([k, s]) => `${k}${s.glb ? '*' : ''}:${s.m.count}`).join(' '); // debug: instanced shapes in use
  V.markerPx = () => G.marker.px * Math.pow(V.z, G.marker.grow);
  const unit = () => V.markerPx() / V.z; // world units per marker unit
  V.project = (mx, my, h = 0) => {
    v3.set(mx - MW / 2, V.heightAt(mx, my) + h, my - MH / 2).project(cam);
    const a = V.area;
    return { x: a.x + ((v3.x + 1) / 2) * a.w, y: a.y + ((1 - v3.y) / 2) * a.h };
  };
  V.nodeScreen = (mx, my) => V.project(mx, my, unit() * (0.12 + G.marker.lift));
  V.unproject = (sx, sy) => {
    const a = V.area;
    v2.set(((sx - a.x) / a.w) * 2 - 1, -(((sy - a.y) / a.h) * 2 - 1));
    ray.setFromCamera(v2, cam);
    return ray.ray.intersectPlane(plane, v3) ? { x: v3.x + MW / 2, y: v3.z + MH / 2 } : null;
  };
  V.pick = (sx, sy) => {
    const a = V.area;
    v2.set(((sx - a.x) / a.w) * 2 - 1, -(((sy - a.y) / a.h) * 2 - 1));
    ray.setFromCamera(v2, cam);
    const objs = Object.values(inst).filter((s) => s.m.count).map((s) => s.m);
    for (const h of ray.intersectObjects(objs, false)) {
      const s = Object.values(inst).find((q) => q.m === h.object);
      if (s && h.instanceId != null && s.ids[h.instanceId]) return s.ids[h.instanceId];
    }
    return null;
  };

  // ---------------------------------------------------------------- state
  let nodeSig = '';
  V.setNodes = (list) => {
    const u = unit();
    const sig = `${u.toFixed(3)}|${list.map((n) => `${n.id}${n.icon}${n.frame}${n.fac ? 1 : 0}${n.hover ? 1 : 0}${n.x | 0},${n.y | 0}`).join(';')}`;
    if (sig === nodeSig) return;
    nodeSig = sig;
    for (const s of Object.values(inst)) { s.m.count = 0; s.h.count = 0; s.ids.length = 0; }
    const put = (s, x, y, h, k, color) => {
      const i = s.m.count++;
      tmpS.setScalar(u * k * (s.glb ? G.marker.glbK : 1));
      tmpM.compose(tmpP.set(x - MW / 2, h, y - MH / 2), tmpQ.identity(), tmpS);
      s.m.setMatrixAt(i, tmpM); s.m.setColorAt(i, color);
      if (s.hullOn) { s.h.setMatrixAt(s.h.count++, tmpM); }
      return i;
    };
    const hullOn = !!G.q[gfxQuality()].hull;
    for (const s of Object.values(inst)) s.hullOn = hullOn;
    for (const n of list) {
      const [kind, ck] = G.kinds[n.icon] || G.kinds.fog, shape = shapeOf(n, kind);
      const k = n.hover ? G.marker.hover : 1, h0 = V.heightAt(n.x, n.y);
      const pi = put(inst.ped, n.x, n.y, h0, k, tmpC.set(n.frame));
      const s = inst[shape] || inst[G.fallback[shape]] || inst.orb;
      const i = put(s, n.x, n.y, h0 + 0.12 * u * k, k, tmpC.copy(s.glb && n.fac ? tmpC.set(n.frame) : col(ck)).multiplyScalar(n.hover ? 1.35 : 1));
      s.ids[i] = n.id; inst.ped.ids[pi] = n.id;
    }
    for (const s of Object.values(inst)) {
      s.m.instanceMatrix.needsUpdate = true; s.h.instanceMatrix.needsUpdate = true;
      if (s.m.instanceColor) s.m.instanceColor.needsUpdate = true;
      s.m.boundingSphere = null; // raycast bounds follow the instances (recomputed lazily)
    }
    V.ver++;
  };

  V.setRoutes = (list) => {
    const sig = `${list.map((r) => `${r.ax | 0},${r.ay | 0},${r.bx | 0},${r.by | 0}${r.color}${r.w}`).join(';')}`;
    if (sig === routeSig) return;
    routeSig = sig;
    const P = [], S2 = [], W = [], D = [], DS = [], CL = [], IX = [];
    const strip = (r, under) => {
      const dx = r.bx - r.ax, dy = r.by - r.ay, len = Math.hypot(dx, dy) || 1, n = Math.max(1, Math.ceil(len / G.ribbon.step));
      const sx = -dy / len, sy = dx / len, c = under ? col('0') : new THREE.Color(r.color);
      const w = under ? (r.w + G.ribbon.under) / 2 : r.w / 2, lift = G.ribbon.lift + (under ? 0 : 0.15);
      const base = P.length / 3;
      for (let k = 0; k <= n; k++) {
        const mx = r.ax + (dx * k) / n, my = r.ay + (dy * k) / n, h = Math.max(V.heightAt(mx, my), 0) + lift;
        for (const sd of [-1, 1]) {
          P.push(mx - MW / 2, h, my - MH / 2); S2.push(sx * sd, sy * sd); W.push(w * G.ribbon.w); D.push((len * k) / n);
          DS.push(r.dash[0] || 0, r.dash[1] || 0); CL.push(c.r, c.g, c.b);
        }
        if (k) { const a = base + (k - 1) * 2; IX.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
    };
    for (const r of list) strip(r, true);
    for (const r of list) strip(r, false);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(S2, 2));
    g.setAttribute('aW', new THREE.Float32BufferAttribute(W, 1));
    g.setAttribute('aD', new THREE.Float32BufferAttribute(D, 1));
    g.setAttribute('aDash', new THREE.Float32BufferAttribute(DS, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(CL, 3));
    g.setIndex(IX);
    ribbon.geometry.dispose(); ribbon.geometry = g;
    V.ver++;
  };

  V.setFog = (pts) => {
    const sig = pts.map((p) => `${p.x | 0},${p.y | 0},${p.r}`).join(';');
    if (sig === fogSig) return;
    fogSig = sig;
    const f = fogCv.getContext('2d'), k = 1 / G.fog.res;
    f.globalCompositeOperation = 'source-over';
    f.clearRect(0, 0, fogCv.width, fogCv.height);
    f.fillStyle = `rgba(255,255,255,${G.fog.veil})`; f.fillRect(0, 0, fogCv.width, fogCv.height);
    f.globalCompositeOperation = 'destination-out';
    for (const p of pts) {
      const x = p.x * k, y = p.y * k, r = p.r * k;
      const gr = f.createRadialGradient(x, y, r * 0.35, x, y, r);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      f.fillStyle = gr; f.beginPath(); f.arc(x, y, r, 0, Math.PI * 2); f.fill();
    }
    fogTex.needsUpdate = true;
    V.ver++;
  };

  /** Hero figurine at map point (x, y): GLB hero of the save (heroSpec), a pin while loading / on failure. */
  V.setHero = (x, y, hero) => {
    const u = unit();
    let spec = null;
    try { spec = hero ? heroSpec(hero) : null; } catch { spec = null; }
    if (spec && spec.key !== fig.key && !fig.failed.has(spec.key)) {
      const key = spec.key; fig.key = key;
      assembleCharacter(spec).then((Cc) => {
        if (V.dead || fig.key !== key) { disposeCharacter(Cc); return; }
        toonify(Cc, { tint: spec.tint, outline: true });
        Cc.inst.play?.('idle'); Cc.inst.update?.(0.35);
        Cc.root.traverse((o) => { o.frustumCulled = false; });
        if (fig.C) { fig.C.root.parent?.remove(fig.C.root); disposeCharacter(fig.C); }
        fig.C = Cc; scene.add(Cc.root); V.figV++;
      }).catch(() => { fig.failed.add(key); if (fig.key === key) fig.key = null; });
    }
    const h = Math.max(V.heightAt(x, y), 0) + 0.12 * u;
    const px = x - MW / 2 + 0.55 * u, pz = y - MH / 2 + 0.6 * u; // stands in front of the node marker
    const show = fig.C && !!hero;
    pin.visible = !show;
    pin.position.set(px, h, pz); pin.scale.setScalar(u * 0.9);
    beacon.position.set(px, h, pz); beacon.scale.setScalar(u * G.figure.ring);
    if (fig.C) {
      fig.C.root.visible = show;
      const s = (G.figure.px / V.z) * Math.pow(V.z, G.marker.grow) / (fig.C.height || 1.75);
      fig.C.root.position.set(px, h, pz); fig.C.root.scale.setScalar(s);
    }
    V.heroSig = `${px.toFixed(1)},${pz.toFixed(1)},${u.toFixed(3)},${show}`;
  };

  // ---------------------------------------------------------------- frame
  V.render = (o) => {
    if (!V.ready) return false;
    const r = E.renderer, a = V.area;
    E.use();
    E.clipTo(a);
    if (gfxQuality() !== qLevel) { buildTerrain(); V.ver++; }
    const q = G.q[qLevel], now = performance.now() / 1000;
    const night = Math.round((o.night || 0) * 100) / 100;
    let water = q.waterFps > 0 && !E.lite && !gfxPrefs().reduceMotion && !gfxPrefs().reduceFx; // software GL: static water
    if (water && now - V.water >= 1 / q.waterFps) { V.water = now; TU.uTime.value = now % 1000; } else water = false;
    const sig = `${a.x},${a.y},${a.w},${a.h}|${cam.position.x.toFixed(2)},${cam.position.y.toFixed(2)},${cam.position.z.toFixed(2)}|${night}|${V.ver}|${V.heroSig}|${V.figV}|${E.w}x${E.h}`;
    if (!water && sig === V.lastSig && r.info.render.frame === V.frame) return false; // on demand: the canvas keeps the last frame
    V.lastSig = sig;
    TU.uNight.value = night; RU.uNight.value = night;
    RU.uPx.value = 1 / V.z; RU.uZ.value = V.z;
    const lk = 1 + (G.night.light - 1) * night;
    key.intensity = 2.6 * lk; hemi.intensity = 1.3 * (1 + (0.6 - 1) * night);
    scene.background = tmpC.copy(col(G.bg)).lerp(col(G.night.bg), night).clone();
    r.setScissorTest(false);
    r.setViewport(a.x, E.h - a.y - a.h, a.w, a.h);
    r.render(scene, cam);
    r.setViewport(0, 0, E.w, E.h);
    V.frame = r.info.render.frame;
    return true;
  };

  V.dispose = () => {
    V.dead = true;
    for (const s of Object.values(inst)) { s.m.dispose(); s.h.dispose(); }
    terrain?.geometry.dispose(); ribbon.geometry.dispose();
    if (fig.C) disposeCharacter(fig.C);
    for (const x of owned) x.dispose?.();
  };
  return V;
}
