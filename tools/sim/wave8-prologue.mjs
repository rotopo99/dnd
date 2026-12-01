// Wave 8: prologue enemy tuning with separate (map-local) enemy copies, as battle 1 already does (TUNE in data/maps/prologue-1.js).
// Solo level-1 hero, 11 classes x first path, races rotate, rules/ai.js drives the hero (as balance.mjs --mode prologue).
// Usage: node tools/sim/wave8-prologue.mjs [--n 40] [--b 1,2,3] [--v "name:hpK:hit:dmgSteps,..."] [--policy ai|naive]
//   variant applies to every enemy of the map copy: max HP x hpK, weapon.attack + hit (enemy attack bonus field), weapon dice + dmgSteps (flat)
import { GAME_DATA, MAPS } from '../../game/src/data/index.js';
import { ENEMIES } from '../../game/src/data/enemies.js';
import { CLASS_ORDER, CLASSES } from '../../game/src/data/classes/index.js';
import { RACES } from '../../game/src/data/races.js';
import { PLAYABLE_RACES } from '../../game/src/data/index.js';
import { buildCreature, isAllowed } from '../../game/src/rules/character.js';
import { simulateBattle } from '../../game/src/rules/simulate.js';
import { gadgetFor } from '../../game/src/data/gadgets.js';
import { starterKit } from '../../game/src/world/data.js';
const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const N = +opt('--n', 40), BS = opt('--b', '1,2,3').split(',');
const variants = [['base', 1, 0, 0], ...(opt('--v', '') || '').split(',').filter(Boolean).map((s) => { const [n, h, t, d] = s.split(':'); return [n, +h, +t, +(d || 0)]; })];
function hero(race, cls) {
  const path = CLASSES[cls].paths[0].id; const kit = starterKit(cls, path); const inventory = {};
  for (const id of kit?.belt || []) inventory[id] = (inventory[id] || 0) + 1;
  return buildCreature({ race, cls, path, data: GAME_DATA, id: 'hero', name: 'T', gadget: gadgetFor(cls)?.id, inventory });
}
function tuned(map, hpK, hit, dmg) {
  if (hpK === 1 && !hit && !dmg) return map;
  const enemies = map.enemies.map((e) => { const d = typeof e === 'string' ? ENEMIES[e] : e; const w = d.weapon ? { ...d.weapon, attack: (d.weapon.attack ?? 0) + hit, dice: dmg ? `${d.weapon.dice}+${dmg}` : d.weapon.dice } : d.weapon;
    return { ...d, id: d.id, hp: Math.max(1, Math.round(d.hp * hpK)), weapon: w, }; });
  return { ...map, enemies };
}
const pc = (x) => `${(100 * x).toFixed(0)}%`;
for (const [name, hpK, hit, dmg] of variants) {
  const row = [];
  for (const B of BS) {
    const map = tuned(MAPS[`prologue-${B}`], hpK, hit, dmg); let w = 0, t = 0, r = 0;
    for (const cls of CLASS_ORDER) {
      const ok = PLAYABLE_RACES.filter((x) => isAllowed(RACES[x], CLASSES[cls]));
      for (let i = 0; i < N; i++) { const res = simulateBattle({ map, heroes: [hero(ok[i % ok.length], cls)], data: GAME_DATA, seed: 977 * (i + 1) + B * 31, maxRounds: 30 }); t++; if (res.winner === 'heroes') w++; r += res.rounds; }
    }
    row.push(`b${B} ${pc(w / t)} (${(r / t).toFixed(1)}r)`);
  }
  console.log(name.padEnd(22), row.join('  '));
}
