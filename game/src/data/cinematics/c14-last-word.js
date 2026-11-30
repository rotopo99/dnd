// C14 «Последнее слово» — хоррор w6-echo/exit (content-wave6.md §2). Терминал Киберспейса, Фёкла Копейка проявляется силуэтом, на экране «1998».
// Бит 2 в двух наборах: обычный (3 реплики) и при worldFlag spirit-talk (+2 реплики: чего она боится).
// Выбор 12 с (молчание = echo-ended): вытащить (QTE НИТЬ, 4 клавиши) / прервать (без QTE) / остаться рядом (без QTE, echo-freed + echo-stay-cost: +1 ЗДР урон).
// Все ветки приходят в end: echo-freed / echo-ended / echo-lost (QTE провален). Результат c14-done. ~75 с.
// Для программиста: stage 'cyber-terminal' нужно добавить в CINE_STAGES; hardCap 13 -> 14 (решение режиссёра).
//   Ветвление `flag: 'spirit-talk'` читает worldFlag — резолвер branch должен смотреть и worldFlags, иначе поставить cine-флаг spirit-talk перед запуском.
//   deeds (honor / mercy), МРЛ −1d4 при echo-freed, +1 ЗДР урон при echo-stay-cost, скрилет-страж и +10% ЗДР Судье при echo-lost — на стороне программиста по флагам.
// QTE НИТЬ: окно 5.6 с (правило CINE_RULES.qte.seq: окно ≥ 1.4 с × клавиш; 4 клавиши).
// echo-weak (QA v58 #1: провален разрыв нити в w6-echo/sever): нет «Остаться рядом», QTE НИТЬ — 5 клавиш за 7 с.
export const C14_LAST_WORD = {
  id: 'c14-last-word', title: 'Последнее слово', mins: 1, music: 'cyberspace', stage: 'cyber-terminal',
  trigger: { at: 'kiberspeys', needQuest: { id: 'w6-echo', stage: 'exit' }, once: true },
  cast: {
    hero: { k: 'hero' },
    fyokla: { name: 'Фёкла Копейка', model: 'hero_f_field', hair: 'bob', portrait: 'fyokla', look: 'spirit', voice: { gender: 'f', race: 'human', pitch: 120 } },
  },
  start: 'open',
  beats: {
    // ---------- бит 1: тишина терминала, силуэт, «1998»
    open: {
      shot: 'wide>push:6', fx: [{ k: 'fade', from: 'black', d: 2 }],
      set: { hero: { at: [0, 3], face: 'fyokla', anim: 'idle' }, fyokla: { at: [0, -2], face: 'hero', anim: 'idle', emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Терминал молчит. Не гудит, не мигает. Молчит так, как молчат в комнате, где только что перестали дышать.' },
        { w: 'narr', t: 'На экране одна строка: «1998». Год. Или возраст. Или последнее, что она успела записать.', p: 0.7 },
      ],
      next: 'silhouette',
    },
    silhouette: {
      shot: 'close:fyokla', fx: [{ k: 'sfx', id: 'static' }],
      lines: [
        { w: 'narr', t: 'Силуэт проявляется по кускам. Плечо. Платок. Рука, которая не может решить, чем ей быть.' },
        { w: 'narr', t: 'Лица нет. Есть место, где оно было. Оно очень старается вспомнить.', p: 0.6 },
      ],
      next: 'talk',
    },
    // ---------- бит 2: разговор
    talk: {
      shot: 'two:hero:fyokla', set: { fyokla: { anim: 'talk', emo: 'sad' } },
      lines: [
        { w: 'fyokla', t: 'Фёкла. Копейка. Я это помню. Я это повторяю, пока оно не кончилось.' },
        { w: 'fyokla', t: 'Он по мне идёт. Снизу вверх, как вода по полотенцу. Ноги уже не мои. Колени уже не мои.', p: 0.5, emo: 'scared' },
        { w: 'fyokla', t: 'Выбери быстро. Я не помню, как долго ещё смогу попросить.', p: 0.5 },
      ],
      next: 'spirit-check',
    },
    'spirit-check': { branch: [{ if: { flag: 'spirit-talk' }, next: 'talk-spirit' }, { next: 'choice' }] },
    'talk-spirit': {
      shot: 'close:fyokla', set: { fyokla: { emo: 'scared' } },
      lines: [
        { w: 'narr', t: 'Вы слышите больше, чем она говорит. Так бывает, когда слушаешь не ушами.' },
        { w: 'fyokla', t: 'Я не боюсь, что умру. Я уже. Я боюсь, что перестану бояться. Это он и делает: убирает страх первым. Тогда становится удобно.', p: 0.5 },
        { w: 'fyokla', t: 'А ещё: я забыла, как звали кота. Я знаю, что он был рыжий. Имени уже нет. Не дай ему забрать остальное.', p: 0.5, emo: 'sad' },
      ],
      next: 'choice',
    },
    // ---------- бит 3: выбор 12 с, молчание = echo-ended
    choice: {
      shot: 'two:hero:fyokla',
      choice: {
        sec: 12, who: 'fyokla',
        opts: [
          { id: 'pull', l: 'Вытащить: схватить нить и тянуть', tone: 'smart', next: 'pull-pick' },
          { id: 'cut', l: 'Прервать: пока она ещё человек', tone: 'hard', next: 'cut',
            on: { flag: { 'echo-ended': true } } },
          { id: 'stay', l: 'Остаться рядом: взять за руку', tone: 'kind', next: 'stay', req: { notFlag: 'echo-weak' },
            on: { flag: { 'echo-freed': true, 'echo-stay-cost': true } } },
        ],
        silence: { l: 'Молчать', next: 'silent', on: { flag: { 'echo-ended': true } } },
      },
    },
    // ---------- бит 4а: вытащить, QTE НИТЬ (echo-weak — разрыв не удался: нить толще, 5 узлов)
    'pull-pick': { branch: [{ if: { flag: 'echo-weak' }, next: 'pull-weak' }, { next: 'pull' }] },
    'pull-weak': {
      shot: 'xclose:hero', set: { hero: { anim: 'reach' } },
      lines: [{ w: 'narr', t: 'Нить уже знает вашу руку: вы пробовали её разорвать. Она толще, чем была, и узлов на ней пять. Судья успел завязать ещё один.' }],
      qte: { kind: 'seq', keys: ['Q', 'E', 'R', 'F', 'E'], sec: 7, label: 'НИТЬ',
        ok: { next: 'pull-ok', on: { flag: { 'echo-freed': true } } },
        fail: { next: 'pull-fail', on: { flag: { 'echo-lost': true } } } },
    },
    pull: {
      shot: 'xclose:hero', set: { hero: { anim: 'reach' } },
      lines: [{ w: 'narr', t: 'Нить Судьи тянется от неё в темноту, тонкая, тёплая, живая. Четыре узла. Развязывать по порядку, не дёргая.' }],
      qte: { kind: 'seq', keys: ['Q', 'E', 'R', 'F'], sec: 5.6, label: 'НИТЬ',
        ok: { next: 'pull-ok', on: { flag: { 'echo-freed': true } } },
        fail: { next: 'pull-fail', on: { flag: { 'echo-lost': true } } } },
    },
    'pull-ok': {
      shot: 'close:fyokla>push:3', fx: [{ k: 'shake', amp: 0.1 }, { k: 'sfx', id: 'victory' }],
      set: { fyokla: { emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Последний узел поддаётся. Нить обрывается с звуком, которого вы не забудете: так вздыхает человек, которого отпустили.' },
        { w: 'fyokla', t: 'Бублик. Кота звали Бублик. Я вспомнила. Спасибо.', emo: 'happy' },
      ],
      next: 'end-freed',
    },
    'pull-fail': {
      shot: 'dutch:hero', fx: [{ k: 'shake', amp: 0.25 }],
      set: { fyokla: { emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Пальцы проскальзывают на последнем узле. Нить натягивается, поёт и уходит в темноту, унося всё, что на ней висело.' },
        { w: 'fyokla', t: 'Копейка. Фёкла. Фёкла? Это слово. Просто слово.', p: 0.5 },
        { w: 'narr', t: 'Она поворачивается. Глаза открыты. В них никого нет.', p: 0.6 },
      ],
      next: 'end-lost',
    },
    // ---------- бит 4б: прервать, без QTE
    cut: {
      shot: 'two:hero:fyokla>push:4', set: { hero: { anim: 'reach' } },
      lines: [
        { w: 'narr', t: 'Прервать можно только одним способом: сделать так, чтобы нечего было доедать.' },
        { w: 'fyokla', t: 'Да. Правильно. Скажи, что я была. Хоть кому-нибудь.', emo: 'sad' },
      ],
      next: 'cut2',
    },
    // тот же исход при таймауте, без её благодарности
    silent: {
      shot: 'close:fyokla', set: { fyokla: { anim: 'idle', emo: 'sad' } },
      lines: [
        { w: 'narr', t: 'Вы молчите. Нить тянется, пока вы выбираете, как будто тоже ждёт ответа.' },
        { w: 'fyokla', t: 'Я поняла. Не мучайся. Я сама попрошу. Закончи, пока я прошу.', p: 0.4, emo: 'sad' },
      ],
      next: 'cut2',
    },
    cut2: {
      shot: 'close:fyokla', fx: [{ k: 'sfx', id: 'static' }],
      set: { fyokla: { anim: 'nod', emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Тишина приходит не сразу. Сперва гаснет платок, потом рука, потом силуэт. Последним гаснет «1998».' },
        { w: 'fyokla', t: 'Тепло. Это было тепло. Я помню, это было.', p: 0.6, emo: 'happy' },
      ],
      next: 'end-ended',
    },
    // ---------- бит 4в: остаться рядом, без QTE
    stay: {
      shot: 'two:hero:fyokla', set: { hero: { anim: 'reach' }, fyokla: { anim: 'talk', emo: 'scared' } },
      lines: [
        { w: 'narr', t: 'Вы берёте её за руку. Рука холодная и очень настоящая. Нить Судьи сразу находит вас: больно, как лёд на зубах.' },
        { w: 'fyokla', t: 'Не надо. Он и тебя. Не надо, он же по тебе тоже.', emo: 'scared' },
      ],
      next: 'stay2',
    },
    stay2: {
      shot: 'xclose:hero', fx: [{ k: 'shake', amp: 0.18 }],
      lines: [
        { w: 'narr', t: 'Вы не отпускаете. Нить натягивается между вами, дрожит и не выдерживает: рвётся там, где тоньше. Не там, где вы.' },
        { w: 'narr', t: 'Больно ещё секунду. Потом только эхо боли, которое вежливо остаётся с вами.', p: 0.6 },
      ],
      next: 'end-freed',
    },
    // ---------- бит 5: итоги, последний кадр
    'end-freed': {
      shot: 'wide>crane:6', fx: [{ k: 'music', id: 'cyberspace', fade: 3 }],
      set: { fyokla: { anim: 'idle', emo: 'happy' } },
      lines: [
        { w: 'narr', t: 'Силуэт обретает лицо. Не красивое, не молодое. Чьё-то. Её.' },
        { w: 'fyokla', t: 'Дождь. Я слышу дождь. Он такой громкий. Всегда был таким?', p: 0.5, emo: 'happy' },
      ],
      next: 'end-freed2',
    },
    'end-freed2': {
      shot: 'close:hero>pull:5', fx: [{ k: 'fade', to: 'black', d: 2.5 }],
      lines: [{ w: 'narr', t: 'Терминал гаснет. На экране мигает одно слово: «Копейка». Мигает ровно, как пульс.', p: 1 }],
      rem: { who: 'fyokla', t: 'Фёкла запомнит это.' },
      end: { result: 'c14-done' },
    },
    'end-ended': {
      shot: 'wide>pull:6', fx: [{ k: 'music', id: 'tragic', fade: 3 }],
      lines: [
        { w: 'narr', t: 'Вы стоите перед пустым терминалом. Он включён. Он просто больше никого не помнит.' },
        { w: 'narr', t: 'Это не победа. Это милосердие, а оно редко похоже на победу.', p: 0.6 },
      ],
      next: 'end-ended2',
    },
    'end-ended2': {
      shot: 'close:hero', fx: [{ k: 'fade', to: 'black', d: 3 }],
      lines: [{ w: 'narr', t: 'Экран без имени. Только чёрное стекло и ваше отражение, которое смотрит на вас чуть дольше, чем нужно.', p: 1 }],
      rem: { who: 'fyokla', t: 'Фёкла запомнит это.' },
      end: { result: 'c14-done' },
    },
    'end-lost': {
      shot: 'wide>pull:6', fx: [{ k: 'shake', amp: 0.25 }, { k: 'music', id: 'tension', fade: 2 }],
      set: { fyokla: { emo: 'neutral' } },
      lines: [
        { w: 'narr', t: 'Скрилет делает шаг. Платок на месте. Платок всегда остаётся последним.' },
        { w: 'narr', t: 'Терминал повторяет без голоса, одними губами экрана: «Копейка. Копейка. Копейка». Потом буквы расползаются и становятся просто светом.', p: 0.6 },
      ],
      next: 'end-lost2',
    },
    'end-lost2': {
      shot: 'low:hero>push:4', fx: [{ k: 'fade', to: 'black', d: 2.5 }],
      lines: [{ w: 'narr', t: 'Где-то в сети довольный голос Судьи выдыхает тихо и сытно. Вы слышите это одни.', p: 1 }],
      end: { result: 'c14-done' },
    },
  },
};
