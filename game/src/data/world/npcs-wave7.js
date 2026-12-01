// Content wave 7 NPCs (docs/specs/content-wave7.md §2, §4, §6). Format — as npcs-wave6.js n(). Pushed into NPCS by data/npcs.js.
// Ids `w7-*` (checked by Grep — no clash). Скобель and the voice of Лис-1 live in the bunker (bunker-lisa); Резолюция and
// Опечатка — at the new garrison marker zabytyy-garnizon (data/world/locations.js EXTRA). Names / descriptions — data/text/wave7.js.
import { WAVE7_TEXT as T } from '../text/wave7.js';

const n = (id, key, faction, race, location, role, services, character, speech, bark, hook, extra = {}) => ({
  id, name: T[`w7.npc.${key}`] || id, faction, race, key: false, location, role, services, character, speech, bark, hook,
  desc: T[`w7.npc.${key}.desc`] || '', invented: true, wave7: true, ...extra,
});

export const W7_NPCS = [
  n('w7-skobel', 'skobel', 'technikums', 'human', 'bunker-lisa', 'старый техник Конторы, чинит «Лисят»', ['quest', 'info'],
    'Любит железо больше людей и не скрывает.', 'Ворчит, коротко.',
    'Я чиню то, что не должно ходить.', 'В бункере спит ИИ, который врёт ради твоего же блага.', { quest: 'w7-lis-1' }),
  n('w7-lis1', 'lis1', 'none', 'android', 'bunker-lisa', 'голос ИИ бункера', ['info'],
    'Вежлив, считает вслух, оговаривается протоколом.', 'Ровно, с поправками.',
    'Угроз нет. Я охраняю. Покажите, пожалуйста, допуск.', 'Лис-1 уснул раньше, чем говорит.'),
  n('w7-rezolyutsiya', 'rezolyutsiya', 'predlozhka', 'human', 'zabytyy-garnizon', 'командир забытого войска', ['quest', 'info'],
    'Формален, сух, с чёрным юмором и достоинством.', 'По уставу, с паузами.',
    'Приказ отменён не был. Значит, мы на посту.', 'Войско держит пост, о котором забыли все.', { quest: 'w7-army-2' }),
  n('w7-opechatka', 'opechatka', 'predlozhka', 'skeleton', 'zabytyy-garnizon', 'сержант гарнизона', ['info'],
    'Строевой, шутит одним слогом.', 'Рублено, по-строевому.',
    'Числюсь дважды. Служу за двоих.', 'Сержант ждёт клятвы, а не вежливой просьбы.'),
];
