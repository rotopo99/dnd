// Pacing harness: rounds + win% per tier (road / node / elite / boss / finale) and level bucket (2, 5, 8, 11, late), party of 3 and 4.
// Reuses balance.mjs (v3Rate: starter kits + talents + gadget, party of the encounter level). Tier by id:
//   road = normal (patrols / hosts), node = quest (enc-*), elite = *-elite / elite-kind non-boss, boss = boss / monster fights, finale = w-cc-finale.
// Usage: node tools/sim/pacing.mjs [--n 20] [--seed 1] [--sizes 3,4] [--part i/k] [--json out.json] [--from a.json,b.json] [--list] [--only id,id] [--map roam|arena]
import fs from 'node:fs';
process.argv.push('--mode', 'none'); // balance.mjs is a library here
const { kindV3 } = await import('./balance.mjs');
const { GAME_DATA } = await import('../../game/src/data/index.js');
const args = process.argv.slice(2).filter((a, i, all) => !(a === '--mode' || all[i - 1] === '--mode'));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const N = +opt('--n', 20), SEED = +opt('--seed', 1), SIZES = opt('--sizes', '3,4').split(',').map(Number);
const ROAMMAP = opt('--map', 'roam') === 'roam';
const encs = GAME_DATA.ENCOUNTERS;
const { bossScale } = await import('../../game/src/world/wave4.js');
// --map roam: the real battle (cut of the node's free map, foes ROAM.battle.foeGap tiles toward the nearest exit), as wave5.mjs --map roam
const { roamMapFor } = await import('../../game/src/world/roam.js'); const { roamBattleMap } = await import('../../game/src/world/roam-battle.js');
const { ROAM } = await import('../../game/src/data/world/roam.js'); const { parseMap, blocksMove, T_WATER, T_HAZARD } = await import('../../game/src/rules/grid.js');
const { createRng } = await import('../../game/src/rules/rng.js'); const { simulateBattle } = await import('../../game/src/rules/simulate.js');
const { worldHero, v3Hero } = await import('./balance.mjs'); const { ENEMIES_V3 } = await import('../../game/src/data/enemies-v3.js');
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
function rate(enc, n, seedBase, size, roam) {
  const list = enc.enemies; for (const id of list) if (!GAME_DATA.ENEMIES[id] && ENEMIES_V3[id]) GAME_DATA.ENEMIES[id] = ENEMIES_V3[id];
  // BALANCE-wave8 §1: the game's small-party boss rule (scenes/world-battle.js encounterSetup → world/wave4.js bossScale)
  const foes = bossScale(size, enc.id, list.slice(0, Math.ceil(list.length * size / 4)), GAME_DATA.ENEMIES);
  const rng = createRng(seedBase * 104729 + enc.id.length * 31 + size + (enc.id.charCodeAt(enc.id.length - 1) * 977));
  let w = 0, rounds = 0;
  for (let t = 0; t < n; t++) {
    const heroes = Array.from({ length: size }, () => v3Hero(worldHero(rng, enc.level, false), enc.level));
    const map = roam && enc.places?.length ? (roamMap(enc.places[0], size, foes.length, rng) || undefined) : undefined;
    const r = simulateBattle({ map, heroes, enemies: foes, data: GAME_DATA, seed: rng.int(1, 1e9), maxRounds: 30 });
    if (r.winner === 'heroes') w++; rounds += r.rounds;
  }
  return { rate: w / n, rounds: rounds / n };
}
const BOSS = /boss|monster|^v4-mon-|^enc-(great-mech|plague-seed|vibe-burner|judge$)/;
export const tierOf = (id) => id === 'w-cc-finale' ? 'finale' : BOSS.test(id) ? 'boss' : kindV3(id) === 'elite' ? 'elite' : kindV3(id) === 'quest' ? 'node' : 'road';
export const bucketOf = (L) => L <= 3 ? 2 : L <= 6 ? 5 : L <= 9 ? 8 : L <= 13 ? 11 : 'late';
const ids = Object.keys(encs).filter((k) => /^(v3-|v4-|enc-|w-)/.test(k) && encs[k].enemies?.length && encs[k].level);
let rows = [];
if (opt('--from')) for (const f of opt('--from').split(',')) rows.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
else {
  const [pi, pk] = (opt('--part', '0/1')).split('/').map(Number);
  const ONLY = opt('--only', null)?.split(',');
  ids.forEach((id, i) => { if (i % pk !== pi || (ONLY && !ONLY.includes(id))) return; for (const size of SIZES) { const e = { ...encs[id], id }; const r = rate(e, N, SEED, size, ROAMMAP); rows.push({ id, size, level: e.level, tier: tierOf(id), ...r }); } });
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(rows));
}
if (!args.includes('--list') && !opt('--json') || opt('--from')) {
  const g = {}; for (const r of rows) for (const key of [`${r.tier}|${r.size}|${bucketOf(r.level)}`, `${r.tier}|${r.size}|all`]) (g[key] ||= []).push(r);
  console.log('tier    size lvl   n  win%  rounds'); const order = ['road', 'node', 'elite', 'boss', 'finale'];
  for (const t of order) for (const s of SIZES) for (const b of [2, 5, 8, 11, 'late', 'all']) { const a = g[`${t}|${s}|${b}`]; if (!a) continue;
    console.log(`${t.padEnd(7)} ${s}  ${String(b).padEnd(5)} ${String(a.length).padStart(3)} ${(100 * a.reduce((x, y) => x + y.rate, 0) / a.length).toFixed(0).padStart(4)}  ${(a.reduce((x, y) => x + y.rounds, 0) / a.length).toFixed(1).padStart(5)}`); }
}
