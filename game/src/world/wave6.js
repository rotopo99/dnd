// Content wave 6 helpers (docs/specs/content-wave6.md §4). Pure (no DOM). The reactive flags R1–R3 are read here:
//   w6Topics(save, npcId)    R1 Лишай (herd-*), R2 Марта (ledger-*): «расспросить» by flag (world/npc-actions.js)
//   w6EveMods(encId)         rows of W6_EVE_MODS for a wave of mq4-eve (world/wave4.js eveMods prepends them)
//   w6EveLines(save, n)      lines of the mq4-eve lull rest-N: Фёкла (echo-freed / echo-lost), Гроздь (trial-won)
import { W6_TOPICS, W6_EVE_MODS, W6_EVE_LINES } from '../data/world/quests-wave6.js';

const on = (save, f) => !!save?.flags?.[f];

export const w6Topics = (save, npcId) => (W6_TOPICS[npcId] || []).filter((x) => on(save, x.flag)).map(({ id, q, a }) => ({ id, q, a }));

export const w6EveMods = (encId) => W6_EVE_MODS.filter((m) => !m.waves || m.waves.includes(encId));

export const w6EveLines = (save, n) => W6_EVE_LINES.filter((l) => l.n === n && on(save, l.flag)).map(({ text, color }) => ({ text, color }));
