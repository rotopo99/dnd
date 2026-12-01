// Content wave 7 helpers (docs/specs/content-wave7.md §5, §7). Pure (no DOM).
//   w7EveMods(encId)        rows of W7_EVE_MODS for a wave of mq4-eve (world/wave4.js eveMods appends them AFTER EVE_MODS:
//                           allyCap takes the bottom rows first — Лис-1 gets the w-eve-1 slot before Ласточка)
//   w7EveLines(save, n)     lines of the mq4-eve lull rest-N: Лис-1 (lis-ally), Ладов «Свои пришли» (army-sworn)
//   w7CineFlag(save, f)     derived cine flags of c15 (world/cine.js hasFlag): lis-wins-2 — w7-lis-wins ≥ 2 (the МОДУЛЬ QTE
//                           is skipped); lis-free-ok — w7-lis-wins ≥ 1 and (spirit-talk or the won hacking round 3, взлом 16)
import { W7_EVE_MODS, W7_EVE_LINES, WAVE7_RULES as R } from '../data/world/quests-wave7.js';
import { counterValue, partyFlagSet } from './state.js';

const on = (save, f) => !!save?.flags?.[f];

export const w7EveMods = (encId) => W7_EVE_MODS.filter((m) => !m.waves || m.waves.includes(encId));

export const w7EveLines = (save, n) => W7_EVE_LINES.filter((l) => l.n === n && on(save, l.flag)).map(({ text, color }) => ({ text, color }));

const spirit = (save) => { try { return !!save?.hero && partyFlagSet(save).has('spirit-talk'); } catch { return false; } };
export function w7CineFlag(save, f) {
  if (!save?.flags) return false;
  if (f === 'lis-wins-2') return counterValue(save, 'w7-lis-wins') >= R.allyAt;
  if (f === 'lis-free-ok') return counterValue(save, 'w7-lis-wins') >= R.freeAt && (on(save, 'w7l4-win-3') || spirit(save));
  return false;
}
