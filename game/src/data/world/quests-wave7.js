// Контент-волна 7: «Бункер Лиса» (w7-lis-1..5, ур. 8–14) и «Забытое войско» (w7-army-1..4, ур. 10–16).
// Спека: docs/specs/content-wave7.md §2, §4–§6, §8; схема — как quests-wave6.js (Q / st / opt / flagOpt / onward, счётчики из флагов).
// Тексты — data/text/wave7.js (сценарист, ключи w7.<lis1..5|army1..4>.<step>[.<option>]); здесь только ключи через T().
// c15 «Вердикт Лиса» играет на w7-lis-4/verdict (world/cine-hooks.js) и ставит lis-ally / lis-off / lis-free сам; без сцены —
// кнопки стадии verdict. Её условия (lis-wins-2, lis-free-ok) — производные cine-флаги world/wave7.js w7CineFlag.
// Квест никогда не запирается: у каждого выбора есть путь без броска или onFail -> «Дальше» (tools/out/wave7-flow.mjs).
import { WAVE7_TEXT } from '../text/wave7.js';
import { t } from '../text/index.js';

/** Keys this module reads (tools/test.mjs: every one resolves in WAVE7_TEXT). */
export const W7_KEYS_USED = new Set();
const T = (k) => { W7_KEYS_USED.add(k); return WAVE7_TEXT[k] ?? k; };
const J = (...ks) => ks.map(T).join(' ');
const lead = (k) => T(k).split(/[.!?»](\s|$)/)[0];

const talk = (npc, location) => ({ kind: 'talk', npc, location });
const check = (skills, dc, onFail, extra = {}) => ({ kind: 'check', skills, dc, ...(onFail ? { onFail } : {}), ...extra });
const battle = (encounter, location, onFail) => ({ kind: 'battle', encounter, location, ...(onFail ? { onFail } : {}) });
const choice = (options, extra = {}) => ({ kind: 'choice', options, ...extra });
const pay = (credits) => ({ kind: 'pay', credits });
const opt = (id, text, goal, next, extra = {}) => ({ id, text, ...(goal ? { goal } : {}), ...(next ? { next } : {}), ...extra });
const st = (id, text, goal, next, extra = {}) => ({ id, text, goal, ...(next === 'done' || next === 'failed' ? { end: next } : { next }), ...extra });
const Q = (id, key, giver, region, level, stages, rewards, extra = {}) => ({
  id, name: T(`w7.${key}.title`), type: 'mixed', key: false, giver, region, level, summary: T(`w7.${key}.desc`),
  wave7: true, trial: true, stages, rewards, ...extra, requires: { level, ...(extra.requires || {}) },
});
const onward = (id, text, label, next, effects) => st(id, text, choice([opt('on', label, null, next, effects ? { effects } : {})]), next);
/** Option seen only with a party world flag: label w7.<q>.flag.<wf>, result text .ok. */
const flagOpt = (q, wf, goal, next, effects = {}, requires = {}) => opt(`f-${wf}`, `✦ ${T(`w7.${q}.flag.${wf}`)}`, goal, next,
  { requires: { worldFlag: wf, ...requires }, effects: { ...effects, text: T(`w7.${q}.flag.${wf}.ok`) } });
/** Option seen only with a world (quest) flag of earlier waves (§8 hooks): same keys, requires.flag. */
const hookOpt = (q, f, goal, next, effects = {}, requires = {}) => opt(`h-${f}`, `✦ ${T(`w7.${q}.flag.${f}`)}`, goal, next,
  { requires: { flag: f, ...requires }, effects: { ...effects, text: T(`w7.${q}.flag.${f}.ok`) } });
const hookNote = (q, f, color = 'j') => ({ requires: { flag: f }, text: `✦ ${T(`w7.${q}.flag.${f}.ok`)}`, color });
const FIGHT = `${t('map.acceptFight')} ⚔`;
const BUNKER = 'bunker-lisa', ARCHIVE = 'baza-predlozhki', GARRISON = 'zabytyy-garnizon';

// Числа волны 7 (§9; баланс крутит balance-tester).
export const WAVE7_RULES = {
  levels: { lis1: 8, lis2: 9, lis3: 11, lis4: 12, lis5: 14, army1: 10, army2: 12, army3: 14, army4: 16 },
  roomsNeed: 2, roomsDc: 13, logDc: 13,          // w7-lis-1: 2 of 3 rooms; terminal
  disarmDc: 14, proxyCalm: 2, proxyHit: 1,      // w7-lis-2: disarm Лис-2; proxy-calmed −2, proxy-hit +1
  tapeDc: 13,
  coreDc: 15, kinEase: 2, spiritEase: 3, rustHp: 7, // w7-lis-3: talk / emp; mech-ally / ally-tin −2; spirit-talk −3; «ржавчина» 2d6 ≈ 7
  rounds: [['analysis'], ['empathy', 'persuasion'], ['hacking']], roundDc: [14, 15, 16], evEase: 2, // w7-lis-4: улика своего раунда −2
  allyAt: 2, freeAt: 1, allyHackDc: 17, offDc: 14, // w7-lis-4 verdict
  trainDc: 14, trainRetry: 50, wearCredits: 40,   // w7-lis-5
  signalNodes: 3, signalNeed: 2, signalDc: 14, smashedDc: 2, gateDc: 14, tornDc: 3, weakDc: 2, // w7-army-1
  proofNeed: 2, proofDc: { war: 14, alone: 15, ladov: 15, pist: 15 }, // w7-army-2: convinced ≥ 2, doubt 1, refused 0
  refusedDays: 10,                               // army-refused: Резолюция даёт второй шанс через 10 дней (w7-army-3)
  rationCredits: 300, rationItems: 10, oathDc: 15, doubtDc: 2, // w7-army-3
  trustFull: 3, trustToken: 1,                   // w7-army-4
  rep: { full: 15, token: 8, stay: 3 },
  // mq4-eve (§5): Лис-2 volley, «Строй Предложки», mech in the line
  eveLisVolley: { dice: '4d6', radius: 2, round: 2, dmgType: 'fire' },
  eveArmyVolley: { dice: '3d6', radius: 1, round: 2, dmgType: 'fire' },
  eveTokenVolley: { dice: '3d6', radius: 1, round: 3, dmgType: 'fire' },
  eveWearTurns: 3,
};
const R = WAVE7_RULES;

// Счётчики из флагов (state.js counterValue): base + Σ plus − Σ minus, в [min, max].
export const W7_COUNTERS = {
  'w7-lis1-rooms': { base: 0, min: 0, max: 3, plus: { 'w7l1-room-1': 1, 'w7l1-room-2': 1, 'w7l1-room-3': 1, 'w7l1-anc': 1 } },
  'w7-lis1-tried': { base: 0, min: 0, max: 3, plus: { 'w7l1-room-1': 1, 'w7l1-room-2': 1, 'w7l1-room-3': 1, 'w7l1-miss-1': 1, 'w7l1-miss-2': 1, 'w7l1-miss-3': 1 } },
  // §2.4: улики раундов; echo-freed (H7) +1, lis-battered −1
  'w7-lis-wins': { base: 0, min: 0, max: 3, plus: { 'w7l4-win-1': 1, 'w7l4-win-2': 1, 'w7l4-win-3': 1, 'echo-freed': 1 }, minus: { 'lis-battered': 1 } },
  'w7-army-signal': { base: 0, min: 0, max: 4, plus: { 'w7a1-node-1': 1, 'w7a1-node-2': 1, 'w7a1-node-3': 1, 'w7a1-node-slog': 1, 'w7a1-node-reg': 1 } },
  'w7-army-signal-tried': { base: 0, min: 0, max: 3, plus: { 'w7a1-node-1': 1, 'w7a1-node-2': 1, 'w7a1-node-3': 1, 'w7a1-miss-1': 1, 'w7a1-miss-2': 1, 'w7a1-miss-3': 1 } },
  'w7-army-proofs': { base: 0, min: 0, max: 4, plus: { 'w7a2-win-war': 1, 'w7a2-win-alone': 1, 'w7a2-win-ladov': 1, 'w7a2-win-pist': 1 } },
  // §4.3: доверие армии 0–4 — убеждены, мех-аргумент (lis-ally, §4.2), три дела, тайный паёк (harvest-clean, H9)
  'w7-army-trust': { base: 0, min: 0, max: 4, plus: { 'army-convinced': 1, 'lis-ally': 1, 'w7a3-ration': 1, 'w7a3-beacon': 1, 'w7a3-oath': 1, 'harvest-clean': 1 } },
};
const ctr = (id, min, max) => ({ ctr: { id, ...(min != null ? { min } : {}), ...(max != null ? { max } : {}) } });
const count = (id, need, key) => [0, 1, 2, 3, 4].map((n) => ({ requires: ctr(id, n, n), text: `${T(key)}: ${n} / ${need}`, color: n >= need ? 'j' : 'c' }));

/** Loop of N search nodes (as wave 6 nodeLoop): each tried once, a miss counts as tried. */
function nodeLoop({ q, p, n, skills, dc, easeBy = [], optKey, okKey, failKey, extra = [], go, stageText, location, notes = [] }) {
  const untried = (i) => ({ notFlag: `${p}-${i}`, not: { flag: `${p.replace(/node|room/, 'miss')}-${i}` } });
  const loop = st('search', T(stageText), choice([
    ...Array.from({ length: n }, (_, k) => k + 1).map((i) => opt(`node-${i}`, T(optKey(i)), check(skills, dc, `miss-${i}`, { easeBy }), 'search',
      { requires: untried(i), effects: { flags: [`${p}-${i}`], text: T(okKey(i)) } })),
    ...extra, ...go,
  ], { location }), 'search', { notes });
  const misses = Array.from({ length: n }, (_, k) => onward(`miss-${k + 1}`, T(failKey(k + 1)), T(stageText), 'search', { flags: [`${p.replace(/node|room/, 'miss')}-${k + 1}`] }));
  return [loop, ...misses];
}

export const QUESTS_WAVE7 = [
  // ================= w7-lis-1 «Люк с табличкой» (разведка, ур. 8) =================
  // доступ (§2): люк открыт (hatch-opened), ИИ включён (lis-online, H1) или Лиза была внутри (liza-m1)
  Q('w7-lis-1', 'lis1', 'w7-skobel', 'neutralVillages', R.levels.lis1, [
    st('ask', J('w7.lis1.ask.1', 'w7.lis1.ask.2', 'w7.lis1.ask.3'), talk('w7-skobel', BUNKER), 'search',
      { notes: [hookNote('lis1', 'lis-online'), hookNote('lis1', 'liza-m1', 'a')] }),
    ...nodeLoop({ q: 'lis1', p: 'w7l1-room', n: 3, skills: ['perception', 'tech'], dc: R.roomsDc, easeBy: ['lis-online'],
      optKey: (i) => `w7.lis1.rooms.${i}.opt`, okKey: (i) => `w7.lis1.rooms.${i}.ok`, failKey: (i) => `w7.lis1.rooms.${i}.fail`,
      extra: [
        // ancient-tech: дверь открыта без проверки — одно помещение засчитано (счётчик w7-lis1-rooms)
        flagOpt('lis1', 'ancient-tech', null, 'search', { flags: ['w7l1-anc'] }, { notFlag: 'w7l1-anc' }),
        // lore-hint: тайник под плитой — запасная ячейка (шаг не продвигает)
        flagOpt('lis1', 'lore-hint', null, 'search', { flags: ['w7l1-cache'], items: [{ item: 'spare-cell', n: 1 }] }, { notFlag: 'w7l1-cache' }),
      ],
      go: [opt('go', T('w7.lis1.obj.guard'), null, 'guard', { requires: { any: [ctr('w7-lis1-rooms', R.roomsNeed), ctr('w7-lis1-tried', 3)] }})],
      stageText: 'w7.lis1.obj.rooms', location: BUNKER,
      notes: count('w7-lis1-rooms', R.roomsNeed, 'w7.lis1.rooms.opt') }),
    // меньше двух помещений — дроны подняты по тревоге: канцелярит не поможет
    st('guard', T('w7.lis1.obj.guard'), choice([
      opt('fight', `${T('w7.lis1.guard.opt')} ⚔`, battle('enc-w7-bunker', BUNKER, 'guard-lost'), 'log'),
      flagOpt('lis1', 'officialese', null, 'log', {}, { ...ctr('w7-lis1-rooms', R.roomsNeed) }),
    ], { location: BUNKER }), 'log', { notes: [{ requires: { worldFlag: 'officialese', ...ctr('w7-lis1-rooms', R.roomsNeed) }, text: T('w7.lis1.guard.skip'), color: 'j' }] }),
    // бой проигран: охрана отогнала, но терминал на месте — до него дотягиваются позже, без улики (без софтлока)
    onward('guard-lost', T('w7.lis1.log.fail'), T('w7.lis1.obj.done'), 'done', { flags: ['w7l1-blank'] }),
    st('log', T('w7.lis1.obj.log'), choice([
      opt('log', T('w7.lis1.log.opt'), check(['hacking'], R.logDc, 'log-fail'), null, { effects: { flags: ['lis-ev-log'], text: T('w7.lis1.log.ok') } }),
    ], { location: BUNKER }), 'done'),
    onward('log-fail', T('w7.lis1.log.fail'), T('w7.lis1.obj.done'), 'done', { flags: ['w7l1-blank'] }),
  ],
  { xp: 550, credits: 80 },
  { requires: { any: [{ flag: 'hatch-opened' }, { flag: 'lis-online' }, { flag: 'liza-m1' }] },
    outcomeBy: [{ key: 'log', all: ['lis-ev-log'] }, { key: 'blank', all: ['w7l1-blank'] }] }),

  // ================= w7-lis-2 «Хранилище» (ур. 9) =================
  Q('w7-lis-2', 'lis2', 'w7-skobel', 'neutralVillages', R.levels.lis2, [
    st('ask', J('w7.lis2.ask.1', 'w7.lis2.ask.2'), talk('w7-skobel', BUNKER), 'vault'),
    st('vault', T('w7.lis2.obj.vault'), choice([
      opt('vault', `${T('w7.lis2.vault.opt')} ⚔`, battle('enc-w7-vault', BUNKER, 'vault-lost'), 'battery'),
    ], { location: BUNKER }), 'battery'),
    // хранилище не взято: охрана отходит к батарее — дальше тот же выбор (без софтлока)
    onward('vault-lost', T('w7.lis2.tape.fail'), T('w7.lis2.obj.battery'), 'battery'),
    st('battery', T('w7.lis2.obj.battery'), choice([
      opt('disarm', T('w7.lis2.battery.disarm.opt'), check(['tech'], R.disarmDc, 'battery-fight', { easeBy: [{ flag: 'proxy-calmed', n: R.proxyCalm }, { flag: 'proxy-hit', n: -R.proxyHit }] }), 'tape',
        { effects: { flags: ['w7l2-disarm'], items: [{ item: 'lis-2', n: 1 }], text: T('w7.lis2.battery.disarm.ok') } }),
      opt('fight', `${T('w7.lis2.battery.fight.opt')} ⚔`, battle('enc-w7-battery', BUNKER, 'battery-lost'), 'tape',
        { effects: { flags: ['w7l2-fight'], items: [{ item: 'lis-2', n: 1 }], text: T('w7.lis2.battery.fight.ok') } }),
      opt('leave', T('w7.lis2.battery.leave.opt'), null, 'tape', { effects: { flags: ['lis2-kept'], text: T('w7.lis2.battery.leave.ok') } }),
      // craft-grenade: ЭМ-граната — Лис-2 вырубается без броска (слабость к ЭМ)
      flagOpt('lis2', 'craft-grenade', null, 'tape', { flags: ['w7l2-disarm'], items: [{ item: 'lis-2', n: 1 }] }),
    ], { location: BUNKER }), 'tape', { notes: [hookNote('lis2', 'proxy-calmed'), hookNote('lis2', 'proxy-hit', 'c')] }),
    st('battery-fight', T('w7.lis2.battery.disarm.fail'), battle('enc-w7-battery', BUNKER, 'battery-lost'), 'tape',
      { effects: { flags: ['w7l2-fight'], items: [{ item: 'lis-2', n: 1 }], text: T('w7.lis2.battery.fight.ok') } }),
    // проиграли батарее: Лис-2 остаётся в бункере (lis2-kept)
    onward('battery-lost', T('w7.lis2.battery.fight.fail'), T('w7.lis2.obj.tape'), 'tape', { flags: ['lis2-kept'] }),
    st('tape', T('w7.lis2.obj.tape'), choice([
      opt('tape', T('w7.lis2.tape'), check(['perception', 'analysis'], R.tapeDc, 'tape-fail'), null, { effects: { flags: ['lis-ev-tape'], text: T('w7.lis2.tape.ok') } }),
    ], { location: BUNKER }), 'done'),
    onward('tape-fail', T('w7.lis2.tape.fail'), T('w7.lis2.obj.done'), 'done'),
  ],
  { xp: 650, credits: 120 },
  { requires: { quest: { id: 'w7-lis-1', state: 'done' } },
    outcomeBy: [{ key: 'kept', all: ['lis2-kept'] }, { key: 'disarmed', all: ['w7l2-disarm'] }, { key: 'fought', all: ['w7l2-fight'] }] }),

  // ================= w7-lis-3 «Ядро» (ур. 11) =================
  Q('w7-lis-3', 'lis3', 'w7-skobel', 'neutralVillages', R.levels.lis3, [
    st('ask', J('w7.lis3.ask.1', 'w7.lis3.ask.2'), talk('w7-skobel', BUNKER), 'core'),
    st('core', J('w7.lis3.core.1', 'w7.lis3.core.2'), choice([
      opt('talk', T('w7.lis3.talk.opt'), check(['persuasion', 'analysis'], R.coreDc, 'talk-fail'), 'done',
        { requires: { notFlag: 'w7l3-talk-miss' }, effects: { flags: ['w7l3-talk', 'lis-ev-core'], text: J('w7.lis3.talk.ok', 'w7.lis3.ev.core') } }),
      // H2: Ласточка / Великий Мех — «собрат по шасси»: talk СЛ −2
      hookOpt('lis3', 'mech-ally', check(['persuasion', 'analysis'], R.coreDc - R.kinEase, 'talk-fail'), 'done', { flags: ['w7l3-talk', 'lis-ev-core'] }, { notFlag: 'w7l3-talk-miss' }),
      hookOpt('lis3', 'ally-tin', check(['persuasion', 'analysis'], R.coreDc - R.kinEase, 'talk-fail'), 'done', { flags: ['w7l3-talk', 'lis-ev-core'] },
        { notFlag: 'w7l3-talk-miss', not: { flag: 'mech-ally' } }),
      // spirit-talk: Лис-1 говорит прямо (СЛ −3)
      flagOpt('lis3', 'spirit-talk', check(['persuasion', 'analysis'], R.coreDc - R.spiritEase, 'talk-fail'), 'done', { flags: ['w7l3-talk', 'lis-ev-core'] }, { notFlag: 'w7l3-talk-miss' }),
      // ЭМ-импульс: без plague-cured провал — «ржавчина» (урон герою); с ним — чистый сигнал (H3)
      opt('emp', T('w7.lis3.emp.opt'), check(['tech', 'hacking'], R.coreDc, 'emp-rust'), 'done',
        { requires: { notFlag: 'w7l3-emp-miss', not: { flag: 'plague-cured' } }, effects: { flags: ['lis-rattled'], text: T('w7.lis3.emp.ok') } }),
      hookOpt('lis3', 'plague-cured', check(['tech', 'hacking'], R.coreDc, 'emp-fail'), 'done', { flags: ['lis-rattled'] }, { notFlag: 'w7l3-emp-miss' }),
      opt('fight', `${T('w7.lis3.fight.opt')} ⚔`, battle('enc-w7-core', BUNKER, 'fight-lost'), 'done',
        { effects: { flags: ['lis-battered', 'lis-ev-core'], text: J('w7.lis3.fight.ok', 'w7.lis3.ev.core') } }),
    ], { location: BUNKER }), 'done'),
    onward('talk-fail', T('w7.lis3.talk.fail'), T('w7.lis3.obj.core'), 'core', { flags: ['w7l3-talk-miss'] }),
    onward('emp-rust', T('w7.lis3.emp.fail.rust'), T('w7.lis3.obj.core'), 'core', { flags: ['w7l3-emp-miss'], hp: -R.rustHp }),
    onward('emp-fail', T('w7.lis3.emp.fail'), T('w7.lis3.obj.core'), 'core', { flags: ['w7l3-emp-miss'] }),
    // бой проигран: Лис-1 выставил героя за дверь, ранен сам — карта ядра не найдена
    onward('fight-lost', T('w7.lis3.fight.fail'), T('w7.lis3.obj.done'), 'done', { flags: ['lis-battered'] }),
  ],
  { xp: 900 },
  { requires: { quest: { id: 'w7-lis-2', state: 'done' } },
    outcomeBy: [{ key: 'talk', all: ['w7l3-talk'] }, { key: 'emp', all: ['lis-rattled'] }, { key: 'fight', all: ['lis-battered'] }] }),

  // ================= w7-lis-4 «Допрос» (климакс, ур. 12; c15 на verdict) =================
  Q('w7-lis-4', 'lis4', 'w7-skobel', 'neutralVillages', R.levels.lis4, [
    st('ask', J('w7.lis4.ask.1', 'w7.lis4.ask.2'), talk('w7-skobel', BUNKER), 'round1',
      { notes: [hookNote('lis4', 'echo-freed'), hookNote('lis4', 'lis-battered', 'c')] }),
    ...[1, 2, 3].flatMap((n) => {
      const id = `round${n}`, next = n < 3 ? `round${n + 1}` : 'verdict', ev = ['lis-ev-log', 'lis-ev-tape', 'lis-ev-core'][n - 1];
      const win = { flags: [`w7l4-win-${n}`] };
      const extra = { 1: [flagOpt('lis4', 'judge-eye', null, next, win)], 2: [flagOpt('lis4', 'spirit-talk', null, next, win)] }[n] || [];
      return [
        st(id, J(`w7.lis4.obj.${id}`, `w7.lis4.claim.${n}`), choice([
          opt(id, T(`w7.lis4.${id}.opt`), check(R.rounds[n - 1], R.roundDc[n - 1], `${id}-fail`, { easeBy: [{ flag: ev, n: R.evEase }] }), next,
            { effects: { ...win, text: T(`w7.lis4.${id}.ok`) } }),
          ...extra,
        ], { location: BUNKER }), next, { notes: [{ requires: { flag: ev }, text: `✦ ${T(['w7.dossier.lis-logs', 'w7.dossier.lis-tape', 'w7.dossier.lis-core'][n - 1])}`, color: 'j' }] }),
        onward(`${id}-fail`, T(`w7.lis4.${id}.fail`), T(`w7.lis4.obj.${next}`), next),
      ];
    }),
    // решение: c15 ставит один из lis-* сам; без сцены — кнопки. ally: счёт ≥ 2 или «залатать модуль» (взлом 17);
    // free: счёт ≥ 1 и (spirit-talk или взлом 16 — это выигранный третий раунд); off — всегда (рубильник: заело — со второго раза)
    st('verdict', J('w7.lis4.verdict.1', 'w7.lis4.verdict.2', 'w7.lis4.verdict.3'), choice([
      opt('ally', T('w7.lis4.ally.opt'), null, null, { requires: ctr('w7-lis-wins', R.allyAt), effects: { flags: ['lis-ally'], text: T('w7.lis4.ally.ok') } }),
      opt('ally-hack', `${T('w7.lis4.ally.opt')} (СЛ ${R.allyHackDc})`, check(['hacking'], R.allyHackDc, 'ally-fail'), null,
        { requires: { ...ctr('w7-lis-wins', null, R.allyAt - 1), notFlag: 'w7l4-ally-miss' }, effects: { flags: ['lis-ally'], text: T('w7.lis4.ally.ok') } }),
      opt('off', T('w7.lis4.off.opt'), check(['tech', 'hacking'], R.offDc, 'off-fail'), null, { effects: { flags: ['lis-off'], text: T('w7.lis4.off.ok') } }),
      opt('free', T('w7.lis4.free.opt'), null, null, { requires: { ...ctr('w7-lis-wins', R.freeAt), any: [{ worldFlag: 'spirit-talk' }, { flag: 'w7l4-win-3' }] },
        effects: { flags: ['lis-free'], text: T('w7.lis4.free.ok') } }),
    ], { location: BUNKER }), 'done', { notes: count('w7-lis-wins', R.allyAt, 'w7.lis4.obj.verdict') }),
    onward('ally-fail', T('w7.lis4.ally.fail'), T('w7.lis4.obj.verdict'), 'verdict', { flags: ['w7l4-ally-miss'] }),
    onward('off-fail', T('w7.lis4.off.fail'), T('w7.lis4.off.opt'), 'done', { flags: ['lis-off'] }),
  ],
  { xp: 1100 },
  { requires: { quest: { id: 'w7-lis-3', state: 'done' } },
    outcomeBy: [{ key: 'ally', all: ['lis-ally'] }, { key: 'off', all: ['lis-off'] }, { key: 'free', all: ['lis-free'] }] }),

  // ================= w7-lis-5 «Пилот» (эпилог, ур. 14) =================
  Q('w7-lis-5', 'lis5', 'w7-skobel', 'neutralVillages', R.levels.lis5, [
    st('ask', T('w7.lis5.obj.ask'), choice([
      opt('ally', T('w7.lis5.ask.ally.1'), null, 'train', { requires: { flag: 'lis-ally' } }),
      opt('off', T('w7.lis5.ask.off.1'), null, 'train-off', { requires: { flag: 'lis-off' } }),
      opt('free', T('w7.lis5.ask.free.1'), null, 'farewell', { requires: { flag: 'lis-free' } }),
    ], { location: BUNKER }), 'train'),
    ...[['train', 'form'], ['train-off', 'shell']].flatMap(([id, next]) => [
      st(id, T('w7.lis5.obj.train'), choice([
        opt('train', T('w7.lis5.train.opt'), check(['tech', 'athletics'], R.trainDc, `${id}-fail`), next, { effects: { flags: ['mech-trained'], text: T('w7.lis5.train.ok') } }),
      ], { location: BUNKER }), next),
      // провал: ещё раз за 50 кр.; без денег Скобель учит в долг — без софтлока
      st(`${id}-fail`, T('w7.lis5.train.fail'), choice([
        opt('retry', T('w7.lis5.train.retry'), pay(R.trainRetry), id, { requires: { credits: R.trainRetry } }),
        opt('owe', T('w7.lis5.obj.train'), null, id, { requires: { not: { credits: R.trainRetry } } }),
      ], { location: BUNKER }), id),
    ]),
    st('form', T('w7.lis5.obj.form'), choice([
      opt('call', T('w7.lis5.form.call.opt'), null, 'duel', { effects: { flags: ['lis-ally-call'], items: [{ item: 'lis-8-beacon', n: 1 }], text: T('w7.lis5.form.call.ok') } }),
      opt('wear', T('w7.lis5.form.wear.opt'), null, 'duel', { effects: { flags: ['lis-ally-wear'], items: [{ item: 'lis-1', n: 1 }], credits: R.wearCredits, text: T('w7.lis5.form.wear.ok') } }),
    ], { location: BUNKER }), 'duel'),
    // бой в паре: Лис-1 союзником (enc-w7-lis-test allies); проигран — Лис-1 «потерян» до следующего боя (ИИ, не человек)
    st('duel', T('w7.lis5.duel.1'), choice([
      opt('duel', `${T('w7.lis5.duel.opt')} ⚔`, battle('enc-w7-lis-test', BUNKER, 'duel-lost'), null, { effects: { text: T('w7.lis5.duel.ok') } }),
    ], { location: BUNKER }), 'done'),
    onward('duel-lost', T('w7.lis5.res.ally'), T('w7.lis5.obj.done'), 'done'),
    st('shell', T('w7.lis5.obj.shell'), choice([
      opt('shell', T('w7.lis5.shell.opt'), null, null, { effects: { flags: ['w7l5-shell'], items: [{ item: 'lis-1-shell', n: 1 }], text: T('w7.lis5.shell.ok') } }),
    ], { location: BUNKER }), 'done'),
    st('farewell', J('w7.lis5.farewell.1', 'w7.lis5.farewell.2', 'w7.lis5.farewell.3'), choice([
      opt('farewell', T('w7.lis5.obj.done'), null, null, { effects: { flags: ['w7l5-farewell'], items: [{ item: 'lis-keepsake', n: 1 }], text: T('w7.lis5.res.free') } }),
    ], { location: BUNKER }), 'done'),
  ],
  { xp: 1000 },
  { requires: { quest: { id: 'w7-lis-4', state: 'done' } },
    outcomeBy: [{ key: 'call', all: ['lis-ally-call'] }, { key: 'wear', all: ['lis-ally-wear'] }, { key: 'off', all: ['w7l5-shell'] }, { key: 'free', all: ['w7l5-farewell'] }] }),

  // ================= w7-army-1 «Забытый позывной» (поиск, ур. 10) =================
  Q('w7-army-1', 'army1', 'keeper-of-history', 'predlozhka', R.levels.army1, [
    st('ask', J('w7.army1.ask.1', 'w7.army1.ask.2', 'w7.army1.ask.3'), talk('keeper-of-history', ARCHIVE), 'search'),
    ...nodeLoop({ q: 'army1', p: 'w7a1-node', n: R.signalNodes, skills: ['analysis', 'hacking'], dc: R.signalDc, easeBy: [{ flag: 'spam-smashed', n: -R.smashedDc }],
      optKey: (i) => `w7.army1.signal.${i}.opt`, okKey: (i) => `w7.army1.signal.${i}.ok`, failKey: (i) => `w7.army1.signal.${i}.fail`,
      extra: [
        // H8: Слог починен — пароль: один узел бесплатно
        hookOpt('army1', 'spam-fixed', null, 'search', { flags: ['w7a1-node-slog'] }, { notFlag: 'w7a1-node-slog' }),
        // hidden-quests: вкладка «Реестр» — +1 узел
        flagOpt('army1', 'hidden-quests', null, 'search', { flags: ['w7a1-node-reg'] }, { notFlag: 'w7a1-node-reg' }),
      ],
      // найдено ≥ 2 — к гарнизону; все узлы опробованы и найдено меньше — всё равно к гарнизону, но часовые насторожены (СЛ +2)
      go: [opt('go', T('w7.army1.obj.gate'), null, 'gate', { requires: ctr('w7-army-signal', R.signalNeed), effects: { flags: ['w7a-signal'], discover: [GARRISON], text: T('w7.toast.army-moved') } }),
        opt('go-weak', T('w7.army1.obj.gate'), null, 'gate', { requires: { ...ctr('w7-army-signal', null, R.signalNeed - 1), ...ctr('w7-army-signal-tried', 3) },
          effects: { flags: ['w7a-signal', 'w7a1-weak'], discover: [GARRISON], text: T('w7.toast.army-moved') } })],
      stageText: 'w7.army1.obj.signal', location: ARCHIVE,
      notes: [hookNote('army1', 'spam-smashed', 'c'), ...count('w7-army-signal', R.signalNeed, 'w7.army1.signal.opt')] }),
    st('gate', T('w7.army1.obj.gate'), choice([
      opt('gate', T('w7.army1.gate.opt'), check(['persuasion'], R.gateDc, 'gate-fight', { easeBy: [{ flag: 'ladov-torn', n: -R.tornDc }, { flag: 'w7a1-weak', n: -R.weakDc }] }), null,
        { effects: { flags: ['army-found', 'w7a1-talk'], text: T('w7.army1.gate.ok') } }),
      opt('fight', `${FIGHT}`, battle('enc-w7-sentries', GARRISON, 'gate-lost'), null, { effects: { flags: ['army-found', 'w7a1-fight'], text: T('w7.army1.gate.ok') } }),
      // H4: ladov-named — Хранитель назвал героя часовым, без броска
      hookOpt('army1', 'ladov-named', null, null, { flags: ['army-found', 'w7a1-talk'] }),
      flagOpt('army1', 'officialese', null, null, { flags: ['army-found', 'w7a1-talk'] }),
    ], { location: GARRISON }), 'done', { notes: [hookNote('army1', 'ladov-torn', 'c')] }),
    st('gate-fight', J('w7.army1.gate.fail', 'w7.army1.gate.fight'), battle('enc-w7-sentries', GARRISON, 'gate-lost'), 'done',
      { effects: { flags: ['army-found', 'w7a1-fight'], text: T('w7.army1.gate.ok') } }),
    // часовые победили, но дрался «как свой»: впустили (army-found), без софтлока
    onward('gate-lost', T('w7.army1.gate.fail'), T('w7.army1.obj.done'), 'done', { flags: ['army-found', 'w7a1-fight'] }),
  ],
  { xp: 700, credits: 100 },
  { outcomeBy: [{ key: 'talk', all: ['army-found', 'w7a1-talk'] }, { key: 'fight', all: ['army-found', 'w7a1-fight'] }] }),

  // ================= w7-army-2 «Устав» (убеждение, ур. 12) =================
  Q('w7-army-2', 'army2', 'w7-rezolyutsiya', 'predlozhka', R.levels.army2, [
    st('meet', J('w7.army2.meet.1', 'w7.army2.meet.2', 'w7.army2.meet.3'), talk('w7-rezolyutsiya', GARRISON), 'proof'),
    st('proof', T('w7.army2.obj.proof'), choice([
      ...[['war', ['history', 'analysis']], ['alone', ['persuasion']], ['ladov', ['religion', 'history']], ['pist', ['perception', 'history']]].map(([k, skills]) =>
        opt(k, T(`w7.army2.proof.${k}.opt`), check(skills, R.proofDc[k], `${k}-fail`), 'proof', {
          requires: { notFlag: `w7a2-try-${k}`, ...(k === 'ladov' ? { not: { any: [{ flag: 'ladov-torn' }, { flag: 'ladov-named' }] } } : {}), ...(k === 'pist' ? { not: { flag: 'bread-shared' } } : {}) },
          effects: { flags: [`w7a2-try-${k}`, `w7a2-win-${k}`], text: T(`w7.army2.proof.${k}.ok`) } })),
      // H4: имя полковника — довод сам собой; H6: хлеб Аграры — ящик узнан
      hookOpt('army2', 'ladov-named', null, 'proof', { flags: ['w7a2-try-ladov', 'w7a2-win-ladov'] }, { notFlag: 'w7a2-try-ladov' }),
      hookOpt('army2', 'bread-shared', null, 'proof', { flags: ['w7a2-try-pist', 'w7a2-win-pist'] }, { notFlag: 'w7a2-try-pist' }),
      opt('answer', T('w7.army2.obj.answer'), null, 'answer'),
    ], { location: GARRISON }), 'answer', { notes: [hookNote('army2', 'ladov-torn', 'c'), hookNote('army2', 'lis-ally'), ...count('w7-army-proofs', R.proofNeed, 'w7.army2.obj.proof')] }),
    ...['war', 'alone', 'ladov', 'pist'].map((k) => onward(`${k}-fail`, T(`w7.army2.proof.${k}.fail`), T('w7.army2.obj.proof'), 'proof', { flags: [`w7a2-try-${k}`] })),
    st('answer', T('w7.army2.obj.answer'), choice([
      opt('convinced', lead('w7.army2.res.convinced'), null, null, { requires: ctr('w7-army-proofs', R.proofNeed), effects: { flags: ['army-convinced'], text: T('w7.army2.res.convinced') } }),
      opt('doubt', lead('w7.army2.res.doubt'), null, null, { requires: ctr('w7-army-proofs', 1, 1), effects: { flags: ['army-doubt'], text: T('w7.army2.res.doubt') } }),
      opt('refused', lead('w7.army2.res.refused'), null, null, { requires: ctr('w7-army-proofs', 0, 0), effects: { flags: ['army-refused'], text: T('w7.army2.res.refused') } }),
    ], { location: GARRISON }), 'done'),
  ],
  { xp: 800 },
  { requires: { quest: { id: 'w7-army-1', state: 'done' }, flag: 'army-found' },
    outcomeBy: [{ key: 'convinced', all: ['army-convinced'] }, { key: 'doubt', all: ['army-doubt'] }, { key: 'refused', all: ['army-refused'] }] }),

  // ================= w7-army-3 «Паёк и честь» (доверие, ур. 14) =================
  // вход: убеждены / сомневаются; отказ — второй шанс через 10 дней (questDays от стадии answer)
  Q('w7-army-3', 'army3', 'w7-rezolyutsiya', 'predlozhka', R.levels.army3, [
    st('ask', J('w7.army3.ask.1', 'w7.army3.ask.2'), talk('w7-rezolyutsiya', GARRISON), 'deeds'),
    st('deeds', T('w7.army3.obj.deeds'), choice([
      opt('ration', T('w7.army3.ration.opt'), pay(R.rationCredits), 'deeds',
        { requires: { notFlag: 'w7a3-ration', credits: R.rationCredits }, effects: { flags: ['w7a3-ration'], text: T('w7.army3.ration.ok') } }),
      opt('ration-items', `${T('w7.army3.ration.opt')} ×${R.rationItems}`, null, 'deeds',
        { requires: { notFlag: 'w7a3-ration', item: 'ration', n: R.rationItems }, effects: { flags: ['w7a3-ration'], removeItems: [{ item: 'ration', n: R.rationItems }], text: T('w7.army3.ration.ok') } }),
      hookOpt('army3', 'bread-shared', null, 'deeds', { flags: ['w7a3-ration'] }, { notFlag: 'w7a3-ration' }),
      flagOpt('army3', 'hidden-quests', null, 'deeds', { flags: ['w7a3-ration'] }, { notFlag: 'w7a3-ration' }),
      opt('beacon', `${T('w7.army3.beacon.opt')} ⚔`, battle('v3-crg-concert', 'beacon-1', 'beacon-fail'), 'deeds',
        { requires: { notFlag: 'w7a3-beacon' }, effects: { flags: ['w7a3-beacon'], text: T('w7.army3.beacon.ok') } }),
      // H9: herd-led — стая Лайки следит за маяком, без боя
      hookOpt('army3', 'herd-led', null, 'deeds', { flags: ['w7a3-beacon'] }, { notFlag: 'w7a3-beacon' }),
      // клятва: провал — ещё раз с СЛ +1
      ...[['oath', 'oath-fail', { not: { flag: 'w7a3-oath-miss' } }], ['oath-2', 'oath-fail-2', { flag: 'w7a3-oath-miss', not: { flag: 'w7a3-oath-miss2' } }]].map(([id, fail, req]) =>
        opt(id, T('w7.army3.oath.opt'), check(['meditation', 'persuasion'], R.oathDc, fail, { easeBy: [{ flag: 'army-doubt', n: -R.doubtDc }, { flag: 'army-refused', n: -R.doubtDc }, { flag: 'w7a3-oath-miss', n: -1 }] }), 'deeds',
          { requires: { notFlag: 'w7a3-oath', ...req }, effects: { flags: ['w7a3-oath'], text: T('w7.army3.oath.ok') } })),
      // клятва с третьего раза: Опечатка принимает упрямство как клятву (без софтлока)
      opt('oath-3', T('w7.army3.oath.opt'), null, 'deeds', { requires: { notFlag: 'w7a3-oath', flag: 'w7a3-oath-miss2' }, effects: { flags: ['w7a3-oath'], text: T('w7.army3.oath.ok') } }),
      opt('trusted', lead('w7.army3.res.trusted'), null, 'done', { requires: ctr('w7-army-trust', R.trustFull), effects: { flags: ['army-trusted'], text: T('w7.army3.res.trusted') } }),
      opt('thin', lead('w7.army3.res.thin'), null, 'done', { requires: ctr('w7-army-trust', R.trustToken, R.trustFull - 1), effects: { flags: ['w7a3-thin'], text: T('w7.army3.res.thin') } }),
    ], { location: GARRISON }), 'done', { notes: [hookNote('army3', 'harvest-clean'), ...count('w7-army-trust', R.trustFull, 'w7.army3.obj.deeds')] }),
    onward('oath-fail', T('w7.army3.oath.fail'), T('w7.army3.obj.deeds'), 'deeds', { flags: ['w7a3-oath-miss'] }),
    onward('oath-fail-2', T('w7.army3.oath.fail'), T('w7.army3.obj.deeds'), 'deeds', { flags: ['w7a3-oath-miss2'] }),
    onward('beacon-fail', T('w7.army3.beacon.fail'), T('w7.army3.obj.deeds'), 'deeds'),
  ],
  { xp: 900 },
  { requires: { quest: { id: 'w7-army-2', state: 'done' },
    any: [{ flag: 'army-convinced' }, { flag: 'army-doubt' }, { flag: 'army-refused', questDays: { id: 'w7-army-2', stage: 'answer', min: R.refusedDays } }] },
    outcomeBy: [{ key: 'trusted', all: ['army-trusted'] }, { key: 'thin', all: ['w7a3-thin'] }] }),

  // ================= w7-army-4 «Построение» (выбор, ур. 16) =================
  Q('w7-army-4', 'army4', 'w7-rezolyutsiya', 'predlozhka', R.levels.army4, [
    st('ask', J('w7.army4.ask.1', 'w7.army4.ask.2'), talk('w7-rezolyutsiya', GARRISON), 'choice'),
    st('choice', T('w7.army4.obj.choice'), choice([
      opt('full', T('w7.army4.full.opt'), null, null, { requires: ctr('w7-army-trust', R.trustFull), effects: { flags: ['army-sworn'], text: T('w7.army4.full.ok') } }),
      opt('token', T('w7.army4.token.opt'), null, null, { requires: ctr('w7-army-trust', R.trustToken), effects: { flags: ['army-token'], text: T('w7.army4.token.ok') } }),
      opt('refuse', T('w7.army4.refuse.opt'), null, null, { effects: { flags: ['army-stay'], text: T('w7.army4.refuse.ok') } }),
    ], { location: GARRISON }), 'done', { notes: count('w7-army-trust', R.trustFull, 'w7.army4.obj.choice') }),
  ],
  { xp: 1100 },
  { requires: { quest: { id: 'w7-army-3', state: 'done' }, flag: 'army-found', ...ctr('w7-army-trust', R.trustToken) },
    outcomeBy: [{ key: 'full', all: ['army-sworn'] }, { key: 'token', all: ['army-token'] }, { key: 'refuse', all: ['army-stay'] }] }),
];

export const QUESTS_WAVE7_MAP = Object.fromEntries(QUESTS_WAVE7.map((q) => [q.id, q]));

// §5 «Последняя ночь» (world/wave4.js eveMods): строки идут ПОСЛЕ EVE_MODS — allyCap берёт нижние строки первыми, значит
// Лис-1 (lis-ally-call) занимает союзный слот w-eve-1 раньше Ласточки (mech-ally / ally-tin / plague-cured без waves —
// они остаются на следующей волне, где место свободно); army-sworn вытесняет pir-vet-l12 (crown-pirates) на w-eve-3.
// uncapped — вне allyCap (lis-free: ИИ пришёл без зова); bumps — флаги, чей юнит вытеснен: тост «Лис-1 занял место».
const volleyTr = (id, V, key) => ({ id, when: { event: 'round', round: V.round }, do: [{ op: 'volley', team: 'enemies', dice: V.dice, radius: V.radius, round: V.round, dmgType: V.dmgType, text: T(key) }] });
export const W7_EVE_MODS = [
  { flag: 'lis-ally-call', waves: ['w-eve-1'], allies: ['lis-1-ally'], text: T('w7.eve.lis-ally-call'),
    bumps: ['ally-tin', 'mech-ally', 'plague-cured'], bumpText: T('w7.eve.lis-ally-call.toast'),
    triggers: [volleyTr('eve-w7-lis2', R.eveLisVolley, 'w7.eve.lis-ally-call')] },
  { flag: 'lis-ally-wear', waves: ['w-eve-1'], buff: { id: 'lis-mech', stat: 'kb', value: 1, turns: R.eveWearTurns }, text: T('w7.eve.lis-ally-wear') },
  { flag: 'lis-free', waves: ['w-eve-3'], allies: ['lis-vet-l12'], uncapped: true, text: T('w7.eve.lis-free') },
  { flag: 'lis-off', waves: ['w-eve-1'], text: T('w7.eve.lis-off') },
  { flag: 'army-sworn', waves: ['w-eve-3'], allies: ['crg-vet-l12'], text: T('w7.eve.army-sworn'),
    triggers: [volleyTr('eve-w7-army', R.eveArmyVolley, 'w7.eve.army-sworn')] },
  { flag: 'army-token', waves: ['w-eve-3'], text: T('w7.eve.army-token'), triggers: [volleyTr('eve-w7-token', R.eveTokenVolley, 'w7.eve.army-token')] },
  { flag: 'army-stay', waves: ['w-eve-3'], text: T('w7.eve.army-stay') },
];
// Реплики в затишьях mq4-eve (rest-N): Лис-1 (rest-1), Ладов-полковник перед третьей волной (rest-2)
export const W7_EVE_LINES = [
  { n: 1, flag: 'lis-ally', text: T('w7.lis4.bark'), color: 'j' },
  { n: 2, flag: 'army-sworn', text: T('w7.eve.ladov'), color: 'j' },
];

// Сдача: Скобель — в бункере; войско — у Хранителя (позывной) и у Резолюции (гарнизон).
const TI = (npc, lines, mode = 'return', extra = {}) => ({ npc, mode, lines, ...extra });
const res = (q, ...ks) => Object.fromEntries(ks.map(([o, ...k]) => [o, k.map((x) => T(`w7.${q}.${x}`))]));
export const QUEST_TURNIN_WAVE7 = {
  'w7-lis-1': TI('w7-skobel', { default: [T('w7.toast.done')], ...res('lis1', ['log', 'res.done'], ['blank', 'res.done']) }),
  'w7-lis-2': TI('w7-skobel', { default: [T('w7.toast.done')], ...res('lis2', ['kept', 'res.kept'], ['disarmed', 'res.done'], ['fought', 'res.done']) }),
  'w7-lis-3': TI('w7-skobel', { default: [T('w7.toast.done')], ...res('lis3', ['talk', 'res.done'], ['emp', 'res.done'], ['fight', 'res.done']) }),
  'w7-lis-4': TI('w7-skobel', { default: [T('w7.toast.done')], ...res('lis4', ['ally', 'res.ally'], ['off', 'res.off'], ['free', 'res.free']) }),
  'w7-lis-5': TI('w7-skobel', { default: [T('w7.toast.done')], ...res('lis5', ['call', 'res.ally'], ['wear', 'res.ally'], ['off', 'res.off'], ['free', 'res.free']) }),
  'w7-army-1': TI('keeper-of-history', { default: [T('w7.toast.done')], ...res('army1', ['talk', 'res.done'], ['fight', 'res.done']) }, 'radio', { radioCall: T('w7.army1.title') }),
  'w7-army-2': TI('w7-rezolyutsiya', { default: [T('w7.toast.done')], ...res('army2', ['convinced', 'res.convinced', 'res.done'], ['doubt', 'res.doubt', 'res.done'], ['refused', 'res.refused']) }),
  'w7-army-3': TI('w7-rezolyutsiya', { default: [T('w7.toast.done')], ...res('army3', ['trusted', 'res.trusted'], ['thin', 'res.thin']) }),
  'w7-army-4': TI('w7-rezolyutsiya', { default: [T('w7.toast.done')], ...res('army4', ['full', 'res.full'], ['token', 'res.token'], ['refuse', 'res.refuse']) }),
};
