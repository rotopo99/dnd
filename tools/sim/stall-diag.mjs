// Diag: roam-cut battles that hit the round limit — is the other side reachable at all?
import { GAME_DATA } from '../../game/src/data/index.js';
import { ENEMIES_V3 } from '../../game/src/data/enemies-v3.js';
import { createBattle } from '../../game/src/rules/combat.js';
import { playTurn } from '../../game/src/rules/ai.js';
import { createRng } from '../../game/src/rules/rng.js';
import { distanceField, DIRS8 } from '../../game/src/rules/grid.js';
const { worldHero, v3Hero } = await (async () => { process.argv.push('--mode', 'none'); return import('./balance.mjs'); })();
import { roamMapFor } from '../../game/src/world/roam.js';
import { roamBattleMap } from '../../game/src/world/roam-battle.js';
import { ROAM } from '../../game/src/data/world/roam.js';
import { parseMap, blocksMove, T_WATER, T_HAZARD } from '../../game/src/rules/grid.js';
for (const [k, v] of Object.entries(ENEMIES_V3)) if (!GAME_DATA.ENEMIES[k]) GAME_DATA.ENEMIES[k] = v;
const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const N = +opt('--n', 40), VERB = args.includes('-v');
function roamMap(locId, size, nFoes, rng) {
  const m = roamMapFor(locId); if (!m) return null; const g = parseMap({ grid: m.grid });
  const ok = (x, y) => x > 0 && y > 0 && x < g.w - 1 && y < g.h - 1 && !blocksMove(g.tiles[y * g.w + x]) && g.tiles[y * g.w + x] !== T_WATER && g.tiles[y * g.w + x] !== T_HAZARD;
  let ld; for (let i = 0; i < 500 && !ld; i++) { const x = rng.int(1, g.w - 2), y = rng.int(1, g.h - 2); if (ok(x, y)) ld = [x, y]; }
  const party = ROAM.group.spread.slice(0, size).map(([dx, dy]) => [ld[0] + dx, ld[1] + dy]);
  const ex = m.objects.filter((x) => x.type === 'exit').map((x) => [x.x, x.y]).sort((a, b) => Math.hypot(a[0] - ld[0], a[1] - ld[1]) - Math.hypot(b[0] - ld[0], b[1] - ld[1]))[0];
  const dir = ex ? Math.atan2(ex[1] - ld[1], ex[0] - ld[0]) : 0;
  const f = [Math.round(ld[0] + Math.cos(dir) * ROAM.battle.foeGap), Math.round(ld[1] + Math.sin(dir) * ROAM.battle.foeGap)];
  const def = roamBattleMap(m, m.objects, { party, foes: Array(nFoes).fill(f), id: locId, name: locId });
  const P = def.starts.P, E = def.starts.E; const rows = def.grid.map((r) => r.split(''));
  P.forEach(([x, y]) => { rows[y][x] = 'P'; }); E.forEach(([x, y]) => { rows[y][x] = 'E'; });
  return { ...def, grid: rows.map((r) => r.join('')) };
}
const ids = opt('--only', null)?.split(',') || Object.keys(GAME_DATA.ENCOUNTERS).filter((k) => { const e = GAME_DATA.ENCOUNTERS[k]; return e.places?.length && e.level >= 4 && e.level <= 6 && /^(v3-|v4-|enc-|w-)/.test(k) && roamMapFor(e.places[0]); });
let tot = 0, to = 0; const why = {};
for (const id of ids) { const en = GAME_DATA.ENCOUNTERS[id]; let lto = 0;
  for (let i = 0; i < N; i++) { const rng = createRng(1000 + i * 77 + id.length);
    const heroes = Array.from({ length: 3 }, () => v3Hero(worldHero(rng, en.level, false), en.level));
    const map = roamMap(en.places[0], 3, en.enemies.length, rng);
    const b = createBattle({ heroes, enemies: en.enemies, map, data: GAME_DATA, seed: rng.int(1, 1e9), log: false });
    for (const u of b.units) u.control = 'ai';
    // initial reachability
    const hs = b.units.filter((u) => u.team === 'heroes'), es = b.units.filter((u) => u.team !== 'heroes');
    const df = distanceField(b.grid, hs.map((u) => ({ x: u.x, y: u.y })));
    const adj = (u) => DIRS8.some(([dx, dy]) => { const x = u.x + dx, y = u.y + dy; return x >= 0 && y >= 0 && x < b.grid.w && y < b.grid.h && df[y * b.grid.w + x] >= 0; }) || df[u.y * b.grid.w + u.x] >= 0;
    const unreach = es.filter((u) => !adj(u)).length;
    let g = 0; while (!b.winner && b.turn && b.round <= 30 && g++ < 6000) playTurn(b);
    tot++; if (!b.winner) { to++; lto++; const k = unreach ? 'unreachable-start' : 'reachable'; why[k] = (why[k] || 0) + 1;
      if (VERB && (!unreach || args.includes('-a'))) { console.log(`\n${id} ${en.places[0]} unreach ${unreach}/${es.length} round ${b.round}`);
        const rows = b.grid.def.grid.map((r) => r.split('')); for (const u of b.units) if (!u.dead && u.hp > 0) rows[u.y][u.x] = u.team === 'heroes' ? 'H' : 'X';
        console.log(rows.map((r) => r.join('')).join('\n'));
        for (const u of b.units) console.log(` ${u.team} ${u.name || u.id} hp ${u.hp}/${u.maxHp} at ${u.x},${u.y} ${u.down ? 'down' : ''}${u.dead ? 'dead' : ''}`); } } }
  if (lto) console.log(`${id} lvl ${en.level} ${en.places[0]}: timeouts ${lto}/${N}`); }
console.log(`total ${to}/${tot} = ${(100 * to / tot).toFixed(1)}%`, why);
