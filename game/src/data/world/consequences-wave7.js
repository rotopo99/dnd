// Последствия квестов контент-волны 7 (docs/specs/content-wave7.md §2.6, §4, §8). Формат — как consequences-wave6.js.
// Тексты — data/text/wave7.js. Флаги lis-* / army-* читают ещё: world/wave4.js (mq4-eve: W7_EVE_MODS), world/base.js (Голос / Щит /
// Залп Лиса), world/state.js (mech-trained), слайды EPILOGUE_WAVE7, радио RADIO_WAVE7.
import { WAVE7_TEXT } from '../text/wave7.js';
import { WAVE7_RULES as R } from './quests-wave7.js';

export const W7_CQ_KEYS = new Set();
const T = (k) => { W7_CQ_KEYS.add(k); return WAVE7_TEXT[k] ?? k; };
const E = (o) => ({
  rep: {}, vendors: [], nodes: [], rumors: [], slides: [], delayed: [], ...o,
  npcs: { appear: [], vanish: [], move: [], ...o.npcs },
  access: { open: [], close: [], ...o.access },
});
const D = (id, days, say, fx = {}, extra = {}) => ({ id, days, say, fx, ...extra });

export const CONSEQUENCES_WAVE7 = {
  'w7-lis-1': { default: E({ rumors: [T('w7.lis1.rumor')] }), log: E({ rumors: [T('w7.lis1.rumor')], delayed: [D('radio', 2, T('w7.lis1.radio'), {}, { radio: 'rd-w7-lis1' })] }), blank: E({}) },
  'w7-lis-2': { default: E({}), kept: E({ rumors: [T('w7.lis2.rumor')] }), disarmed: E({ rumors: [T('w7.lis2.rumor')] }), fought: E({ rumors: [T('w7.lis2.rumor')] }) },
  'w7-lis-3': { default: E({}), talk: E({ rumors: [T('w7.lis3.rumor')] }), emp: E({ rumors: [T('w7.lis3.rumor')] }), fight: E({ rumors: [T('w7.lis3.rumor')] }) },
  // §2.6: судьба Лис-1
  'w7-lis-4': {
    default: E({}),
    ally: E({ rep: { technikums: 10 }, rumors: [T('w7.rumor.lis-ally')],
      nodes: [{ loc: 'bunker-lisa', desc: T('w7.lis4.res.ally'), glyph: '🦊', tone: 'good' }] }),
    off: E({ rep: { neutralVillages: 5, technikums: -5 }, rumors: [T('w7.rumor.lis-off')], npcs: { vanish: ['w7-lis1'] },
      delayed: [D('radio', 2, T('w7.radio.lis-off'), {}, { radio: 'rd-w7-lis' })] }),
    free: E({ rep: { technikums: 5, cult: -5 }, rumors: [T('w7.rumor.lis-free')], npcs: { vanish: ['w7-lis1'] },
      delayed: [D('radio', 5, T('w7.radio.lis-free'), {}, { radio: 'rd-w7-lis' })] }),
  },
  'w7-lis-5': {
    default: E({}),
    call: E({ rumors: [T('w7.lis5.rumor.ally')] }), wear: E({ rumors: [T('w7.lis5.rumor.ally')] }),
    off: E({ rumors: [T('w7.lis5.rumor.off')] }), free: E({ rumors: [T('w7.lis5.rumor.free')] }),
  },
  'w7-army-1': { default: E({}), talk: E({ rep: { predlozhka: 4 }, rumors: [T('w7.army1.rumor')] }), fight: E({ rumors: [T('w7.army1.rumor')] }) },
  'w7-army-2': {
    default: E({}),
    convinced: E({ rep: { predlozhka: 5 }, rumors: [T('w7.army2.rumor')], delayed: [D('radio', 2, T('w7.army2.radio'), {}, { radio: 'rd-w7-army' })] }),
    doubt: E({ rumors: [T('w7.army2.rumor')] }),
    refused: E({ rep: { predlozhka: -3 } }),
  },
  'w7-army-3': { default: E({}), trusted: E({ rep: { predlozhka: 5 }, rumors: [T('w7.army3.rumor')] }), thin: E({ rumors: [T('w7.army3.rumor')] }) },
  // §4.4: репутация Предложки по исходу
  'w7-army-4': {
    default: E({}),
    full: E({ rep: { predlozhka: R.rep.full }, rumors: [T('w7.rumor.army-sworn')], delayed: [D('radio', 1, T('w7.army4.radio'), {}, { radio: 'rd-w7-army4' })] }),
    token: E({ rep: { predlozhka: R.rep.token }, rumors: [T('w7.army4.rumor')] }),
    refuse: E({ rep: { predlozhka: R.rep.stay }, rumors: [T('w7.army4.rumor')] }),
  },
};

// Радио «Голос Пустошей» (data/world/radio.js добавляет в RADIO.news).
const N = (id, when, key, extra = {}) => ({ id, when, text: [T(key)], tone: 'news', prio: 52, once: true, ...extra });
export const RADIO_WAVE7 = [
  N('rd-w7-lis1', { cq: 'w7-lis-1:log' }, 'w7.lis1.radio', { tone: 'gossip' }),
  N('rd-w7-lis', { flag: 'lis-free' }, 'w7.radio.lis-free', { tone: 'warn', prio: 58 }),
  N('rd-w7-lis-off', { flag: 'lis-off' }, 'w7.radio.lis-off'),
  N('rd-w7-army', { flag: 'army-convinced' }, 'w7.army2.radio', { tone: 'gossip' }),
  N('rd-w7-army4', { flag: 'army-sworn' }, 'w7.army4.radio', { prio: 60 }),
];

// Слайды эпилога (§8): epi-lis по исходу Лиса, epi-army по построению; «Строй вернулся» — army-sworn.
const S = (id, order, prio, title, text, when) => ({ id, order, prio, title, text, when });
export const EPILOGUE_WAVE7 = [
  S('epi-lis', 180, 45, T('w7.epi.lis'), T('w7.lis5.epi.ally'), { all: ['lis-ally'] }),
  S('epi-lis-off', 180, 40, T('w7.epi.lis'), T('w7.lis5.epi.off'), { all: ['lis-off'] }),
  S('epi-lis-free', 180, 45, T('w7.epi.lis'), T('w7.lis5.epi.free'), { all: ['lis-free'] }),
  S('epi-army', 181, 50, T('w7.epi.army'), T('w7.army4.epi.full'), { all: ['army-sworn'] }),
  S('epi-army-token', 181, 40, T('w7.epi.army'), T('w7.army4.epi.token'), { all: ['army-token'] }),
  S('epi-army-stay', 181, 35, T('w7.epi.army'), T('w7.army4.epi.refuse'), { all: ['army-stay'] }),
];
