// Последствия квестов контент-волны 6 (docs/specs/content-wave6.md §1, §4). Формат — как consequences-wave5.js.
// Тексты — data/text/wave6.js (ключи сценариста). Реактивные флаги R1–R3 читают: world/wave4.js (mq4-eve: W6_EVE_MODS),
// world/wave6.js (темы Лишая / Марты, реплики «Последней ночи»), data/world/dossier.js (книга выплат), слайды EPILOGUE_WAVE6.
import { WAVE6_TEXT } from '../text/wave6.js';
import { WAVE6_RULES as R } from './quests-wave6.js';

export const W6_CQ_KEYS = new Set();
const T = (k) => { W6_CQ_KEYS.add(k); return WAVE6_TEXT[k] ?? k; };
const E = (o) => ({
  rep: {}, vendors: [], nodes: [], rumors: [], slides: [], delayed: [], ...o,
  npcs: { appear: [], vanish: [], move: [], ...o.npcs },
  access: { open: [], close: [], ...o.access },
});
const D = (id, days, say, fx = {}, extra = {}) => ({ id, days, say, fx, ...extra });

export const CONSEQUENCES_WAVE6 = {
  // ---------------------------------------------------------------- §1.1 w6-herd (R1)
  'w6-herd': {
    default: E({}),
    led: E({ rep: { mutantsBeast: 10 }, rumors: [T('w6.herd.rumor')],
      nodes: [{ loc: 'vonyuchka', desc: T('w6.herd.epi.led'), glyph: '🐾', tone: 'good' }],
      // через 5 дней молодняк приходит с подарком
      delayed: [D('gift', 5, T('w6.herd.gift'), {}, { radio: 'rd-w6-herd' })] }),
    culled: E({ rep: { mutantsBeast: -5, tinBrotherhood: 5 }, rumors: [T('w6.herd.res.culled')] }),
    sold: E({ rep: { scavengers: 5, mutantsBeast: -20 }, rumors: [T('w6.herd.res.sold')] }),
  },
  // ---------------------------------------------------------------- §1.2 w6-honor
  'w6-honor': {
    default: E({}),
    acquit: E({ rep: { tinBrotherhood: 12 }, rumors: [T('w6.honor.rumor')], delayed: [D('radio', 3, T('w6.honor.radio'), {}, { radio: 'rd-w6-honor' })] }),
    exile: E({ rep: { tinBrotherhood: 4 }, rumors: [T('w6.honor.res.exile')], delayed: [D('radio', 3, T('w6.honor.radio'), {}, { radio: 'rd-w6-honor' })] }),
    'duel-won': E({ rep: { tinBrotherhood: 12 }, rumors: [T('w6.honor.rumor')], delayed: [D('radio', 3, T('w6.honor.radio'), {}, { radio: 'rd-w6-honor' })] }),
    'duel-lost': E({ rep: { tinBrotherhood: 4 }, rumors: [T('w6.honor.res.duel')] }),
  },
  // ---------------------------------------------------------------- §1.3 w6-harvest
  'w6-harvest': {
    default: E({}),
    clean: E({ rep: { agrozone: 12, aiParty: -4 }, repNet: true, // QA v58: без repNet союз Агрозоны давал АИ +2 rumors: [T('w6.harvest.rumor')],
      delayed: [D('radio', 3, T('w6.harvest.radio'), {}, { radio: 'rd-w6-harvest' })] }),
    loud: E({ rep: { aiParty: -10 }, rumors: [T('w6.harvest.res.loud')],
      delayed: [D('radio', 3, T('w6.harvest.radio'), {}, { radio: 'rd-w6-harvest' })] }),
    sold: E({ rep: { agrozone: -15, pirates: 8 }, rumors: [T('w6.harvest.res.sold')] }),
  },
  // ---------------------------------------------------------------- §1.4 w6-ledger (R2)
  'w6-ledger': {
    default: E({}),
    delivered: E({ rep: { aiParty: -6, renegades: -10 }, rumors: [T('w6.ledger.rumor')] }),
    burned: E({ rep: { renegades: 12, aiParty: -8 }, rumors: [T('w6.ledger.res.burned')] }),
    leaked: E({ rep: { aiParty: -15, agrozone: 8, renegades: 5 },
      nodes: [{ loc: 'putinlyandiya', desc: T('w6.ledger.res.leaked'), glyph: '📻', tone: 'warn' }],
      rumors: [T('w6.ledger.rumor')], delayed: [D('radio', 1, T('w6.ledger.radio'), {}, { radio: 'rd-w6-ledger' })] }),
    // копия обеим: через 8 дней узнают обе стороны
    copy: E({ delayed: [D('exposed', 8, T('w6.ledger.copy.exposed'), { rep: { aiParty: -12, renegades: -12 } }, { tone: 'bad' })] }),
  },
  // ---------------------------------------------------------------- §1.5 w6-spam
  'w6-spam': {
    default: E({}),
    fixed: E({ rep: { predlozhka: 10 }, rumors: [T('w6.spam.rumor')], delayed: [D('radio', 2, T('w6.spam.radio'), {}, { radio: 'rd-w6-spam' })] }),
    smashed: E({ rep: { predlozhka: 2 }, rumors: [T('w6.spam.res.smashed')] }),
    kept: E({ rep: { predlozhka: -6 }, rumors: [T('w6.spam.rumor')] }),
  },
  // ---------------------------------------------------------------- §1.6 w6-echo (R3; c14 ставит echo-* сам)
  'w6-echo': {
    default: E({}),
    // душа вытащена: честь, МРЛ −1d4 (на следующий день — «эхо боли»)
    freed: E({ deeds: ['honor'], rumors: [T('w6.echo.rumor')],
      delayed: [D('rain', 1, T('w6.echo.radio'), { mrl: -R.echoMrl }, { radio: 'rd-w6-echo' })] }),
    // c14 «остаться рядом»: то же + нить задела героя (ЗДР)
    'freed-stay': E({ deeds: ['honor'], rumors: [T('w6.echo.rumor')],
      delayed: [D('rain', 1, T('w6.echo.radio'), { mrl: -R.echoMrl, hp: -R.echoStayHp }, { radio: 'rd-w6-echo' })] }),
    ended: E({ deeds: ['mercy'], npcs: { vanish: ['w6-fyokla'] }, delayed: [D('mercy', 1, T('w6.echo.res.ended'), { xp: R.echoEndedXp })] }),
    lost: E({ npcs: { vanish: ['w6-fyokla'] }, rumors: [T('w6.echo.res.lost')] }),
  },
  // ---------------------------------------------------------------- §1.7 w6-trial (R3)
  'w6-trial': {
    default: E({}),
    won: E({ rumors: [T('w6.trial.rumor')], delayed: [D('radio', 2, T('w6.trial.radio'), {}, { radio: 'rd-w6-trial' })] }),
    bargain: E({ rumors: [T('w6.trial.res.bargain')] }),
    lost: E({ rep: { cult: 5 }, npcs: { vanish: ['w6-grozd'] }, rumors: [T('w6.trial.res.lost')] }),
  },
  // ---------------------------------------------------------------- §1.8 w6-ice
  'w6-ice': {
    default: E({}),
    done: E({ deeds: ['explorer'], rumors: [T('w6.ice.rumor')], delayed: [D('radio', 3, T('w6.ice.radio'), {}, { radio: 'rd-w6-ice' })] }),
    lost: E({ npcs: { vanish: ['w6-okolot'] }, rumors: [T('w6.ice.res.lost')] }),
    camp: E({ rumors: [T('w6.ice.res.camp')] }),
  },
};

// Радио «Голос Пустошей» (data/world/radio.js добавляет в RADIO.news): по строке на квест.
const N = (id, when, key, extra = {}) => ({ id, when, text: [T(key)], tone: 'news', prio: 52, once: true, ...extra });
export const RADIO_WAVE6 = [
  N('rd-w6-herd', { cq: 'w6-herd:led' }, 'w6.herd.radio', { tone: 'gossip' }),
  N('rd-w6-honor', { questDone: 'w6-honor' }, 'w6.honor.radio', { tone: 'gossip' }),
  N('rd-w6-harvest', { any: [{ cq: 'w6-harvest:clean' }, { cq: 'w6-harvest:loud' }] }, 'w6.harvest.radio'),
  N('rd-w6-ledger', { flag: 'ledger-leaked' }, 'w6.ledger.radio', { tone: 'warn', prio: 60 }),
  N('rd-w6-spam', { cq: 'w6-spam:fixed' }, 'w6.spam.radio', { tone: 'gossip' }),
  N('rd-w6-echo', { flag: 'echo-freed' }, 'w6.echo.radio', { tone: 'warn' }),
  N('rd-w6-trial', { flag: 'trial-won' }, 'w6.trial.radio'),
  N('rd-w6-ice', { cq: 'w6-ice:done' }, 'w6.ice.radio'),
];

// Слайды эпилога (§4). order — после слайдов волны 5, prio — отбор.
const S = (id, order, prio, title, text, when) => ({ id, order, prio, title, text, when });
export const EPILOGUE_WAVE6 = [
  S('epi-herd', 170, 40, T('w6.herd.title'), T('w6.herd.epi.led'), { all: ['herd-led'] }),
  S('epi-ledger', 171, 45, T('w6.ledger.title'), T('w6.ledger.epi'), { any: ['ledger-leaked', 'ledger-delivered'] }),
  S('epi-echo', 172, 45, T('w6.echo.title'), T('w6.echo.epi'), { all: ['echo-freed'] }),
  S('epi-trial', 173, 45, T('w6.trial.title'), T('w6.trial.epi'), { all: ['trial-won'] }),
];
