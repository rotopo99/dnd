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

## Roam stall fix and the long tail (2026-11-30, pass 2)
**Cause of the round-limit draws.** `roamBattleMap` placed every start by a BFS that walked *through* walls: foes "toward the nearest exit" (and sometimes a party member) landed behind a wall, behind a barrel, or in a pocket whose only way round lay outside the cut region. Not the AI. Fix (`world/roam-battle.js`): starts are taken only from cells walkable from the leader (`distanceField`); if the leader's pocket is smaller than the number of units, the biggest walkable area of the cut is used. The same code serves the free map (`scenes/roam.js` provider), so players no longer get an unreachable foe either; the "Отход" / exit retreat stays as before.
Diag: `node tools/sim/stall-diag.mjs [--n 40] [--only id] [-v]` (lvl 4-6 roam battles, party of 3). Timeouts 51/1000 (5.1%, 35 with a foe cut off at the start) -> 3/1000 (0.3%, all reachable: a lone hero vs the speed-0 `boss-sputnik-guardian`). `tools/sim/wave6.mjs` timeouts 11-13% -> 0-1%; its lvl 4-6 win rates rose 8 pp (wolves 82, hall 85, duel 86, guard 90 — the stalls were counted as losses; above the 65-80% wave-6 target, for game-designer). Test: `tools/test.mjs` "roam battles lvl 4-6 do not stall" (200 battles, <= 3 draws; 8 before the fix).

**Long tail re-measured** (pacing, roam, n 16): most of the list were stalls. `v3-wp-patrol` 4.6 / 5.4, `v3-tek-shrine` 5.5 / 5.6, `v3-wp-corridor` 6.1 / 5.9, `v3-mech-plague` 6.0 / 5.1, `v3-cult-plague` 6.2 / 5.4, `enc-harmony-fall` 4.3 / 7.0, `enc-w3-raid-wp` 3.4 / 4.2, `enc-w5-bridge` 5.9 / 6.4 (P3 / P4 rounds) — no change needed.
Tuned (n 96, P3 / P4, win% / rounds, before -> after):
| Fight | Entry | Before | After |
|---|---|---|---|
| `w-villages-beacon` | `power { p 2.8, hp 0.1, dmg 7.5 }` | 78/93% · 16.4/12.9 | 84/96% · 8.3/6.9 |
| `w-villages-hatch` | `power [{ p 2.74/2.75, hp 0.35, dmg 4.8 }]` | 70/83% · 10.9/11.3 | 76/82% · 7.1/7.1 |
| `v3-agro-chief` | `POWER_V3 hp 0.1, dmg 7` (was 0.2 / 4) | 42/60% · 10.0/9.1 | 44/59% · 7.6/7.0 |
| `v3-crg-collector` | `POWER_V3 hp 0.1, dmg 5.6` (was 0.2 / 4) | 11/50% · 7.5/9.1 | 16/52% · 6.7/7.4 |
| `v4-boss-lis-9` | `POWER_V3 hp 1, dmg -7` (p 0.85 < 1: a bigger hp share = less HP, a negative dmg share = +1 damage) | 51/84% · 16.1/12.1 | 54/89% · 14.4/10.8 |
`w-*` fights use `scaledEnemy` (HP x p), so `power` there now takes the same object form `{ p, hp, dmg }` (`data/enemies.js`). Lis-9 is a boss: tuned into the boss band 10-14, not <= 9. Beacon / hatch P3 win +6 is at the n 96 noise (+-4.5).
Still > 10 rounds in the full run (n 16, mostly bosses inside 10-14): `w-cc-dead` P3 14.8, `w-eve-1/2` 10-12.7, `enc-cyber-priest-strong` 13.9/16.8, `v4-boss-cyber-priest` P4 17.8 (see above), `v4-crg-elite` 11.5/13, `v4-wild-elite` P3 11.3, `w-agro-checkpoint` P3 13.1. Totals after: road 84/90% 6.6/6.2, node 79/90% 5.6/5.3, elite 52/75% 8.1/7.5, boss 48/77% 10.2/9.4. `finale.mjs --small 1` identical to before.

**Wave 6 lvl 4-6 retuned** after the stall fix (director: 70-80% for a party of 3, 5-8 rounds; `enemies-wave6.js` W hit / dmgK): wolves hit +1 -> 78% / 5.5, hall dmgK 6 hit 7 -> 76% / 5.5, duel dmgK 5.5 hit 8 -> 71% / 7.8, guard androids dmgK 3.0 hit 5, lasers hit 5 -> 77% / 5.4 (`wave6.mjs`, n 30/class, roam, 0% timeouts). echo 74%, trial 72% unchanged.
