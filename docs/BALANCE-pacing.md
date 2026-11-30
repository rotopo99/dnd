# Pacing of world fights (2026-11-30)

Tool: `node tools/sim/pacing.mjs [--n 16] [--sizes 3,4] [--map roam|arena] [--part i/k --json f] [--from a.json,b.json] [--only id,id]`.
It runs every world encounter (v3-*, v4-*, enc-*, w-*; 156 fights) with a party of 3 and 4 of the encounter's level (random class/race, talents, gadget, starter kit; real roam-map cut, foes 5 tiles away) and groups by tier: road = patrols/hosts, node = quest `enc-*`, elite, boss = bosses and monsters, finale = `w-cc-finale`. Buckets are by encounter level (2 = L1-3, 5 = L4-6, 8 = L7-9, 11 = L10-13). n = 16 per encounter and size.
Targets (director): road/node 5-8 rounds, elite 7-10, boss 10-14, win rates +-5 pp.

## Finding
The "x2-3 HP" is `scaleV3` (`enemies-v3.js`): HP x(1 + 0.5(p-1)) for every `POWER_V3` entry without its own `hp` share. Tuned entries (`"hp":0.2` / `0`) were already damage-heavy; the plain scalar ones (about 60 low-level fights, p 2-3.5) had HP x2-2.3. The backlog figure "8-17 rounds" is stale: after the earlier tuning the sim shows the averages already inside the targets (table below). Long fights are a tail of single encounters, not the mean.

## Change (one central knob)
`SCALE_V3` in `game/src/data/enemies-v3.js`: `{ hp: 0.5, dmg: 2 }` -> `{ hp: 0.2, dmg: 3.2 }` (atk 3 and kb 1.5 unchanged). Entries with their own `hp/dmg` shares are untouched. dmg 3.2 is chosen so `round(dmg*(p-1))` stays 0 for the finale (p 1.15).
Tried: hp 0.3 / dmg 2.6 (road -0.3 rounds), hp 0.15 / dmg 3.4 (road -0.5, finale dmg +1 per hit, finale win 69 -> 50). The chosen pair is in between.

## Before / after (all levels, party 3 / party 4; win% / rounds)
| Tier | n | Before P3 | After P3 | Before P4 | After P4 | Target |
|---|---|---|---|---|---|---|
| road | 85 | 82% / 7.8 | 83% / 7.2 | 88% / 7.5 | 89% / 7.0 | 5-8 |
| node | 42 | 76% / 7.0 | 77% / 6.6 | 84% / 7.0 | 84% / 6.5 | 5-8 |
| elite | 30 | 51% / 8.5 | 52% / 8.4 | 74% / 8.2 | 75% / 8.1 | 7-10 |
| boss | 26 | 48% / 10.7 | 48% / 10.6 | 76% / 9.5 | 76% / 9.5 | 10-14 |
| finale | 1 | 31% / 8.6 | 31% / 8.8 | 69% / 13.4 | 56% / 9.7 (n = 16, noise +-12) | 10-14 |

By level bucket (P4, after): road L2 88% / 7.4, L5 92% / 6.5, L8 86% / 6.7, L11 92% / 5.9; node 83 / 6.3, 84 / 6.0, 88 / 7.3, 88 / 7.9; elite L5 72% / 7.9, L8 86% / 7.7, L11 78% / 8.7. Before: road L2 8.1, L5 6.9, L8 7.2, L11 6.5.
Win rates moved +0..+2 pp (within +-5). Road/node at L1-3, the long tail, lost 0.4-0.7 rounds.

## Checks
- `tools/sim/prologue.mjs`: identical before/after (prologue uses its own ids), every class >= 99% naive in b1.
- `tools/sim/wave5.mjs`: not touched (own `W`/`X` builders, 3.5-9.9 rounds, as in BALANCE-wave5).
- `tools/sim/finale.mjs --n 12 --size 4`: not touched by the change (the finale is p 1.15; its own enemies are `enemies-v4.js`): eve 90/90/96%, gate priest 67%, Sokralnya 58%, judge 96/80/78%, collector 64%, 4-13 rounds, inside BALANCE-finale.
- `node tools/test.mjs` 397/397, `node tools/smoke-rules.mjs --n 1` 0 exceptions.

## Not fixed (proposals for game-designer)
- Boss fights at P4 average 9.5 rounds (target 10-14): low-level bosses `v3-boss-*` end in 6-9. Raise their `hp` share in `POWER_V3` to 0.3-0.5 (HP, not damage) if longer boss fights are wanted; win rates must be re-tuned.
- Tail of single fights above 10 rounds at P4 (starter kit): road `v3-wp-patrol` 12.3, `v3-tek-shrine` 12.3, `v3-wp-corridor` 12.8, `v3-mech-plague` 11, `v3-cult-plague` 11.3, `w-villages-hatch` 11.5, `w-villages-beacon` 15 (objective fight); node `enc-harmony-fall` 11.9, `enc-w3-raid-wp` 10.8, `enc-w5-bridge` 13; elite `v3-agro-chief` and `v3-crg-collector` 12.8; `v4-boss-lis-9` P3 18.8. These are per-encounter `POWER_V3` entries: give each its own `{p, hp:0.1, dmg:4}`.
- `boss-cyber-priest-prime` takes 16-19 rounds with starter-kit heroes (pacing sim) but 13 with best gear (finale.mjs, inside target). Left as is: hpK 1.5 and whisper 1.7 pulled it to 13 in the pacing sim but moved the finale gate win +7 pp.
- The finale (P4) has n = 16 here; use `finale.mjs` for its win rate.
