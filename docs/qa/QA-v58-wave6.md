# QA v58: content wave 6 (8 quests, c14 "Последнее слово")

Date: 2026-11-30. Spec: `docs/specs/content-wave6.md`. Method: per-quest saves built with the game's own `newSave`/`gainXp`/`recruit` (talents set on the hero so the world flags exist; `s.rep` of hostile factions zeroed for cringegons/cult/mechanids, hero class set to `cybertech` for the Киберспейс run), loaded via the menu, `?gfx=3d`; after that only real UI (Tab node menu, talk buttons, quest modals, check scene, cinema keys). Harness: `tools/out/qa58-sess.mjs`, `qa58-lib.mjs`, `qa58-h.mjs`, `qa58-bot.mjs`. Screenshots: `tools/out/qa58-*.png`. Machine was heavily loaded (key presses lag 2-3 s), so timed parts were scripted in a single command.

## Coverage
| Quest | Lvl | Flag options used (all visible with the flag, resolve) | Outcome reached via UI |
|---|---|---|---|
| w6-herd | 5 | lore-hint (herb-pack, toast), rumors, hazard-sense (toast text shown), beast-talk (night closed without fight) | `herd-led`, turn-in with Laika: +10 Mutants-F, 380 XP, `gift` delayed queued (day 6) |
| w6-honor | 4 | noble-gesture (speech auto), any-weapon (duel as check) | `duel-lost` -> exile via Kukush turn-in (tin +4, 280 XP, 60 cr, oath cord). stop-fight / faction-legend / real duel battle NOT played |
| w6-harvest | 6 | booze-immune, camera-off, hidden-quests (+cellar), hide-item; second run telekinesis | `clean` (UI), `loud` (alarm -> battle lost -> 338 XP / 60 cr = x0.75 correct). `sold` not played |
| w6-ledger | 8 | officialese (check), voice-mimic (+200 cr), blackmail, "known" read via dossier | `copy` via radio turn-in; `exposed` delayed queued (day 10). archives option seen, not taken |
| w6-spam | 9 | rumors, hidden-quests (skips search), craft-grenade | `smashed` (+2 Предложка, 480 XP, 70 cr) |
| w6-echo | 13 | judge-eye (skips trace), spirit-talk (sever DC 14) | `lost` (failed roll), `ended` (c14 silence), `freed` (c14 pull + QTE) |
| w6-trial | 14 | blackmail, spirit-talk, judge-eye, noble-gesture | `won` (4/3), radio turn-in |
| w6-ice | 15 | hazard-sense, craft-grenade, ancient-tech, any-weapon (bunker-rifle) | `done` (pay 150 -> reward 150, capacitor) |

Flags exercised in UI: 20 of 22 (not exercised: stop-fight, faction-legend; prophetic-dream note shows only on the `guard` fight stage, not reached). Every flag option is shown only with the flag (the normal path was always listed next to it).

## c14
- Plays right after the sever check (stage `exit`), `cine-seen:c14-last-word` set (once). Beats as in spec: silence -> silhouette "1998" -> dialogue; spirit-talk adds the extra lines (cat Бублик, fear of not being afraid).
- Choice bar 12 s with options Умно/Жёстко/Мягко/Молчать (`qa58-c14-choice.png`); expiry -> "Вы молчите", `echo-ended` (verified twice).
- Pull -> QTE НИТЬ, keys Q E R F, window 5.6 s: all four -> `echo-freed`, last frame blinking "Копейка"; missed (timeout) -> `echo-lost`, scrilet ending. Both branches work.
- Not played: "Остаться рядом" (stay).

## R1-R3
- Dialogue topics: `w6Topics` returns Lichai (3) and Marta (2) lines for the right flags (checked in page, not opened in the topic menu UI).
- Dossier: `ledger-leaked/delivered` and `echo-freed` give rows, text keys resolve ("Книга выплат...", "Фёкла Копейка..."); epilogue slides epi-herd/ledger/echo/trial are produced.
- mq4-eve: not reachable in UI. `eveSetup` called directly: herd-led -> ally `wolf-1-grey-l16`; herd-sold -> `scv-vet-l16`; echo-freed x0.9, +trial-won x0.81; echo-lost x1.1 + `cs-null-walker-l18`. Note: the HP multiplier is applied to ALL enemies of `w-eve-3`, not only to the Judge.
- Raw keys: all 323 `WAVE6_TEXT` keys resolve through `t()`; none seen on screen. Portraits: Okolot dialogue OK (`qa58-portrait-okolot.png`), Fyokla in c14 renders (spirit-cyan model), `fyokla` alias present in `portrait-of.js`.
- Console: 0 errors/warnings in the game (the only 404 came from my own bad import path).

## Issues
| # | Sev | Steps | Expected / actual | Where |
|---|---|---|---|---|
| 1 | Medium | w6-echo, lvl-14 ranger party, sever check | Single roll decides everything; chances 12% / 20% (spirit-talk DC 14), no retry: a miss = `echo-lost`, c14 never plays, Fyokla vanishes. Only a specced Cybertech (98%) passes. Quest is near-unwinnable for a normal build. | `quests-wave6.js` stage `sever`, `onward('late')` |
| 2 | Low | harvest clean (`harvest-clean`) | Spec: aiParty -4. Got "АИ Партия +6" (also Tin -6, Renegades -6) after the reward; rep propagation from agrozone +12 overrides. `loud` matches the spec (-10). | `consequences-wave6.js` / rep propagation |
| 3 | Low | harvest, stage `haul` with telekinesis | The flag option "✦ Вывезти мешки на телеге через боковые ворота" has exactly the same label as the normal one; the player cannot tell what the star does (no auto-success hint). | `quests-wave6.js` option `float` |
| 4 | Low | herd: rumors / lore-hint | Options do not advance the step and have no visible result besides a toast (herb-pack added silently). | `quests-wave6.js` herd `ford` |
| 5 | Low | Предложка / Киберспейс / Экспедиция with default origin | Entry blocked or gated (cringegons -60, cult -50 for a technikums hero: "Вход закрыт", needs sneak check). Quest givers are unreachable without rep work; by design, but a first-time player at lvl 9/13 meets a wall. | world access rules |
| 6 | Info | Fights | Round counts not measurable: harvest `enc-w6-guard` lost in 4 rounds with a passive hero (Space-only bot). No stall observed. honor duel/hall, trial, echo-guard battles not played. | - |
| 7 | Info | c14 length | About 47 s of text/choice with Space-skipping, spec says about 75 s; choice appears at about t=20 s of the scene. | `c14-last-word.js` |
| 8 | Info | Harness | Shared scratchpad `run.sh` was overwritten by another agent; unrelated to the game. | - |

## Not verified
Level gating below the required level (data levels match the spec: 5/4/6/8/9/13/14/15), `repeat does not double rewards`, honor real duel + stop-fight + faction-legend pardon, harvest-sold, ledger delivered/burned/leaked, spam-fixed/kept, trial-lost/bargain, ice-lost/camp, echo "stay", mq4-eve and epilogue in a real playthrough.

## Verdict
**ПРИНЯТО С ЗАМЕЧАНИЯМИ** (conditional): all 8 quests resolve through the UI, 20 of 22 flag options work with flavour text, c14 (timer, silence, QTE success/fail, spirit-talk lines) and R1-R3 logic work, no softlocks, raw keys or console errors. Fix #1 (echo sever odds / retry) before calling content-complete; #2-#3 are polish.
