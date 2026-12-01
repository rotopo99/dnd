// Battle 2 — burning service corridors near Nikola's workshop.
// Narrow 1-tile corridors, fire '~' after the blast (each has a detour), skrilet ambush from the lower maze.
// 24x13. E order (row-major): r2 cultist (right room), r8 skrilet (lower pocket, starts invisible — via its ability).
// BALANCE-wave8 §4 (director 2026-12-01): map-local copies (same ids — codex / loot), weapon damage + TUNE.dmg flat.
import { ENEMIES } from '../enemies.js';

const TUNE = { dmg: 1 };
const harder = (id) => ({ ...ENEMIES[id], weapon: { ...ENEMIES[id].weapon, dice: `${ENEMIES[id].weapon.dice}+${TUNE.dmg}` } });

export default {
  id: 'prologue-2',
  name: 'Сервисные коридоры',
  intro: 'b2_intro',
  grid: [
    '########################',
    '#.....#..~.....~.#.....#',
    '#..P..#.~~..c....#..E..#',
    '#.....#.....~....#.c...#',
    '###.######.###.#####.###',
    '#.....~...........~....#',
    '#.###.###.#####.####.#.#',
    '#.#...#.....~.....#..#.#',
    '#.#.c.#..####.#E..#.~#.#',
    '#...~.#..#....#...#....#',
    '###.###..#.~..#.c.####.#',
    '#.........#......~.....#',
    '########################',
  ],
  enemies: [harder('cultist'), harder('skrilet')],
  allies: [],
  win: 'killAll',
  lose: 'heroDown',
};
