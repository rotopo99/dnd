// Content wave 7 battles and units (docs/specs/content-wave7.md §2, §3.2, §4, §5). Existing «Лис» / Warprom / Predlozhka types
// lifted to the quest level (enemies-v4.js lift, tuned as enemies-wave6.js W); no new models (hero-models.js rules ^w7-* / lis-1-ally:
// enemy_walker for Лис-1, fox for the sentry, drone / wolf by body).
// Numbers — balance-tester (tools/sim/wave7.mjs: 5–8 rounds, bosses 10–14, 65–80% for a party of 3 on the roam map).
//   lis-1-ally   — the summon of `lis-call` (items/wave7.js lis-8-beacon) and the mq4-eve ally of `lis-ally-call`; not a boss
//                  (no phases / «Срыв» immunity), noScale (summons grow with the summoner — not this one: a fixed ally,
//                  spec «an ally is worth +10–15 points at most»).
//   lis-vet-l12  — `lis-free` in mq4-eve w-eve-3: Лис-1 came by himself, ЗДР 60% of lis-1-ally, outside allyCap.
import { lift } from './enemies-v4.js';
import { ENEMIES_V3, ability } from './enemies-v3.js';
import { WAVE7_TEXT as TX } from './text/wave7.js';

const enc = (id, name, level, faction, places, enemies, extra = {}) => ({ id, name, level, faction, places, enemies, ...extra });

const scaleD = (e, k) => { const m = /^(\d+)d(\d+)(.*)$/.exec(e || ''); return m ? `${Math.max(1, Math.round(m[1] * k))}d${m[2]}${m[3]}` : e; };
const tune = (d, hpK, dmgK, hit) => {
  d.hp = Math.max(1, Math.round(d.hp * hpK)); d.mrl = Math.max(1, Math.round((d.mrl || d.hp) * hpK));
  if (d.weapon) d.weapon = { ...d.weapon, dice: scaleD(d.weapon.dice, dmgK), hit: (d.weapon.hit || 0) + hit, ...(d.weapon.attack != null ? { attack: d.weapon.attack + hit } : {}) };
  d.abilities = (d.abilities || []).map((a) => ({ ...a, effects: (a.effects || []).map((ef) => (ef.op === 'damage' && ef.dice ? { ...ef, dice: scaleD(ef.dice, dmgK) } : ef)) }));
};
/** w7 variant of an existing type: own id `w7-<tag>-l<L>`; hpK scales HP, dmgK weapon / ability dice, hit — to-hit. */
const W = (base, L, tag, rank, hpK = 1, dmgK = 1, hit = 0, name) => {
  const id = `w7-${tag}-l${L}`; if (ENEMIES_V3[id]) return id;
  lift(base, L, { id, rank, ...(name ? { name } : {}) }); tune(ENEMIES_V3[id], hpK, dmgK, hit);
  return id;
};

// ---------------------------------------------------------------- §3.2 Лис-1 as an ally (summon / mq4-eve)
export const WAVE7_UNITS = {
  // melee 1d8 (spec 2d8): with 2d8 Лис-1 made enc-w7-lis-test +20 points; 1d8 — +14 (sim wave7.mjs --noally), the lis-call summon +7
  ally: { level: 12, hpK: 0.7, shield: 20, volley: '4d6', melee: '1d8', turns: 4 },
  vetHpK: 0.6, // lis-vet-l12: ЗДР of lis-1-ally × 0.6
};
const U = WAVE7_UNITS.ally;
const volley = (id) => ability({ id, name: 'Залп Лиса-2', range: 12, target: 'tile', area: { shape: 'radius', size: 2 }, roll: 'save', save: 'dex', onSave: 'half',
  usesPerBattle: 1, effects: [{ op: 'damage', dice: U.volley, dmgType: 'fire' }], desc: `${U.volley} огня в радиусе 2 (спас ЛВК — половина), раз за бой.` });
function allyUnit(id, name, desc, hpK) {
  if (ENEMIES_V3[id]) return id;
  lift('boss-lis-1-defective', U.level, { id, rank: 'specialist', boss: false, faction: null, name });
  const d = ENEMIES_V3[id];
  // ЗДР 70% of the boss Лис-1 (the v3 one, §3.2 literally — the lifted boss gave a 150-HP tank, +30 points to the party); KB of the lis-1 frame; one Лис-2 volley; keeps range (ai ranged)
  d.hp = Math.round(ENEMIES_V3['boss-lis-1-defective'].hp * hpK); d.mrl = d.hp;
  d.weapon = { ...(d.weapon || {}), name: 'Гидрокулак', dice: U.melee, dmgType: 'blunt', stat: 'str', range: 1 };
  d.abilities = [volley(`${id}-volley`)];
  Object.assign(d, { ai: 'ranged', boss: false, rank: 'specialist', xp: 0, loot: null, noScale: true, mechShield: U.shield, desc, places: [] });
  return id;
}
allyUnit('lis-1-ally', TX['w7.unit.lis-1-ally'] || 'Лис-1 (союзник)', TX['w7.unit.lis-1-ally.desc'] || '', U.hpK);
allyUnit('lis-vet-l12', TX['w7.unit.lis-vet-l12'] || 'Лис-1 (пришёл сам)', TX['w7.unit.lis-vet-l12.desc'] || '', U.hpK * WAVE7_UNITS.vetHpK);

// ---------------------------------------------------------------- quest battles
const list = [
  // w7-lis-1 guard: the sentry «Лис-0» and three «Лисёнок» drones of the upper tier (v3-lis-bunker at ур. 8)
  enc('enc-w7-bunker', 'Бункер Лиса: охрана яруса', 8, null, ['bunker-lisa'],
    [W('lis-sentry', 8, 'lis-sentry', 'specialist', 1.8, 2.9, 4), W('lis-drone', 8, 'lis-drone', 'grunt', 1.2, 2.45, 4), W('lis-drone', 8, 'lis-drone', 'grunt', 1.2, 2.45, 4), W('lis-drone', 8, 'lis-drone', 'grunt', 1.2, 2.45, 4)]),
  // w7-lis-2 vault: turret, scout, drone, sentry (v3-lis-vault at ур. 9)
  enc('enc-w7-vault', 'Бункер Лиса: хранилище', 9, null, ['bunker-lisa'],
    [W('lis-5-turret', 9, 'lis-turret', 'specialist', 1.5, 2.4, 4), W('lis-4-scout', 9, 'lis-scout', 'grunt', 1.2, 1.9, 3),
      W('lis-drone', 9, 'lis-drone', 'grunt', 1.2, 1.9, 3), W('lis-sentry', 9, 'lis-sentry', 'specialist', 1.6, 2.6, 4)]),
  // w7-lis-2 battery «fight»: Лис-2 and two drones
  enc('enc-w7-battery', 'Бункер Лиса: батарея Лис-2', 9, null, ['bunker-lisa'],
    [W('lis-2-battery', 9, 'lis2', 'elite', 2.0, 2.3, 4), W('lis-drone', 9, 'lis-drone', 'grunt', 1.2, 1.9, 3), W('lis-drone', 9, 'lis-drone', 'grunt', 1.2, 1.9, 3)]),
  // w7-lis-3 fight: the defective Лис-1 at the core with two drones (boss fight: 10–14 rounds)
  enc('enc-w7-core', 'Бункер Лиса: ядро', 11, null, ['bunker-lisa'],
    [W('boss-lis-1-defective', 11, 'lis1', 'boss', 1.2, 0.7, -1), W('lis-drone', 11, 'lis-drone', 'grunt', 0.9, 1.4, 1), W('lis-drone', 11, 'lis-drone', 'grunt', 0.9, 1.4, 1)]),
  // w7-lis-5 duel: a Warprom «Волк» patrol (v3-wolf-pack at ур. 14) with Лис-1 on the party's side (allies — scenes/world-battle.js encounterSetup)
  enc('enc-w7-lis-test', 'Бой в паре: патруль Военпрома', 14, 'warprom', ['bunker-lisa'],
    [W('wolf-3-fang', 14, 'wolf-fang', 'specialist', 1.2, 2.1, 3), W('wolf-1-grey', 14, 'wolf-grey', 'grunt', 1.2, 2.1, 3), W('wolf-1-grey', 14, 'wolf-grey', 'grunt', 1.2, 2.1, 3),
      W('wolf-2-driver', 14, 'wolf-driver', 'specialist', 1.2, 2.1, 3)], { allies: ['lis-1-ally'] }),
  // w7-army-1 gate: three sentries of the forgotten army take the hero for a cringegon
  enc('enc-w7-sentries', 'Часовые забытого гарнизона', 10, null, ['zabytyy-garnizon'],
    [W('nv-watchman', 10, 'sentry', 'specialist', 2.0, 2.8, 4, 'Часовой забытого войска'), W('nv-watchman', 10, 'sentry', 'specialist', 2.0, 2.8, 4, 'Часовой забытого войска'),
      W('nv-watchman', 10, 'sentry', 'specialist', 2.0, 2.8, 4, 'Часовой забытого войска')]),
];
export const ENCOUNTERS_WAVE7 = Object.fromEntries(list.map((x) => [x.id, x]));
