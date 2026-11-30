// Content wave 6 NPCs (docs/specs/content-wave6.md §1, §5). Format — as npcs-wave5.js n(). Pushed into NPCS by data/npcs.js.
// Ids are `w6-*`; names checked by Grep — not used by other NPCs. Locations — canon-map slugs (the spec's spring
// water-sources-m2 is a map marker, not a node: Laika gives the drive at Вонючка). Фёкла and Гроздь are souls at the Cyberspace gate.
const n = (id, name, faction, race, location, role, services, character, speech, bark, hook, extra = {}) => ({
  id, name, faction, race, key: false, location, role, services, character, speech, bark, hook,
  invented: true, wave6: true, ...extra,
});

export const W6_NPCS = [
  n('w6-laika', 'Лайка', 'mutantsBeast', 'mutant-beast', 'vonyuchka', 'старшая над молодняком стаи', ['quest', 'info'],
    'Нюхает воздух раньше, чем говорит. Говорит редко.', 'Коротко, по-звериному.',
    'Молодняк пахнет плохо. Не страшно. Пока.', 'Больной молодняк надо довести до чистого родника.', { quest: 'w6-herd' }),
  n('w6-kukush', 'Старшина Кукуш', 'tinBrotherhood', 'skeleton', 'slavotech', 'старшина суда чести Славотеча', ['quest', 'info'],
    'Помнит устав наизусть и не любит его цитировать.', 'Сухо, с паузами для зала.',
    'Зал любит шум. Закон любит тишину. Я посередине.', 'Бойца Рыжего судят за то, что он оставил врага живым.', { quest: 'w6-honor' }),
  n('w6-obukh', 'Нюра Обух', 'agrozone', 'human', 'gidroponika', 'бригадир рабов Гидропоники', ['quest', 'info'],
    'Считает мешки так, как другие считают детей.', 'Тихо и по делу.',
    'Мы не воры. Мы запасливые.', 'Сорок мешков семенного зерна лежат на складе без дела.', { quest: 'w6-harvest' }),
  n('w6-motyga', 'Ревизор Мотыга', 'aiParty', 'android', 'putinlyandiya', 'ревизор Партии с личной обидой', ['quest', 'info'],
    'Аккуратен до скрепки. Обижен до печёнок.', 'Канцелярски, шёпотом.',
    'Я ничего не прошу. Я сверяю.', 'Гроссбух выплат Генерала лежит в архиве Партии.', { quest: 'w6-ledger' }),
  n('w6-slog', 'Модератор Слог', 'predlozhka', 'human', 'baza-predlozhki', 'модератор хранилища Предложки', ['quest', 'info'],
    'Двадцать лет модерирует знания. Впервые растерян.', 'Вежливо, с длинными оговорками.',
    'Пожалуйста, не открывайте письма с темой «ВЫ ВЫИГРАЛИ».', 'Хранилище засыпано спамом в рифму.', { quest: 'w6-spam' }),
  n('w6-fyokla', 'Фёкла Копейка', 'none', 'cyber-spirit', 'kiberspeys', 'эхо души в терминале Киберспейса', ['quest'],
    'Повторяет своё имя, чтобы не забыть.', 'Обрывками, по кругу.',
    'Фёкла. Копейка. Тысяча девятьсот девяносто восемь.', 'Судья доделывает из неё скрилета.', { quest: 'w6-echo' }),
  n('w6-grozd', 'Адвокат Гроздь', 'none', 'cyber-spirit', 'kiberspeys', 'адвокат-дух, подсудимый Судьи', ['quest', 'info'],
    'Защищал души двадцать лет. Теперь защищают его.', 'Деловито, с оговорками в скобках.',
    'Протестую. Это не процесс, это меню.', 'Судья устраивает над ним процесс.', { quest: 'w6-trial' }),
  n('w6-okolot', 'Топограф Околот', 'neutralVillages', 'human', 'ekspeditsiya-istseleniya', 'топограф, рисует карты прокси-бурь', ['quest', 'info'],
    'Ни разу не дошёл до того, что нарисовал.', 'Бормочет координаты.',
    'На карте лёд. На льду — бункер. В бункере — то, что я не нарисовал.', 'Бункер под прокси-бурей ждёт четыре перехода.', { quest: 'w6-ice' }),
];
