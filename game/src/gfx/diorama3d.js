// 3D backdrop of a menu-only node (kinds wild / sea / boss / terminal have no free-roam map): a small camp map is
// generated from the node's id (world/roam-gen.js, same seed every time), baked through the roam adapter (gfx/roam3d.js)
// and drawn behind the menu panels with the hero standing in it and a slow camera sway. No NPCs, no input.
//   makeDiorama(game, locId, loc)  -> D | null   (null: 3D off / no map / Three not ready; created lazily, cheap to retry)
//   drawDiorama(game, D, dt)       -> true when the 3D frame was drawn (the caller then clears the 2D layer transparently)
import { generateRoam } from '../world/roam-gen.js';
import { liveObjects } from '../world/roam.js';
import { gfxMode } from './settings.js';
import { roam3d, drawRoam3d } from './roam3d.js';

const MENU_KINDS = new Set(['wild', 'sea', 'boss', 'terminal']);
export const hasDiorama = (loc) => !!loc && MENU_KINDS.has(loc.kind);

export function makeDiorama(game, locId, loc) {
  if (!hasDiorama(loc) || gfxMode() !== '3d' || !game.gfx?.threeOn?.()) return null;
  const map = generateRoam(locId, loc, 'camp');
  if (!map) return null;
  // the hero stands on the free cell nearest to the middle of the camp (not at the map edge by the exit)
  const [W, H] = map.size, busy = new Set(map.objects.map((o) => `${o.x},${o.y}`));
  let sx = map.spawn.world[0], sy = map.spawn.world[1], best = Infinity;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const d = Math.hypot(x - W / 2, y - H / 2);
    if (d < best && map.grid[y][x] === '.' && !busy.has(`${x},${y}`)) { best = d; sx = x; sy = y; }
  }
  const hero = { key: 'hero', x: sx, y: sy, cx: sx, cy: sy, ox: 0, oy: 0, step: false };
  const S = { party: [hero], npcs: [], posts: [], hostiles: [], corpses: [], objs: liveObjects(map, locId, game.save || { caches: [], flags: {} }), time: 0, crouch: 0, walkMul: 1, r3: null };
  const area = { x: 0, y: 0, w: game.width, h: game.height };
  const R = { S, map, locId, wx: { tod: 'day', weather: 'clear' }, area, camArea: area };
  const A = roam3d(game, R);
  if (!A) return null;
  A.v3.cam.zoomIdx = Math.min(A.v3.cam.zooms.length - 1, 1); A.v3.cam.zoom = A.v3.cam.zooms[A.v3.cam.zoomIdx];
  return { S, R, A, t: 0 };
}

export function drawDiorama(game, D, dt) {
  const { S, R, A } = D;
  D.t += dt; S.time = D.t;
  R.area.w = R.camArea.w = game.width; R.area.h = R.camArea.h = game.height;
  const V = A.v3;
  if (V) { V.cam.px = Math.sin(D.t * 0.16) * 1.6; V.cam.pz = Math.cos(D.t * 0.12) * 1.1; } // slow sway
  roam3d(game, R);
  drawRoam3d(game, A, R, {});
  return !!A.v3;
}
