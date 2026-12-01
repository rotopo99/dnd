// Второй путь в Киберспейс (BACKLOG, QA v48): без него узел «Вход в Киберспейс» открывается только через Сокральню (ворота культа).
// cs-lead «Шум в несущей»: даёт Сера (alpha-harmony) или терминал Реактора Гармонии (harmony-reactor, locations.js quests).
//   listen (Реактор) — проверка или радио: kiberspeys на карте (discover) + флаг CYBER_LEAD_RULES.routeFlag (скрытая тропа
//   gidroponika → kiberspeys в travel.js); cable — дойти до разлома; port — открыть боковой порт (взлом / религия / плата),
//   провал — бой со сторожами или двойная плата; поражение — порт всё равно открыт (без софтлока).
// Флаг portFlag включает вход 'port' (data/world/cyberspace.js CS_ENTRY.port, world/cyber.js diveEntries) — нырок без ворот культа.
// Тексты — data/text/cyber-lead.js (ключи csl.*); здесь только ключи через T(). Проверено tools/out/cyber-path-flow.mjs.
import { CYBER_LEAD_TEXT } from '../text/cyber-lead.js';

/** Keys this module reads (tools/test.mjs: every one resolves in CYBER_LEAD_TEXT). */
export const CSL_KEYS_USED = new Set();
const T = (k) => { CSL_KEYS_USED.add(k); return CYBER_LEAD_TEXT[k] ?? k; };

const reach = (location) => ({ kind: 'reach', location });
const check = (skills, dc, onFail) => ({ kind: 'check', skills, dc, ...(onFail ? { onFail } : {}) });
const battle = (encounter, location, onFail) => ({ kind: 'battle', encounter, location, ...(onFail ? { onFail } : {}) });
const choice = (options, extra = {}) => ({ kind: 'choice', options, ...extra });
const pay = (credits) => ({ kind: 'pay', credits });
const opt = (id, text, goal, next, extra = {}) => ({ id, text, ...(goal ? { goal } : {}), ...(next ? { next } : {}), ...extra });
const st = (id, text, goal, next, extra = {}) => ({ id, text, goal, ...(next === 'done' ? { end: 'done' } : { next }), ...extra });

// Числа (баланс крутит balance-tester).
export const CYBER_LEAD_RULES = {
  level: 4,                 // как danger разлома (kiberspeys: 4)
  giver: 'sera',
  terminal: 'harmony-reactor',
  node: 'kiberspeys',
  routeFlag: 'cs-cable-path', // travel.js: скрытая «Кабельная тропа» gidroponika → kiberspeys
  portFlag: 'cs-side-port',   // CS_ENTRY.port.needsFlag
  listenDc: 12, slowDays: 2,
  portDc: 14, portCredits: 120, noisyMul: 2, lostMrl: 2,
  guards: 'w-cyberspace',
  rewards: { xp: 200 },
};
const R = CYBER_LEAD_RULES;
const FOUND = { flags: [R.routeFlag, 'cs-lead-signal'], discover: [R.node] };
const OPEN = (key) => ({ flags: [R.portFlag], text: T(key) });

export const QUESTS_CYBER_LEAD = [
  {
    id: 'cs-lead', name: T('csl.title'), type: 'mixed', key: false, giver: R.giver, region: 'harmony', level: R.level,
    requires: { level: R.level }, summary: T('csl.desc'),
    stages: [
      st('listen', T('csl.listen'), choice([
        opt('decode', T('csl.listen.opt'), check(['hacking', 'analysis'], R.listenDc, 'slow'), 'cable', { effects: { ...FOUND, text: T('csl.listen.ok') } }),
        opt('radio', T('csl.listen.radio'), check(['perception', 'tech'], R.listenDc, 'slow'), 'cable', { effects: { ...FOUND, text: T('csl.listen.radio.ok') } }),
      ], { location: R.terminal }), 'cable'),
      st('slow', T('csl.slow'), choice([opt('on', T('csl.slow.on'), null, 'cable', { effects: { ...FOUND, days: R.slowDays } })], { location: R.terminal }), 'cable'),
      st('cable', T('csl.cable'), reach(R.node), 'port'),
      st('port', T('csl.port'), choice([
        opt('hack', T('csl.port.hack'), check(['hacking', 'judge'], R.portDc, 'noisy'), null, { effects: OPEN('csl.port.hack.ok') }),
        opt('calm', T('csl.port.calm'), check(['religion', 'meditation'], R.portDc, 'noisy'), null, { effects: OPEN('csl.port.calm.ok') }),
        opt('pay', T('csl.port.pay'), pay(R.portCredits), null, { effects: OPEN('csl.port.pay.ok') }),
      ], { location: R.node }), 'done'),
      st('noisy', T('csl.noisy'), choice([
        opt('fight', T('csl.noisy.fight'), battle(R.guards, R.node, 'lost'), null, { effects: OPEN('csl.done') }),
        opt('pay2', T('csl.noisy.pay'), pay(R.portCredits * R.noisyMul), null, { effects: OPEN('csl.port.pay.ok') }),
      ], { location: R.node }), 'done'),
      st('lost', T('csl.lost'), choice([opt('on', T('csl.lost.on'), null, null, { effects: { ...OPEN('csl.done'), mrl: -R.lostMrl } })], { location: R.node }), 'done'),
    ],
    rewards: R.rewards,
  },
];
export const QUESTS_CYBER_LEAD_MAP = Object.fromEntries(QUESTS_CYBER_LEAD.map((q) => [q.id, q]));
