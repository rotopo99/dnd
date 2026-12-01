// Wave 8: party-of-2 boss scale rule. Boss fights (pacing.mjs BOSS tier, real roam cut) with a candidate rule per party size:
//   foes = first ceil(n*s/4) (current), minus `drop` minions (never the boss, index 0), boss hpPct = bossHp[size].
// Usage: node tools/sim/wave8-scale.mjs [--n 16] [--sizes 2,3,4] [--cfg "2:1:0,2:0.7:0"] [--seed 1] [--part i/k]
// --only id --reduce r: one encounter through world/data.js encounterEnemies (finale with r closed terminals)
//   cfg item = size:bossHp:drop  (several items = several runs; sizes without an item use the current rule)
import fs from 'node:fs';
process.argv.push('--mode', 'none');
const { kindV3, worldHero, v3Hero } = await import('./balance.mjs');
const { GAME_DATA } = await import('../../game/src/data/index.js');
const args = process.argv.slice(2).filter((a, i, all) => !(a === '--mode' || all[i - 1] === '--mode'));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const N = +opt('--n', 16), SEED = +opt('--seed', 1), SIZES = opt('--sizes', '2,3,4').split(',').map(Number);
const encs = GAME_DATA.ENCOUNTERS; const RED = opt('--reduce', null) == null ? null : +opt('--reduce', 0); const ONLY = opt('--only', null);
const { encounterEnemies } = await import('../../game/src/world/data.js');
const { roamMapFor } = await import('../../game/src/world/roam.js'); const { roamBattleMap } = await import('../../game/src/world/roam-battle.js');
const { ROAM } = await import('../../game/src/data/world/roam.js'); const { parseMap, blocksMove, T_WATER, T_HAZARD } = await import('../../game/src/rules/grid.js');
const { createRng } = await import('../../game/src/rules/rng.js'); const { simulateBattle } = await import('../../game/src/rules/simulate.js');
const { ENEMIES_V3 } = await import('../../game/src/data/enemies-v3.js');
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

const BOSS = /boss|monster|^v4-mon-|^enc-(great-mech|plague-seed|vibe-burner|judge$)/;
function rate(enc, n, size, hpPct, drop) {
  const list = enc.enemies; for (const id of list) if (!GAME_DATA.ENEMIES[id] && ENEMIES_V3[id]) GAME_DATA.ENEMIES[id] = ENEMIES_V3[id];
  let k = Math.ceil(list.length * size / 4); k = Math.max(1, k - drop);
  const IDX = opt('--idx', null)?.split(',').map(Number); // --idx 0,1,4: keep these entries of the full list, then ceil(n*s/4)
  const base = IDX ? IDX.map((i) => list[i]).slice(0, Math.max(1, Math.ceil(IDX.length * size / 4))) : RED != null ? encounterEnemies(enc.id, size, { reduce: RED }) : list.slice(0, k); // --reduce r: the real rule incl. closed finale terminals
  const BK = +opt('--boss-k', 1); // --boss-k k: first foe gets max HP x k (a copy id^w8k; proposal check for the finale judge)
  if (BK !== 1) { const id = base[0], e = GAME_DATA.ENEMIES[id]; const nid = `${id}^w8k${BK}`; GAME_DATA.ENEMIES[nid] ||= { ...e, id: nid, hp: Math.round(e.hp * BK) }; base[0] = nid; }
  const foes = base.map((e, i) => (i === 0 && hpPct < 1 ? { enemy: e, hpPct } : e));
  const rng = createRng(SEED * 104729 + enc.id.length * 31 + size + (enc.id.charCodeAt(enc.id.length - 1) * 977)); // same hero seeds for every cfg
  let w = 0, rounds = 0;
  for (let t = 0; t < n; t++) {
    const heroes = Array.from({ length: size }, () => v3Hero(worldHero(rng, enc.level, false), enc.level));
    const map = enc.places?.length ? (roamMap(enc.places[0], size, foes.length, rng) || undefined) : undefined;
    const r = simulateBattle({ map, heroes, enemies: foes, data: GAME_DATA, seed: rng.int(1, 1e9), maxRounds: 30 });
    if (r.winner === 'heroes') w++; rounds += r.rounds;
  }
  return { w, rounds, n };
}
const cfgs = (opt('--cfg', '') || '').split(',').filter(Boolean).map((s) => s.split(':').map(Number));
const runs = [[ 'current', {} ]];
for (const [s, h, d] of cfgs) runs.push([`size${s} hp${h} drop${d}`, { [s]: [h, d || 0] }]);
const ids = Object.keys(encs).filter((k) => /^(v3-|v4-|enc-|w-)/.test(k) && encs[k].enemies?.length && encs[k].level && (ONLY ? k === ONLY : BOSS.test(k) && k !== 'w-cc-finale'));
const [pi, pk] = opt('--part', '0/1').split('/').map(Number);
console.log(`boss encounters: ${ids.length}, n=${N} per encounter and size`);
for (const [name, cfg] of runs) {
  const out = {};
  for (const size of SIZES) {
    if (name !== 'current' && !cfg[size]) continue;
    const [h, d] = cfg[size] || [1, 0]; let w = 0, r = 0, n = 0; const per = [];
    ids.forEach((id, i) => { if (i % pk !== pi) return; const x = rate({ ...encs[id], id }, N, size, h, d); w += x.w; r += x.rounds; n += x.n; per.push(x.w / x.n); });
    out[size] = `${(100 * w / n).toFixed(0)}% / ${(r / n).toFixed(1)}r (enc <40%: ${per.filter((p) => p < 0.4).length}, >85%: ${per.filter((p) => p > 0.85).length})`;
  }
  console.log(name.padEnd(22), JSON.stringify(out));
}
