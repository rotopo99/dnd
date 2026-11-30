// Content wave 6 battles (docs/specs/content-wave6.md §5). Existing enemy types lifted to the quest level (enemies-v4.js lift / N);
// no new models: robo-wolves (enemy_wolf), Party androids (enemy_android: hero-models rule ^w6-android-), hall brutes (enemy_brute),
// Tin Brotherhood blade master, Cyberspace daemons. Numbers — balance-tester (tools/sim/wave6.mjs: 5–8 rounds, 65–80% for a party of 3).
import { lift, N } from './enemies-v4.js';
import { ENEMIES_V3 } from './enemies-v3.js';

const enc = (id, name, level, faction, places, enemies, extra = {}) => ({ id, name, level, faction, places, enemies, ...extra });

// w6 variant of an existing type (as enemies-wave5.js W): own id; hpK scales HP, dmgK weapon / ability damage dice, hit — weapon to-hit.
const scaleD = (e, k) => { const m = /^(\d+)d(\d+)(.*)$/.exec(e || ''); return m ? `${Math.max(1, Math.round(m[1] * k))}d${m[2]}${m[3]}` : e; };
const tune = (d, hpK, dmgK, hit) => {
  d.hp = Math.max(1, Math.round(d.hp * hpK)); d.mrl = Math.max(1, Math.round((d.mrl || d.hp) * hpK));
  // weapon.attack (a fixed bonus, set by the pacing scale) wins over hit — raise both
  if (d.weapon) d.weapon = { ...d.weapon, dice: scaleD(d.weapon.dice, dmgK), hit: (d.weapon.hit || 0) + hit, ...(d.weapon.attack != null ? { attack: d.weapon.attack + hit } : {}) };
  d.abilities = (d.abilities || []).map((a) => ({ ...a, effects: (a.effects || []).map((ef) => (ef.op === 'damage' && ef.dice ? { ...ef, dice: scaleD(ef.dice, dmgK) } : ef)) }));
};
const W = (base, L, tag, rank, hpK = 1, dmgK = 1, hit = 0, name) => {
  const id = `w6-${tag}-l${L}`; if (ENEMIES_V3[id]) return id;
  lift(base, L, { id, rank, ...(name ? { name } : {}) }); tune(ENEMIES_V3[id], hpK, dmgK, hit);
  return id;
};
// w6 copy of a template type (N): N(type, L) then tuned under its own id
const X = (type, L, tag, hpK = 1, dmgK = 1, hit = 0) => {
  const id = `w6-${tag}-l${L}`; if (ENEMIES_V3[id]) return id;
  const b = ENEMIES_V3[N(type, L)]; ENEMIES_V3[id] = { ...b, id }; tune(ENEMIES_V3[id], hpK, dmgK, hit);
  return id;
};

const list = [
  // w6-herd: the night by the wolf trail — three robo-wolves of the pack range
  enc('enc-w6-wolves', 'Гон: волки у стоянки', 5, null, ['vonyuchka'],
    [W('wolf-1-grey', 5, 'wolf-grey', 'specialist', 1.5, 5.0, 7), W('wolf-4-howler', 5, 'wolf-howl', 'specialist', 1.3, 2.5, 6), W('wolf-1-grey', 5, 'wolf-grey', 'specialist', 1.5, 5.0, 7)]),
  // w6-honor: the hall breaks into a brawl — marauders who came «to watch»
  enc('enc-w6-hall', 'Суд чести: драка в зале', 4, null, ['slavotech'],
    [W('gang-thug', 4, 'hall-brute', 'grunt', 2.5, 6.0, 7), W('gang-thug', 4, 'hall-brute', 'grunt', 2.5, 6.0, 7), W('gang-thug', 4, 'hall-brute', 'grunt', 2.5, 6.0, 7)]),
  // w6-honor: the trial by blade, one on one with the Brotherhood's champion
  enc('enc-w6-duel', 'Испытание клинком', 4, 'tinBrotherhood', ['slavotech'], [W('tin-blade-master', 4, 'duel', 'miniboss', 2.4, 5.5, 8)]),
  // w6-harvest: the alarm — four Party androids of the warehouse guard
  enc('enc-w6-guard', 'Склад Гидропоники: охрана', 6, 'aiParty', ['gidroponika'],
    [W('ai-patrol', 6, 'android-guard', 'specialist', 1.1, 3.0, 5), W('ai-patrol', 6, 'android-guard', 'specialist', 1.1, 3.0, 5),
      W('ai-laser-trooper', 6, 'android-laser', 'specialist', 1.1, 2.0, 5), W('ai-laser-trooper', 6, 'android-laser', 'specialist', 1.1, 2.0, 5)]),
  // w6-echo: the Judge's guard at Fyokla's terminal — three leech daemons and a null walker (spec §1.6)
  enc('enc-w6-echo', 'Эхо: охрана терминала', 13, 'cult', ['kiberspeys'],
    [X('cs-leech-daemon', 13, 'leech', 0.8, 1.0, 0), X('cs-leech-daemon', 13, 'leech', 0.8, 1.0, 0), X('cs-leech-daemon', 13, 'leech', 0.8, 1.0, 0), X('cs-null-walker', 13, 'null', 0.8, 1.0, 0)]),
  // w6-trial: the verdict is carried out — the Eye of the Judge and two ICE wardens
  enc('enc-w6-trial', 'Процесс: приговор', 14, 'cult', ['kiberspeys'],
    [X('cs-judge-eye', 14, 'judge-eye', 0.9, 1.8, 1), X('cs-ice-warden', 14, 'ice-warden', 0.9, 1.8, 1), X('cs-ice-warden', 14, 'ice-warden', 0.9, 1.8, 1)]),
];
export const ENCOUNTERS_WAVE6 = Object.fromEntries(list.map((x) => [x.id, x]));
