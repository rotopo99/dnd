// Content wave 7 reward items (docs/specs/content-wave7.md §2.6, §3.1). Texts — data/text/wave7.js (writer).
//   ARMOR_WAVE7 — battle armour (format of items/armor.js a(): data/index.js merges it into ITEMS next to ARMOR):
//     lis-1-shell  — w7-lis-5 «off»: the Лис-1 frame without its AI (mech, KB 8, shield 20, no perks / grants);
//     lis-8-beacon — w7-lis-5 «call»: a light cloak that carries the ability lis-call (summon lis-1-ally once per battle).
//   ITEMS_WAVE7 — world items (data/world/locations.js ITEMS): lis-keepsake of «free».
// Принципы §3.1: нет продажи (factions: [], price 0, unique), мех без ступени 3 — помеха (rules/character.js armorPenalty).
import { WAVE7_TEXT as T } from '../text/wave7.js';

/** Ability of lis-8-beacon (rules/combat.js case 'summon'): bonus action, once per battle, Лис-1 for 4 of his turns. */
export const LIS_CALL = {
  id: 'lis-call', name: T['w7.ability.lis-call.name'] || 'Зов Лиса', level: 1, path: null, cost: 0, action: 'bonus', trigger: null,
  range: 0, target: 'self', area: null, roll: 'auto', save: null, onSave: 'none', usesPerBattle: 1,
  effects: [{ op: 'summon', unit: 'lis-1-ally', turns: 4 }], desc: T['w7.ability.lis-call.desc'] || '', canon: null,
};

const armor = (o) => ({
  cat: 'armor', slot: 'armor', noise: 0, resist: {}, req: {}, speed: 0, grants: [], passives: [], slots: ['lining'], tier: 5, price: 0,
  factions: [], unique: true, quality: 'relic', natural: false, races: null, mech: null, desc: '', canon: null, ...o,
  type: o.atype, stealthDis: !!o.stealth,
});

export const ARMOR_WAVE7 = {
  'lis-1-shell': armor({ id: 'lis-1-shell', name: T['w7.item.lis-1-shell.name'] || 'Оболочка Лиса-1', atype: 'mech', kb: 8, dexCap: 0, stealth: true, noise: 3,
    resist: { pierce: 'resist', blunt: 'resist' }, mech: { shield: 20, weapon: 'lis-2', tag: 'hybrid' }, slots: ['plate'],
    desc: T['w7.item.lis-1-shell.desc'] || '' }),
  'lis-8-beacon': armor({ id: 'lis-8-beacon', name: T['w7.item.lis-8-beacon.name'] || 'Накидка-маяк «Лис-8»', atype: 'light', kb: 3, quality: 'masterwork',
    slots: ['lining', 'sole'], grants: [LIS_CALL], desc: T['w7.item.lis-8-beacon.desc'] || '' }),
};

export const ITEMS_WAVE7 = {
  // «+1 к технике на сутки» — while it is in the bag (world items work from the inventory; the day limit is the writer's flavour)
  'lis-keepsake': { id: 'lis-keepsake', name: T['w7.item.lis-keepsake.name'] || 'Талисман «Нора»', price: 0, world: [{ check: 'tech', bonus: 1 }],
    desc: T['w7.item.lis-keepsake.desc'] || '' },
};
