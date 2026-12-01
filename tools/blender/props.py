"""Low-poly toon props of the 3D locations -> game/assets/models/props_roam.glb (one file, one node per prop).
Run: tools/blender/run.sh props.py   (then: node tools/pack-meta.mjs)
Conventions (read by game/src/gfx/glbprops.js):
 - node name = prop id (PROPS ids: crate, barrel, lamp, fence, lada ... or roam object ids: stall, terminal, well, bench ...);
 - origin = the corner of the footprint, x / z in cells (glTF axes, y up); the loader needs no transform;
 - material name = palette key: 'k<key>' (fixed colour, ramp GFX.ramps[key]), 'g<key>' (glow), 'A' / 'B' (the prop's own
   main / second colour of the battle sprite, models.js propColors), so a rust barrel and a green one share one mesh.
Everything is flat-shaded boxes / cylinders / wedges; toon shading comes from the game's own ramps.
"""
import bpy, math, os, json, sys
sys.path.insert(0, os.path.dirname(__file__))
from common import MODELS, reset


class P:
    """Prop builder in glTF space (x, y up, z); converted to Blender (x, -z, y) at the end."""
    def __init__(self, name):
        self.name, self.v, self.f, self.m = name, [], [], []

    def _face(self, idx, mat, center):
        # make the winding outward (normal . (face centre - prop piece centre) > 0)
        a, b, c = (self.v[i] for i in idx[:3])
        u = [b[k] - a[k] for k in range(3)]; w = [c[k] - a[k] for k in range(3)]
        n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        fc = [sum(self.v[i][k] for i in idx) / len(idx) for k in range(3)]
        if sum(n[k] * (fc[k] - center[k]) for k in range(3)) < 0: idx = idx[::-1]
        self.f.append(idx); self.m.append(mat)

    def poly(self, pts, mat, center):
        base = len(self.v); self.v += [tuple(p) for p in pts]
        self._face(list(range(base, base + len(pts))), mat, center)

    def box(self, x0, y0, z0, x1, y1, z1, mat, top=None, taper=0.0, rot=0.0):
        """Box (optionally top face shrunk by `taper` on every side, rotated by rot around the vertical axis through the centre)."""
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        def R(x, z):
            if not rot: return x, z
            dx, dz = x - cx, z - cz; c, s = math.cos(rot), math.sin(rot)
            return cx + dx * c - dz * s, cz + dx * s + dz * c
        b = [R(x0, z0), R(x1, z0), R(x1, z1), R(x0, z1)]
        t = [R(x0 + taper, z0 + taper), R(x1 - taper, z0 + taper), R(x1 - taper, z1 - taper), R(x0 + taper, z1 - taper)]
        ctr = (cx, (y0 + y1) / 2, cz)
        B = [(p[0], y0, p[1]) for p in b]; T = [(p[0], y1, p[1]) for p in t]
        for k in range(4):
            j = (k + 1) % 4
            self.poly([B[k], B[j], T[j], T[k]], mat, ctr)
        self.poly(T, top or mat, ctr)
        self.poly(B, mat, ctr)

    def cyl(self, cx, y0, cz, h, r0, mat, r1=None, seg=8, cap=None, rot=0.0):
        r1 = r0 if r1 is None else r1
        ctr = (cx, y0 + h / 2, cz)
        ring = lambda y, r: [(cx + math.cos(rot + k / seg * 2 * math.pi) * r, y, cz + math.sin(rot + k / seg * 2 * math.pi) * r) for k in range(seg)]
        B, T = ring(y0, r0), ring(y0 + h, r1)
        for k in range(seg):
            j = (k + 1) % seg
            self.poly([B[k], B[j], T[j], T[k]], mat, ctr)
        if r1 > 0.001: self.poly(T, cap or mat, ctr)
        self.poly(B, mat, ctr)

    def hcyl(self, x0, y, z, len_, r, mat, axis='x', seg=8, cap=None):
        """Horizontal cylinder along x or z starting at (x0, y, z)."""
        ctr = (x0 + len_ / 2, y, z) if axis == 'x' else (x0, y, z + len_ / 2)
        def pt(a, t):
            u, w = math.cos(a) * r, math.sin(a) * r
            return (x0 + t, y + u, z + w) if axis == 'x' else (x0 + w, y + u, z + t)
        B = [pt(k / seg * 2 * math.pi, 0) for k in range(seg)]; T = [pt(k / seg * 2 * math.pi, len_) for k in range(seg)]
        for k in range(seg):
            j = (k + 1) % seg
            self.poly([B[k], B[j], T[j], T[k]], mat, ctr)
        self.poly(T, cap or mat, ctr); self.poly(B, cap or mat, ctr)

    def prism(self, x0, y0, z0, x1, y1, z1, mat, ridge='x'):
        """Gabled roof / ramp: rectangle base, ridge at the top middle along `ridge`."""
        xm, zm = (x0 + x1) / 2, (z0 + z1) / 2
        ctr = (xm, y0 + (y1 - y0) / 3, zm)
        if ridge == 'x':
            a, b = (x0, y1, zm), (x1, y1, zm)
            self.poly([(x0, y0, z1), (x1, y0, z1), b, a], mat, ctr); self.poly([(x1, y0, z0), (x0, y0, z0), a, b], mat, ctr)
            self.poly([(x0, y0, z0), (x0, y0, z1), a], mat, ctr); self.poly([(x1, y0, z1), (x1, y0, z0), b], mat, ctr)
        else:
            a, b = (xm, y1, z0), (xm, y1, z1)
            self.poly([(x0, y0, z0), (x1, y0, z0), a], mat, ctr); self.poly([(x1, y0, z1), (x0, y0, z1), b], mat, ctr)
            self.poly([(x1, y0, z0), (x1, y0, z1), b, a], mat, ctr); self.poly([(x0, y0, z1), (x0, y0, z0), a, b], mat, ctr)
        self.poly([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], mat, ctr)

    def slope(self, x0, y0, z0, x1, y1, z1, mat, top=None):
        """Sloped slab between z0 (height y0) and z1 (height y1), solid below down to min(y0, y1): awnings, lids, screens."""
        lo, hi = min(y0, y1), max(y0, y1)
        ctr = ((x0 + x1) / 2, (lo + hi) / 2, (z0 + z1) / 2)
        self.poly([(x0, y0, z0), (x1, y0, z0), (x1, y1, z1), (x0, y1, z1)], top or mat, ctr)
        for x in (x0, x1): self.poly([(x, lo, z0), (x, lo, z1), (x, y1, z1), (x, y0, z0)], mat, ctr)
        self.poly([(x0, lo, z0), (x1, lo, z0), (x1, lo, z1), (x0, lo, z1)], mat, ctr)
        if y0 > lo: self.poly([(x0, lo, z0), (x1, lo, z0), (x1, y0, z0), (x0, y0, z0)], mat, ctr)
        if y1 > lo: self.poly([(x0, lo, z1), (x1, lo, z1), (x1, y1, z1), (x0, y1, z1)], mat, ctr)

    def build(self):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata([(x, -z, y) for x, y, z in self.v], [], self.f)   # glTF (x, y, z) <- Blender (x, -z, y)
        me.update()
        mats = {}
        for p, name in zip(me.polygons, self.m):
            if name not in mats:
                m = bpy.data.materials.new(name); m.use_nodes = False; mats[name] = len(mats); me.materials.append(m)
            p.material_index = mats[name]
            p.use_smooth = False
        o = bpy.data.objects.new(self.name, me); bpy.context.scene.collection.objects.link(o)
        return o

    def tris(self): return sum(len(f) - 2 for f in self.f)


# --------------------------------------------------------------------------------------------- props
def crate(p, x=0.0, z=0.0, s=0.74, h=0.6, rot=0.0, yy=0.0, mat='A', band='B'):
    c = 0.5 + x, 0.5 + z
    p.box(c[0] - s / 2, yy, c[1] - s / 2, c[0] + s / 2, yy + h, c[1] + s / 2, mat, top='k9' if mat != 'A' else None, rot=rot)
    # corner posts + a cross brace on the front: planks read as wood even at 32 px / cell
    t = 0.07; o = 0.012
    for sx in (-1, 1):
        for sz in (-1, 1):
            px, pz = c[0] + sx * (s / 2 - t / 2), c[1] + sz * (s / 2 - t / 2)
            p.box(px - t / 2 - o * (sx == 1), yy, pz - t / 2 - o * (sz == 1), px + t / 2 + o * (sx == -1), yy + h + 0.015, pz + t / 2 + o * (sz == -1), band, rot=rot)
    p.box(c[0] - s / 2 - 0.01, yy + h * 0.42, c[1] - s / 2 - 0.01, c[0] + s / 2 + 0.01, yy + h * 0.58, c[1] + s / 2 + 0.01, band, rot=rot)


def barrel(p, mat='A', band='B', toxic=False):
    c = 0.5
    p.cyl(c, 0, c, 0.12, 0.25, band, r1=0.29, seg=10)
    p.cyl(c, 0.12, c, 0.56, 0.29, mat, r1=0.31, seg=10)
    p.cyl(c, 0.68, c, 0.12, 0.31, mat, r1=0.26, seg=10, cap='k3')
    for y in (0.2, 0.55):
        p.cyl(c, y, c, 0.06, 0.318, band, seg=10)
    p.cyl(c, 0.8, c, 0.02, 0.2, 'gj' if toxic else 'k2', seg=10)
    if not toxic: p.box(c + 0.08, 0.8, c - 0.06, c + 0.2, 0.86, c + 0.06, 'k3')     # bung


def stack(p):
    crate(p, -0.04, 0.0, 0.8, 0.55, 0.05)
    crate(p, 0.06, 0.03, 0.66, 0.5, -0.22, yy=0.55, mat='A', band='B')


def lamp(p):
    c = 0.5
    p.cyl(c, 0, c, 0.14, 0.17, 'k2', r1=0.1, seg=6)
    p.cyl(c, 0.14, c, 2.0, 0.055, 'k3', r1=0.04, seg=6)
    p.box(c - 0.1, 0.9, c - 0.04, c + 0.1, 1.0, c + 0.04, 'k2')
    p.box(c - 0.04, 2.1, c - 0.04, c + 0.5, 2.18, c + 0.04, 'k3')                 # arm along +x
    p.box(c + 0.36, 2.06, c - 0.11, c + 0.62, 2.14, c + 0.11, 'k2')                # hood
    p.box(c + 0.4, 2.03, c - 0.08, c + 0.58, 2.06, c + 0.08, 'gb')                 # lamp
    p.box(c - 0.1, 2.14, c - 0.1, c + 0.1, 2.3, c + 0.1, 'k2', taper=0.03)         # cap


def fence(p):
    for x in (0.06, 0.5, 0.94):
        p.box(x - 0.04, 0, 0.46, x + 0.04, 1.2, 0.54, 'k3', taper=0.01)
    for y in (0.16, 0.62, 1.05):
        p.box(0.0, y, 0.48, 1.0, y + 0.045, 0.52, 'B')
    # chain-link / mesh as a few thin diagonals
    for k in range(4):
        x = 0.1 + k * 0.2
        p.box(x, 0.2, 0.497, x + 0.03, 1.02, 0.503, 'k4')
    p.box(0.0, 1.17, 0.45, 1.0, 1.21, 0.55, 'k2')


def car(p, W=2.0):
    D = 1.0
    p.box(0.1, 0.17, 0.12, W - 0.1, 0.5, D - 0.12, 'A', taper=0.01)                       # lower body
    p.box(0.1, 0.5, 0.14, W * 0.34, 0.58, D - 0.14, 'A', taper=0.02)                      # hood (sunk, dented)
    p.box(W * 0.33, 0.5, 0.14, W * 0.76, 0.93, D - 0.14, 'A', top='B', taper=0.1)          # cabin
    p.box(W * 0.35, 0.58, 0.115, W * 0.73, 0.86, 0.125, 'ki')                              # side windows
    p.box(W * 0.35, 0.58, D - 0.125, W * 0.73, 0.86, D - 0.115, 'ki')
    p.box(W * 0.745, 0.54, 0.2, W * 0.775, 0.86, D - 0.2, 'ki')                            # rear window
    p.box(0.08, 0.2, 0.2, 0.12, 0.34, D - 0.2, 'k4'); p.box(W - 0.12, 0.2, 0.2, W - 0.08, 0.34, D - 0.2, 'k4')  # bumpers
    p.box(0.1, 0.5, 0.2, 0.14, 0.58, 0.32, 'gb'); p.box(0.1, 0.5, D - 0.32, 0.14, 0.58, D - 0.2, 'gb')


def wheel(p, x, z, r, mat='k0', cap='k2'):
    """Wheel with the axis along z: cylinder from z to z+0.12."""
    seg = 8; ctr = (x, r, z + 0.06)
    pt = lambda a, t: (x + math.cos(a) * r, r + math.sin(a) * r, z + t)
    B = [pt(k / seg * 2 * math.pi, 0) for k in range(seg)]; T = [pt(k / seg * 2 * math.pi, 0.12) for k in range(seg)]
    for k in range(seg):
        j = (k + 1) % seg; p.poly([B[k], B[j], T[j], T[k]], mat, ctr)
    p.poly(T, cap, ctr); p.poly(B, cap, ctr)


def car_full(p, W=2.0):
    car(p, W)
    for x in (0.4, W - 0.45):
        wheel(p, x, 0.04, 0.17); wheel(p, x, 0.84, 0.17)


def sandbags(p):
    for row, n in ((0, 3), (1, 2), (2, 1)):
        for k in range(n):
            x0 = 0.1 + k * 0.28 + row * 0.14
            p.box(x0, row * 0.19, 0.22 + (row % 2) * 0.05, x0 + 0.3, row * 0.19 + 0.2, 0.78 - (row % 2) * 0.05, 'A', taper=0.05, rot=0.06 * (k - 1))


def dumpster(p):
    p.box(0.08, 0.12, 0.16, 0.92, 0.7, 0.84, 'A', taper=-0.0)
    p.box(0.05, 0.7, 0.13, 0.95, 0.76, 0.87, 'B')
    p.slope(0.1, 0.76, 0.14, 0.9, 0.9, 0.5, 'B', top='B')                       # open lid, leaning back
    for x in (0.14, 0.82):
        wheel(p, x, 0.2, 0.07, 'k1', 'k2')
    p.box(0.1, 0.38, 0.835, 0.9, 0.44, 0.85, 'k1'); p.box(0.1, 0.52, 0.835, 0.9, 0.58, 0.85, 'k1')


def generator(p):
    p.box(0.1, 0.05, 0.16, 0.9, 0.5, 0.84, 'A', taper=0.01)
    p.box(0.12, 0.0, 0.2, 0.2, 0.06, 0.8, 'k1'); p.box(0.8, 0.0, 0.2, 0.88, 0.06, 0.8, 'k1')
    p.cyl(0.3, 0.5, 0.5, 0.2, 0.06, 'k3', seg=6)
    p.box(0.55, 0.5, 0.25, 0.85, 0.56, 0.5, 'B'); p.box(0.62, 0.56, 0.3, 0.8, 0.58, 0.45, 'ga')
    for k in range(4): p.box(0.14, 0.14 + k * 0.08, 0.835, 0.5, 0.17 + k * 0.08, 0.845, 'k1')


def tires(p):
    for i, (dx, dz) in enumerate(((0, 0), (0.05, -0.04), (-0.03, 0.03))):
        y = i * 0.17; r = 0.34 - i * 0.025
        p.cyl(0.5 + dx, y, 0.5 + dz, 0.16, r, 'k1', r1=r - 0.02, seg=10, cap='k0')
        p.cyl(0.5 + dx, y + 0.158, 0.5 + dz, 0.003, r * 0.45, 'k0', seg=8)


def bench(p):    # park bench (battle prop 'bench')
    p.box(0.08, 0.28, 0.3, 0.92, 0.34, 0.7, 'A')
    p.box(0.08, 0.34, 0.66, 0.92, 0.66, 0.7, 'A')
    for x in (0.14, 0.78):
        p.box(x, 0, 0.3, x + 0.08, 0.3, 0.7, 'k3'); p.box(x, 0.34, 0.66, x + 0.08, 0.66, 0.7, 'k3')


def kiosk(p):
    p.box(0.12, 0.0, 0.12, 0.88, 0.95, 0.88, 'A', taper=0.0)
    p.box(0.08, 0.95, 0.08, 0.92, 1.05, 0.92, 'B')
    p.prism(0.04, 1.05, 0.04, 0.96, 1.4, 0.96, 'B', ridge='x')
    p.box(0.2, 0.55, 0.875, 0.8, 0.9, 0.9, 'ki'); p.box(0.18, 0.5, 0.88, 0.82, 0.55, 0.96, 'k4')
    p.box(0.3, 0.9, 0.9, 0.7, 0.93, 0.92, 'ga')


# ---- roam objects (cell space)
def stall(p):
    """Market stall (the trader stands behind it at +z... front faces -z like roam3d: counter near z 0.3..0.92): striped awning, counter, goods."""
    for x in (0.06, 0.9): p.box(x, 0, 0.06, x + 0.05, 1.5, 0.11, 'k7'); p.box(x, 0, 0.9, x + 0.05, 1.5, 0.95, 'k7')
    p.box(0.04, 0, 0.3, 0.96, 0.78, 0.92, 'k8', top='k6', taper=0.0)                  # counter
    p.box(0.02, 0.76, 0.26, 0.98, 0.82, 0.96, 'k6')                                    # counter top lip
    # awning: four stripes on a slope, front valance scallops
    for i in range(6):
        x0 = 0.0 + i / 6; x1 = x0 + 1 / 6
        m = 'kc' if i % 2 == 0 else 'k5'
        p.slope(x0, 1.78, 0.0, x1, 1.5, 0.98, m)
        p.box(x0 + 0.01, 1.38, 0.96, x1 - 0.01, 1.5, 1.0, m)
    p.box(0.0, 1.5, 0.0, 1.0, 1.8, 0.03, 'k6')
    # goods: crates, bottles, a box
    p.box(0.1, 0.82, 0.45, 0.4, 0.96, 0.7, 'ka'); p.box(0.14, 0.96, 0.5, 0.3, 1.04, 0.62, 'kj')
    p.box(0.55, 0.82, 0.5, 0.85, 0.9, 0.78, 'k9'); p.cyl(0.62, 0.9, 0.58, 0.16, 0.05, 'kf', seg=6); p.cyl(0.76, 0.9, 0.66, 0.12, 0.05, 'kj', seg=6)
    p.box(0.3, 0, 0.12, 0.7, 0.28, 0.28, 'k7', taper=0.02)                             # crate under the awning front
    p.box(0.02, 0.0, 0.8, 0.98, 0.04, 0.96, 'k2')


def terminal(p):
    p.box(0.2, 0, 0.3, 0.8, 0.12, 0.7, 'k1')
    p.box(0.24, 0.12, 0.33, 0.76, 0.95, 0.67, 'k2', top='k3', taper=0.02)              # cabinet
    p.box(0.22, 0.95, 0.3, 0.78, 1.3, 0.7, 'k2', top='k3', taper=0.04)                 # monitor head
    p.box(0.28, 1.0, 0.69, 0.72, 1.24, 0.715, 'gh')
    p.box(0.28, 1.0, 0.285, 0.72, 1.24, 0.31, 'gh')                                    # glowing screen on the front (-z)
    p.box(0.34, 1.07, 0.27, 0.66, 1.09, 0.285, 'gb'); p.box(0.34, 1.15, 0.27, 0.58, 1.17, 0.285, 'gb')
    p.box(0.3, 0.62, 0.3, 0.7, 0.68, 0.34, 'k4')                                       # keyboard shelf
    for k in range(5): p.box(0.32 + k * 0.08, 0.68, 0.31, 0.37 + k * 0.08, 0.7, 0.33, 'k5')
    p.cyl(0.5, 1.3, 0.5, 0.35, 0.012, 'k3', seg=4); p.box(0.46, 1.64, 0.46, 0.54, 1.66, 0.54, 'gh')   # antenna + blinker
    p.box(0.28, 0.2, 0.285, 0.72, 0.5, 0.31, 'ki')


def well(p):
    p.cyl(0.5, 0, 0.5, 0.5, 0.44, 'k3', r1=0.42, seg=10)
    p.cyl(0.5, 0.5, 0.5, 0.1, 0.46, 'k4', r1=0.46, seg=10, cap='k1')
    p.cyl(0.5, 0.55, 0.5, 0.06, 0.32, 'k0', seg=10)
    for z in (0.14, 0.86): p.box(0.12, 0.5, z - 0.04, 0.18, 1.55, z + 0.04, 'k6'); p.box(0.82, 0.5, z - 0.04, 0.88, 1.55, z + 0.04, 'k6')
    p.prism(0.0, 1.5, 0.1, 1.0, 1.85, 0.9, 'k7', ridge='x')
    p.hcyl(0.12, 1.2, 0.5, 0.76, 0.035, 'k8', 'x', seg=6)
    p.cyl(0.62, 0.9, 0.5, 0.18, 0.07, 'k4', r1=0.06, seg=6)                            # bucket


def bench_work(p):
    p.box(0.05, 0.68, 0.15, 0.95, 0.8, 0.85, 'k7', top='k8')
    for x in (0.08, 0.84):
        for z in (0.18, 0.74): p.box(x, 0, z, x + 0.08, 0.68, z + 0.08, 'k6')
    p.box(0.12, 0.25, 0.2, 0.88, 0.3, 0.8, 'k6')
    p.box(0.12, 0.8, 0.22, 0.42, 0.9, 0.46, 'k4'); p.box(0.18, 0.9, 0.28, 0.36, 1.0, 0.42, 'k3')       # vise / box
    p.box(0.6, 0.8, 0.5, 0.82, 0.86, 0.72, 'k5'); p.hcyl(0.52, 0.9, 0.3, 0.3, 0.025, 'k3', 'x', seg=5)      # board + pipe
    p.box(0.52, 0.8, 0.2, 0.58, 1.12, 0.26, 'k1'); p.box(0.5, 1.12, 0.18, 0.6, 1.16, 0.3, 'ka')            # tool lamp


# ---- decorations that sit on walls / roofs (no collision: wall-mounted / on the roof)
def rt_vent(p):
    p.box(0.28, 0, 0.28, 0.72, 0.28, 0.72, 'k3', taper=0.02)
    p.cyl(0.5, 0.28, 0.5, 0.08, 0.2, 'k2', r1=0.14, seg=8)
    p.box(0.42, 0.36, 0.42, 0.58, 0.4, 0.58, 'k1')


def rt_ac(p):
    p.box(0.12, 0, 0.2, 0.88, 0.42, 0.8, 'k4', top='k5', taper=0.02)
    p.cyl(0.32, 0.42, 0.5, 0.03, 0.16, 'k2', seg=10); p.cyl(0.68, 0.42, 0.5, 0.03, 0.16, 'k2', seg=10)
    for k in range(4): p.box(0.14, 0.08 + k * 0.08, 0.795, 0.86, 0.1 + k * 0.08, 0.81, 'k2')


def rt_tank(p):
    for x in (0.25, 0.75):
        for z in (0.25, 0.75): p.box(x - 0.025, 0, z - 0.025, x + 0.025, 0.4, z + 0.025, 'k6')
    p.box(0.2, 0.4, 0.2, 0.8, 0.46, 0.8, 'k7')
    p.cyl(0.5, 0.46, 0.5, 0.5, 0.3, 'k8', seg=10, r1=0.3, cap='k7')
    p.cyl(0.5, 0.96, 0.5, 0.12, 0.3, 'k7', r1=0.0, seg=10)
    p.cyl(0.5, 0.58, 0.5, 0.04, 0.31, 'k6', seg=10); p.cyl(0.5, 0.82, 0.5, 0.04, 0.31, 'k6', seg=10)


def rt_antenna(p):
    p.cyl(0.5, 0, 0.5, 1.4, 0.03, 'k3', r1=0.02, seg=5)
    for y, w in ((0.6, 0.3), (0.9, 0.22), (1.2, 0.14)): p.box(0.5 - w, y, 0.485, 0.5 + w, y + 0.025, 0.515, 'k4')
    p.box(0.47, 1.4, 0.47, 0.53, 1.46, 0.53, 'gc')
    p.cyl(0.5, 0, 0.5, 0.08, 0.12, 'k2', seg=5)


def rt_dish(p):
    p.cyl(0.5, 0, 0.5, 0.4, 0.04, 'k3', seg=5)
    p.cyl(0.5, 0.4, 0.5, 0.18, 0.34, 'k4', r1=0.02, seg=10, cap='k3')
    p.box(0.46, 0.58, 0.46, 0.54, 0.7, 0.54, 'k2')


def rt_pipes(p):   # a short run of pipes with a valve wheel, lies on the roof
    p.hcyl(0.05, 0.12, 0.35, 0.9, 0.08, 'k3', 'x', seg=7, cap='k2'); p.hcyl(0.05, 0.1, 0.65, 0.9, 0.06, 'k4', 'x', seg=7, cap='k2')
    p.box(0.45, 0.0, 0.3, 0.5, 0.12, 0.7, 'k2'); p.cyl(0.47, 0.2, 0.35, 0.02, 0.1, 'k8', seg=6)


def w_lamp(p):    # wall bracket lamp: on the -z side of the cell; the loader rotates it to the wall face
    p.box(0.46, 1.0, 0.0, 0.54, 1.05, 0.28, 'k3')
    p.box(0.4, 0.9, 0.2, 0.6, 1.0, 0.42, 'k2', taper=0.02)
    p.box(0.43, 0.86, 0.23, 0.57, 0.9, 0.39, 'gb')


def w_awning(p):  # canvas awning over a door
    for i in range(4):
        x0 = 0.1 + i * 0.2; m = 'kc' if i % 2 == 0 else 'k5'
        p.slope(x0, 1.2, 0.0, x0 + 0.2, 1.05, 0.34, m); p.box(x0 + 0.01, 1.05, 0.33, x0 + 0.19, 1.12, 0.37, m)
    for x in (0.1, 0.88): p.box(x, 1.05, 0.01, x + 0.02, 1.2, 0.04, 'k3')


def w_sign(p):
    p.box(0.1, 0.6, 0.0, 0.9, 0.92, 0.04, 'k2'); p.box(0.14, 0.64, 0.04, 0.86, 0.88, 0.05, 'gh')
    p.box(0.46, 0.92, 0.0, 0.54, 1.0, 0.1, 'k3')


def w_pallets(p):  # planks / pallets leaning on a wall
    for k in range(4): p.box(0.12 + k * 0.2, 0.0, 0.05, 0.12 + k * 0.2 + 0.14, 0.9 - (k % 2) * 0.14, 0.12, 'k8' if k % 2 else 'k7')
    p.box(0.1, 0.35, 0.02, 0.9, 0.42, 0.06, 'k6')


def tree_stump(p):   # extra dressing for outdoor biomes
    p.cyl(0.5, 0, 0.5, 0.22, 0.18, 'k6', r1=0.15, seg=6, cap='k8')


def debris(p):
    for dx, dz, s, h, r in ((0.3, 0.35, 0.22, 0.12, 0.3), (0.62, 0.55, 0.26, 0.2, -0.4), (0.45, 0.7, 0.16, 0.1, 0.8), (0.7, 0.28, 0.14, 0.16, 0.2)):
        p.box(dx - s, 0, dz - s * 0.8, dx + s, h, dz + s * 0.8, 'A', top='B', taper=0.04, rot=r)
    p.hcyl(0.3, 0.12, 0.2, 0.55, 0.02, 'k6', 'x', seg=4)            # rebar


BUILD = {
    'crate': lambda p: crate(p), 'crate-stack': stack, 'barrel': barrel, 'barrel-toxic': lambda p: barrel(p, toxic=True),
    'lamp': lamp, 'fence': fence, 'lada': car_full, 'moskvich': car_full, 'sandbags': sandbags, 'dumpster': dumpster, 'generator': generator,
    'tire-pile': tires, 'bench': bench, 'kiosk': kiosk, 'debris': debris,
    'stall': stall, 'terminal': terminal, 'well': well, 'workbench': bench_work,
    'rt_vent': rt_vent, 'rt_ac': rt_ac, 'rt_tank': rt_tank, 'rt_antenna': rt_antenna, 'rt_dish': rt_dish, 'rt_pipes': rt_pipes,
    'w_lamp': w_lamp, 'w_awning': w_awning, 'w_sign': w_sign, 'w_pallets': w_pallets,
}


def main():
    reset()
    objs, info = [], {}
    for name, fn in BUILD.items():
        p = P(name); fn(p)
        o = p.build(); objs.append(o); info[name] = p.tris()
    # export all
    for o in bpy.context.scene.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(MODELS, 'props_roam.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=False, export_yup=True,
                              export_materials='EXPORT', export_image_format='NONE', export_cameras=False, export_lights=False, export_animations=False,
                              export_normals=True, export_texcoords=False, export_extras=False)
    json.dump(dict(name='props_roam.glb', props=info, tris=sum(info.values()), note='see tools/blender/props.py'), open(os.path.join(MODELS, 'props_roam.json'), 'w'), indent=1)
    print('props_roam.glb', os.path.getsize(path), 'bytes,', len(info), 'props,', sum(info.values()), 'tris')
    for k, v in info.items(): print(' ', k, v)


main()
