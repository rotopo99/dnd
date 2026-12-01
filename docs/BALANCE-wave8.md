# Balance wave 8 (2026-12-01)

Tools (all new, `tools/sim/`): `wave8-scale.mjs` (boss scale rule, finale reduce), `wave8-prologue.mjs` (map-local prologue enemies), `wave8-summon.mjs` (COMBAT.summon override), `casters-fixes.mjs` (+`w8-*` fixes), `finale.mjs` (+1 scenario). No game files changed; numbers below are proposals for game-designer.
Noise: n = 40 per encounter and size (26 boss encounters = ~1000 battles) -> +-2 pp; classes n = 100 -> +-5 pp. Heroes: starter kits + talents, real roam map (as `pacing.mjs`).

## 1. Party of 2: boss fights
Current rule `ceil(n*s/4)`: the boss (index 0) is already always present; the problem is that 2 heroes face the boss with full HP and a minion. Measured (26 boss encounters): P2 **20%** / 9.9 r (the backlog 29-43% is older), P3 45% / 10.7 r, P4 76% / 9.4 r.
| Rule for size 2 | win P2 | rounds |
|---|---|---|
| current | 20% | 9.9 |
| boss HP x0.7 (no minion change) | 28% | 8.7 |
| boss HP x0.45 | 41% | 7.0 |
| minions -1 (boss + ceil(n/2)-1), HP x1 | 38% | 10.1 |
| minions -1, boss HP x0.85 | 45% | 9.4 |
| minions -1, boss HP x0.7 | 51% | 8.2 |
| **minions -1, boss HP x0.6** | **55%** | 7.5 |
| **minions -1, boss HP x0.55** | **57%** | 7.1 |
| minions -1, boss HP x0.5 | 59% | 6.7 |
HP alone cannot reach the target (x0.35 -> 48%, fights of 6 rounds); the dropped minion is the stronger lever. Boss alone-encounters (7 of 26 have a single enemy) get only the HP cut.
**Proposal (code in `world/data.js encounterEnemies` + `scenes/world-battle.js`, numbers as data, e.g. `WORLD_RULES.duo`):** for size <= 2: foes = `list.slice(0, max(1, ceil(n*s/4) - 1))` with the boss (index 0, `boss: true`) kept first; boss gets `hpPct: 0.55`. Sizes 3-4 unchanged. Expected: P2 57%, P3/P4 unchanged (45% / 76%). Side effect: duo boss fights last 7 rounds (target 10-14 is not reachable together with 55-75% at 2 heroes; accept or raise `hpPct` to 0.7 for 51% / 8.2 r).
Optional, size 3 (boss P3 45% vs P4 76%): boss `hpPct` 0.8 -> 50% / 9.4 r (0.9 -> 47%). Not required; P3 finale/bosses of L16+ already have `smallParty` (bossHpPct 0.9 + ally).

## 2. Finale, all terminals closed
The 68% in the backlog is the legacy v1 `w-cc-finale` (enemies.js, L5), which `ENCOUNTERS_V4` overrides in the game (re-measured: 83% all off / 58% none, P4). The live finale is L20, `reduce` = [vet x3, skrilet x2], so all five terminals leave **boss + elite** (the elite is not in `reduce`). `wave8-scale.mjs --only w-cc-finale --reduce r`, starter kits, n = 60-100:
| terminals closed | foes (P4) | P4 win / rounds | P3 win / rounds |
|---|---|---|---|
| 0 | 7 | 65% / 11.2 | 25% / 11.3 |
| 2 | 5 | 82% / 11.2 | 55% / 15.2 |
| 3 | 4 | 88% / 10.7 | 58% / 16.9 |
| 5 (all, current) | 2 | **98%** / 8.4 | 78% / 13.8 |
| 1 | 6 | 77% / 12.2 | 33% / 13.3 |
Boss HP x1.5 (all off) only reaches 93% and stretches fights to 12.8-20 rounds: boss HP is the wrong lever. Count of foes is the lever.
**Proposal (`data/enemies-v4.js`, `w-cc-finale.reduce`):** shorten the list so all-off leaves 5-6 foes: `reduce: [V('cult','vet',20), V('cult','vet',20)]` (all-off P4 82% / 11.2 r) or one entry `[V('cult','vet',20)]` (P4 **77%** / 12.2 r, in 70-80). Cost: terminals past 1-2 give no further relief; P3 at 33-55% is covered by `smallParty` ally (not in this sim; recheck with `node tools/sim/finale.mjs --size 3 --small 1` after the change; `judge-normal(5 term: boss alone)` scenario added there, best-gear 100%). Alternative (more code): terminals reduce foe HP instead of count.
**Recheck of commit 6ce18c3 (AI self-areas), `pacing.mjs --only w-cc-finale --n 40`, P3 / P4:** 25% / 11.1 r and **65% / 11.2 r**. The n=10 "45 -> 50%" was noise; rounds 9.65 -> 11.2 are inside the finale band 10-14. No action.

## 3. Ecolog / Cybertech: first skill
Cause (not weak spells): Q = `thorns` / `one-dim-shot`, a ranged **attack-roll** spell. `attackMode`: `!melee && enemyAdjacent` = disadvantage, and fanatics close in at once. Measured vs a fanatic, level 1: adjacent click 65% / 3.6 dmg, thorns 46% / 2.9, one-dim-shot 39% / 2.7; at range 5 thorns 70% / 4.6, shot 65% / 4.6 (click impossible). So Q is a trap in melee, good at range. (Also fixed in `casters-start.mjs`: the Q policy now focuses the nearest foe; before it spread damage, +10 pp for Q.)
Fix tested in memory (`--fix w8-first-save`): the first skill becomes a **save** spell like `judge-whisper` (no adjacency penalty, half damage on a save). Win %, battle 1 / 2 / 3, naive click / naive+Q (n = 100):
| class | before | after |
|---|---|---|
| ecolog | 84/78, 42/38, 51/47 | 84/**97**, 42/**69**, 51/**73** |
| cybertech | 81/70, 42/48, 38/39 | 81/**97**, 42/**93**, 38/**72** |
AI-driven: unchanged (93-100%). "no half on save" variant (`w8-first-save-nohalf`) gives Q 69-72% in b1 = still below click; rejected.
**Proposal:** `data/classes/ecolog.js` ability `thorns`: `roll: 'attack'` -> `roll: 'save', save: 'dex', onSave: 'half'` (damage line unchanged: 1d6 + castMod); `data/classes/cybertech.js` `one-dim-shot`: `roll: 'attack'` -> `roll: 'save', save: 'wil', onSave: 'half'`. Update `desc` (add "Спасбросок ЛОВ/ТВД — половина"). Risk: Q now beats the click by +13 pp in b1 and a no-miss cantrip scales to L20; if too strong, compensate with `1d6` -> `1d4` for thorns (not simulated). Check `classes-v4.mjs --only ecolog,cybertech` at L10/20 after the change.

## 4. Prologue enemies
Baseline re-measured with `wave8-prologue.mjs` (solo hero, 11 classes, rules/ai.js drives, n = 30-40 per class): **b1 93-96%, b2 87%, b3 91-92%** (backlog 79/86/83 is another measure; targets 85-90 / 75-85 / 65-80). Hero is always `hero`; foes' attack bonus is the enemy field `weapon.attack`, not `hit`.
| battle | variant (all foes of the map) | win | rounds |
|---|---|---|---|
| b1 | base | 96% | 5.1 |
| b1 | HP x1.5, dmg +1 | 88% | 6.3 |
| b1 | HP x1.25, dmg +1 | 93% | 5.6 |
| b2 | base | 87% | 4.6 |
| b2 | dmg +1 | 82% | 4.5 |
| b2 | attack +1, dmg +1, HP x1.1 | 81% | 4.8 |
| b3 | base | 91% | 12.2 |
| b3 | attack +1, dmg +1 | 79% | 12.0 |
| **b3** | **attack +2, dmg +1** | **72%** | 11.4 |
| b3 | attack +2, dmg +2 | 61% | 11.0 |
**Proposal:** give b2 and b3 map-local copies as `prologue-1.js` does (`{ ...ENEMIES.cultist, ... }`, same ids for codex / loot). Party fights keep the shared ids.
- `data/maps/prologue-2.js` `enemies`: `cultist` and `skrilet` copies with `weapon.dice` +1 flat (`'1d6'` -> `'1d6+1'`; skrilet likewise). Expected 82%.
- `data/maps/prologue-3.js` `enemies`: `acolyte`, `cultist` x2 copies with `weapon.attack` +2 (cultist 2 -> 4, acolyte 5 -> 7) and `weapon.dice` +1 flat (cultist `'1d6+1'`, acolyte `'1d8+1'`); HP unchanged. Expected 72%.
- `data/maps/prologue-1.js` `TUNE`: only if the director wants 85-90 for an AI-driven hero: `fanaticHp 8 -> 12, gunnerHp 7 -> 10, fanaticDice '1d4' -> '1d4+1', gunnerDice '1d4' -> '1d4+1'` (88%). **Caution:** a naive click hero is at 72-100% by class (technomant 72, itishnik 75), this would push casters under 60%; I recommend leaving b1 unchanged (the naive floor matters more than the AI figure).
Not simulated: naive-click rates for b2 / b3 (already 20-60%, see BALANCE-casters-start.md) — +1 damage lowers them further; the hints, not numbers, carry those.

## 5. Summon scaling (`COMBAT.summon` = +3 HP, +1 dmg per summoner level above 1)
`wave8-summon.mjs --sd X --n 20 --levels 10,20 --size 3` (classes-v4 normal fights, party of 3 of one class; 95% CI +-5 pp). dmgPerLevel 1 / 0.5 / 0.25 (hp 3), win % at L20 (rounds): arbiter 99 (4.0) / 99 (4.8) / 96 (5.2); ecolog 99 (5.2) / 98 (5.7) / 94 (5.9); itishnik 97 (4.5) / 97 (4.8) / 97 (5.1); non-summon classes unchanged (zabivnoy 96, ranger 97, technomant 98). At L10 all variants within 1-3 pp (arbiter 83, ecolog 94-95, itishnik 98).
Reading: +19 at L20 shortens summon-class fights by 0.7-1.1 rounds (arbiter 4.0 vs 5.2) and adds +3-5 pp, but those classes sit with the others (92-99% for all at L20; the metric band is the same as before). Not out of balance, only faster. **Proposal:** `data/combat.js` `summon: { hpPerLevel: 3, dmgPerLevel: 0.75 }` (+14 at L20, midway; keeps summon fights ~0.4 rounds longer). Keep 1.0 if the director prefers summoners strong. Pacing tiers not affected (summons are 1 of 11 classes).

## Open / not done
- Naive-click prologue rates for b2/b3 under the proposals; best-gear finale `--small 1` with the new `reduce`; duo rule with the real `smallParty` allies.

## Решения режиссёра (2026-12-01, внесено в код)
1. **Босс у малой партии** — `WORLD_RULES.bossScale` (`data/world/rules.js`), логика `world/wave4.js bossScale`, вызов в `scenes/world-battle.js encounterSetup` до `smallParty`. Размер 1–2: −1 миньон (босс остаётся, ≥ 1 враг), ЗДР босса ×0.55; размер 3: ЗДР босса ×0.8; 4 — без изменений. Энкаунтеры `WAVE4_RULES.smallParty.enc` и бои без `boss` не трогаются. `pacing.mjs` (n 20, учитывает правило): boss P2 **52%** / 7.1 р, P3 **54%** / 9.1 р, P4 79% / 8.9 р. Слабое место: boss L2 P2 8% (2 энкаунтера).
2. **Финал v4**: `w-cc-finale.reduce = [V('cult','vet',20)]` — все терминалы сняты → 6 врагов. `finale.mjs` (best-gear, n 20/класс; сценарии терминалов теперь через живой `encounterEnemies(reduce)`): P4 0/3/5 терм. 86/85/85%; P3 `--small 1` 70/78/78%. Starter-kits (§2 выше): P4 ~77%.
3. **Шипы / Одномерный выстрел** — спас ЛОВ / ТВД, половина при успехе (`data/classes/ecolog.js`, `cybertech.js`). `classes-v4.mjs` n 40 (до → после): solo L10 эколог 56→57%, кибертех 72→73% (полоса прочих 46–68%), L20 54→52%, 54→56% (45–72%); P3 L10/L20 эколог 98/99, кибертех 88/88 (80–99%). В пределах ±5 п.п.; кости не урезались.
4. **Пролог** (пересмотрено): копии врагов с урон +1 в `data/maps/prologue-2.js` (`TUNE`); b1 и **b3 без изменений**. Вариант b3 «атака +2, урон +1» дал наивному кастеру 1–5%; «атака +1, урон +0» — итишник 15%, техномант 21% (`casters-start.mjs` n 100, наивно b3: zabivnoy 86, mutant 76, arbiter 82, ugolovnik 69, slavotech 57, ranger 49, cybertech 40, ecolog 36, reper 36) → по правилу «< 20% — убрать» прибавку на b3 сняли. Итог: наивный клик b2 55→46% (среднее по 11 классам), b3 60% (как было); ИИ-герой b2 86–99% (ср. 94%), b3 80–98% (ср. 90%).
5. **Призывы**: `COMBAT.summon.dmgPerLevel` 0.75, бонус округляется вниз (`rules/combat.js scaleSummon`), +14 на L20.
