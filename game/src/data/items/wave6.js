// Content wave 6 reward items (docs/specs/content-wave6.md §5). World-item format (data/world/locations.js ITEMS): passives /
// world checks work while the item is in the hero's inventory. Numbers — balance-tester; icons — the generic world-item ones.
import { WAVE6_TEXT as T } from '../text/wave6.js';

export const ITEMS_WAVE6 = {
  // w6-herd: the medicine mix from the cache by the ford (lore-hint) and Laika's reward
  'herb-pack': { id: 'herb-pack', name: 'Лекарственная смесь', price: 30,
    world: [{ check: 'medicine', bonus: 1 }],
    desc: 'Жестяная банка с травами стаи. Пахнет правильно. Пока в рюкзаке — Медицина +1.' },
  // w6-spam: the cringegon receiver kept by the hero — «+1 к кринж-броскам» (the cringe rolls are deception, as rhyme-book)
  'kringe-rhyme': { id: 'kringe-rhyme', name: 'Кринж-приёмник «Рифма»', price: 20,
    world: [{ check: 'deception', bonus: 1 }],
    desc: `${T['w6.spam.item.rhyme'] || 'Кринж-приёмник.'} Пока в рюкзаке — Обман +1.` },
  // w6-ice: the trophy rifle of the bunker (any-weapon): kept in order, fits the hand of anyone who can hold anything
  'bunker-rifle': { id: 'bunker-rifle', name: 'Бункерная винтовка', price: 300,
    passives: [{ id: 'item-bunker-rifle', name: 'Ухоженная', desc: '+1 к атаке дальним оружием.', op: { hit: 1 } }],
    req: { weapon: 'ranged' },
    desc: 'Трофей бункера под прокси-бурей. Стрелку — +1 к атаке; ближникам — память о льде.' },
};
