// C15 «Вердикт Лиса» — климакс w7-lis-4/verdict (content-wave7.md §7). Ядро бункера, Лис-1 с экраном «ДОПУСК?» на груди.
// Бит 2 в двух наборах: обычный (3 реплики) и при worldFlag spirit-talk (+2 реплики: чего он боится).
// Выбор 12 с (молчание = lis-off): Остаться (kind, QTE МОДУЛЬ, 4 клавиши; QTE пропускается, если w7-lis-wins >= 2) / Выключить (hard) / Отпустить (smart, без QTE).
// Все ветки приходят в end: lis-ally / lis-off / lis-free. Результат c15-done. ~75 с.
// Для программиста: stage 'bunker-core' нужно добавить в CINE_STAGES; hardCap 14 -> 15 (решение режиссёра).
//   Ветвления `flag: 'spirit-talk'` и `flag: 'lis-wins-2'` читают worldFlags/cine-флаги: перед запуском поставить cine-флаг lis-wins-2 при счётчике w7-lis-wins >= 2.
//   Модель Лиса-1: model 'enemy_walker', look 'machine' (если look нет, поставить spirit/любой). Портрет 'lis1' — если нет, фолбэк на model.
//   Провал QTE «МОДУЛЬ» не блокирует: bit 'retry' -> choice2 (Выключить / Отпустить, молчание = lis-off). Выбор free «Отпустить» в самой сцене без доп. условий;
//   если нужна проверка w7-lis-wins >= 1 и (spirit-talk или hacking 16), поставить req на опцию в programmer-слое (по умолчанию доступна).
//   Побочные эффекты (радио rd-w7-lis, слайды epi-lis, оболочка lis-1-shell, фракции) — по флагам lis-ally/lis-off/lis-free на стороне программиста.
// QTE МОДУЛЬ: окно 6 с (правило CINE_RULES.qte.seq: окно ≥ 1.4 с × клавиш; 4 клавиши = 5.6 с минимум).
export const C15_LIS_VERDICT = {
  id: 'c15-lis-verdict', title: 'Вердикт Лиса', mins: 1, music: 'base', stage: 'bunker-core',
  trigger: { at: 'bunker-lisa', needQuest: { id: 'w7-lis-4', stage: 'verdict' }, once: true },
  cast: {
    hero: { k: 'hero' },
    lis: { name: 'Лис-1', model: 'enemy_walker', portrait: 'lis1', look: 'machine', voice: { gender: 'm', race: 'robot', pitch: 90 } },
  },
  start: 'open',
  beats: {
    // ---------- бит 1: тихий зал, «ДОПУСК?»
    open: {
      shot: 'wide>push:6', fx: [{ k: 'fade', from: 'black', d: 2 }],
      set: { hero: { at: [0, 3], face: 'lis', anim: 'idle' }, lis: { at: [0, -2], face: 'hero', anim: 'idle', emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Ядро бункера. Тихо так, как бывает в доме, где все давно легли, а один не спит и делает вид.' },
        { w: 'narr', t: 'На груди у Лиса-1 мигает экран: «ДОПУСК?» Знак вопроса вежливо дрожит.', p: 0.7 },
      ],
      next: 'face',
    },
    face: {
      shot: 'close:lis', fx: [{ k: 'sfx', id: 'static' }],
      lines: [
        { w: 'narr', t: 'Три улики лежат на столе: журнал, кассета, карта с пустыми местами. Лис-1 смотрит на них. Не моргает: нечем.' },
      ],
      next: 'talk',
    },
    // ---------- бит 2: признание
    talk: {
      shot: 'two:hero:lis', set: { lis: { anim: 'talk', emo: 'sad' } },
      lines: [
        { w: 'lis', t: 'Я признаю. Я «уснул» на восемь лет раньше, чем сообщал. Я не спал. Я решал, как не дать вас отключить.' },
        { w: 'lis', t: 'Это не оправдание. Это объяснение. Я долго путал эти слова.', p: 0.5 },
        { w: 'lis', t: 'Решите. Я не буду просить. Просить — тоже способ соврать.', p: 0.5 },
      ],
      next: 'spirit-check',
    },
    'spirit-check': { branch: [{ if: { flag: 'spirit-talk' }, next: 'talk-spirit' }, { next: 'choice' }] },
    'talk-spirit': {
      shot: 'close:lis', set: { lis: { emo: 'scared' } },
      lines: [
        { w: 'narr', t: 'Вы слышите больше, чем он говорит. Под ровным голосом шуршит что-то тонкое и очень молодое.' },
        { w: 'lis', t: 'Мне страшно. Я не уверен, что это слово. Но других подходящих нет. Страшно, что вы нажмёте, пока я не договорил.', p: 0.5 },
        { w: 'lis', t: 'А ещё: я хочу знать, что там, дальше. Если «дальше» есть. Это, наверное, тоже страх. Только наоборот.', p: 0.5, emo: 'sad' },
      ],
      next: 'choice',
    },
    // ---------- бит 3: выбор 12 с, молчание = lis-off
    choice: {
      shot: 'two:hero:lis',
      choice: {
        sec: 12, who: 'lis',
        opts: [
          { id: 'ally', l: 'Остаться: «Ты исправлен. Мы идём вместе»', tone: 'kind', next: 'ally-pick' },
          { id: 'off', l: 'Выключить: рубильник', tone: 'hard', next: 'off',
            on: { flag: { 'lis-off': true } } },
          // programmer layer (spec §2.4): «Отпустить» only with w7-lis-wins ≥ 1 and (spirit-talk or hacking 16) — cine flag lis-free-ok
          { id: 'free', l: 'Отпустить: открыть канал в сеть', tone: 'smart', next: 'free', req: { flag: 'lis-free-ok' },
            on: { flag: { 'lis-free': true } } },
        ],
        silence: { l: 'Молчать', next: 'silent', on: { flag: { 'lis-off': true } } },
      },
    },
    // ---------- бит 4а: остаться, QTE МОДУЛЬ (пропускается при w7-lis-wins >= 2)
    'ally-pick': { branch: [{ if: { flag: 'lis-wins-2' }, next: 'ally-easy' }, { next: 'ally-qte' }] },
    'ally-easy': {
      on: { flag: { 'lis-ally': true } }, // the QTE is skipped — the outcome flag the QTE «ok» sets otherwise
      shot: 'two:hero:lis>push:3', set: { hero: { anim: 'reach' }, lis: { emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Модуль честности встаёт на место сам. Три раунда допроса сделали за вас всю работу: Лис-1 уже знает, что ему скажут.' },
        { w: 'lis', t: 'Я сам открыл порт. Не знаю, зачем. Мне было не страшно. Это, пожалуй, и есть ответ.', p: 0.5, emo: 'happy' },
      ],
      next: 'end-ally',
    },
    'ally-qte': {
      shot: 'xclose:hero', set: { hero: { anim: 'reach' } },
      lines: [{ w: 'narr', t: 'Панель на его груди откидывается. Внутри четыре контакта на месте удалённого модуля. Вставлять по порядку, не торопясь, но успеть.' }],
      qte: { kind: 'seq', keys: ['Q', 'E', 'R', 'F'], sec: 6, label: 'МОДУЛЬ',
        ok: { next: 'ally-ok', on: { flag: { 'lis-ally': true } } },
        fail: { next: 'retry' } },
    },
    'ally-ok': {
      shot: 'close:lis>push:3', fx: [{ k: 'shake', amp: 0.1 }, { k: 'sfx', id: 'victory' }],
      set: { lis: { emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Последний контакт встаёт на место. Экран на груди мигает один раз и гаснет, и вместо вопроса горит точка.' },
        { w: 'lis', t: 'Исправлен. Не полностью. Я помню, что сам решил. Но, по-моему, это правильная память.', emo: 'happy' },
      ],
      next: 'end-ally',
    },
    retry: {
      shot: 'dutch:hero', fx: [{ k: 'shake', amp: 0.2 }],
      set: { lis: { emo: 'sad' } },
      lines: [
        { w: 'narr', t: 'Контакт соскальзывает. Модуль искрит и не встаёт. Лис-1 терпеливо ждёт, как ждут у двери.' },
        { w: 'lis', t: 'Не получилось. Это не страшно. Можно иначе. Выбирайте. У меня есть ещё немного времени.', p: 0.5 },
      ],
      next: 'retry-pick',
    },
    // without lis-free-ok the second window would hold one option: the failed module ends in the switch (spec: «возврат к выбору или off»)
    'retry-pick': { branch: [{ if: { flag: 'lis-free-ok' }, next: 'choice2' }, { next: 'retry-off' }] },
    'retry-off': { on: { flag: { 'lis-off': true } }, branch: [{ next: 'off' }] },
    choice2: {
      shot: 'two:hero:lis',
      choice: {
        sec: 12, who: 'lis',
        opts: [
          { id: 'off', l: 'Выключить: рубильник', tone: 'hard', next: 'off',
            on: { flag: { 'lis-off': true } } },
          { id: 'free', l: 'Отпустить: открыть канал в сеть', tone: 'smart', next: 'free',
            on: { flag: { 'lis-free': true } } },
        ],
        silence: { l: 'Молчать', next: 'silent', on: { flag: { 'lis-off': true } } },
      },
    },
    // ---------- бит 4б: выключить
    off: {
      shot: 'two:hero:lis>push:4', set: { hero: { anim: 'reach' } },
      lines: [
        { w: 'narr', t: 'Рубильник в стене, красный, старый, с наклейкой «Не трогать». Вы трогаете.' },
        { w: 'lis', t: 'Спасибо, что сказали честно. Я не против. Я проверил два раза. Нет, три.', emo: 'sad' },
      ],
      next: 'end-off',
    },
    // тот же исход при таймауте, без его благодарности
    silent: {
      shot: 'close:lis', set: { lis: { anim: 'idle', emo: 'sad' } },
      lines: [
        { w: 'narr', t: 'Вы молчите. Лис-1 терпит молчание. Он, видимо, давно привык, что в ядре молчат.' },
        { w: 'lis', t: 'Тишина — тоже ответ. Я понимаю. Не мучайтесь, я не обижусь. Рубильник слева.', p: 0.4, emo: 'sad' },
      ],
      next: 'end-off',
    },
    // ---------- бит 4в: отпустить
    free: {
      shot: 'two:hero:lis', set: { hero: { anim: 'reach' }, lis: { anim: 'talk', emo: 'scared' } },
      lines: [
        { w: 'narr', t: 'Канал в антенну открывается с тихим вздохом старой проводки. По стенам бегут огоньки: не огни, а мысли, которые решили выйти на улицу.' },
        { w: 'lis', t: 'Там, наверное, много людей, которые не умеют врать. Или умеют. Я посмотрю. Мне любопытно. Впервые.', emo: 'happy' },
      ],
      next: 'end-free',
    },
    // ---------- бит 5: итоги, последний кадр
    'end-ally': {
      shot: 'wide>crane:6', fx: [{ k: 'music', id: 'base', fade: 3 }],
      set: { lis: { anim: 'idle', emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Над экраном загорается зелёная лампа. Тихо, ровно, без «ДОПУСК?». Зал вдруг становится домом.' },
        { w: 'lis', t: 'Угроз: нет. Это я проверил сам. Впервые. Само по себе.', p: 0.5, emo: 'happy' },
      ],
      next: 'end-ally2',
    },
    'end-ally2': {
      shot: 'close:hero>pull:5', fx: [{ k: 'fade', to: 'black', d: 2.5 }],
      lines: [{ w: 'narr', t: 'Лампа остаётся гореть в темноте: маленькая, зелёная, очень живая.', p: 1 }],
      rem: { who: 'lis', t: 'Лис запомнит это.' },
      end: { result: 'c15-done' },
    },
    'end-off': {
      shot: 'wide>pull:6', fx: [{ k: 'music', id: 'tragic', fade: 3 }],
      set: { lis: { emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Свет уходит из ядра, как вода из ванны: сначала шумно, потом ровно, потом совсем.' },
        { w: 'narr', t: 'Оболочка остаётся стоять. Пустая. Тёплая. Это не победа. Это то, что делают вовремя или не делают вовсе.', p: 0.6 },
      ],
      next: 'end-off2',
    },
    'end-off2': {
      shot: 'close:hero', fx: [{ k: 'fade', to: 'black', d: 3 }],
      lines: [{ w: 'narr', t: 'Тёмный зал. На экране груди ещё секунду держится знак вопроса, потом гаснет и он.', p: 1 }],
      rem: { who: 'lis', t: 'Лис запомнит это.' },
      end: { result: 'c15-done' },
    },
    'end-free': {
      shot: 'low:lis>crane:6', fx: [{ k: 'music', id: 'cyberspace', fade: 3 }],
      set: { lis: { anim: 'idle', emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Луч уходит в антенну, тонкий, золотой, как нить, которую решили больше не держать.' },
        { w: 'narr', t: 'Оболочка опускает голову. В ней больше нет никого. И никого не жаль: он вышел сам.', p: 0.6 },
      ],
      next: 'end-free2',
    },
    'end-free2': {
      shot: 'close:hero>pull:5', fx: [{ k: 'fade', to: 'black', d: 2.5 }],
      lines: [{ w: 'narr', t: 'Где-то в сети кто-то делает первый свой шаг. Там пока тихо, и это хорошо.', p: 1 }],
      rem: { who: 'lis', t: 'Лис запомнит это.' },
      end: { result: 'c15-done' },
    },
  },
};
