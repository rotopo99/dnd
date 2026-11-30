// Контент-волна 6: дыры ур. 4–6 и 13+, мёртвые флаги. Спека: docs/specs/content-wave6.md §1–§5. Схема — как quests-wave5.js.
// Тексты — data/text/wave6.js (сценарист, ключи w6.<quest>.<step>[.<option>]); здесь только ключи через T().
// Флаг-опции (§3): `requires: { worldFlag }` — талант / предыстория партии (state.js requiresOk -> checks.hasWorldFlag).
// Каждая флаг-опция стоит РЯДОМ с обычным путём (не заменяет его): авто-успех, лёгкая проверка, третий исход или реплика.
// «С преимуществом» в квестовых проверках нет — флаг даёт отдельную опцию с СЛ ниже (≈ преимущество).
// «Раз за отдых» (noble-gesture, telekinesis) — один раз за квест: опция стоит на одном шаге.
// Квест никогда не запирается: у каждого выбора есть вариант без броска или onFail -> «Дальше». Проверено tools/out/wave6-flow.mjs.
import { WAVE6_TEXT } from '../text/wave6.js';
import { t } from '../text/index.js';
import { C14_LAST_WORD } from '../cinematics/c14-last-word.js';

/** Keys this module reads (tools/test.mjs: every one resolves in WAVE6_TEXT). */
export const W6_KEYS_USED = new Set();
const T = (k) => { W6_KEYS_USED.add(k); return WAVE6_TEXT[k] ?? k; };
const J = (...ks) => ks.map(T).join(' ');
const head = (k) => T(k).replace(/:?\s*(узлы\s*)?\{n\} из \d/, ''); // «Пройти переходы: {n} из 4» -> «Пройти переходы»
const lead = (k) => T(k).split(/[.!?](\s|$)/)[0];                     // «Первый узел: зал входящих. …» -> «Первый узел: зал входящих»

const talk = (npc, location) => ({ kind: 'talk', npc, location });
const check = (skills, dc, onFail, extra = {}) => ({ kind: 'check', skills, dc, ...(onFail ? { onFail } : {}), ...extra });
const battle = (encounter, location, onFail) => ({ kind: 'battle', encounter, location, ...(onFail ? { onFail } : {}) });
const choice = (options, extra = {}) => ({ kind: 'choice', options, ...extra });
const pay = (credits) => ({ kind: 'pay', credits });
const opt = (id, text, goal, next, extra = {}) => ({ id, text, ...(goal ? { goal } : {}), ...(next ? { next } : {}), ...extra });
const st = (id, text, goal, next, extra = {}) => ({ id, text, goal, ...(next === 'done' || next === 'failed' ? { end: next } : { next }), ...extra });
const Q = (id, key, giver, region, level, stages, rewards, extra = {}) => ({
  id, name: T(`w6.${key}.title`), type: 'mixed', key: false, giver, region, level, requires: { level }, summary: T(`w6.${key}.desc`),
  wave6: true, trial: true, stages, rewards, ...extra,
});
/** «Дальше» stage after a failed roll: its text is the fail line, one button moves on (and may set flags). */
const onward = (id, text, label, next, effects) => st(id, text, choice([opt('on', label, null, next, effects ? { effects } : {})]), next);
/** Option seen only with a party world flag (§3): label w6.<q>.flag.<wf>, result text .ok. */
const flagOpt = (q, wf, goal, next, effects = {}, requires = {}) => opt(`f-${wf}`, `✦ ${T(`w6.${q}.flag.${wf}`)}`, goal, next,
  { requires: { worldFlag: wf, ...requires }, effects: { ...effects, text: T(`w6.${q}.flag.${wf}.ok`) } });
const FIGHT = `${t('map.acceptFight')} ⚔`;

// Числа волны 6 (баланс крутит balance-tester).
export const WAVE6_RULES = {
  levels: { herd: 5, honor: 4, harvest: 6, ledger: 8, spam: 9, echo: 13, trial: 14, ice: 15 },
  herdNeed: 2,            // herd-led: успехов из трёх привалов
  herdCredits: 90,        // награда Лайки (без продажи)
  herdSale: 200,          // herd-sold: Мусорщики платят
  honorNeed: 2,           // суд чести: раундов из трёх
  honorLegendRep: 10,     // faction-legend: +rep Братства перед приговором
  harvestSale: 220,       // harvest-sold: Пираты
  harvestSaleBread: 60,   // ... + при bread-burned (зерно ценнее)
  harvestCellar: 60,      // hidden-quests: +10 мешков из подвала (кредиты бригады)
  harvestLoudMul: 0.75,   // harvest-loud: мешки частично потеряны — награда −25%
  ledgerMimic: 200,       // voice-mimic: выплаты авансом
  ledgerCopy: 200,        // ledger-copy: платят обе стороны
  spamNodes: 3,           // узлов рассылки
  echoNodes: 3,           // узлов следа Фёклы
  echoQuietAt: 2,         // найдено узлов >= N — к призраку без боя с охраной
  echoMrl: 2,             // echo-freed: МРЛ −1d4 (≈ 2) героя и отряда
  echoStayHp: 1,          // c14 «остаться рядом»: +1 ЗДР урон
  echoEndedXp: 80,        // echo-ended: +80 XP
  echoSeverDc: 17,        // sever: разорвать нить (КиберТех/воля); spirit-talk −3; провал — echo-weak, не echo-lost
  echoCodeDc: 16,         // sever: второй подход — взлом/техника
  trialNeed: 3,           // процесс: доводов из четырёх (улики R2/R3 дают довод бесплатно)
  icePlan: 150,           // запасы на 8 суток
  iceShortDc: 2,          // запасы не собраны: переходы на 2 труднее
  iceLostAt: 2,           // провалов перехода >= N — Околот гибнет (ice-lost)
  iceCampMul: 0.5,        // ice-camp: награда −50%
  iceHaveCapacitor: 100,  // proxy-capacitor уже получен в w5-schedule — вместо него кредиты
  eveHpPct: 0.9,          // R3: echo-freed / trial-won — Судья третьей волны mq4-eve −10% ЗДР (каждый)
  eveLostHpPct: 1.1,      // R3: echo-lost — Судья +10% ЗДР
  // «Судья» w-eve-3 (спека: cs-judge-eye в last-night; в волне его нет) — его голос в хоре: Жнец душ, сильнейший не-босс (цель «assassinate»)
  eveJudge: ['cult-soul-reaper'],
};
const R = WAVE6_RULES;

// Счётчики из флагов (state.js counterValue). value = base + Σ plus, в [min, max].
const nodes = (p, n) => Array.from({ length: n }, (_, i) => `${p}-${i + 1}`);
export const W6_COUNTERS = {
  'w6-herd-ok': { base: 0, min: 0, max: 3, plus: { 'w6hd-ok-ford': 1, 'w6hd-ok-storm': 1, 'w6hd-ok-night': 1 } },
  'w6-honor-wins': { base: 0, min: 0, max: 3, plus: { 'w6h-win-1': 1, 'w6h-win-2': 1, 'w6h-win-3': 1 } },
  'w6-spam-found': { base: 0, min: 0, max: 4, plus: Object.fromEntries([...nodes('w6s-node', R.spamNodes), 'w6s-node-rumor'].map((f) => [f, 1])) },
  'w6-spam-tried': { base: 0, min: 0, max: 4, plus: Object.fromEntries([...nodes('w6s-node', R.spamNodes), ...nodes('w6s-miss', R.spamNodes), 'w6s-node-rumor'].map((f) => [f, 1])) },
  'w6-echo-found': { base: 0, min: 0, max: 4, plus: Object.fromEntries([...nodes('w6e-node', R.echoNodes), 'w6e-node-key'].map((f) => [f, 1])) },
  'w6-echo-tried': { base: 0, min: 0, max: 4, plus: Object.fromEntries([...nodes('w6e-node', R.echoNodes), ...nodes('w6e-miss', R.echoNodes), 'w6e-node-key'].map((f) => [f, 1])) },
  // улики: echo-freed (R3) и ledger-leaked (R2) — по доводу бесплатно
  'w6-trial-wins': { base: 0, min: 0, max: 4, plus: { 'w6t-win-1': 1, 'w6t-win-2': 1, 'w6t-win-3': 1, 'w6t-win-4': 1, 'echo-freed': 1, 'ledger-leaked': 1 } },
  'w6-ice-hurt': { base: 0, min: 0, max: 3, plus: { 'w6i-hurt-1': 1, 'w6i-hurt-2': 1, 'w6i-hurt-3': 1 } },
};
const ctr = (id, min, max) => ({ ctr: { id, ...(min != null ? { min } : {}), ...(max != null ? { max } : {}) } });

/** Loop of N nodes (as w5-census clues): each tried once; a miss counts as tried; `go` after all of them. */
function nodeLoop(q, p, n, skills, dc, extraOpts, go, stageText, countKey, location) {
  const untried = (i) => ({ notFlag: `${p}-node-${i}`, not: { flag: `${p}-miss-${i}` } });
  const loop = st('search', head(stageText), choice([
    ...Array.from({ length: n }, (_, k) => k + 1).map((i) => opt(`node-${i}`, lead(`w6.${q}.node.${i}`), check(skills, dc, `miss-${i}`), 'search',
      { requires: untried(i), effects: { flags: [`${p}-node-${i}`], text: J(`w6.${q}.node.${i}`, `w6.${q}.node.ok`) } })),
    ...extraOpts,
    ...go,
  ], { location }), 'search', {
    notes: [0, 1, 2, 3, 4].map((k) => ({ requires: ctr(countKey, k, k), text: T(stageText).replace('{n}', Math.min(k, n)), color: 'f' })),
  });
  const misses = Array.from({ length: n }, (_, k) => onward(`miss-${k + 1}`, T(`w6.${q}.node.fail`), head(stageText), 'search', { flags: [`${p}-miss-${k + 1}`] }));
  return [loop, ...misses];
}

// ---------------------------------------------------------------- 1.6 / 1.8: progress of the crossings
const ICE = [['storm', ['survival', 'endurance']], ['gorge', ['athletics', 'meditation']], ['lake', ['acrobatics', 'survival']]];
const iceCross = (n) => {
  const [kind, skills] = ICE[n - 1];
  const next = `cross-${n + 1}`;
  return [
    st(`cross-${n}`, T(`w6.ice.cross.${n}`), choice([
      opt('go', T(`w6.ice.cross.${kind}.opt`), check(skills, 15, `cross-${n}-fail`, { easeBy: [{ flag: 'w6i-short', n: -R.iceShortDc }] }), next,
        { effects: { text: T(`w6.ice.cross.${kind}.ok`) } }),
      flagOpt('ice', 'hazard-sense', null, next, { flags: ['w6i-hs'] }, { notFlag: 'w6i-hs' }),
      flagOpt('ice', 'craft-grenade', null, next, { flags: ['w6i-gr'] }, { notFlag: 'w6i-gr' }),
      opt('camp', lead('w6.ice.res.camp'), null, 'done', { effects: { flags: ['ice-camp'], text: T('w6.ice.res.camp') } }),
    ], { location: 'ekspeditsiya-istseleniya' }), next, { notes: [{ text: T('w6.ice.obj.cross').replace('{n}', n - 1), color: 'f' }] }),
    onward(`cross-${n}-fail`, T(`w6.ice.cross.${kind}.fail`), head('w6.ice.obj.cross'), next, { flags: [`w6i-hurt-${n}`] }),
  ];
};

export const QUESTS_WAVE6 = [
  // ================= w6-herd «Гон» (выживание, Вонючка, ур. 5) =================
  Q('w6-herd', 'herd', 'w6-laika', 'mutantsBeast', R.levels.herd, [
    st('ask', J('w6.herd.ask.1', 'w6.herd.ask.2', 'w6.herd.ask.3'), talk('w6-laika', 'vonyuchka'), 'ford'),
    st('ford', T('w6.herd.obj.ford'), choice([
      opt('ford', T('w6.herd.ford.opt'), check(['survival', 'endurance'], 12, 'ford-fail'), 'storm', { effects: { flags: ['w6hd-ok-ford'], text: T('w6.herd.ford.ok') } }),
      // тайник у брода и реплика Лайки — не продвигают шаг (лекарство / слух), брод остаётся
      flagOpt('herd', 'lore-hint', null, 'ford', { flags: ['w6hd-cache'], items: [{ item: 'herb-pack', n: 1 }] }, { notFlag: 'w6hd-cache' }),
      flagOpt('herd', 'rumors', null, 'ford', { flags: ['w6hd-rumor'] }, { notFlag: 'w6hd-rumor' }),
    ], { location: 'vonyuchka' }), 'storm'),
    onward('ford-fail', T('w6.herd.ford.fail'), T('w6.herd.obj.storm'), 'storm'),
    st('storm', T('w6.herd.obj.storm'), choice([
      opt('storm', T('w6.herd.storm.opt'), check(['survival', 'athletics'], 13, 'storm-fail'), 'night', { effects: { flags: ['w6hd-ok-storm'], text: T('w6.herd.storm.ok') } }),
      opt('alt', T('w6.herd.storm.alt'), null, 'night'),
      flagOpt('herd', 'hazard-sense', null, 'night', { flags: ['w6hd-ok-storm'] }),
    ], { location: 'vonyuchka' }), 'night'),
    onward('storm-fail', T('w6.herd.storm.fail'), T('w6.herd.obj.night'), 'night'),
    st('night', T('w6.herd.obj.night'), choice([
      opt('night', T('w6.herd.night.opt'), check(['biology', 'intimidation'], 14, 'night-fight'), 'choice', { effects: { flags: ['w6hd-ok-night'], text: T('w6.herd.night.ok') } }),
      opt('fight', FIGHT, battle('enc-w6-wolves', 'vonyuchka'), 'choice', { effects: { flags: ['w6hd-ok-night'] } }),
      flagOpt('herd', 'beast-talk', null, 'choice', { flags: ['w6hd-ok-night'] }),
    ], { location: 'vonyuchka' }), 'choice'),
    // волки пришли: бой; проигран — молодняк разбежался, ночь не засчитана
    st('night-fight', T('w6.herd.night.fail'), battle('enc-w6-wolves', 'vonyuchka', 'choice'), 'choice', { effects: { flags: ['w6hd-ok-night'] } }),
    st('choice', T('w6.herd.obj.choice'), choice([
      opt('led', T('w6.herd.led'), null, null, { requires: ctr('w6-herd-ok', R.herdNeed),
        effects: { flags: ['herd-led'], credits: R.herdCredits, text: T('w6.herd.res.led') } }),
      opt('culled', T('w6.herd.culled'), null, null, { effects: { flags: ['herd-culled'], credits: R.herdCredits, deeds: ['cold'], text: T('w6.herd.res.culled') } }),
      opt('sold', T('w6.herd.sold'), null, null, { effects: { flags: ['herd-sold'], credits: R.herdSale, deeds: ['greed'], text: T('w6.herd.res.sold') } }),
    ], { location: 'vonyuchka' }), 'done', { notes: [0, 1, 2, 3].map((n) => ({ requires: ctr('w6-herd-ok', n, n), text: `${T('w6.herd.led')}: ${n} / ${R.herdNeed}`, color: n >= R.herdNeed ? 'j' : 'c' })) }),
  ],
  { xp: 380, items: [{ item: 'herb-pack', n: 1 }] },
  { outcomeBy: [{ key: 'led', all: ['herd-led'] }, { key: 'culled', all: ['herd-culled'] }, { key: 'sold', all: ['herd-sold'] }] }),

  // ================= w6-honor «Суд чести» (суд, Славотеч, ур. 4) =================
  Q('w6-honor', 'honor', 'w6-kukush', 'tinBrotherhood', R.levels.honor, [
    st('ask', J('w6.honor.ask.1', 'w6.honor.ask.2'), talk('w6-kukush', 'slavotech'), 'role'),
    st('role', T('w6.honor.ask.3'), choice([
      opt('defend', T('w6.honor.role.defend'), null, 'evidence', { effects: { flags: ['w6h-defend'] } }),
      opt('accuse', T('w6.honor.role.accuse'), null, 'evidence', { effects: { flags: ['w6h-accuse'] } }),
    ], { location: 'slavotech' }), 'evidence'),
    st('evidence', T('w6.honor.obj.evidence'), choice([
      opt('evidence', T('w6.honor.evidence.opt'), check(['analysis', 'perception'], 12, 'evidence-fail'), 'speech', { effects: { flags: ['w6h-win-1'], text: T('w6.honor.evidence.ok') } }),
    ], { location: 'slavotech' }), 'speech'),
    onward('evidence-fail', T('w6.honor.evidence.fail'), T('w6.honor.obj.speech'), 'speech'),
    st('speech', T('w6.honor.obj.speech'), choice([
      opt('speech', T('w6.honor.speech.opt'), check(['persuasion', 'intimidation'], 13, 'speech-fail'), 'honor', { effects: { flags: ['w6h-win-2'], text: T('w6.honor.speech.ok') } }),
      flagOpt('honor', 'noble-gesture', null, 'honor', { flags: ['w6h-win-2'] }),
    ], { location: 'slavotech' }), 'honor'),
    // сорванная речь: зал вскакивает — stop-fight осаживает зал, иначе драка с мародёрами (проиграна — суд всё равно идёт)
    st('speech-fail', J('w6.honor.speech.fail', 'w6.honor.hall.fight'), choice([
      flagOpt('honor', 'stop-fight', null, 'honor'),
      opt('brawl', FIGHT, battle('enc-w6-hall', 'slavotech', 'honor'), 'honor'),
    ], { location: 'slavotech' }), 'honor'),
    st('honor', T('w6.honor.obj.honor'), choice([
      opt('honor', T('w6.honor.honor.opt'), check(['religion', 'military'], 12, 'honor-fail'), 'verdict', { effects: { flags: ['w6h-win-3'], text: T('w6.honor.honor.ok') } }),
      // испытание клинком (только защитник): победа = оправдан, поражение = изгнан; any-weapon — чем есть, без помехи (проверка вместо боя)
      opt('duel', `${T('w6.honor.duel.opt')} ⚔`, battle('enc-w6-duel', 'slavotech', 'duel-lost'), 'done',
        { requires: { flag: 'w6h-defend' }, effects: { flags: ['honor-duel', 'honor-acquit'], text: T('w6.honor.duel.win') } }),
      flagOpt('honor', 'any-weapon', check(['military', 'athletics'], 12, 'duel-lost'), 'done',
        { flags: ['honor-duel', 'honor-acquit'] }, { flag: 'w6h-defend' }),
    ], { location: 'slavotech' }), 'verdict'),
    onward('honor-fail', T('w6.honor.honor.fail'), T('w6.honor.obj.done'), 'verdict'),
    onward('duel-lost', T('w6.honor.duel.lose'), T('w6.honor.obj.done'), 'done', { flags: ['honor-duel', 'honor-exile'] }),
    // приговор: защитник с 2 раундами — оправдан; обвинитель с 2 — изгнан; проигравшая сторона — наоборот
    st('verdict', T('w6.honor.obj.done'), choice([
      opt('acquit', lead('w6.honor.res.acquit'), null, null, { requires: { any: [{ flag: 'w6h-defend', ...ctr('w6-honor-wins', R.honorNeed) }, { flag: 'w6h-accuse', ...ctr('w6-honor-wins', null, R.honorNeed - 1) }] },
        effects: { flags: ['honor-acquit'], text: T('w6.honor.res.acquit') } }),
      opt('exile', lead('w6.honor.res.exile'), null, null, { requires: { any: [{ flag: 'w6h-accuse', ...ctr('w6-honor-wins', R.honorNeed) }, { flag: 'w6h-defend', ...ctr('w6-honor-wins', null, R.honorNeed - 1) }] },
        effects: { flags: ['honor-exile'], text: T('w6.honor.res.exile') } }),
      // faction-legend: Братство слышало о герое — помилование по праву друга (защитник проиграл раунды)
      opt('f-faction-legend', `✦ ${T('w6.honor.pardon')}`, null, null, { requires: { worldFlag: 'faction-legend', flag: 'w6h-defend', ...ctr('w6-honor-wins', null, R.honorNeed - 1) },
        effects: { flags: ['honor-acquit', 'w6h-pardon'], rep: { tinBrotherhood: R.honorLegendRep }, text: T('w6.honor.flag.faction-legend.ok') } }),
    ], { location: 'slavotech' }), 'done'),
  ],
  { xp: 280, credits: 60, items: [{ item: 'tin-oath-cord', n: 1 }] },
  { outcomeBy: [{ key: 'duel-won', all: ['honor-duel', 'honor-acquit'] }, { key: 'duel-lost', all: ['honor-duel', 'honor-exile'] },
    { key: 'acquit', all: ['honor-acquit'] }, { key: 'exile', all: ['honor-exile'] }] }),

  // ================= w6-harvest «Зерно на вынос» (ограбление, Гидропоника, ур. 6) =================
  Q('w6-harvest', 'harvest', 'w6-obukh', 'agrozone', R.levels.harvest, [
    st('ask', J('w6.harvest.ask.1', 'w6.harvest.ask.2', 'w6.harvest.ask.3'), talk('w6-obukh', 'gidroponika'), 'watch',
      { notes: [{ requires: { flag: 'bread-burned' }, text: T('w6.harvest.bread.link'), color: 'a' }] }),
    st('watch', T('w6.harvest.obj.watch'), choice([
      opt('watch', T('w6.harvest.watch.opt'), check(['stealth', 'acrobatics'], 13, 'watch-fail'), 'lock', { effects: { text: T('w6.harvest.watch.ok') } }),
      flagOpt('harvest', 'booze-immune', null, 'lock'),
    ], { location: 'gidroponika' }), 'lock'),
    onward('watch-fail', T('w6.harvest.watch.fail'), T('w6.harvest.obj.lock'), 'lock'),
    st('lock', T('w6.harvest.obj.lock'), choice([
      opt('lock', T('w6.harvest.lock.opt'), check(['lockpicking', 'tech'], 14, 'alarm'), 'haul', { effects: { text: T('w6.harvest.lock.ok') } }),
      flagOpt('harvest', 'camera-off', null, 'haul'),
      flagOpt('harvest', 'telekinesis', null, 'haul', { flags: ['w6v-tk'] }),
    ], { location: 'gidroponika' }), 'haul'),
    st('haul', T('w6.harvest.obj.haul'), choice([
      opt('haul', T('w6.harvest.haul.opt'), check(['athletics', 'stealth'], 13, 'haul-fail'), 'search', { effects: { text: T('w6.harvest.haul.ok') } }),
      // telekinesis: мешки левитируют — вывоз без шума
      opt('float', `✦ ${T('w6.harvest.haul.float')}`, null, 'search', { requires: { flag: 'w6v-tk' }, effects: { text: T('w6.harvest.haul.float.ok') } }),
      flagOpt('harvest', 'hidden-quests', null, 'haul', { flags: ['w6v-cellar'], credits: R.harvestCellar }, { notFlag: 'w6v-cellar' }),
    ], { location: 'gidroponika' }), 'search'),
    onward('haul-fail', T('w6.harvest.haul.fail'), T('w6.harvest.obj.done'), 'search'),
    st('search', T('w6.harvest.obj.done'), choice([
      opt('bluff', lead('w6.harvest.search.fail'), check(['deception', 'persuasion'], 13, 'caught'), 'deal', { effects: { text: T('w6.harvest.search.ok') } }),
      flagOpt('harvest', 'hide-item', null, 'deal'),
    ], { location: 'gidroponika' }), 'deal'),
    // тревога (замок или досмотр): андроиды-охрана; бой проигран — ушли с тем, что успели
    st('alarm', T('w6.harvest.lock.fail'), battle('enc-w6-guard', 'gidroponika', 'fled'), 'done', { effects: { flags: ['harvest-loud'], text: T('w6.harvest.res.loud') } }),
    st('caught', T('w6.harvest.search.fail'), battle('enc-w6-guard', 'gidroponika', 'fled'), 'done', { effects: { flags: ['harvest-loud'], text: T('w6.harvest.res.loud') } }),
    onward('fled', T('w6.harvest.res.loud'), T('w6.harvest.obj.done'), 'done', { flags: ['harvest-loud'] }),
    st('deal', T('w6.harvest.obj.done'), choice([
      opt('clean', T('w6.harvest.clean'), null, null, { effects: { flags: ['harvest-clean'], text: T('w6.harvest.res.clean') } }),
      opt('sold', T('w6.harvest.sold'), null, null, { requires: { notFlag: 'bread-burned' },
        effects: { flags: ['harvest-sold'], credits: R.harvestSale, deeds: ['greed'], text: T('w6.harvest.res.sold') } }),
      opt('sold-dear', T('w6.harvest.sold'), null, null, { requires: { flag: 'bread-burned' },
        effects: { flags: ['harvest-sold'], credits: R.harvestSale + R.harvestSaleBread, deeds: ['greed'], text: T('w6.harvest.res.sold') } }),
    ], { location: 'gidroponika' }), 'done'),
  ],
  { xp: 450, credits: 80 },
  { rewardCut: [{ flag: 'harvest-loud', mul: R.harvestLoudMul }],
    outcomeBy: [{ key: 'clean', all: ['harvest-clean'] }, { key: 'loud', all: ['harvest-loud'] }, { key: 'sold', all: ['harvest-sold'] }] }),

  // ================= w6-ledger «Книга выплат» (двойная игра, Путинляндия, ур. 8) =================
  Q('w6-ledger', 'ledger', 'w6-motyga', 'aiParty', R.levels.ledger, [
    st('ask', J('w6.ledger.ask.1', 'w6.ledger.ask.2', 'w6.ledger.ask.3'), talk('w6-motyga', 'putinlyandiya'), 'take'),
    st('take', T('w6.ledger.obj.take'), choice([
      opt('take', T('w6.ledger.take.opt'), check(['hacking', 'lockpicking'], 14, 'take-fail'), 'read', { effects: { text: T('w6.ledger.take.ok') } }),
      flagOpt('ledger', 'officialese', check(['persuasion'], 10), 'read'),
      // досье терминала: двойной интерес Мотыги виден сразу — книгу читать не надо
      flagOpt('ledger', 'archives', null, 'take', { flags: ['w6l-dossier'] }, { notFlag: 'w6l-dossier' }),
    ], { location: 'putinlyandiya' }), 'read'),
    onward('take-fail', T('w6.ledger.take.fail'), T('w6.ledger.obj.read'), 'read'),
    st('read', T('w6.ledger.obj.read'), choice([
      opt('read', T('w6.ledger.read.opt'), check(['analysis'], 13, 'read-fail'), 'choice', { effects: { flags: ['w6l-read'], text: T('w6.ledger.read.ok') } }),
      opt('known', `✦ ${T('w6.ledger.read.opt')}`, null, 'choice', { requires: { flag: 'w6l-dossier' }, effects: { flags: ['w6l-read'], text: T('w6.ledger.read.ok') } }),
    ], { location: 'putinlyandiya' }), 'choice'),
    onward('read-fail', T('w6.ledger.read.fail'), T('w6.ledger.obj.choice'), 'choice'),
    st('choice', T('w6.ledger.obj.choice'), choice([
      opt('delivered', T('w6.ledger.delivered'), null, null, { effects: { flags: ['ledger-delivered'], text: T('w6.ledger.res.delivered') } }),
      opt('burned', T('w6.ledger.burned'), null, null, { effects: { flags: ['ledger-burned'], text: T('w6.ledger.res.burned') } }),
      // в эфир — только прочитанную: без расшифровки Шумку нечего зачитать
      opt('leaked', T('w6.ledger.leaked'), null, null, { requires: { flag: 'w6l-read' }, effects: { flags: ['ledger-leaked'], text: T('w6.ledger.res.leaked') } }),
      opt('copy', T('w6.ledger.copy'), null, null, { requires: { any: [{ flag: 'w6l-copy' }, { flag: 'w6l-mimic' }] },
        effects: { flags: ['ledger-copy'], credits: R.ledgerCopy, text: T('w6.ledger.res.copy') } }),
      flagOpt('ledger', 'voice-mimic', null, 'choice', { flags: ['w6l-mimic'], credits: R.ledgerMimic }, { notFlag: 'w6l-mimic' }),
      flagOpt('ledger', 'blackmail', null, 'choice', { flags: ['w6l-copy'] }, { notFlag: 'w6l-copy' }),
    ], { location: 'putinlyandiya' }), 'done'),
  ],
  { xp: 550, credits: 120 },
  // public: обиженному ревизору всё равно, кто понесёт книгу (мутант-зверь у Партии во вражде — квест открыт и ему; quest-access questOpen)
  { public: true, outcomeBy: [{ key: 'delivered', all: ['ledger-delivered'] }, { key: 'burned', all: ['ledger-burned'] }, { key: 'leaked', all: ['ledger-leaked'] }, { key: 'copy', all: ['ledger-copy'] }] }),

  // ================= w6-spam «Рассылка» (комедия, База Предложки, ур. 9) =================
  Q('w6-spam', 'spam', 'w6-slog', 'predlozhka', R.levels.spam, [
    st('ask', J('w6.spam.ask.1', 'w6.spam.ask.2', 'w6.spam.ask.3'), talk('w6-slog', 'baza-predlozhki'), 'search',
      { notes: [1, 2, 3, 4].map((n) => ({ text: T(`w6.spam.${n}`), color: 'a' })) }),
    ...nodeLoop('spam', 'w6s', R.spamNodes, ['analysis', 'hacking'], 13, [
      flagOpt('spam', 'hidden-quests', null, 'source'),
      flagOpt('spam', 'rumors', null, 'search', { flags: ['w6s-node-rumor'] }, { notFlag: 'w6s-node-rumor' }),
    ], [opt('go', T('w6.spam.obj.source'), null, 'source', { requires: ctr('w6-spam-tried', R.spamNodes) })], 'w6.spam.obj.search', 'w6-spam-found', 'baza-predlozhki'),
    st('source', J('w6.spam.source.1', 'w6.spam.source.2', 'w6.spam.source.3'), choice([
      // каждый найденный узел — СЛ починки −1
      opt('fixed', T('w6.spam.fixed'), check(['tech', 'analysis'], 14, 'fix-fail', { easeBy: [...nodes('w6s-node', R.spamNodes), 'w6s-node-rumor'] }), null,
        { effects: { flags: ['spam-fixed'], text: T('w6.spam.fixed.ok') } }),
      flagOpt('spam', 'officialese', check(['persuasion', 'analysis'], 11, 'fix-fail'), null, { flags: ['spam-fixed'] }),
      flagOpt('spam', 'craft-grenade', null, null, { flags: ['spam-smashed'] }),
      opt('smashed', T('w6.spam.smashed'), null, null, { effects: { flags: ['spam-smashed'], text: T('w6.spam.res.smashed') } }),
      opt('kept', T('w6.spam.kept'), null, null, { effects: { flags: ['spam-kept'], items: [{ item: 'kringe-rhyme', n: 1 }], text: T('w6.spam.res.kept') } }),
    ], { location: 'baza-predlozhki' }), 'done'),
    st('fix-fail', T('w6.spam.fixed.fail'), choice([
      opt('smashed', T('w6.spam.smashed'), null, null, { effects: { flags: ['spam-smashed'], text: T('w6.spam.res.smashed') } }),
      opt('kept', T('w6.spam.kept'), null, null, { effects: { flags: ['spam-kept'], items: [{ item: 'kringe-rhyme', n: 1 }], text: T('w6.spam.res.kept') } }),
    ], { location: 'baza-predlozhki' }), 'done'),
  ],
  { xp: 480, credits: 70 },
  // public (QA v58 #5): спам приходит всем — Слогу всё равно, кто найдёт источник (quest-access questOpen)
  { public: true, outcomeBy: [{ key: 'fixed', all: ['spam-fixed'] }, { key: 'smashed', all: ['spam-smashed'] }, { key: 'kept', all: ['spam-kept'] }] }),

  // ================= w6-echo «Эхо без тела» (хоррор, Вход в Киберспейс, ур. 13; c14 на exit) =================
  Q('w6-echo', 'echo', 'w6-fyokla', 'cult', R.levels.echo, [
    ...nodeLoop('echo', 'w6e', R.echoNodes, ['analysis', 'hacking'], 16, [
      // judge-eye: счётчики скрилетов видны — след пройден без боя
      flagOpt('echo', 'judge-eye', null, 'echo'),
      flagOpt('echo', 'lore-hint', null, 'search', { flags: ['w6e-node-key'] }, { notFlag: 'w6e-node-key' }),
    ], [
      opt('go', T('w6.echo.obj.echo'), null, 'echo', { requires: { ...ctr('w6-echo-tried', R.echoNodes), any: [ctr('w6-echo-found', R.echoQuietAt)] } }),
      opt('go-guard', `${T('w6.echo.obj.echo')} ⚔`, null, 'guard', { requires: { ...ctr('w6-echo-tried', R.echoNodes), any: [ctr('w6-echo-found', null, R.echoQuietAt - 1)] } }),
    ], 'w6.echo.obj.trace', 'w6-echo-found', 'kiberspeys'),
    // мало узлов — охрана Судьи у терминала; prophetic-dream — состав виден заранее; проиграно — Фёклу не успели
    st('guard', T('w6.echo.node.3'), battle('enc-w6-echo', 'kiberspeys', 'late'), 'echo',
      { notes: [{ requires: { worldFlag: 'prophetic-dream' }, text: `✦ ${T('w6.echo.flag.prophetic-dream.ok')}`, color: 'j' }] }),
    st('echo', J('w6.echo.echo.1', 'w6.echo.echo.2', 'w6.echo.echo.3', 'w6.echo.echo.4'), choice([
      opt('on', T('w6.echo.obj.sever'), null, 'sever'),
    ], { location: 'kiberspeys' }), 'sever'),
    // QA v58 #1: провал разрыва не отменяет c14 — к терминалу в худшей позиции (echo-weak: без «Остаться рядом», QTE длиннее)
    st('sever', T('w6.echo.obj.sever'), choice([
      opt('sever', T('w6.echo.sever.opt'), check(['judge', 'meditation'], R.echoSeverDc, 'weak'), 'exit', { effects: { text: T('w6.echo.sever.ok') } }),
      // второй подход: нить — тоже код терминала (взлом / техника)
      opt('code', T('w6.echo.sever.code'), check(['hacking', 'tech'], R.echoCodeDc, 'weak'), 'exit', { effects: { text: T('w6.echo.sever.code.ok') } }),
      // spirit-talk: она сама говорит, где точка разрыва (СЛ −3)
      flagOpt('echo', 'spirit-talk', check(['judge', 'meditation'], R.echoSeverDc - 3, 'weak'), 'exit'),
    ], { location: 'kiberspeys' }), 'exit'),
    onward('weak', T('w6.echo.sever.fail'), T('w6.echo.obj.exit'), 'exit', { flags: ['echo-weak'] }),
    // проигран бой с охраной — не успели (без c14)
    onward('late', T('w6.echo.sever.late'), T('w6.echo.obj.exit'), 'done', { flags: ['echo-lost'] }),
    // c14 «Последнее слово» играет на входе (cine-hooks: kiberspeys -> stage:w6-echo/exit) и ставит echo-* сам; без сцены — кнопки
    st('exit', T('w6.echo.obj.exit'), choice([
      opt('freed', C14_OPT('pull'), null, null, { effects: { flags: ['echo-freed'], text: T('w6.echo.res.freed') } }),
      opt('ended', C14_OPT('cut'), null, null, { effects: { flags: ['echo-ended'], text: T('w6.echo.res.ended') } }),
      opt('stay', C14_OPT('stay'), null, null, { requires: { notFlag: 'echo-weak' }, effects: { flags: ['echo-freed', 'echo-stay-cost'], text: T('w6.echo.res.freed') } }),
    ], { location: 'kiberspeys' }), 'done'),
  ],
  { xp: 1100, items: [{ item: 'rare-parts', n: 2 }] },
  { outcomeBy: [{ key: 'freed-stay', all: ['echo-freed', 'echo-stay-cost'] }, { key: 'freed', all: ['echo-freed'] }, { key: 'ended', all: ['echo-ended'] }, { key: 'lost', all: ['echo-lost'] }] }),

  // ================= w6-trial «Процесс» (дебаты, Вход в Киберспейс, ур. 14) =================
  Q('w6-trial', 'trial', 'w6-grozd', 'cult', R.levels.trial, [
    st('ask', J('w6.trial.ask.1', 'w6.trial.ask.2', 'w6.trial.ask.3'), talk('w6-grozd', 'kiberspeys'), 'law'),
    ...[['law', ['analysis', 'judge'], 15], ['soul', ['meditation', 'persuasion'], 16], ['proof', ['analysis', 'perception'], 15], ['closing', ['persuasion'], 17]].flatMap(([id, skills, dc], i) => {
      const n = i + 1, next = ['soul', 'proof', 'closing', 'verdict'][i];
      const win = (extra = {}) => ({ flags: [`w6t-win-${n}`], ...extra });
      const extra = {
        soul: [flagOpt('trial', 'spirit-talk', null, next, win())],
        proof: [flagOpt('trial', 'judge-eye', check(skills, dc - 2, `${id}-fail`), next, win())],
        closing: [flagOpt('trial', 'noble-gesture', null, next, win())],
      }[id] || [];
      return [
        st(id, T(`w6.trial.obj.${id}`), choice([
          opt(id, T(`w6.trial.${id}.opt`), check(skills, dc, `${id}-fail`), next, { effects: win({ text: T(`w6.trial.${id}.ok`) }) }),
          ...extra,
          // одна душа присяжных шантажируется: один довод за процесс
          flagOpt('trial', 'blackmail', null, next, win({ flags: [`w6t-win-${n}`, 'w6t-bm'] }), { notFlag: 'w6t-bm' }),
        ], { location: 'kiberspeys' }), next, id === 'proof' ? { notes: [
          { requires: { flag: 'echo-freed' }, text: T('w6.trial.evidence.echo'), color: 'j' },
          { requires: { flag: 'ledger-leaked' }, text: T('w6.trial.evidence.ledger'), color: 'j' }] } : {}),
        onward(`${id}-fail`, T(`w6.trial.${id}.fail`), T(`w6.trial.obj.${next === 'verdict' ? 'done' : next}`), next),
      ];
    }),
    st('verdict', T('w6.trial.obj.done'), choice([
      opt('won', lead('w6.trial.res.won'), null, null, { requires: ctr('w6-trial-wins', R.trialNeed), effects: { flags: ['trial-won'], text: T('w6.trial.res.won') } }),
      opt('bargain', T('w6.trial.bargain.opt'), check(['persuasion', 'deception'], 18, 'bargain-fail'), null,
        { requires: ctr('w6-trial-wins', null, R.trialNeed - 1), effects: { flags: ['trial-bargain'], text: T('w6.trial.bargain.ok') } }),
      opt('lost', FIGHT, battle('enc-w6-trial', 'kiberspeys', 'fight-lost'), null,
        { requires: ctr('w6-trial-wins', null, R.trialNeed - 1), effects: { flags: ['trial-lost'], text: T('w6.trial.res.lost') } }),
    ], { location: 'kiberspeys' }), 'done', { notes: [0, 1, 2, 3, 4].map((n) => ({ requires: ctr('w6-trial-wins', n, n), text: `${T('w6.trial.obj.done')}: ${n} / ${R.trialNeed}`, color: n >= R.trialNeed ? 'j' : 'c' })) }),
    st('bargain-fail', T('w6.trial.bargain.fail'), battle('enc-w6-trial', 'kiberspeys', 'fight-lost'), 'done', { effects: { flags: ['trial-lost'], text: T('w6.trial.res.lost') } }),
    onward('fight-lost', T('w6.trial.res.lost'), T('w6.trial.obj.done'), 'done', { flags: ['trial-lost'] }),
  ],
  { xp: 1300 },
  { outcomeBy: [{ key: 'won', all: ['trial-won'] }, { key: 'bargain', all: ['trial-bargain'] }, { key: 'lost', all: ['trial-lost'] }] }),

  // ================= w6-ice «Лёд на карте» (экспедиция, Экспедиция исцеления, ур. 15) =================
  Q('w6-ice', 'ice', 'w6-okolot', 'none', R.levels.ice, [
    st('plan', J('w6.ice.ask.1', 'w6.ice.ask.2', 'w6.ice.ask.3'), choice([
      opt('buy', `${T('w6.ice.plan')} (${R.icePlan} кр.)`, pay(R.icePlan), 'cross-1', { requires: { credits: R.icePlan } }),
      opt('forage', T('w6.ice.plan'), check(['survival', 'medicine'], 15, 'plan-short'), 'cross-1'),
    ], { location: 'ekspeditsiya-istseleniya' }), 'cross-1'),
    onward('plan-short', T('w6.ice.cross.storm.fail'), head('w6.ice.obj.cross'), 'cross-1', { flags: ['w6i-short'] }),
    ...[1, 2, 3].flatMap(iceCross),
    // четвёртый переход: купол бури; два провала — Околот остаётся на льду
    st('cross-4', T('w6.ice.cross.4'), choice([
      opt('on', T('w6.ice.obj.bunker'), null, 'bunker', { requires: ctr('w6-ice-hurt', null, R.iceLostAt - 1) }),
      opt('lost', lead('w6.ice.res.lost'), null, 'done', { requires: ctr('w6-ice-hurt', R.iceLostAt), effects: { flags: ['ice-lost'], mrl: -R.echoMrl, text: T('w6.ice.res.lost') } }),
    ], { location: 'ekspeditsiya-istseleniya' }), 'bunker', { notes: [{ text: T('w6.ice.obj.cross').replace('{n}', 3), color: 'f' }] }),
    st('bunker', T('w6.ice.obj.bunker'), choice([
      opt('open', T('w6.ice.obj.bunker'), check(['tech', 'hacking'], 16), 'loot'),
      flagOpt('ice', 'ancient-tech', null, 'loot'),
      // дверь не поддалась: ломать до утра — без проверки, но рассудок устал
      opt('force', `${T('w6.ice.obj.bunker')} (МРЛ −2)`, null, 'loot', { effects: { mrl: -2 } }),
    ], { location: 'ekspeditsiya-istseleniya' }), 'loot'),
    st('loot', J('w6.ice.bunker.1', 'w6.ice.bunker.2'), choice([
      opt('done', T('w6.ice.obj.done'), null, null, { requires: { not: { item: 'proxy-capacitor' } },
        effects: { flags: ['ice-done'], items: [{ item: 'proxy-capacitor', n: 1 }], text: T('w6.ice.res.done') } }),
      opt('done-have', T('w6.ice.obj.done'), null, null, { requires: { item: 'proxy-capacitor' },
        effects: { flags: ['ice-done'], credits: R.iceHaveCapacitor, text: T('w6.ice.res.done') } }),
      flagOpt('ice', 'any-weapon', null, 'loot', { flags: ['w6i-rifle'], items: [{ item: 'bunker-rifle', n: 1 }] }, { notFlag: 'w6i-rifle' }),
    ], { location: 'ekspeditsiya-istseleniya' }), 'done'),
  ],
  { xp: 1000, credits: 150 },
  { rewardCut: [{ flag: 'ice-camp', mul: R.iceCampMul }],
    outcomeBy: [{ key: 'done', all: ['ice-done'] }, { key: 'lost', all: ['ice-lost'] }, { key: 'camp', all: ['ice-camp'] }] }),
];
function C14_OPT(id) { return C14_LAST_WORD.beats.choice.choice.opts.find((o) => o.id === id)?.l || id; }

export const QUESTS_WAVE6_MAP = Object.fromEntries(QUESTS_WAVE6.map((q) => [q.id, q]));

// Реплики-темы по флагам (world/wave6.js w6Topics -> world/npc-actions.js «расспросить»): R1 Лишай, R2 Марта.
const topic = (quest, flag, key) => ({ id: `w6-${flag}`, flag, q: `«${T(`w6.${quest}.title`)}»`, a: T(key) });
export const W6_TOPICS = {
  'w5-khrip': [topic('herd', 'herd-led', 'w6.herd.lichai.after'), topic('herd', 'herd-culled', 'w6.herd.lichai.after.culled'), topic('herd', 'herd-sold', 'w6.herd.lichai.after.sold')],
  marta: [topic('ledger', 'ledger-leaked', 'w6.ledger.marta.after'), topic('ledger', 'ledger-burned', 'w6.ledger.marta.after.burned')],
};
// R1, R3: оборона Райцентра в mq4-eve (world/wave4.js eveMods / eveSetup; строки стоят выше строк волн 5 и 4).
// «Судья» последней ночи — культ Судьи третьей волны (w-eve-3).
export const W6_EVE_MODS = [
  { flag: 'herd-led', waves: ['w-eve-1'], allies: ['wolf-1-grey-l16'], text: 'Стая Лайки: волк на валу' },
  { flag: 'herd-sold', waves: ['w-eve-1'], addEnemies: ['scv-vet-l16'], text: 'Мусорщик со свалки: помнит молодняк' },
  { flag: 'echo-freed', waves: ['w-eve-3'], hpPct: R.eveHpPct, hpOnly: R.eveJudge, text: 'Фёкла слышит дождь: Судья слабее' },
  { flag: 'trial-won', waves: ['w-eve-3'], hpPct: R.eveHpPct, hpOnly: R.eveJudge, text: 'Процесс закрыт: Судья слабее' },
  { flag: 'echo-lost', waves: ['w-eve-3'], hpPct: R.eveLostHpPct, hpOnly: R.eveJudge, addEnemies: ['cs-null-walker-l18'], text: 'Скрилет Копейка у Судьи по правую руку' },
];
// R3: реплики в затишьях mq4-eve (rest-N): Фёкла (rest-2), Гроздь (rest-3)
export const W6_EVE_LINES = [
  { n: 2, flag: 'echo-freed', text: T('w6.echo.bark'), color: 'j' },
  { n: 2, flag: 'echo-lost', text: T('w6.echo.bark.lost'), color: 'c' },
  { n: 3, flag: 'trial-won', text: T('w6.trial.bark'), color: 'j' },
];

// Сдача: реплики исходов (res.*); Фёкла / Гроздь — духи, Околот может не вернуться: сдача по рации.
const TI = (npc, lines, mode = 'return', extra = {}) => ({ npc, mode, lines, ...extra });
const res = (q, ...ks) => Object.fromEntries(ks.map(([o, ...k]) => [o, k.map((x) => T(`w6.${q}.${x}`))]));
export const QUEST_TURNIN_WAVE6 = {
  'w6-herd': TI('w6-laika', { default: [T('w6.toast.done')], ...res('herd', ['led', 'res.led'], ['culled', 'res.culled'], ['sold', 'res.sold']) }),
  'w6-honor': TI('w6-kukush', { default: [T('w6.toast.done')], ...res('honor', ['acquit', 'res.acquit'], ['exile', 'res.exile'], ['duel-won', 'res.duel', 'res.acquit'], ['duel-lost', 'res.duel', 'res.exile']), pardon: [T('w6.honor.pardon'), T('w6.honor.res.acquit')] },
    'return', { variants: [{ outcome: 'acquit', all: ['w6h-pardon'], key: 'pardon' }] }),
  'w6-harvest': TI('w6-obukh', { default: [T('w6.toast.done')], ...res('harvest', ['clean', 'res.clean'], ['loud', 'res.loud'], ['sold', 'res.sold']) }),
  'w6-ledger': TI('w6-motyga', { default: [T('w6.toast.done')], ...res('ledger', ['delivered', 'res.delivered'], ['burned', 'res.burned'], ['leaked', 'res.leaked'], ['copy', 'res.copy']) },
    'radio', { radioCall: T('w6.ledger.title') }),
  'w6-spam': TI('w6-slog', { default: [T('w6.toast.done')], ...res('spam', ['fixed', 'res.fixed'], ['smashed', 'res.smashed'], ['kept', 'res.kept']) }),
  'w6-echo': TI('w6-fyokla', { default: [T('w6.toast.done')], ...res('echo', ['freed', 'res.freed'], ['freed-stay', 'res.freed'], ['ended', 'res.ended'], ['lost', 'res.lost']) },
    'radio', { radioCall: T('w6.echo.title') }),
  'w6-trial': TI('w6-grozd', { default: [T('w6.toast.done')], ...res('trial', ['won', 'res.won'], ['bargain', 'res.bargain'], ['lost', 'res.lost']) },
    'radio', { radioCall: T('w6.trial.title') }),
  'w6-ice': TI('w6-okolot', { default: [T('w6.toast.done')], ...res('ice', ['done', 'res.done'], ['lost', 'res.lost'], ['camp', 'res.camp']) },
    'radio', { radioCall: T('w6.ice.title') }),
};
