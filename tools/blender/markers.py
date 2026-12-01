"""Low-poly world-map markers -> game/assets/models/map_markers.glb (one file, one node per marker type).
Run: tools/blender/run.sh markers.py   (then: node tools/pack-meta.mjs; python3 tools/glb2json.py game/assets/models game/assets/models/map_markers.glb)
Conventions (read by game/src/three/worldmap.js):
 - node name = marker shape id; base at y = 0 (glTF y up), footprint ~1 x 1 centred on the origin, height ~1;
 - material name = palette key: 'k<key>' fixed colour, 'g<key>' glow (unlit-ish bright), 'A' = faction accent (instance colour).
Flat-shaded boxes / pyramids / cylinders; toon shading comes from the game's ramp.
"""
import bpy, math, os, json, sys
sys.path.insert(0, os.path.dirname(__file__))
from common import MODELS, reset


class P:
    """Builder in glTF space (x, y up, z); converted to Blender (x, -z, y) at the end."""
    def __init__(self, name):
        self.name, self.v, self.f, self.m = name, [], [], []

    def poly(self, pts, mat, center):
        base = len(self.v); self.v += [tuple(p) for p in pts]
        idx = list(range(base, base + len(pts)))
        a, b, c = (self.v[i] for i in idx[:3])
        u = [b[k] - a[k] for k in range(3)]; w = [c[k] - a[k] for k in range(3)]
        n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        fc = [sum(self.v[i][k] for i in idx) / len(idx) for k in range(3)]
        if sum(n[k] * (fc[k] - center[k]) for k in range(3)) < 0: idx = idx[::-1]
        self.f.append(idx); self.m.append(mat)

    def frustum(self, cx, y0, cz, w0, d0, h, w1, d1, mat, top=None, rot=0.0, dx=0.0, dz=0.0, sides=4):
        """Box / pyramid / cone: base w0 x d0 (sides=4) or radius w0 (sides>4, d0 ignored) at y0, top w1 x d1 at y0 + h (shifted by dx, dz)."""
        if sides == 4:
            ring = lambda y, w, d, ox, oz: [(cx + ox + (sx * w / 2) * math.cos(rot) - (sz * d / 2) * math.sin(rot), y,
                                             cz + oz + (sx * w / 2) * math.sin(rot) + (sz * d / 2) * math.cos(rot)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        else:
            ring = lambda y, w, d, ox, oz: [(cx + ox + math.cos(rot + k / sides * 2 * math.pi) * w, y, cz + oz + math.sin(rot + k / sides * 2 * math.pi) * w) for k in range(sides)]
        B = ring(y0, w0, d0, 0, 0); T = ring(y0 + h, w1, d1, dx, dz)
        ctr = (cx + dx / 2, y0 + h / 2, cz + dz / 2); n = len(B)
        for k in range(n):
            j = (k + 1) % n
            if w1 < 0.001 and d1 < 0.001: self.poly([B[k], B[j], T[0]], mat, ctr)
            else: self.poly([B[k], B[j], T[j], T[k]], mat, ctr)
        if not (w1 < 0.001 and d1 < 0.001): self.poly(T, top or mat, ctr)
        self.poly(B, mat, ctr)

    def box(self, x0, y0, z0, x1, y1, z1, mat, top=None, rot=0.0, taper=None):
        t = 1.0 if taper is None else taper
        self.frustum((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, z1 - z0, y1 - y0, (x1 - x0) * t, (z1 - z0) * t, mat, top, rot)

    def cone(self, cx, y0, cz, r0, h, r1, mat, seg=6, top=None, rot=0.0):
        self.frustum(cx, y0, cz, r0, r0, h, r1, r1, mat, top, rot, sides=seg)

    def roof(self, cx, y0, cz, w, d, h, mat, rot=0.0):   # 4-sided pyramid
        self.frustum(cx, y0, cz, w, d, h, 0, 0, mat, None, rot)

    def ridge(self, cx, y0, cz, w, d, h, mat, rot=0.0):  # gabled roof (ridge along x)
        c, s = math.cos(rot), math.sin(rot)
        R = lambda x, y, z: (cx + x * c - z * s, y0 + y, cz + x * s + z * c)
        ctr = (cx, y0 + h / 2, cz)
        a, b, cc, dd = R(-w / 2, 0, -d / 2), R(w / 2, 0, -d / 2), R(w / 2, 0, d / 2), R(-w / 2, 0, d / 2)
        r0, r1 = R(-w / 2, h, 0), R(w / 2, h, 0)
        self.poly([a, b, r1, r0], mat, ctr); self.poly([cc, dd, r0, r1], mat, ctr)
        self.poly([a, r0, dd], mat, ctr); self.poly([b, cc, r1], mat, ctr); self.poly([a, b, cc, dd], mat, ctr)

    def build(self):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata([(x, -z, y) for x, y, z in self.v], [], self.f)
        me.update()
        mats = {}
        for p, name in zip(me.polygons, self.m):
            if name not in mats:
                m = bpy.data.materials.new(name); m.use_nodes = False; mats[name] = len(mats); me.materials.append(m)
            p.material_index = mats[name]; p.use_smooth = False
        o = bpy.data.objects.new(self.name, me); bpy.context.scene.collection.objects.link(o)
        return o

    def tris(self): return sum(len(f) - 2 for f in self.f)


def house(p, x, z, w=0.3, d=0.26, h=0.2, rot=0.0, wall='k4', roof='k7'):
    p.box(x - w / 2, 0, z - d / 2, x + w / 2, h, z + d / 2, wall, rot=rot)
    p.ridge(x, h, z, w * 1.12, d * 1.12, h * 0.8, roof, rot)


def town(p):
    p.box(-0.1, 0, -0.1, 0.1, 0.62, 0.1, 'k3', taper=0.8)         # tower
    p.cone(0, 0.62, 0, 0.17, 0.12, 0.17, 'k2', seg=4, rot=math.pi / 4)  # lookout
    p.roof(0, 0.74, 0, 0.3, 0.3, 0.26, 'A', rot=math.pi / 4)
    house(p, -0.3, 0.2, rot=0.2); house(p, 0.28, 0.22, w=0.28, h=0.17, rot=-0.15)
    house(p, -0.28, -0.26, w=0.26, d=0.24, h=0.16, rot=0.4, roof='A'); house(p, 0.3, -0.2, w=0.24, h=0.22, rot=-0.3)
    p.box(-0.05, 0, 0.18, 0.05, 0.1, 0.3, 'k6')


def hub(p):
    p.cone(0, 0, 0, 0.3, 0.16, 0.22, 'k3', seg=8)                 # keep: stepped tower + accent dome + flag
    p.cone(0, 0.16, 0, 0.22, 0.55, 0.15, 'k4', seg=8)
    p.cone(0, 0.71, 0, 0.2, 0.1, 0.2, 'k2', seg=8)
    p.cone(0, 0.81, 0, 0.19, 0.2, 0.02, 'A', seg=8)
    p.box(-0.015, 1.0, -0.015, 0.015, 1.28, 0.015, 'k5')
    p.box(0.015, 1.14, -0.01, 0.2, 1.26, 0.01, 'A')
    for k, (x, z) in enumerate(((-0.4, 0.28), (0.4, 0.28), (-0.38, -0.3), (0.4, -0.28))):
        house(p, x, z, w=0.26, d=0.22, h=0.15 + 0.03 * (k % 2), rot=0.3 * (k - 1.5), roof='A' if k == 1 else 'k7')


def ruins(p):
    p.box(-0.45, 0, -0.3, 0.2, 0.46, -0.2, 'k3')                  # long wall, broken top
    p.frustum(-0.1, 0.46, -0.25, 0.3, 0.1, 0.12, 0.0, 0.1, 'k3')
    p.box(-0.45, 0, -0.3, -0.35, 0.78, 0.25, 'k4', taper=0.8)      # tall corner
    p.box(-0.45, 0.78, -0.3, -0.35, 0.9, -0.1, 'k4', taper=0.6)
    p.box(0.2, 0, -0.3, 0.3, 0.26, 0.3, 'k3', rot=0.1)             # right stub
    p.box(-0.25, 0, 0.3, 0.1, 0.18, 0.4, 'k2')                     # low wall
    p.box(-0.2, 0, 0.0, -0.05, 0.1, 0.12, 'k6', rot=0.5)           # rubble
    p.box(0.05, 0, 0.05, 0.16, 0.08, 0.17, 'k3', rot=-0.4)
    p.box(0.0, 0, -0.1, 0.1, 0.04, 0.0, 'k6')
    p.box(-0.04, 0.0, -0.22, 0.0, 0.62, -0.18, 'A')                # rebar banner pole
    p.box(0.0, 0.46, -0.215, 0.14, 0.58, -0.205, 'A')


def bunker(p):
    p.cone(0, 0, 0, 0.5, 0.1, 0.44, 'k3', seg=10)
    for k, (r0, r1, h, y) in enumerate(((0.44, 0.38, 0.09, 0.1), (0.38, 0.28, 0.1, 0.19), (0.28, 0.14, 0.1, 0.29), (0.14, 0.0, 0.05, 0.39))):
        p.cone(0, y, 0, r0, h, r1, 'k4' if k % 2 == 0 else 'k3', seg=10)
    p.box(-0.18, 0.1, 0.3, 0.18, 0.32, 0.5, 'k2', taper=0.9)       # hatch door frame
    p.box(-0.13, 0.1, 0.45, 0.13, 0.28, 0.52, 'A')
    p.cone(-0.28, 0.2, -0.2, 0.05, 0.3, 0.05, 'k2', seg=6)         # vent pipe
    p.cone(-0.28, 0.5, -0.2, 0.08, 0.06, 0.08, 'A', seg=6)


def factory(p):
    p.box(-0.5, 0, -0.1, 0.1, 0.24, 0.35, 'k4')                    # hall with sawtooth roof
    for k in range(3):
        x = -0.5 + 0.2 * k
        p.poly([(x, 0.24, -0.1), (x + 0.2, 0.24, -0.1), (x + 0.2, 0.4, -0.1)], 'k3', (x + 0.1, 0.3, 0.1))
        p.poly([(x, 0.24, 0.35), (x + 0.2, 0.24, 0.35), (x + 0.2, 0.4, 0.35)], 'k3', (x + 0.1, 0.3, 0.1))
        p.poly([(x, 0.24, -0.1), (x + 0.2, 0.4, -0.1), (x + 0.2, 0.4, 0.35), (x, 0.24, 0.35)], 'k2', (x + 0.1, 0.3, 0.1))
        p.poly([(x + 0.2, 0.24, -0.1), (x + 0.2, 0.24, 0.35), (x + 0.2, 0.4, 0.35), (x + 0.2, 0.4, -0.1)], 'k7', (x + 0.1, 0.3, 0.1))
    for x, z, h in ((0.28, -0.12, 1.05), (0.28, 0.2, 0.85), (0.08, -0.32, 0.7)):
        p.cone(x, 0, z, 0.13, h, 0.09, 'k7', seg=6)
        p.cone(x, h - 0.2, z, 0.095, 0.07, 0.095, 'A', seg=6)      # accent band
        p.cone(x, h, z, 0.09, 0.05, 0.1, 'k2', seg=6)
        p.cone(x, h + 0.05, z, 0.07, 0.02, 0.07, 'ge', seg=6)      # glowing rim
    p.box(-0.5, 0, 0.35, -0.3, 0.12, 0.5, 'k6')


def camp(p):
    for x, z, s, rot, m in ((-0.26, 0.1, 1.0, 0.2, 'A'), (0.25, 0.12, 0.85, -0.3, 'k8'), (0.0, -0.3, 0.9, 0.7, 'A')):
        p.roof(x, 0, z, 0.46 * s, 0.46 * s, 0.5 * s, m, rot=rot + math.pi / 4)
    p.cone(0.0, 0, 0.18, 0.1, 0.05, 0.08, 'k3', seg=6)             # fire ring + flame
    p.cone(0.0, 0.05, 0.18, 0.06, 0.18, 0.0, 'ge', seg=5)
    p.box(0.34, 0, -0.2, 0.44, 0.1, -0.1, 'k6')


def port(p):
    p.box(-0.5, 0.08, -0.12, 0.25, 0.14, 0.12, 'k8')                # pier deck
    for x in (-0.46, -0.1, 0.2):
        for z in (-0.1, 0.1):
            p.box(x - 0.025, 0.0, z - 0.025, x + 0.025, 0.2, z + 0.025, 'k6')
    p.box(-0.5, 0.14, -0.14, -0.36, 0.3, 0.14, 'k3')                # crate on the pier
    # boat: hull (trapezoid prism) + mast + accent sail
    p.frustum(0.3, 0.06, 0.38, 0.6, 0.22, 0.14, 0.78, 0.3, 'k7', 'k6')
    p.box(0.28, 0.2, 0.37, 0.31, 0.86, 0.4, 'k5')
    p.poly([(0.31, 0.3, 0.385), (0.31, 0.84, 0.385), (0.62, 0.3, 0.385)], 'A', (0.4, 0.5, 0.38))
    p.poly([(0.31, 0.3, 0.385), (0.62, 0.3, 0.385), (0.31, 0.84, 0.385)], 'A', (0.4, 0.5, 0.5))
    p.box(-0.5, 0.3, -0.04, -0.46, 0.62, 0.0, 'k5')                 # lantern post
    p.box(-0.52, 0.62, -0.06, -0.44, 0.7, 0.02, 'gb')


def obelisk(p):
    p.box(-0.3, 0, -0.3, 0.3, 0.1, 0.3, 'k2', taper=0.8)
    p.box(-0.14, 0.1, -0.14, 0.14, 0.78, 0.14, 'k3', taper=0.62)
    p.box(-0.1, 0.38, -0.1, 0.1, 0.46, 0.1, 'A', taper=1.05)       # glowing band
    p.roof(0, 0.78, 0, 0.18, 0.18, 0.22, 'k4')
    p.box(-0.015, 1.0, -0.015, 0.015, 1.25, 0.015, 'k5')
    p.cone(0, 1.25, 0, 0.045, 0.06, 0.0, 'A', seg=4)


def antenna(p):
    p.box(-0.35, 0, -0.35, 0.35, 0.1, 0.35, 'k2', taper=0.85)
    for a in (0.0, 2.1, 4.2):                                      # tripod legs
        x, z = math.cos(a) * 0.3, math.sin(a) * 0.3
        p.frustum(x * 0.55, 0.08, z * 0.55, 0.06, 0.06, 0.6, 0.03, 0.03, 'k3', None, 0, -x * 0.35, -z * 0.35)
    p.cone(0, 0.08, 0, 0.07, 1.0, 0.03, 'k4', seg=5)               # mast
    p.cone(0, 0.7, 0, 0.1, 0.05, 0.1, 'A', seg=5)
    p.cone(0, 0.95, 0.0, 0.2, 0.06, 0.12, 'k5', seg=8)             # dish
    p.cone(0, 1.01, 0.0, 0.12, 0.03, 0.02, 'k3', seg=8)
    p.cone(0, 1.08, 0, 0.045, 0.2, 0.0, 'A', seg=4)
    p.cone(0, 1.28, 0, 0.04, 0.06, 0.04, 'gc', seg=4)              # red beacon
    for k in range(3):
        a = 0.6 + 2.1 * k
        p.box(math.cos(a) * 0.22 - 0.03, 0.1, math.sin(a) * 0.22 - 0.03, math.cos(a) * 0.22 + 0.03, 0.3, math.sin(a) * 0.22 + 0.03, 'A')


def crystal(p):
    p.cone(0, 0, 0, 0.3, 0.06, 0.22, 'k1', seg=6)
    def shard(cx, cz, r, h, tilt, mat, rot=0.0):
        p.frustum(cx, 0.06, cz, r, r, h * 0.62, r * 0.6, r * 0.6, mat, None, rot, tilt, 0, sides=6)
        p.frustum(cx + tilt, 0.06 + h * 0.62, cz, r * 0.6, r * 0.6, h * 0.38, 0, 0, mat, None, rot, tilt * 0.4, 0, sides=6)
    shard(0, 0, 0.19, 1.05, 0.04, 'gh')
    shard(-0.26, 0.1, 0.12, 0.6, -0.1, 'gn', 0.3)
    shard(0.24, -0.08, 0.11, 0.5, 0.1, 'gh', 0.5)
    shard(0.12, 0.26, 0.08, 0.34, 0.06, 'gn', 0.2)


def unknown(p):   # undiscovered / unvisited node: a cairn with a signpost
    p.cone(0, 0, 0, 0.36, 0.1, 0.26, 'k3', seg=6)
    p.cone(0.05, 0.1, 0.0, 0.22, 0.1, 0.14, 'k2', seg=6, rot=0.4)
    p.box(-0.025, 0.18, -0.025, 0.025, 0.9, 0.025, 'k5')
    f = [(-0.24, 0.84), (0.0, 0.6), (0.24, 0.84), (0.0, 1.08)]
    p.poly([(x, y, 0.035) for x, y in f], 'A', (0, 0.84, -1))
    p.poly([(x, y, -0.035) for x, y in f], 'k4', (0, 0.84, 1))
    for k in range(4):
        a, b = f[k], f[(k + 1) % 4]
        p.poly([(a[0], a[1], -0.035), (b[0], b[1], -0.035), (b[0], b[1], 0.035), (a[0], a[1], 0.035)], 'k2', (0, 0.84, 0))


BUILD = {'town': town, 'hub': hub, 'ruins': ruins, 'bunker': bunker, 'factory': factory, 'camp': camp, 'port': port,
         'obelisk': obelisk, 'antenna': antenna, 'crystal': crystal, 'unknown': unknown}


def main():
    reset()
    objs, info = [], {}
    for name, fn in BUILD.items():
        p = P(name); fn(p)
        objs.append(p.build()); info[name] = p.tris()
    for o in bpy.context.scene.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(MODELS, 'map_markers.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=False, export_yup=True,
                              export_materials='EXPORT', export_image_format='NONE', export_cameras=False, export_lights=False, export_animations=False,
                              export_normals=True, export_texcoords=False, export_extras=False)
    json.dump(dict(name='map_markers.glb', markers=info, tris=sum(info.values()), note='see tools/blender/markers.py'), open(os.path.join(MODELS, 'map_markers.json'), 'w'), indent=1)
    print('map_markers.glb', os.path.getsize(path), 'bytes,', sum(info.values()), 'tris', info)


main()
