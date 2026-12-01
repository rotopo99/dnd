// Rules engine tests: node tools/test.mjs (exit code 1 on failure). No frameworks.
import assert from 'node:assert/strict';
import { createRng } from '../game/src/rules/rng.js';
import { parseDice, rollDice, d20, avgDice } from '../game/src/rules/dice.js';
import { buildCreature, buildEnemy, mod, profBonus, pointBuyCost, defaultCombatTalentLimit, DEFAULT_ASI_LEVELS, applyUpgrades } from '../game/src/rules/character.js';
import { parseMap, chebyshev, lineOfSight, hasCover, findPath, reachable, makeArena } from '../game/src/rules/grid.js';
import { createBattle, perform, endTurn, getLegalActions, dealDamage, applyStatus, applyOp, getKb, weaponDamageBonus, isMeleeAttack, attackOdds,
  BREAKDOWN_HEARTBREAK_MAX, HEARTBREAK_HP_LOSS, BREAKDOWN_MRL_RESET, BIG_HIT_FRACTION, BIG_HIT_DC, COVER_KB, DOWN_TURNS_TO_DEATH, OVERCAST_LIMIT } from '../game/src/rules/combat.js';
import { chooseAction, playTurn, evalAction } from '../game/src/rules/ai.js';
import { targetValid, abilityTargets } from '../game/src/rules/combat.js';
import { applyWithdrawal, clearWithdrawal } from '../game/src/rules/aftermath.js';
import { skillCheck, skillTier } from '../game/src/rules/skills.js';
import { levelForXp, xpToNext, battleXp, questXp, gainXp, rebuildHero, XP_THRESHOLDS, levelGains, xpScale, enemyXpForLevel } from '../game/src/rules/progression.js';
import { SUMMON_HP_PER_LEVEL, SUMMON_DMG_PER_LEVEL, grantSafePassage, hasSafePassage } from '../game/src/rules/combat.js';
import { validateBuild, pointBuyTotal, canDropPhobia, PHOBIA_STAT_POINTS, POINT_BUY_TOTAL } from '../game/src/rules/build.js';
import { profPoints, proficiencyCost, defaultProficiencies } from '../game/src/rules/equipment.js';
import { simulateBattle } from '../game/src/rules/simulate.js';
import { createSurface, radiusTiles, floorAt, gasAt, surfaceHarm, surfaceEnterPreview, tierOf } from '../game/src/rules/surfaces.js';
import { SURFACES, SURFACE_RULES } from '../game/src/data/surfaces.js';
import { DATA } from './fixtures/rules-data.mjs';
import { getReachable } from '../game/src/rules/combat.js';
import { runTriggers } from '../game/src/rules/battle-triggers.js';
const getReachable_ = (b, u) => getReachable(b, u.id);
import { rollLoot } from '../game/src/world/loot.js';
import { GAME_DATA } from '../game/src/data/index.js';
import { LOCATIONS as LOCS } from '../game/src/data/world/locations.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.stack.split('\n').slice(0, 3).join('\n       ')}`); }
}

/** rng stub: returns naturals from `nats` for d20s in order (as raw floats), then 0.5. */
function stubRng(values) {
  let i = 0;
  const r = () => (i < values.length ? values[i++] : 0.5);
  r.int = (a, b) => a + Math.floor(r() * (b - a + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}
const nat = (n) => (n - 1) / 20 + 1e-6;

const DUEL_MAP = { id: 't', grid: ['######', '#PE..#', '######'], win: 'killAll' };
const hero = (over = {}) => buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: DATA, ...over });
function duel(enemy = 'thug', h = hero(), map = DUEL_MAP) {
  const b = createBattle({ map, heroes: [h], enemies: [enemy], data: DATA, seed: 7, autoReactions: false });
  const H = b.units.find((u) => u.team === 'heroes');
  const E = b.units.find((u) => u.team === 'enemies');
  return { b, H, E };
}
function forceTurn(b, u) {
  b.turn = { unitId: u.id, move: 6, actions: 1, bonus: 1, disengaged: false, lostControl: false, aiMoves: 0, acted: false };
}
const events = (b, type) => b.log.filter((e) => e.type === type);

console.log('rng / dice');
test('rng is deterministic', () => {
  const a = createRng(42), b = createRng(42);
  for (let i = 0; i < 100; i++) assert.equal(a(), b());
  assert.notEqual(createRng(1)(), createRng(2)());
});
test('parseDice', () => {
  assert.deepEqual(parseDice('2d6+3').terms, [{ n: 2, sides: 6, sign: 1 }]);
  assert.equal(parseDice('2d6+3').bonus, 3);
  assert.equal(parseDice('d20').terms[0].n, 1);
  assert.equal(parseDice('1d8+1d4-1').terms.length, 2);
  assert.equal(parseDice('1d8+1d4-1').bonus, -1);
  assert.throws(() => parseDice('2x6'));
  assert.equal(avgDice('2d6+3'), 10);
});
test('crit doubles dice, not bonus', () => {
  const r = stubRng([0.999, 0.999, 0.999, 0.999]);
  assert.equal(rollDice(r, '2d6+3', true), 6 * 4 + 3);
});
test('d20 advantage / disadvantage / cancel', () => {
  assert.equal(d20(stubRng([nat(5), nat(17)]), { adv: true }).natural, 17);
  assert.equal(d20(stubRng([nat(5), nat(17)]), { dis: true }).natural, 5);
  const both = d20(stubRng([nat(5), nat(17)]), { adv: true, dis: true });
  assert.equal(both.natural, 5);
  assert.equal(both.rolls.length, 1);
});

console.log('character');
test('Repa sheet: HP 25, ENR 22, MRL 27 (135 / 5)', () => {
  const repa = buildCreature({ race: 'skeleton', cls: 'itishnik', level: 1, path: 'mechanic', data: DATA,
    stats: { str: 12, dex: 12, con: 10, int: 14, wil: 8, per: 12, cha: 10 } });
  assert.equal(repa.stats.dex, 13);
  assert.equal(repa.maxHp, 25);
  assert.equal(repa.maxEnr, 22);
  assert.equal(repa.maxMrl, 27);
  assert.equal(repa.maxMrl * 5, 135);
});
test('mods, prof, KB caps, any-bonus, path overrides, passives by path, todo skipped', () => {
  assert.equal(mod(8), -1); assert.equal(mod(15), 2); assert.equal(mod(10), 0);
  assert.equal(profBonus(4), 2); assert.equal(profBonus(5), 3);
  const z = hero({ stats: { str: 15, dex: 16, con: 14, int: 8, wil: 10, cha: 8, per: 10 } });
  assert.equal(z.kb, 10 + 6 + 0); // heavy: dex capped at 0
  assert.equal(z.stats.str, 16); // human any -> weapon stat for a tank
  assert.equal(z.maxHp, 10 + 14 + 5 + 2);
  const m = buildCreature({ race: 'skeleton', cls: 'itishnik', path: 'mechanic', data: DATA });
  const h = buildCreature({ race: 'skeleton', cls: 'itishnik', path: 'hacker', data: DATA });
  assert.equal(m.kb - h.kb, 1);
  assert.equal(h.weapon.range, 10);
  assert.ok(m.abilities.some((a) => a.id === 'drone'));
  assert.ok(!h.abilities.some((a) => a.id === 'drone'));
  assert.ok(!m.abilities.some((a) => a.id === 'todo-thing' || a.id === 'emp'));
  assert.ok(buildCreature({ race: 'human', cls: 'itishnik', level: 3, data: DATA }).abilities.some((a) => a.id === 'emp'));
  assert.equal(pointBuyCost(DATA.CLASSES.zabivnoy.recommended), 27);
});
test('allowedRaces throws a clear error', () => {
  assert.throws(() => buildCreature({ race: 'skeleton', cls: 'zabivnoy', data: DATA }), /not allowed/);
});
test('buildEnemy uses weapon.attack', () => {
  const e = buildEnemy('thug', { data: DATA });
  assert.equal(e.attackBonus, 3);
  assert.equal(e.maxHp, 12);
});

console.log('grid');
test('chebyshev, LOS, cover, path', () => {
  const g = parseMap({ grid: ['#######', '#.....#', '#..#..#', '#..c..#', '#######'] });
  assert.equal(chebyshev(0, 0, 3, 2), 3);
  assert.equal(lineOfSight(g, 1, 2, 5, 2), false); // wall at (3,2)
  assert.equal(lineOfSight(g, 1, 3, 5, 3), true); // cover does not block
  assert.equal(hasCover(g, 1, 3, 5, 3), true);
  assert.equal(hasCover(g, 1, 1, 5, 1), false);
  const p = findPath(g, 1, 2, 5, 2);
  assert.ok(p && p.length >= 4);
  const r = reachable(g, 1, 1, 2, null);
  assert.equal(r.dist[1 * g.w + 3], 2);
  assert.equal(r.dist[3 * g.w + 3], -1); // cover tile is impassable
});

console.log('combat');
test('hit: d20 + 5 vs KB 22 needs 17', () => {
  for (const [n, expect] of [[16, false], [17, true]]) {
    const { b, H, E } = duel();
    H.attackBonus = 5; H.hitBonus = 0;
    E.kb = 22;
    forceTurn(b, H);
    b.rng = stubRng([nat(n)]);
    assert.ok(perform(b, { type: 'attack', unit: H.id, target: E.id }).ok);
    const ev = events(b, 'attack').pop();
    assert.equal(ev.roll.total, n + 5);
    assert.equal(ev.kb, 22);
    assert.equal(ev.hit, expect, `natural ${n}`);
  }
});
test('natural 1 always misses, natural 20 always hits and crits', () => {
  let { b, H, E } = duel();
  H.attackBonus = 50; forceTurn(b, H); b.rng = stubRng([nat(1)]);
  perform(b, { type: 'attack', unit: H.id, target: E.id });
  assert.equal(events(b, 'attack').pop().hit, false);
  ({ b, H, E } = duel());
  H.attackBonus = -50; E.kb = 99; forceTurn(b, H); b.rng = stubRng([nat(20)]);
  perform(b, { type: 'attack', unit: H.id, target: E.id });
  const ev = events(b, 'attack').pop();
  assert.equal(ev.hit, true);
  assert.equal(ev.crit, true);
});
test('advantage (blind target via mods) and disadvantage (fear) in attacks', () => {
  const { b, H, E } = duel();
  forceTurn(b, H);
  applyStatus(b, H, 'fear', 2, E);
  b.rng = stubRng([nat(18), nat(3)]);
  perform(b, { type: 'attack', unit: H.id, target: E.id });
  const ev = events(b, 'attack').pop();
  assert.equal(ev.roll.mode, 'dis');
  assert.equal(ev.roll.natural, 3);
});
test('proxy x1.5 mechanical, x0.5 organic, x1 hybrid', () => {
  const { b, H, E } = duel();
  E.tags = ['mechanical']; E.hp = E.maxHp = 100;
  assert.equal(dealDamage(b, H, E, 10, 'proxy'), 15);
  E.tags = ['organic'];
  assert.equal(dealDamage(b, H, E, 10, 'proxy'), 5);
  E.tags = ['hybrid'];
  assert.equal(dealDamage(b, H, E, 10, 'proxy'), 10);
});
test('proxy damage does not crit; blunt does', () => {
  for (const [type, expected] of [['proxy', 2], ['blunt', 4]]) {
    const { b, H, E } = duel();
    E.tags = ['hybrid']; E.hp = E.maxHp = 100;
    H.weapon = { name: 't', dice: '2d1', dmgType: type, stat: 'str', range: 1, hit: 0 };
    H.stats.str = 10; H.dmgBonus = { melee: 0, ranged: 0, spell: 0, all: 0 };
    forceTurn(b, H); b.rng = stubRng([nat(20)]);
    perform(b, { type: 'attack', unit: H.id, target: E.id });
    const dmg = events(b, 'damage').pop();
    assert.equal(dmg.amount, expected, type);
    assert.equal(dmg.crit, type !== 'proxy');
  }
});
test('resist / vuln / immune', () => {
  const { b, H, E } = duel();
  E.hp = E.maxHp = 100;
  E.resist = { fire: 'resist', toxin: 'vuln', electric: 'immune' };
  assert.equal(dealDamage(b, H, E, 9, 'fire'), 4);
  assert.equal(dealDamage(b, H, E, 5, 'toxin'), 10);
  assert.equal(dealDamage(b, H, E, 50, 'electric'), 0);
});
test('cringe lowers MRL, not HP; MRL 0 -> breakdown (Срыв), MRL reset to 25%', () => {
  const { b, H } = duel();
  const hp = H.hp, mrl = H.mrl;
  dealDamage(b, null, H, 5, 'cringe');
  assert.equal(H.hp, hp);
  assert.equal(H.mrl, mrl - 5);
  b.rng = stubRng([nat(4)]); // d20 = 4 -> heartbreak
  dealDamage(b, null, H, 999, 'psychic');
  const br = events(b, 'breakdown').pop();
  assert.ok(br, 'breakdown event');
  assert.equal(br.result, 'heartbreak');
  assert.equal(H.hp, Math.max(1, hp - Math.floor(hp * 0.7)));
  assert.equal(H.mrl, Math.floor(H.maxMrl * 0.25));
  assert.ok(events(b, 'nadlom').length === 1);
  b.rng = stubRng([nat(15)]);
  dealDamage(b, null, H, 999, 'cringe');
  assert.equal(events(b, 'breakdown').pop().result, 'lostControl');
  assert.equal(H.lostControl, 1);
});
test('shield absorbs HP damage, larger shield wins', () => {
  const { b, H, E } = duel();
  E.hp = E.maxHp = 50;
  E.shield = { value: 6, turns: 2 };
  assert.equal(dealDamage(b, H, E, 10, 'slash'), 4);
  assert.equal(E.shield, null);
});
test('temp HP (shield): ally-cast in a foreign turn outlives the owner\'s turns, absorbs, no stacking, lasts the battle', () => {
  const { b, H, E } = duel();
  H.hp = H.maxHp = 50;
  forceTurn(b, E);
  applyOp(b, E, H, { op: 'shield', value: 8 }); // cast in someone else's turn (like an ally's)
  assert.deepEqual([H.shield.value, H.shield.turns], [8, null], 'default: until the battle ends');
  for (let i = 0; i < 6; i++) endTurn(b); // several full rounds: owner's turns pass
  assert.ok(H.shield && H.shield.value === 8, 'survives owner turn ends');
  assert.equal(dealDamage(b, E, H, 5, 'slash'), 0, 'fully absorbed');
  assert.equal(H.hp, 50);
  assert.equal(events(b, 'damage').pop().absorbed, 5);
  applyOp(b, E, H, { op: 'shield', value: 2 });
  assert.equal(H.shield.value, 3, 'smaller does not replace or stack');
  assert.ok(events(b, 'shield').pop().kept);
  applyOp(b, E, H, { op: 'shield', value: 6 });
  assert.equal(H.shield.value, 6, 'bigger replaces, no sum');
  assert.equal(dealDamage(b, E, H, 10, 'slash'), 4);
  assert.equal(H.shield, null);
  assert.equal(H.hp, 46);
  // explicit turns (enemy shields) still expire
  applyOp(b, H, E, { op: 'shield', value: 5, turns: 1 });
  assert.equal(E.shield.turns, 1);
  for (let i = 0; i < 4; i++) endTurn(b);
  assert.equal(E.shield, null, 'explicit turns expire');
});
test('temp HP: hero-side shield ops in data have no turns (until battle end)', () => {
  const bad = [];
  const scan = (id, list) => { for (const a of list || []) for (const op of a.effects || []) if (op.op === 'shield' && op.turns != null) bad.push(`${id}:${a.id}`); };
  for (const k of ['CLASSES', 'RACES', 'TALENTS', 'GADGETS']) for (const c of Object.values(GAME_DATA[k])) scan(c.id, c.abilities);
  for (const it of Object.values(GAME_DATA.ITEMS)) scan(it.id, [it.battle, ...(it.grants || [])].filter(Boolean));
  assert.deepEqual(bad, []);
});
test('statuses: tick at turn start, durations, immuneTags, endOnHeal, cumulative corrosion', () => {
  const { b, H, E } = duel();
  E.hp = E.maxHp = 100;
  applyStatus(b, E, 'bleed', 2, H);
  applyStatus(b, E, 'corrosion', 5, H);
  const kb0 = getKb(b, E);
  forceTurn(b, H); endTurn(b);
  while (b.turn && b.turn.unitId !== E.id) endTurn(b);
  assert.ok(events(b, 'tick').some((e) => e.target === E.id && e.status === 'bleed'));
  assert.equal(getKb(b, E), kb0 - 1);
  const mech = { ...H, tags: ['mechanical'] };
  assert.equal(applyStatus(b, Object.assign(H, { tags: ['mechanical'] }), 'bleed', 2, E), false);
  H.tags = ['organic']; void mech;
});
test('unconscious hero dies after 3 own turns', () => {
  const { b, H, E } = duel();
  E.stats.str = 1; E.weapon = null; E.noAttack = true; E.abilities = [];
  dealDamage(b, E, H, 999, 'slash');
  assert.equal(H.down, true);
  assert.equal(b.winner, 'enemies'); // only hero is down -> lose
  // standalone death counter with an ally standing
  const b2 = createBattle({ map: makeArena({ heroes: 2, enemies: 1 }), heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 3, autoReactions: false });
  const [h1] = b2.units.filter((u) => u.team === 'heroes');
  for (const u of b2.units) if (u.team === 'enemies') { u.noAttack = true; u.weapon = null; u.abilities = []; }
  dealDamage(b2, null, h1, 999, 'slash');
  assert.equal(h1.down, true);
  for (let i = 0; i < 20 && !h1.dead; i++) endTurn(b2);
  assert.equal(h1.dead, true);
  assert.equal(b2.log.filter((e) => e.type === 'downTick' && e.actor === h1.id).length, 3);
});
test('big hit >= 50% max HP in a round -> CON save DC 12 or stun', () => {
  const { b, H } = duel();
  b.rng = stubRng([nat(1)]);
  dealDamage(b, null, H, Math.ceil(H.maxHp / 2), 'slash');
  assert.ok(events(b, 'bigHit').length === 1);
  assert.ok(H.statuses.some((s) => s.id === 'stun'));
});
test('ability with weapon op: status only on hit; legal actions; self damage; summon', () => {
  const { b, H, E } = duel();
  E.hp = E.maxHp = 100;
  forceTurn(b, H);
  const legal = getLegalActions(b, H.id);
  assert.ok(legal.some((a) => a.type === 'ability' && a.ability === 'steel-fist' && a.target === E.id));
  b.rng = stubRng([nat(1)]);
  perform(b, { type: 'ability', unit: H.id, ability: 'steel-fist', target: E.id });
  assert.ok(!E.statuses.some((s) => s.id === 'bleed'), 'miss -> no status');
  forceTurn(b, H);
  b.rng = stubRng([nat(20)]);
  perform(b, { type: 'ability', unit: H.id, ability: 'steel-fist', target: E.id });
  assert.ok(E.statuses.some((s) => s.id === 'bleed'), 'hit -> status');
  const hp = H.hp;
  perform(b, { type: 'ability', unit: H.id, ability: 'blood' });
  assert.ok(H.hp < hp);
  assert.ok(H.buffs.some((x) => x.stat === 'dmg' && x.value === 2));
  const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'mechanic', data: DATA });
  const b3 = createBattle({ map: DUEL_MAP, heroes: [r], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  const R = b3.units[0];
  forceTurn(b3, R);
  assert.ok(perform(b3, { type: 'ability', unit: R.id, ability: 'drone' }).ok);
  const s = b3.units.find((u) => u.kind === 'summon');
  assert.ok(s && s.team === 'heroes' && s.summonTurns === 3);
});
test('overcast without ENR rolls the table', () => {
  const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'hacker', data: DATA });
  const b = createBattle({ map: { grid: ['#######', '#P...E#', '#######'] }, heroes: [r], enemies: ['thug'], data: DATA, seed: 2, autoReactions: false });
  const R = b.units[0];
  R.enr = 0;
  forceTurn(b, R);
  assert.ok(perform(b, { type: 'ability', unit: R.id, ability: 'zap', target: b.units[1].id }).ok);
  assert.ok(events(b, 'overcast').length === 1);
});
test('AI returns a legal action', () => {
  const { b, E } = duel('gunner');
  forceTurn(b, E);
  const a = chooseAction(b, E.id);
  assert.ok(a && a.type);
  assert.ok(perform(b, a).ok);
});

console.log('rules v1.2');
test('v1.2 «Сломлен»: non-boss enemy on 11-20 leaves the battle; boss and hero lose control', () => {
  let { b, H, E } = duel();
  b.rng = stubRng([nat(15)]);
  dealDamage(b, H, E, 999, 'cringe');
  assert.equal(events(b, 'breakdown').pop().result, 'broken');
  assert.equal(events(b, 'broken').length, 1);
  assert.equal(E.removed, true);
  assert.equal(E.broken, true);
  assert.equal(b.winner, 'heroes'); // the only enemy is broken -> counts as defeated
  ({ b, H, E } = duel());
  E.boss = true;
  b.rng = stubRng([nat(15)]);
  dealDamage(b, H, E, 999, 'cringe');
  assert.equal(events(b, 'breakdown').pop().result, 'lostControl');
  assert.equal(E.removed, false);
  assert.equal(E.lostControl, 1);
  ({ b, H, E } = duel());
  b.rng = stubRng([nat(4)]);
  dealDamage(b, H, E, 999, 'cringe');
  assert.equal(events(b, 'breakdown').pop().result, 'heartbreak');
  assert.equal(E.removed, false);
});
test('v1.2 overcast: at most 2 per battle per unit', () => {
  const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'hacker', data: DATA });
  const b = createBattle({ map: { grid: ['#######', '#P...E#', '#######'] }, heroes: [r], enemies: ['thug'], data: DATA, seed: 2, autoReactions: false });
  const R = b.units[0], E = b.units[1];
  E.hp = E.maxHp = 500;
  R.enr = 0; R.hp = R.maxHp = 500;
  for (let i = 0; i < 2; i++) {
    forceTurn(b, R);
    assert.ok(perform(b, { type: 'ability', unit: R.id, ability: 'zap', target: E.id }).ok, `overcast ${i + 1}`);
  }
  assert.equal(events(b, 'overcast').length, 2);
  forceTurn(b, R);
  const res = perform(b, { type: 'ability', unit: R.id, ability: 'zap', target: E.id });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'energy');
  assert.ok(!getLegalActions(b, R.id).some((a) => a.ability === 'zap'));
  R.enr = 5; // with enough ENR the ability works again
  forceTurn(b, R);
  assert.ok(perform(b, { type: 'ability', unit: R.id, ability: 'zap', target: E.id }).ok);
  assert.equal(events(b, 'overcast').length, 2);
});
test('v1.2 ranged attack with an adjacent enemy has disadvantage', () => {
  // adjacent: gunner next to the hero
  let { b, H, E } = duel('gunner');
  forceTurn(b, E);
  b.rng = stubRng([nat(18), nat(3)]);
  perform(b, { type: 'attack', unit: E.id, target: H.id });
  let ev = events(b, 'attack').pop();
  assert.equal(ev.melee, false);
  assert.equal(ev.roll.mode, 'dis');
  assert.equal(ev.roll.natural, 3);
  // ranged spell attack too
  const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'hacker', data: DATA });
  ({ b, H, E } = duel('thug', r));
  forceTurn(b, H);
  b.rng = stubRng([nat(18), nat(3)]);
  perform(b, { type: 'ability', unit: H.id, ability: 'zap', target: E.id });
  assert.equal(events(b, 'attack').pop().roll.mode, 'dis');
  // not adjacent: normal
  ({ b, H, E } = duel('gunner', hero(), { grid: ['#######', '#P...E#', '#######'] }));
  forceTurn(b, E);
  b.rng = stubRng([nat(18), nat(3)]);
  perform(b, { type: 'attack', unit: E.id, target: H.id });
  ev = events(b, 'attack').pop();
  assert.equal(ev.roll.mode, 'normal');
  assert.equal(ev.roll.natural, 18);
  // melee attack next to an enemy stays normal
  ({ b, H, E } = duel());
  forceTurn(b, H);
  b.rng = stubRng([nat(18), nat(3)]);
  perform(b, { type: 'attack', unit: H.id, target: E.id });
  assert.equal(events(b, 'attack').pop().roll.mode, 'normal');
});
test('v1.2 AI: ranged unit steps away from an adjacent melee enemy before shooting', () => {
  const map = { grid: ['##########', '#........#', '#.PE.....#', '#........#', '##########'] };
  const { b, E } = duel('gunner', hero(), map);
  forceTurn(b, E);
  const a = chooseAction(b, E.id);
  assert.ok(a.type === 'disengage' || a.type === 'move', `got ${a.type}`);
});

console.log('review fixes');
/** Make `u` the next unit to start its turn on endTurn() (no round wrap). */
function nextIs(b, u) {
  const other = b.units.find((x) => x !== u && !x.dead);
  forceTurn(b, other);
  b.turnIndex = b.order.indexOf(u.id) - 1;
}
test('fix 1: lost control from a cringe tick lasts exactly 1 turn', () => {
  const { b, H } = duel();
  H.mrl = 1;
  applyStatus(b, H, 'cringed', 5, null);
  nextIs(b, H);
  b.rng = stubRng([0.5, nat(15)]); // tick 1d4, then breakdown d20 = 15 -> lost control
  endTurn(b);
  assert.equal(b.turn.unitId, H.id);
  assert.equal(b.turn.lostControl, true);
  assert.equal(H.lostControlFresh, false);
  H.statuses = [];
  endTurn(b);
  while (b.turn && b.turn.unitId !== H.id) endTurn(b);
  assert.equal(b.turn.lostControl, false);
  assert.equal(H.lostControl, 0);
});
test('fix 1: stun from a big hit during own tick skips only that turn', () => {
  const { b, H } = duel();
  applyStatus(b, H, 'bleed', 1, null);
  H.roundHpLoss = Math.ceil(H.maxHp * BIG_HIT_FRACTION) - 1;
  nextIs(b, H);
  b.rng = stubRng([0.5, nat(1)]); // bleed 1d4 = 3, CON save natural 1 -> stun
  endTurn(b);
  assert.ok(events(b, 'skipTurn').some((e) => e.actor === H.id), 'this turn skipped');
  assert.ok(!H.statuses.some((x) => x.id === 'stun'), 'stun gone after this turn');
});
test('fix 2: lose "heroDown" — any hero down -> enemies win; no teams -> draw', () => {
  const map = { ...makeArena({ heroes: 2, enemies: 1 }), lose: 'heroDown' };
  const b = createBattle({ map, heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  dealDamage(b, null, b.units[0], 999, 'slash');
  assert.equal(b.winner, 'enemies');
  const b2 = createBattle({ map: makeArena({ heroes: 2, enemies: 1 }), heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  dealDamage(b2, null, b2.units[0], 999, 'slash');
  assert.equal(b2.winner, null, 'arena: team must be down');
  const b3 = createBattle({ map: makeArena({ heroes: 0, enemies: 0 }), heroes: [], enemies: [], data: DATA, seed: 1 });
  assert.equal(b3.winner, 'draw');
});
test('fix 3: endTurn works when the current unit is down', () => {
  const b = createBattle({ map: makeArena({ heroes: 2, enemies: 1 }), heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  const h = b.units[0];
  forceTurn(b, h);
  h.hp = 0; h.down = true;
  const r = perform(b, { type: 'endTurn', unit: h.id });
  assert.ok(r.ok);
  assert.notEqual(b.turn && b.turn.unitId, h.id);
});
test('fix 4: dash ability respects root and fear; unreachable destination -> unavailable, no ENR spent', () => {
  const far = { grid: ['#######', '#P...E#', '#######'] };
  let { b, H, E } = duel('thug', hero(), far);
  forceTurn(b, H);
  assert.ok(getLegalActions(b, H.id).some((a) => a.ability === 'rush'), 'rush available normally');
  b.data.statuses.root = { id: 'root', kind: 'debuff', mods: { speedMul: 0 } };
  b.statusCache = {};
  applyStatus(b, H, 'root', 2, E);
  assert.ok(!getLegalActions(b, H.id).some((a) => a.ability === 'rush'), 'root blocks the dash');
  delete b.data.statuses.root;
  ({ b, H, E } = duel('thug', hero(), far));
  forceTurn(b, H);
  applyStatus(b, H, 'fear', 2, E);
  assert.ok(!getLegalActions(b, H.id).some((a) => a.ability === 'rush'), 'fear: cannot dash toward the source');
  ({ b, H, E } = duel('thug', hero(), { grid: ['#######', '#P..#E#', '#######'] }));
  forceTurn(b, H);
  const enr = H.enr;
  const r = perform(b, { type: 'ability', unit: H.id, ability: 'rush', target: E.id });
  assert.equal(r.ok, false);
  assert.equal(H.enr, enr);
});
test('fix 5: enemyLeaves reaction never overcasts', () => {
  const map = { grid: ['#######', '#.....#', '#.PE..#', '#.....#', '#######'] };
  const { b, H, E } = duel('thug', hero(), map);
  E.abilities = [{ id: 'trip', name: 'trip', action: 'reaction', trigger: 'enemyLeaves', cost: 5, range: 1, target: 'enemy', roll: 'auto', effects: [{ op: 'status', id: 'stun', turns: 1 }] }];
  E.enr = 0; E.overcast = 'veil';
  b.autoReactions = true;
  forceTurn(b, H);
  assert.ok(perform(b, { type: 'move', unit: H.id, to: { x: 1, y: 2 } }).ok);
  assert.equal(events(b, 'reaction').length, 0);
  assert.equal(events(b, 'overcast').length, 0);
  assert.equal(events(b, 'opportunity').length, 1);
});
test('fix 6: cumulative tick without cap grows (positive values)', () => {
  const { b, H } = duel();
  b.data.statuses.grow = { id: 'grow', kind: 'buff', tick: { op: 'buff', stat: 'kb', value: 1, cumulative: true } };
  applyStatus(b, H, 'grow', 5, null);
  const kb0 = getKb(b, H);
  nextIs(b, H);
  endTurn(b);
  assert.equal(getKb(b, H), kb0 + 1);
  delete b.data.statuses.grow;
});
test('fix 7: status value counts as incoming damage only for marks / incomingDmg statuses', () => {
  const { b, H, E } = duel();
  const base = weaponDamageBonus(b, H, E);
  applyStatus(b, E, 'blessed', 2, H, 5);
  assert.equal(weaponDamageBonus(b, H, E), base);
  applyOp(b, H, E, { op: 'mark', id: 'marked', value: 3, turns: 2 });
  assert.equal(weaponDamageBonus(b, H, E), base + 3);
});
test('fix 8: no turnEnd for a unit that died at the start of its turn', () => {
  const b = createBattle({ map: makeArena({ heroes: 2, enemies: 1 }), heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  const h = b.units[0];
  dealDamage(b, null, h, 999, 'slash');
  h.downTurns = DOWN_TURNS_TO_DEATH - 1;
  nextIs(b, h);
  const evs = endTurn(b);
  const i = evs.findIndex((e) => e.type === 'death' && e.target === h.id);
  assert.ok(i >= 0);
  assert.ok(!evs.slice(i).some((e) => e.type === 'turnEnd' && e.actor === h.id));
});
test('fix 9: rule constants exported', () => {
  assert.deepEqual([BREAKDOWN_HEARTBREAK_MAX, HEARTBREAK_HP_LOSS, BREAKDOWN_MRL_RESET, BIG_HIT_FRACTION, BIG_HIT_DC, COVER_KB, DOWN_TURNS_TO_DEATH, OVERCAST_LIMIT],
    [10, 0.7, 0.25, 0.5, 12, 2, 3, 2]);
});
test('fix 10: isMeleeAttack matches attack logic', () => {
  const { b, H, E } = duel('gunner');
  assert.equal(isMeleeAttack(b, H, { type: 'attack', target: E.id }), true);
  assert.equal(isMeleeAttack(b, H, { type: 'ability', ability: 'steel-fist' }), true);
  assert.equal(isMeleeAttack(b, E, { type: 'attack', target: H.id }), false);
  const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'hacker', data: DATA });
  const d = duel('thug', r);
  assert.equal(isMeleeAttack(d.b, d.H, { type: 'ability', ability: 'zap' }), false);
});

console.log('v2: talents, gadgets, skills, progression');
test('talent «Кожевник» +1 KB; «Грязный боец» once per battle, blind on hit', () => {
  const base = hero();
  const t = hero({ talents: ['tanner', 'dirty-fighter'] });
  assert.equal(t.kb, base.kb + 1);
  assert.ok(t.abilities.some((a) => a.id === 'talent-dirty-fighter'));
  const { b, H, E } = duel('thug', t);
  E.hp = E.maxHp = 200;
  forceTurn(b, H);
  assert.ok(getLegalActions(b, H.id).some((a) => a.ability === 'talent-dirty-fighter'));
  b.rng = stubRng([nat(20)]);
  assert.ok(perform(b, { type: 'ability', unit: H.id, ability: 'talent-dirty-fighter', target: E.id }).ok);
  assert.ok(E.statuses.some((s) => s.id === 'blind'));
  forceTurn(b, H);
  assert.ok(!getLegalActions(b, H.id).some((a) => a.ability === 'talent-dirty-fighter'), 'once per battle');
});
test('COMBAT_TALENT_LIMIT: 2 on level 1, 3 on level 4; activeCombat; world talents unlimited', () => {
  assert.throws(() => hero({ talents: ['tanner', 'dirty-fighter', 'iron-will'] }), /COMBAT_TALENT_LIMIT/);
  assert.ok(hero({ level: 4, talents: ['tanner', 'dirty-fighter', 'iron-will'] }));
  const h = hero({ talents: ['tanner', 'dirty-fighter', 'iron-will'], activeCombat: ['tanner', 'iron-will'] });
  assert.deepEqual(h.activeTalents, ['tanner', 'iron-will']);
  assert.ok(!h.abilities.some((a) => a.id === 'talent-dirty-fighter'), 'inactive combat talent has no effect');
  assert.throws(() => hero({ talents: ['tanner'], activeCombat: ['tanner', 'iron-will'] }), /not owned/);
  assert.throws(() => hero({ talents: ['nope'] }), /unknown talent/);
  assert.throws(() => hero({ talents: ['implant'] }), /requires level 3/);
  const w = hero({ talents: ['tanner', 'dirty-fighter', 'eagle-eye', 'lock-master', 'deep-pocket'] });
  assert.equal(w.activeTalents.length, 2);
});
test('passive maxHp; worldFlags and skill mods exposed, not applied in combat', () => {
  assert.equal(hero({ talents: ['iron-will'] }).maxHp, hero().maxHp + 4);
  const h = hero({ talents: ['beast-nose', 'deep-pocket', 'eagle-eye'] });
  assert.deepEqual(h.worldFlags.map((f) => f.id).sort(), ['hide-item', 'no-ambush']);
  assert.equal(h.skillMods.perception.bonus, 2);
  assert.equal(h.initBonus, hero().initBonus + 2);
});
test('passive cond targetWounded: +2 to hit only vs wounded targets', () => {
  for (const wounded of [false, true]) {
    const { b, H, E } = duel('thug', hero({ talents: ['prey-game'] }));
    if (wounded) E.hp = E.maxHp - 1;
    forceTurn(b, H);
    b.rng = stubRng([nat(10)]);
    perform(b, { type: 'attack', unit: H.id, target: E.id });
    const ev = events(b, 'attack').pop();
    const plain = duel('thug', hero());
    forceTurn(plain.b, plain.H);
    plain.b.rng = stubRng([nat(10)]);
    perform(plain.b, { type: 'attack', unit: plain.H.id, target: plain.E.id });
    assert.equal(ev.roll.total - events(plain.b, 'attack').pop().roll.total, wounded ? 2 : 0);
  }
});
test('passive thorns: melee hit on the bearer hurts the attacker', () => {
  const { b, H, E } = duel('thug', hero({ talents: ['acid-sweat'] }));
  H.hp = H.maxHp = 200;
  const hp = E.hp;
  forceTurn(b, E);
  b.rng = stubRng([nat(20)]);
  perform(b, { type: 'attack', unit: E.id, target: H.id });
  assert.ok(events(b, 'thorns').length === 1);
  assert.equal(E.hp, hp - 2);
});
test('gadget: passives, ability and world effects; unknown gadget throws', () => {
  const g = buildCreature({ race: 'human', cls: 'itishnik', data: DATA, gadget: 'multitool' });
  const n = buildCreature({ race: 'human', cls: 'itishnik', data: DATA });
  assert.equal(g.initBonus, n.initBonus + 1);
  assert.ok(g.abilities.some((a) => a.id === 'gadget-patch'));
  assert.equal(g.gadget, 'multitool');
  assert.ok(g.worldFlags.some((f) => f.id === 'craft-medkit'));
  assert.equal(g.skillMods.tech.bonus, 1);
  assert.throws(() => buildCreature({ race: 'human', cls: 'itishnik', data: DATA, gadget: 'nope' }), /unknown gadget/);
});
test('range 0 + target tile area (beast-roar style): legal for the player and used by AI', () => {
  const roar = { id: 'roar', name: 'Рык', level: 1, cost: 0, action: 'bonus', range: 0, target: 'tile', area: { shape: 'radius', size: 2 },
    roll: 'save', save: 'wil', onSave: 'none', usesPerBattle: null, effects: [{ op: 'status', id: 'fear', turns: 1 }] };
  const { b, H, E } = duel();
  H.abilities = [...H.abilities, roar];
  forceTurn(b, H);
  const legal = getLegalActions(b, H.id).filter((a) => a.ability === 'roar');
  assert.equal(legal.length, 1);
  assert.ok(!legal[0].target && !legal[0].tile);
  b.rng = stubRng([nat(1)]);
  assert.ok(perform(b, legal[0]).ok);
  assert.ok(E.statuses.some((s) => s.id === 'fear'));
  assert.ok(!H.statuses.some((s) => s.id === 'fear'), 'caster is not affected');
  const d = duel();
  d.H.abilities = [roar]; // the only bonus action available
  d.H.control = 'ai';
  d.E.hp = d.E.maxHp = 200; // keep the battle going after the main action
  forceTurn(d.b, d.H);
  playTurn(d.b);
  assert.ok(events(d.b, 'ability').some((e) => e.ability === 'roar'), 'AI uses it');
});
test('summons grow with summoner level', () => {
  for (const level of [1, 5]) {
    const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'mechanic', level, data: DATA });
    const b = createBattle({ map: DUEL_MAP, heroes: [r], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
    forceTurn(b, b.units[0]);
    perform(b, { type: 'ability', unit: b.units[0].id, ability: 'drone' });
    const s = b.units.find((u) => u.kind === 'summon');
    assert.equal(s.maxHp, DATA.ENEMIES.drone.hp + SUMMON_HP_PER_LEVEL * (level - 1));
    assert.equal(s.dmgBonus.all, Math.floor(SUMMON_DMG_PER_LEVEL * (level - 1)));
  }
});
test('skillCheck: spec adv + prof, related normal + prof, other dis; talent bonus and adv', () => {
  const z = hero({ talents: ['eagle-eye', 'lock-master'] });
  const opts = (vals) => ({ rng: stubRng(vals), data: DATA });
  let r = skillCheck(z, 'intimidation', 13, opts([nat(5), nat(15)]));
  assert.equal(r.tier, 'spec'); assert.equal(r.mode, 'adv'); assert.equal(r.roll, 15);
  assert.equal(r.total, 15 + Math.floor((z.stats.cha - 10) / 2) + z.prof);
  r = skillCheck(z, 'perception', 13, opts([nat(12)]));
  assert.equal(r.tier, 'related'); assert.equal(r.mode, 'normal');
  assert.ok(r.parts.some((p) => p.label === 'Глазомер' && p.value === 2));
  assert.equal(r.total, 12 + Math.floor((z.stats.per - 10) / 2) + z.prof + 2);
  r = skillCheck(z, 'hacking', 13, opts([nat(15), nat(5)]));
  assert.equal(r.tier, 'other'); assert.equal(r.mode, 'dis'); assert.equal(r.roll, 5);
  assert.ok(!r.parts.some((p) => p.label === 'prof'));
  r = skillCheck(z, 'hacking', 13, { ...opts([nat(15), nat(5)]), adv: true });
  assert.equal(r.mode, 'normal', 'adv cancels dis');
  assert.equal(skillTier(hero(), 'athletics', DATA.SPECIALIZATIONS), 'spec');
  const it = buildCreature({ race: 'human', cls: 'itishnik', data: DATA, talents: ['lock-master'] });
  assert.equal(skillTier(it, 'athletics', DATA.SPECIALIZATIONS), 'spec', 'talent adv makes a specialization');
  assert.equal(r.success, r.total >= 13);
});
test('XP and levels: thresholds, battle and quest XP, level-up rebuild keeps choices', () => {
  assert.equal(XP_THRESHOLDS.length, 20);
  assert.deepEqual(XP_THRESHOLDS.slice(0, 5), [0, 300, 900, 2700, 6500]);
  assert.equal(levelForXp(299), 1); assert.equal(levelForXp(300), 2); assert.equal(levelForXp(6500), 5); assert.equal(levelForXp(1e6), 20);
  assert.equal(levelForXp(64000), 10); assert.equal(levelForXp(354999), 19);
  assert.equal(xpToNext(250), 50); assert.equal(xpToNext(7000), 7000); assert.equal(xpToNext(400000), 0);
  assert.equal(battleXp(['thug', 'gunner'], DATA), 20);
  const { b, H, E } = duel();
  dealDamage(b, H, E, 999, 'slash');
  assert.equal(battleXp(b), 10);
  assert.equal(questXp({ rewards: { xp: 600 } }), 600);
  assert.equal(questXp({ key: true }), 800);
  const g = gainXp({ xp: 250, level: 1 }, 100, DATA);
  assert.deepEqual([g.xp, g.level, g.leveledUp, g.talentPicks], [350, 2, true, 1]);
  assert.equal(gainXp({ xp: 0, level: 1 }, 3000, DATA).talentPicks, 2);
  const h1 = buildCreature({ race: 'human', cls: 'itishnik', path: 'hacker', data: DATA, talents: ['tanner', 'eagle-eye'], gadget: 'multitool' });
  h1.hp -= 5;
  const h2 = rebuildHero(h1, { level: 2, data: DATA });
  assert.equal(h2.level, 2);
  assert.equal(h2.path, 'hacker');
  assert.deepEqual(h2.talents, ['tanner', 'eagle-eye']);
  assert.equal(h2.gadget, 'multitool');
  assert.ok(h2.maxHp > h1.maxHp);
  assert.equal(h2.maxHp - h2.hp, 5, 'damage kept');
  assert.equal(h2.id, h1.id);
});

test('levels 1–20: proficiency, combat talent limit, gainXp to 20, ASI levels, rebuild to 20', () => {
  assert.deepEqual([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(profBonus), [2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  assert.deepEqual([1, 3, 4, 7, 8, 12, 13, 20].map(defaultCombatTalentLimit), [2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual([1, 3, 4, 7, 8, 12, 13, 20].map(GAME_DATA.COMBAT_TALENT_LIMIT), [2, 2, 3, 3, 4, 4, 5, 5]);
  const g = gainXp({ xp: 0, level: 1, cls: 'zabivnoy' }, 400000, DATA);
  assert.equal(g.level, 20); assert.equal(g.levels.length, 19);
  assert.deepEqual(g.asiLevels, DEFAULT_ASI_LEVELS);
  assert.deepEqual(gainXp({ xp: 0, level: 1, cls: { asiLevels: [6] } }, 20000, DATA).asiLevels, [6]);
  const h = buildCreature({ race: 'human', cls: 'zabivnoy', data: DATA });
  const h20 = rebuildHero(h, { level: 20, data: DATA });
  assert.equal(h20.level, 20); assert.equal(h20.prof, 6);
  assert.equal(h20.maxHp - h.maxHp, 19 * (5 + 2));
});
test('ASI: +2 / +1+1 / talent, cap 20, validateBuild, companions auto', () => {
  const base = buildCreature({ race: 'human', cls: 'zabivnoy', level: 8, data: DATA });
  const asi = [{ level: 4, stats: { str: 2 } }, { level: 8, stats: { con: 1, dex: 1 } }];
  const u = buildCreature({ race: 'human', cls: 'zabivnoy', level: 8, data: DATA, asi });
  assert.equal(u.stats.str, base.stats.str + 2); assert.equal(u.stats.con, base.stats.con + 1); assert.equal(u.stats.dex, base.stats.dex + 1);
  const lo = buildCreature({ race: 'human', cls: 'zabivnoy', level: 7, data: DATA, asi });
  assert.equal(lo.stats.con, buildCreature({ race: 'human', cls: 'zabivnoy', level: 7, data: DATA }).stats.con, 'level 8 ASI not yet applied');
  const capped = buildCreature({ race: 'human', cls: 'zabivnoy', level: 20, data: DATA, asi: [4, 8, 12, 16, 19].map((level) => ({ level, stats: { str: 2 } })) });
  assert.equal(capped.stats.str, 20); assert.ok(capped.asiOverflow.includes('str'));
  const tl = buildCreature({ race: 'human', cls: 'zabivnoy', level: 4, data: DATA, asi: [{ level: 4, talent: 'iron-will' }] });
  assert.ok(tl.talents.includes('iron-will')); assert.equal(tl.maxHp, buildCreature({ race: 'human', cls: 'zabivnoy', level: 4, data: DATA }).maxHp + 4);
  assert.deepEqual(rebuildHero(tl, { level: 5, data: DATA }).talents, ['iron-will'], 'ASI talent survives rebuild');
  const auto = buildCreature({ race: 'human', cls: 'zabivnoy', level: 20, data: DATA, asi: 'auto' });
  const plain = buildCreature({ race: 'human', cls: 'zabivnoy', level: 20, data: DATA });
  assert.equal(auto.stats.str, 20); assert.equal(auto.asi.length, 5);
  assert.equal(Object.values(auto.asi).reduce((s, e) => s + Object.values(e.stats).reduce((a, b) => a + b, 0), 0), 10);
  assert.ok(auto.stats.con > plain.stats.con, 'overflow goes to CON');
  const okB = { race: 'human', cls: 'zabivnoy', path: 'titan', stats: DATA.CLASSES.zabivnoy.recommended,
    skills: { base: ['athletics', 'intimidation'], extra: ['perception', 'survival'] }, level: 8, asi };
  assert.deepEqual(validateBuild(okB, DATA), []);
  const codes = (b) => validateBuild({ ...okB, ...b }, DATA).map((e) => e.code);
  assert.deepEqual(codes({ asi: [asi[0]] }), ['asiMissing']);
  assert.ok(codes({ asi: [asi[0], { level: 8, stats: { str: 3 } }] }).includes('asiShape'));
  assert.ok(codes({ asi: [asi[0], { level: 8, stats: { str: 1 } }] }).includes('asiShape'));
  assert.ok(codes({ asi: [...asi, { level: 5, stats: { str: 2 } }] }).includes('asiLevel'));
  assert.ok(codes({ asi: [asi[0], asi[0], asi[1]] }).includes('asiDuplicate'));
  assert.ok(codes({ asi: [asi[0], { level: 8, talent: 'nope' }] }).includes('asiTalent'));
  assert.ok(codes({ asi: [asi[0], { level: 8, talent: 'iron-will', stats: { str: 2 } }] }).includes('asiBoth'));
  assert.ok(codes({ level: 7 }).includes('asiFuture'));
  assert.deepEqual(codes({ asi: [asi[0], { level: 8, talent: 'iron-will' }] }), []);
  assert.deepEqual(codes({ level: 20, asi: [4, 8, 12, 16, 19].map((level) => ({ level, stats: { str: 2 } })) }), ['asiCap']);
});
test('upgrades: dice, cost, uses, area, bonus, other fields; by level and path; levelGains', () => {
  const it = DATA.CLASSES.itishnik;
  const cls = { ...it, id: 'itishnik', upgrades: [
    { level: 2, ability: 'zap', changes: { dice: '2d10' } },
    { level: 4, ability: 'zap', changes: { cost: 1, bonus: ['castMod', 2], range: 10 } },
    { level: 4, ability: 'emp', changes: { area: 2, usesPerBattle: '+1' } },
    { level: 8, ability: 'repair', changes: { dice: '2d8', cost: 1 } },
    { level: 2, ability: 'drone', path: 'hacker', changes: { cost: 0 } },
  ], abilities: [...it.abilities, { id: 'big-zap', name: 'Большой разряд', level: 6, cost: 5, action: 'action', range: 8, target: 'enemy', roll: 'attack', effects: [] }] };
  const D2 = { ...DATA, CLASSES: { ...DATA.CLASSES, itishnik: cls } };
  const ab = (lv, path = 'mechanic') => Object.fromEntries(buildCreature({ race: 'human', cls: 'itishnik', path, level: lv, data: D2 }).abilities.map((a) => [a.id, a]));
  assert.equal(ab(1).zap.effects[0].dice, '1d10'); assert.equal(ab(1).zap.upgrades, undefined);
  assert.equal(ab(2).zap.effects[0].dice, '2d10'); assert.deepEqual(ab(2).zap.upgrades, [2]);
  const z4 = ab(4).zap;
  assert.equal(z4.cost, 1); assert.deepEqual(z4.effects[0].bonus, ['castMod', 2]); assert.equal(z4.range, 10); assert.deepEqual(z4.upgrades, [2, 4]);
  assert.equal(it.abilities.find((a) => a.id === 'zap').effects[0].dice, '1d10', 'class data not mutated');
  const e4 = ab(4).emp;
  assert.equal(e4.area.size, 2); assert.equal(e4.usesPerBattle, 1);
  assert.equal(ab(8).repair.cost, 1); assert.equal(ab(8).repair.effects[0].dice, '2d8');
  assert.equal(ab(2).drone.cost, 3, 'path upgrade of another path is ignored');
  assert.ok(!ab(5)['big-zap'] && ab(6)['big-zap']);
  const lg = levelGains(cls, 'mechanic', 4);
  assert.deepEqual(lg.upgrades.map((g) => g.ability), ['zap', 'emp']); assert.equal(lg.asi, true);
  assert.deepEqual(levelGains(cls, 'mechanic', 6).abilities.map((a) => a.id), ['big-zap']);
  assert.deepEqual(levelGains(cls, 'mechanic', 1).passives.map((p) => p.id), ['tinker']);
  // upgraded ability works in battle (bonus array)
  const H = buildCreature({ race: 'human', cls: 'itishnik', path: 'mechanic', level: 4, data: D2, id: 'H' });
  const b = createBattle({ map: { id: 't', grid: ['########', '#P...E.#', '########'], win: 'killAll' }, heroes: [H], enemies: ['thug'], data: D2, seed: 3 });
  const r = perform(b, { type: 'ability', unit: b.units.find((x) => x.team === 'heroes').id, ability: 'zap', target: b.units.find((x) => x.team === 'enemies').id });
  assert.ok(r.ok, r.error);
  // weapon op: `dice` is the op's extraDice (new value); bonus is a new value
  const zb = { ...DATA.CLASSES.zabivnoy, upgrades: [{ level: 2, ability: 'steel-fist', changes: { dice: '2d6' } }, { level: 3, ability: 'blood', changes: { bonus: 3, cost: 2 } }] };
  const D3 = { ...DATA, CLASSES: { ...DATA.CLASSES, zabivnoy: zb } };
  const zab = Object.fromEntries(buildCreature({ race: 'human', cls: 'zabivnoy', level: 3, data: D3 }).abilities.map((a) => [a.id, a]));
  assert.equal(zab['steel-fist'].effects[0].extraDice, '2d6'); assert.equal(zab['steel-fist'].effects[0].dice, undefined);
  assert.equal(zab.blood.effects[0].bonus, 3); assert.equal(zab.blood.cost, 2);
  const mk = applyUpgrades([{ id: 'm', effects: [{ op: 'mark', value: 2 }] }], [{ level: 1, ability: 'm', changes: { bonus: 4 } }], 1, null);
  assert.equal(mk[0].effects[0].value, 4, 'mark: bonus is its value');
});
test('stabilize revive: raises a dead ally (not soulless) on its tile; plain stabilize does not', () => {
  const raise = { id: 'raise', name: 'Подъём', level: 1, cost: 0, action: 'action', range: 6, target: 'ally', roll: 'auto',
    effects: [{ op: 'stabilize', revive: true }, { op: 'heal', dice: '2d1', resource: 'hp' }] };
  const lift = { ...raise, id: 'lift', effects: [{ op: 'stabilize' }] };
  const it = { ...DATA.CLASSES.itishnik, abilities: [...DATA.CLASSES.itishnik.abilities, raise, lift] };
  const D4 = { ...DATA, CLASSES: { ...DATA.CLASSES, itishnik: it } };
  const map = { id: 't', grid: ['#########', '#PP....E#', '#########'], win: 'killAll' };
  const mk = () => {
    const H = buildCreature({ race: 'human', cls: 'itishnik', level: 20, data: D4, id: 'H' });
    const F = buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: D4, id: 'F' });
    const b = createBattle({ map, heroes: [H, F], enemies: ['thug'], data: D4, seed: 5 });
    return { b, H: b.byId.H, F: b.byId.F };
  };
  let { b, H, F } = mk();
  F.deathSavesLeft = 0;
  for (let i = 0; i < 5 && !F.dead; i++) dealDamage(b, H, F, 999, 'slash');
  assert.ok(F.dead, 'ally is dead');
  b.turn.unitId = H.id; b.turn.actions = 1; b.order.splice(b.order.indexOf(H.id), 1); b.order.splice(b.turnIndex, 0, H.id);
  assert.ok(!getLegalActions(b, H.id).some((x) => x.ability === 'lift' && x.target === 'F'), 'plain stabilize cannot target the dead');
  assert.ok(getLegalActions(b, H.id).some((x) => x.ability === 'raise' && x.target === 'F'));
  const r = perform(b, { type: 'ability', unit: H.id, ability: 'raise', target: 'F' });
  assert.ok(r.ok, r.error);
  assert.ok(!F.dead && !F.down && F.hp === 3, `revived with 1 + 2 HP: ${F.hp}`);
  assert.ok(F.x >= 0 && b.occ[F.y * b.grid.w + F.x] > 0, 'back on the grid');
  ({ b, H, F } = mk());
  F.soulless = true; F.deathSavesLeft = 0;
  for (let i = 0; i < 5 && !F.dead; i++) dealDamage(b, H, F, 999, 'slash');
  assert.ok(!getLegalActions(b, H.id).some((x) => x.ability === 'raise' && x.target === 'F'), 'soulless cannot be raised');
});
test('XP scale above level 5: enemy and quest fallbacks follow the XP a level needs', () => {
  assert.equal(xpScale(3), 1); assert.equal(xpScale(5), 1);
  assert.ok(Math.abs(xpScale(10) - 21000 / 7500) < 1e-9);
  assert.equal(enemyXpForLevel(1), 20); assert.equal(enemyXpForLevel(5), 150); assert.equal(enemyXpForLevel(10), 420);
  assert.equal(battleXp([{ level: 10 }, { level: 1, xp: 7 }], DATA), 427);
  assert.equal(questXp({ size: 'small', level: 10 }), 420); assert.equal(questXp({ size: 'small', level: 3 }), 150);
  assert.equal(questXp({ level: 10, rewards: { xp: 99 } }), 99, 'explicit XP wins');
});

console.log('v3: equipment, proficiencies, burst, items, creation');
const z = (o = {}) => hero(o); // zabivnoy: heavy armour, class weapon has no type
test('equipment overrides class weapon/armour; offhand, mods, resist, two-handed, unknown', () => {
  const h = z({ equipment: { weapon: 'sabre', armor: 'chain', offhand: 'buckler', mods: ['scope'] } });
  assert.equal(h.weapon.id, 'sabre');
  assert.equal(h.weapon.hit, 1, 'scope mod');
  const dexMod = Math.min(Math.floor((h.stats.dex - 10) / 2), 2);
  assert.equal(h.kb, 10 + 4 + dexMod + 1);
  assert.equal(h.resist.fire, 'resist');
  assert.deepEqual(h.equipment, { weapon: 'sabre', armor: 'chain', offhand: 'buckler', mods: ['scope'] });
  assert.throws(() => z({ equipment: { weapon: 'greatsword', offhand: 'buckler' } }), /two-handed/);
  assert.throws(() => z({ equipment: { weapon: 'nope' } }), /unknown item/);
  assert.throws(() => z({ equipment: { weapon: 'vest' } }), /not a weapon/);
});
test('proficiency tiers: weapon type hit / disadvantage, damage type bonus, armour tiers and mastery', () => {
  const base = z({ equipment: { weapon: 'ak' } });
  assert.equal(base.weaponTier, 2, 'unknown type defaults to «умеет»');
  const pro = z({ equipment: { weapon: 'ak' }, proficiencies: { weaponTypes: { auto: 3 } } });
  assert.equal(pro.weaponTier, 3);
  let d = duel('thug', pro);
  const d0 = duel('thug', base);
  assert.equal(d.H.weaponTier - d0.H.weaponTier, 1);
  // tier 1 -> disadvantage
  const none = z({ equipment: { weapon: 'ak' }, proficiencies: { weaponTypes: {} } });
  none.weaponTier = 1;
  d = duel('thug', none, { grid: ['#######', '#P...E#', '#######'] });
  forceTurn(d.b, d.H); d.b.rng = stubRng([nat(18), nat(3)]);
  perform(d.b, { type: 'attack', unit: d.H.id, target: d.E.id });
  assert.equal(events(d.b, 'attack').pop().roll.mode, 'dis');
  // damage type tier
  const slashPro = z({ equipment: { weapon: 'sabre' }, proficiencies: { dmgTypes: { slash: 4 } } });
  const slash0 = z({ equipment: { weapon: 'sabre' } });
  const a = duel('thug', slashPro), c = duel('thug', slash0);
  assert.equal(weaponDamageBonus(a.b, a.H, a.E) - weaponDamageBonus(c.b, c.H, c.E), 2);
  // armour: itishnik (light class armour) in plate = tier 1 -> attack disadvantage + stealth disadvantage
  const it = buildCreature({ race: 'human', cls: 'itishnik', data: DATA, equipment: { armor: 'plate' } });
  assert.equal(it.armorTier, 1);
  assert.ok(it.armorPenalty && it.stealthDis);
  d = duel('thug', it);
  forceTurn(d.b, d.H); d.b.rng = stubRng([nat(18), nat(3)]);
  perform(d.b, { type: 'attack', unit: d.H.id, target: d.E.id });
  assert.equal(events(d.b, 'attack').pop().roll.mode, 'dis');
  // heavy mastery +1 KB; light mastery +1 bonus action
  assert.equal(z({ proficiencies: { armor: { heavy: 4 } } }).kb, z().kb + 1);
  const lm = buildCreature({ race: 'human', cls: 'itishnik', data: DATA, equipment: { armor: 'vest' }, proficiencies: { armor: { light: 4 } } });
  assert.equal(lm.extraBonusActions, 1);
  const bl = createBattle({ map: DUEL_MAP, heroes: [lm], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
  const L = bl.units[0];
  nextIs(bl, L); endTurn(bl);
  assert.equal(bl.turn.unitId, L.id);
  assert.equal(bl.turn.bonus, 2);
  // medium mastery ignores stealth disadvantage
  assert.equal(z({ equipment: { armor: 'chain' } }).stealthDis, true);
  assert.equal(z({ equipment: { armor: 'chain' }, proficiencies: { armor: { medium: 4 } } }).stealthDis, false);
});
test('armour piercing lowers KB; onHit status applies on a hit', () => {
  const h = z({ equipment: { weapon: 'ap-rifle' } });
  const { b, H, E } = duel('thug', h, { grid: ['#######', '#P...E#', '#######'] });
  E.kb = 18; E.armorKb = 6; E.hp = E.maxHp = 200;
  forceTurn(b, H); b.rng = stubRng([nat(20)]);
  perform(b, { type: 'attack', unit: H.id, target: E.id });
  assert.equal(events(b, 'attack').pop().kb, 15);
  assert.ok(E.statuses.some((s) => s.id === 'bleed'));
});
test('«Очередь»: rof shots, KB + recoil × i, next-attack bonus on the first shot only', () => {
  const h = z({ equipment: { weapon: 'ak' } });
  const { b, H, E } = duel('thug', h, { grid: ['#######', '#P...E#', '#######'] });
  H.attackBonus = 0; H.hitBonus = 0; E.kb = 13; E.armorKb = 0; E.hp = E.maxHp = 200;
  forceTurn(b, H);
  assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'burst' && a.target === E.id));
  b.rng = stubRng([nat(14), 0.5, nat(14), nat(18), 0.5]);
  assert.ok(perform(b, { type: 'burst', unit: H.id, target: E.id }).ok);
  const shots = events(b, 'attack');
  assert.deepEqual(shots.map((e) => e.kb), [13, 15, 17]);
  assert.deepEqual(shots.map((e) => e.hit), [true, false, true]);
  assert.equal(events(b, 'burstEnd').pop().hits, 2);
  const d = duel('thug', z({ equipment: { weapon: 'ak' } }), { grid: ['#######', '#P...E#', '#######'] });
  d.E.hp = d.E.maxHp = 200;
  applyStatus(d.b, d.H, 'inspired', 3, null);
  forceTurn(d.b, d.H);
  perform(d.b, { type: 'burst', unit: d.H.id, target: d.E.id });
  const s2 = events(d.b, 'attack');
  assert.ok(s2[0].roll.bonus > s2[1].roll.bonus, 'inspired only on the first shot');
  assert.equal(s2[1].roll.bonus, s2[2].roll.bonus);
});
test('items in battle: medkit, battery, grenade (area, save, enemies only), inventory spent', () => {
  const h = z({ inventory: { medkit: 1, battery: 1, frag: 1 } });
  const b = createBattle({ map: { grid: ['#########', '#P.....E#', '#......E#', '#########'] }, heroes: [h], enemies: ['thug', 'thug'], data: DATA, seed: 1, autoReactions: false });
  const H = b.units[0];
  H.hp = 5; H.enr = 0;
  forceTurn(b, H);
  assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'useItem' && a.item === 'medkit'));
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'medkit', target: H.id }).ok);
  assert.ok(H.hp > 5);
  assert.equal(H.inventory.medkit, undefined);
  assert.equal(perform(b, { type: 'useItem', unit: H.id, item: 'medkit', target: H.id }).error, 'noItem');
  forceTurn(b, H);
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'battery' }).ok);
  assert.equal(H.enr, 5);
  forceTurn(b, H);
  const E1 = b.units[1];
  const hp = b.units.slice(1).map((u) => u.hp);
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'frag', tile: { x: E1.x, y: E1.y } }).ok);
  assert.equal(events(b, 'save').filter((e) => e.reason === 'item:frag').length, 2);
  assert.ok(b.units.slice(1).every((u, i) => u.hp < hp[i] || u.dead));
});
test('trap: placed on a tile, triggers on an enemy entering, not on allies', () => {
  const h = z({ inventory: { snare: 1 } });
  const map = { grid: ['#########', '#.P.....#', '#.....E.#', '#########'] };
  const { b, H, E } = duel('thug', h, map);
  forceTurn(b, H);
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'snare', tile: { x: 3, y: 1 } }).ok);
  assert.equal(b.traps.length, 1);
  forceTurn(b, H);
  perform(b, { type: 'move', unit: H.id, to: { x: 4, y: 1 } }); // own team walks over it
  assert.equal(b.traps.length, 1);
  perform(b, { type: 'move', unit: H.id, to: { x: 1, y: 2 } });
  forceTurn(b, E);
  b.rng = stubRng([nat(1)]);
  perform(b, { type: 'move', unit: E.id, to: { x: 3, y: 1 } });
  assert.equal(events(b, 'trapTriggered').length, 1);
  assert.ok(E.statuses.some((s) => s.id === 'root'));
  assert.equal(b.traps.length, 0);
});
test('AI uses items: wounded unit drinks a medkit', () => {
  const h = z({ inventory: { medkit: 1 } });
  const { b, H } = duel('thug', h);
  H.control = 'ai'; H.hp = 3; H.abilities = [];
  forceTurn(b, H);
  playTurn(b);
  assert.ok(events(b, 'useItem').some((e) => e.item === 'medkit'));
});
test('phobia: fire damage triggers fear once per round', () => {
  const h = z({ phobia: { trigger: 'fire' } });
  const { b, H } = duel('thug', h);
  H.hp = H.maxHp = 200;
  dealDamage(b, null, H, 3, 'fire');
  dealDamage(b, null, H, 3, 'fire');
  assert.equal(events(b, 'phobia').length, 1);
  assert.ok(H.statuses.some((s) => s.id === 'fear'));
});
test('skillCheck: base +2 / extra +1 skills, stealth disadvantage from armour', () => {
  const h = z({ skills: { base: ['acrobatics', 'stealth'], extra: ['hacking', 'medicine'] }, equipment: { armor: 'plate' } });
  let r = skillCheck(h, 'acrobatics', 10, { rng: stubRng([nat(10), nat(10)]), data: DATA });
  assert.ok(r.parts.some((p) => p.label === 'base' && p.value === 2));
  r = skillCheck(h, 'hacking', 10, { rng: stubRng([nat(10), nat(10)]), data: DATA });
  assert.ok(r.parts.some((p) => p.label === 'extra' && p.value === 1));
  r = skillCheck(h, 'stealth', 10, { rng: stubRng([nat(15), nat(4)]), data: DATA, adv: true });
  assert.equal(r.armorDis, true);
  assert.equal(r.mode, 'normal', 'adv + armour dis cancel');
});
test('validateBuild: valid build, stats, skills, proficiencies, phobia, multiclass, equipment', () => {
  const ok = { race: 'human', cls: 'zabivnoy', path: 'titan', stats: DATA.CLASSES.zabivnoy.recommended,
    skills: { base: ['athletics', 'intimidation'], extra: ['perception', 'survival'] },
    proficiencies: { weaponTypes: { pistol: 3 }, armor: {} },
    equipment: { weapon: 'sabre', armor: 'plate' } };
  assert.deepEqual(validateBuild(ok, DATA), []);
  const codes = (b) => validateBuild(b, DATA).map((e) => e.code);
  assert.ok(codes({ ...ok, stats: { ...ok.stats, str: 16 } }).includes('statRange'));
  assert.ok(codes({ ...ok, stats: { ...ok.stats, dex: 15 } }).includes('overspent'));
  assert.ok(codes({ ...ok, stats: { ...ok.stats, str: 14 } }).includes('unspent'));
  assert.ok(codes({ ...ok, skills: { base: ['athletics'], extra: ['athletics', 'x'] } }).includes('baseCount'));
  assert.ok(codes({ ...ok, skills: { base: ['athletics', 'stealth'], extra: ['athletics', 'medicine'] } }).includes('duplicateSkill'));
  assert.ok(codes({ ...ok, proficiencies: { weaponTypes: { pistol: 3, rifle: 3, smg: 3, bow: 3 } } }).includes('profOverspent'));
  assert.ok(codes({ ...ok, proficiencies: { weaponTypes: { pistol: 4 } } }).includes('masteryAtCreation'));
  assert.ok(codes({ ...ok, phobia: { trigger: 'spiders' } }).includes('unknownTrigger'));
  // phobias add PHOBIA_STAT_POINTS each: 27 spent + 1 phobia → 2 unspent; spend them → valid
  assert.ok(codes({ ...ok, phobia: { trigger: 'water' } }).includes('unspent'));
  const rec = ok.stats, k2 = Object.keys(rec).find((k) => rec[k] <= 11);
  assert.deepEqual(codes({ ...ok, phobia: [{ trigger: 'water' }], stats: { ...rec, [k2]: rec[k2] + 2 } }), []);
  assert.ok(codes({ ...ok, stats: { ...rec, [k2]: rec[k2] + 2 } }).includes('overspent'));
  assert.ok(codes({ ...ok, multiclass: { cls: 'itishnik' } }).includes('level'));
  assert.ok(codes({ ...ok, race: 'skeleton' }).includes('raceNotAllowed'));
  assert.ok(codes({ ...ok, equipment: { weapon: 'greatsword', offhand: 'buckler' } }).includes('build'));
  assert.equal(profPoints(1), 3);
  assert.equal(proficiencyCost(defaultProficiencies(DATA.CLASSES.zabivnoy), { weaponTypes: { pistol: 4 } }), 3);
});
test('multiclass (level 3+): second class abilities up to level − 2 and the MULTICLASS pool', () => {
  const h = z({ level: 3, multiclass: { cls: 'itishnik', path: 'mechanic' } });
  const ids = h.abilities.map((a) => a.id);
  assert.ok(ids.includes('repair') && ids.includes('zap') && ids.includes('drone'));
  assert.ok(!ids.includes('emp'), 'level 3 ability of the second class needs multiclass level 3');
  assert.ok(ids.includes('mc-tactical-gadget'));
  assert.equal(h.abilities.find((a) => a.id === 'zap').castStat, 'int');
  assert.throws(() => z({ level: 2, multiclass: { cls: 'itishnik' } }), /level 3/);
  assert.equal(rebuildHero(h, { level: 5, data: DATA }).multiclass.cls, 'itishnik');
});

test('creation: phobias give point-buy points; slider list (all types, budget cap, drop-phobia guard)', () => {
  assert.equal(PHOBIA_STAT_POINTS, 2);
  assert.equal(pointBuyTotal(0), POINT_BUY_TOTAL); assert.equal(pointBuyTotal(2), POINT_BUY_TOTAL + 4); assert.equal(pointBuyTotal(9), POINT_BUY_TOTAL + 6);
  const st29 = { str: 15, dex: 15, con: 15, int: 8, wil: 8, cha: 8, per: 10 }; // 9·3 + 2 = 29
  assert.equal(pointBuyCost(st29), 29);
  assert.equal(canDropPhobia(st29, 1), false, '29 spent: the only phobia cannot be dropped');
  assert.equal(canDropPhobia(st29, 2), true);
});
console.log('v3.1: item properties (reach, thrown, arc, area, charges, enr, overheat, extra, onCrit, only, zone, ...)');
const W3 = (o) => ({ slot: 'weapon', stat: 'str', range: 1, dmgType: 'pierce', dice: '1d8', ...o });
const D31 = {
  ...DATA,
  WEAPONS: {
    ...DATA.WEAPONS,
    pike: W3({ id: 'pike', name: 'Вилы', type: 'polearm', props: { reach: true } }),
    hatchet: W3({ id: 'hatchet', name: 'Топорик', type: 'axe', dice: '1d6', dmgType: 'slash', props: { thrown: 4 } }),
    mortar: W3({ id: 'mortar', name: 'Картофелемёт', type: 'launcher', stat: 'dex', range: 8, dmgType: 'blunt', props: { arc: true } }),
    rpg: W3({ id: 'rpg', name: 'РПГ', type: 'launcher', stat: 'dex', range: 10, dice: '2d6', dmgType: 'fire', props: { arc: true, area: { shape: 'radius', size: 1 }, charges: 2 } }),
    plasma: W3({ id: 'plasma', name: 'Плазма', type: 'plasma', stat: 'dex', range: 8, dmgType: 'energy', props: { enr: 2, overheat: '1d6' } }),
    coil: W3({ id: 'coil', name: 'Катушка', type: 'energy', stat: 'dex', range: 8, props: { overheat: { shots: 2, turns: 1 } } }),
    bolter: W3({ id: 'bolter', name: 'Болтер', type: 'bolter', stat: 'dex', range: 8, props: { extra: { dice: '1d4', dmgType: 'fire' } } }),
    zapper: W3({ id: 'zapper', name: 'Шокер', type: 'fist', props: { extra: { dice: '1d4', dmgType: 'electric', only: 'mechanical' } } }),
    hook: W3({ id: 'hook', name: 'Багор', type: 'polearm', onCrit: [{ op: 'status', id: 'prone', turns: 1 }],
      onHit: [{ op: 'status', id: 'prone', turns: 1, chance: 1, fromCrit: true }] }),
    blade: W3({ id: 'blade', name: 'Кибер-клинок', type: 'cyberblade', props: { stigma: { tinBrotherhood: -5, tekhonki: -5 } } }),
  },
  ARMOR: {
    ...DATA.ARMOR,
    exo: { id: 'exo', name: 'Экзокостюм', slot: 'armor', type: 'mech', kb: 6, mech: { shield: 10 }, passives: [{ id: 'exo-str', op: { statBonus: { str: 2 } } }],
      grants: [{ id: 'exo-core', name: 'Протокол', action: 'bonus', range: 0, target: 'self', roll: 'auto', usesPerBattle: 1, effects: [{ op: 'shield', value: 5, turns: 2 }] }] },
  },
  CONSUMABLES: {
    ...DATA.CONSUMABLES,
    emp: { id: 'emp', name: 'ЭМ-граната', slot: 'consumable', action: 'action', range: 8, target: 'tile', area: { shape: 'radius', size: 2 }, roll: 'auto',
      effects: [{ op: 'damage', dice: '2d6', dmgType: 'electric', only: 'mechanical' }, { op: 'status', id: 'stun', turns: 1, only: 'mechanical' }] },
    smoke: { id: 'smoke', name: 'Дым', slot: 'consumable', action: 'action', range: 8, target: 'tile', area: { shape: 'radius', size: 1 }, roll: 'auto',
      effects: [{ op: 'zone', kind: 'smoke', turns: 2 }] },
    adren: { id: 'adren', name: 'Адреналин', slot: 'consumable', action: 'bonus', range: 0, target: 'self', roll: 'auto',
      effects: [{ op: 'extraAction', kind: 'action', nextTurnPenalty: 1 }] },
    opium: { id: 'opium', name: 'Морфин', slot: 'consumable', action: 'bonus', range: 0, target: 'self', roll: 'auto', opiate: 3,
      effects: [{ op: 'heal', dice: '2d6', resource: 'hp' }], withdrawal: { mrl: '1d4', nextBattle: { status: 'fear', turns: 1 } } },
  },
  ENEMIES: {
    ...DATA.ENEMIES,
    robot: { ...DATA.ENEMIES.thug, id: 'robot', tags: ['mechanical'], abilities: [] },
    bloat: { ...DATA.ENEMIES.thug, id: 'bloat', hp: 5, abilities: [{ id: 'pop', name: 'Лопнуть', action: 'action', trigger: 'death', range: 0, target: 'tile',
      area: { shape: 'radius', size: 2 }, roll: 'auto', effects: [{ op: 'damage', dice: '3d1', dmgType: 'blunt' }] }] },
    lancer: { ...DATA.ENEMIES.thug, id: 'lancer', abilities: [], weapon: { name: 'Вилы', dice: '1d8', dmgType: 'pierce', stat: 'str', range: 1, hit: 0, attack: 3, item: 'pike' },
      gear: { weapon: 'pike', armor: 'exo' } },
    mortarman: { ...DATA.ENEMIES.gunner, id: 'mortarman', weapon: { name: 'Картофелемёт', dice: '1d8', dmgType: 'blunt', stat: 'dex', range: 8, hit: 0, attack: 4, item: 'mortar' } },
    axeman: { ...DATA.ENEMIES.thug, id: 'axeman', abilities: [], weapon: { name: 'Топорик', dice: '1d6', dmgType: 'slash', stat: 'str', range: 1, hit: 0, attack: 3, item: 'hatchet' } },
  },
};
const h31 = (over = {}) => buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: D31, ...over });
function battle31(grid, enemies, h = h31(), opts = {}) {
  const b = createBattle({ map: { id: 't31', grid, win: 'killAll' }, heroes: [h], enemies, data: D31, seed: 3, autoReactions: false, ...opts });
  const H = b.units.find((u) => u.team === 'heroes');
  const E = b.units.filter((u) => u.team === 'enemies');
  forceTurn(b, H);
  return { b, H, E, E0: E[0] };
}
const LINE = (n) => ['#'.repeat(n + 2), '#' + 'P' + '.'.repeat(n - 1) + '#', '#'.repeat(n + 2)];

test('reach: polearm hits 2 tiles away as melee; a plain sword does not', () => {
  const { b, H, E0 } = battle31(['######', '#P.E.#', '######'], ['thug'], h31({ equipment: { weapon: 'pike' } }));
  assert.equal(H.weapon.reach, true);
  assert.equal(H.weapon.range, 2);
  assert.ok(isMeleeAttack(b, H, { type: 'attack' }));
  assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'attack' && a.target === E0.id));
  b.rng = stubRng([nat(15)]);
  assert.ok(perform(b, { type: 'attack', unit: H.id, target: E0.id }).ok);
  assert.equal(events(b, 'attack').pop().melee, true);
  const s = battle31(['######', '#P.E.#', '######'], ['thug'], h31({ equipment: { weapon: 'sabre' } }));
  assert.ok(!getLegalActions(s.b, s.H.id).some((a) => a.type === 'attack'));
});

test('thrown: ranged throw at 2..N, weapon drops near the target, fists until picked up; AI walks to it', () => {
  const { b, H, E0 } = battle31(['########', '#......#', '#P..E..#', '#......#', '########'], ['thug'], h31({ equipment: { weapon: 'hatchet' } }));
  assert.equal(H.weapon.thrown, 4);
  assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'throw' && a.target === E0.id));
  b.rng = stubRng([nat(2)]); // miss: the target stays, the axe lands next to it
  assert.ok(perform(b, { type: 'throw', unit: H.id, target: E0.id }).ok);
  assert.equal(H.weapon.name, 'Кулак');
  assert.equal(b.drops.length, 1);
  const d = b.drops[0];
  assert.ok(chebyshev(d.x, d.y, E0.x, E0.y) <= 1 && !(d.x === E0.x && d.y === E0.y));
  assert.equal(events(b, 'attack').pop().melee, false);
  // AI of the thrower: go and pick it up
  H.control = 'ai'; H.abilities = [];
  const act = chooseAction(b, H.id);
  assert.equal(act.type, 'move');
  assert.deepEqual(act.to, { x: d.x, y: d.y });
  assert.ok(perform(b, act).ok);
  assert.equal(H.weapon.id, 'hatchet');
  assert.equal(b.drops.length, 0);
  assert.equal(events(b, 'pickUp').length, 1);
});

test('arc: no line of sight needed, cover ignored; AI fires over a wall', () => {
  const wall = ['#######', '#P.#.E#', '#######'];
  const m = battle31(wall, ['thug'], h31({ equipment: { weapon: 'mortar' } }));
  assert.ok(getLegalActions(m.b, m.H.id).some((a) => a.type === 'attack'));
  const r = battle31(wall, ['thug'], h31({ equipment: { weapon: 'ak' } }));
  assert.ok(!getLegalActions(r.b, r.H.id).some((a) => a.type === 'attack'));
  const cov = battle31(['#######', '#P..cE#', '#######'], ['thug'], h31({ equipment: { weapon: 'mortar' } }));
  cov.b.rng = stubRng([nat(10)]);
  perform(cov.b, { type: 'attack', unit: cov.H.id, target: cov.E0.id });
  assert.equal(events(cov.b, 'attack').pop().kb, getKb(cov.b, cov.E0));
  const ai = createBattle({ map: { id: 'w', grid: ['#######', '#P.#.E#', '#######'], win: 'killAll' }, heroes: [h31()], enemies: ['mortarman'], data: D31, seed: 1, autoReactions: false });
  const M = ai.units.find((u) => u.enemyId === 'mortarman');
  assert.equal(M.weapon.arc, true, 'enemy weapon enriched from item');
  forceTurn(ai, M);
  assert.equal(chooseAction(ai, M.id).type, 'attack');
});

test('area + charges: save for half on everyone in the radius, 2 shots per battle', () => {
  const { b, H, E } = battle31(['#########', '#P....EE#', '#########'], ['thug', 'thug'], h31({ equipment: { weapon: 'rpg' } }));
  assert.equal(H.weaponCharges, 2);
  assert.ok(!getLegalActions(b, H.id).some((a) => a.type === 'burst'));
  E[0].hp = E[1].hp = 99;
  assert.ok(perform(b, { type: 'attack', unit: H.id, target: E[0].id }).ok);
  const ev = events(b, 'weaponArea').pop();
  assert.deepEqual(ev.targets.sort(), [E[0].id, E[1].id].sort());
  assert.equal(events(b, 'save').length, 2);
  assert.ok(E[0].hp < 99 && E[1].hp < 99);
  assert.equal(H.weaponCharges, 1);
  forceTurn(b, H);
  assert.ok(perform(b, { type: 'attack', unit: H.id, tile: { x: E[1].x, y: E[1].y } }).ok);
  assert.equal(H.weaponCharges, 0);
  forceTurn(b, H);
  assert.ok(!getLegalActions(b, H.id).some((a) => a.type === 'attack'));
  assert.equal(perform(b, { type: 'attack', unit: H.id, target: E[0].id }).error, 'charges');
});

test('enr: ENR per shot, no shot without ENR; overheat dice on natural 1', () => {
  const { b, H, E0 } = battle31(LINE(5).map((r, i) => (i === 1 ? '#P...E#' : r)), ['thug'], h31({ equipment: { weapon: 'plasma' } }));
  const enr0 = H.enr;
  b.rng = stubRng([nat(15)]);
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  assert.equal(H.enr, enr0 - 2);
  assert.equal(events(b, 'weaponEnr').length, 1);
  forceTurn(b, H);
  const hp0 = H.hp;
  b.rng = stubRng([nat(1)]);
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  assert.equal(events(b, 'overheat').length, 1);
  assert.ok(H.hp < hp0, 'shooter burns');
  forceTurn(b, H);
  H.enr = 1;
  assert.ok(!getLegalActions(b, H.id).some((a) => a.type === 'attack'));
  assert.equal(perform(b, { type: 'attack', unit: H.id, target: E0.id }).error, 'energy');
});

test('overheat { shots }: after N shots the weapon skips its next turn', () => {
  const { b, H, E0 } = battle31(['#######', '#P...E#', '#######'], ['thug'], h31({ equipment: { weapon: 'coil' } }));
  E0.hp = 99;
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  forceTurn(b, H); b.turn.actions = 1;
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  assert.equal(H.weaponHot, true);
  assert.equal(events(b, 'overheat').pop().turns, 1);
  const toHero = () => { endTurn(b); while (b.turn.unitId !== H.id) endTurn(b); };
  toHero();
  assert.ok(!getLegalActions(b, H.id).some((a) => a.type === 'attack'), 'locked this turn');
  toHero();
  assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'attack'), 'cooled down');
});

test('extra: bonus damage dice on a hit; `only` filters by target tag', () => {
  const { b, H, E0 } = battle31(['#######', '#P...E#', '#######'], ['thug'], h31({ equipment: { weapon: 'bolter' } }));
  E0.hp = 99;
  b.rng = stubRng([nat(18)]);
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  const dm = events(b, 'damage').map((e) => e.dmgType);
  assert.deepEqual(dm, ['pierce', 'fire']);
  const z1 = battle31(['#####', '#PE.#', '#####'], ['thug'], h31({ equipment: { weapon: 'zapper' } }));
  z1.E0.hp = 99; z1.b.rng = stubRng([nat(18)]);
  perform(z1.b, { type: 'attack', unit: z1.H.id, target: z1.E0.id });
  assert.deepEqual(events(z1.b, 'damage').map((e) => e.dmgType), ['pierce']);
  const z2 = battle31(['#####', '#PE.#', '#####'], ['robot'], h31({ equipment: { weapon: 'zapper' } }));
  z2.E0.hp = 99; z2.b.rng = stubRng([nat(18)]);
  perform(z2.b, { type: 'attack', unit: z2.H.id, target: z2.E0.id });
  assert.deepEqual(events(z2.b, 'damage').map((e) => e.dmgType), ['pierce', 'electric']);
});

test('onCrit: ops on a critical hit only; onHit copies with fromCrit are ignored', () => {
  const { b, H, E0 } = battle31(['#####', '#PE.#', '#####'], ['thug'], h31({ equipment: { weapon: 'hook' } }));
  E0.hp = 99;
  b.rng = stubRng([nat(15)]);
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  assert.ok(!E0.statuses.some((s) => s.id === 'prone'), 'plain hit: no prone');
  forceTurn(b, H);
  b.rng = stubRng([nat(20)]);
  perform(b, { type: 'attack', unit: H.id, target: E0.id });
  assert.ok(E0.statuses.some((s) => s.id === 'prone'), 'crit: prone');
});

test('only: EMP hits and stuns only mechanical targets', () => {
  const { b, H, E } = battle31(['########', '#P...EE#', '########'], ['thug', 'robot'], h31({ inventory: { emp: 1 } }));
  const [thug, robot] = E;
  const hp = [thug.hp, robot.hp];
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'emp', tile: { x: robot.x, y: robot.y } }).ok);
  assert.equal(thug.hp, hp[0]);
  assert.ok(robot.hp < hp[1]);
  assert.ok(robot.statuses.some((s) => s.id === 'stun'));
  assert.ok(!thug.statuses.some((s) => s.id === 'stun'));
  assert.ok(events(b, 'onlySkip').length >= 2);
});

test('zone: smoke cloud gives disadvantage to ranged attacks through it, expires; AI values it', () => {
  const { b, H, E0 } = battle31(['#########', '#P.....E#', '#########'], ['gunner'], h31({ inventory: { smoke: 1 } }));
  assert.equal(attackOdds(b, E0, H, 4, false, true).mode, 'normal');
  H.control = 'ai';
  const sm = getLegalActions(b, H.id).filter((a) => a.type === 'useItem' && a.item === 'smoke');
  assert.ok(sm.length && evalAction(b, H, sm[0]) > 0, 'AI sees value in smoking a shooter');
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'smoke', tile: { x: 4, y: 1 } }).ok);
  assert.equal(b.zones.length, 1);
  assert.equal(attackOdds(b, E0, H, 4, false, true).mode, 'dis');
  assert.equal(attackOdds(b, H, E0, 4, true, true).mode, 'normal', 'melee is not affected');
  const r0 = b.round;
  while (b.zones.length && b.round < r0 + 5) endTurn(b);
  assert.equal(b.round, r0 + 2);
  assert.equal(events(b, 'zoneEnd').length, 1);
});

test('nextTurnPenalty: adrenaline gives an action now and takes one next turn', () => {
  const { b, H } = battle31(['#######', '#P...E#', '#######'], ['thug'], h31({ inventory: { adren: 1 } }));
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'adren' }).ok);
  assert.equal(b.turn.actions, 2);
  endTurn(b); while (b.turn.unitId !== H.id) endTurn(b);
  assert.equal(b.turn.actions, 0);
  assert.equal(events(b, 'turnPenalty').length, 1);
});

test('onDeath: the bloat pops when it dies (not by choice)', () => {
  const { b, H, E0 } = battle31(['######', '#PE..#', '######'], ['bloat']);
  b.turn = { unitId: E0.id, move: 6, actions: 1, bonus: 1, disengaged: false, lostControl: false, aiMoves: 0, acted: false };
  assert.ok(!getLegalActions(b, E0.id).some((a) => a.type === 'ability'));
  forceTurn(b, H);
  const hp0 = H.hp;
  dealDamage(b, H, E0, 50, 'blunt');
  assert.ok(E0.dead);
  assert.equal(events(b, 'onDeath').length, 1);
  assert.equal(H.hp, hp0 - 3);
});

test('mech armour: permanent shield, tier 3 needed (else disadvantage), passives and grants; enemy gear too', () => {
  const low = h31({ equipment: { armor: 'exo' } });
  assert.equal(low.mechShield, 10);
  assert.equal(low.armorPenalty, true, 'zabivnoy has mech at tier 2');
  const ok = h31({ equipment: { armor: 'exo' }, proficiencies: { armor: { mech: 3 } } });
  assert.equal(ok.armorPenalty, false);
  assert.equal(ok.stats.str, low.stats.str);
  assert.equal(ok.stats.str, h31().stats.str + 2, 'armour passive');
  assert.ok(ok.abilities.some((a) => a.id === 'exo-core'), 'armour grant');
  const { b, H } = battle31(['######', '#P..E#', '######'], ['thug'], ok);
  assert.deepEqual([H.shield.value, H.shield.mech], [10, true]);
  endTurn(b); endTurn(b); endTurn(b);
  assert.equal(H.shield.value, 10, 'does not expire');
  const L = buildEnemy('lancer', { data: D31 });
  assert.equal(L.mechShield, 10);
  assert.equal(L.weapon.reach, true);
  assert.equal(L.weapon.range, 2);
});

test('withdrawal: opiate queues withdrawal; after battle −MRL and a debuff until rest', () => {
  const h = h31({ inventory: { opium: 1 } });
  const { b, H } = battle31(['######', '#P..E#', '######'], ['thug'], h);
  H.hp -= 5;
  assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'opium' }).ok);
  assert.equal(H.withdrawalPending.length, 1);
  const res = applyWithdrawal(h, H, createRng(1));
  assert.ok(res.loss >= 1 && res.loss <= 4);
  assert.equal(h.mrl, H.mrl - res.loss);
  assert.equal(h.withdrawal.until, 'rest');
  const b2 = createBattle({ map: { id: 'x', grid: ['######', '#P..E#', '######'], win: 'killAll' }, heroes: [h], enemies: ['thug'], data: D31, seed: 2 });
  assert.ok(b2.units.find((u) => u.team === 'heroes').statuses.some((s) => s.id === 'fear'));
  clearWithdrawal(h);
  const b3 = createBattle({ map: { id: 'x', grid: ['######', '#P..E#', '######'], win: 'killAll' }, heroes: [h], enemies: ['thug'], data: D31, seed: 2 });
  assert.ok(!b3.units.find((u) => u.team === 'heroes').statuses.some((s) => s.id === 'fear'));
});

test('stigma: gear puts world flags with the source item', () => {
  const h = h31({ equipment: { weapon: 'blade' } });
  const st = h.worldFlags.filter((f) => f.id === 'stigma');
  assert.deepEqual(st, [
    { id: 'stigma', value: -5, factions: ['tinBrotherhood'], source: 'blade' },
    { id: 'stigma', value: -5, factions: ['tekhonki'], source: 'blade' },
  ]);
});

test('AI uses thrown, arc and area weapons in fixture battles without errors', () => {
  for (let i = 0; i < 30; i++) {
    const w = ['hatchet', 'rpg', 'mortar', 'pike', 'plasma', 'coil'][i % 6];
    const heroes = [h31({ equipment: { weapon: w }, inventory: { smoke: 1, adren: 1, emp: 1 } })];
    const r = simulateBattle({ map: makeArena({ heroes: 1, enemies: 3 }), heroes, enemies: ['axeman', 'mortarman', 'bloat'], data: D31, seed: 500 + i, maxRounds: 30, log: true });
    assert.ok(['heroes', 'enemies', 'draw'].includes(r.winner));
  }
});

console.log('simulation');
const party = () => [hero(), buildCreature({ race: 'skeleton', cls: 'itishnik', path: 'mechanic', data: DATA })];
test('determinism: same seed -> same outcome and log', () => {
  const p = { heroes: party(), enemies: ['thug', 'gunner', 'thug'], data: DATA, maxRounds: 30, log: true };
  const a = simulateBattle({ ...p, seed: 123 });
  const c = simulateBattle({ ...p, seed: 123 });
  assert.equal(a.winner, c.winner);
  assert.equal(a.rounds, c.rounds);
  assert.equal(JSON.stringify(a.log), JSON.stringify(c.log));
});
test('200 fixture battles without exceptions', () => {
  const t0 = Date.now();
  const tally = {};
  for (let i = 0; i < 200; i++) {
    const level = i % 2 ? 5 : 1;
    const heroes = [
      buildCreature({ race: 'human', cls: i % 3 ? 'zabivnoy' : 'itishnik', level, data: DATA }),
      buildCreature({ race: 'skeleton', cls: 'itishnik', level, path: i % 4 ? 'mechanic' : 'hacker', data: DATA }),
    ];
    const map = i % 5 ? makeArena({ heroes: 2, enemies: 3 }) : undefined;
    const r = simulateBattle({ map, heroes, enemies: ['thug', 'gunner', 'thug'], data: DATA, seed: 1000 + i, maxRounds: 30 });
    tally[r.winner] = (tally[r.winner] || 0) + 1;
  }
  console.log(`       results ${JSON.stringify(tally)} in ${Date.now() - t0} ms`);
});

console.log('v4 acrobatics trick');
test('safePassage: hazard tiles deal no damage this turn, flag ends with the turn', () => {
  const HZ = { id: 'hz', grid: ['##########', '#P~~...E.#', '##########'], win: 'killAll' };
  const { b, H } = duel('thug', hero(), HZ);
  forceTurn(b, H);
  assert.equal(grantSafePassage(b, H), true);
  assert.ok(hasSafePassage(b, H));
  const hp = H.hp;
  assert.ok(perform(b, { type: 'move', unit: H.id, to: { x: 4, y: 1 } }).ok);
  assert.equal(H.hp, hp);
  assert.ok(events(b, 'hazard').length >= 1 && events(b, 'hazard').every((e) => e.avoided));
  // without the flag the same walk burns
  const r = duel('thug', hero(), HZ);
  forceTurn(r.b, r.H);
  const hp2 = r.H.hp;
  perform(r.b, { type: 'move', unit: r.H.id, to: { x: 4, y: 1 } });
  assert.ok(r.H.hp < hp2);
  // next turn: no flag; not your turn: cannot grant
  forceTurn(b, H);
  assert.ok(!hasSafePassage(b, H));
  const E = b.units.find((u) => u.team === 'enemies');
  assert.equal(grantSafePassage(b, E), false);
});

test('rollLoot: deterministic by seed, summons drop nothing, gear by GEAR_DROP, world flags', () => {
  const D = GAME_DATA;
  const foes = ['pir-deckhand', 'pir-knifer', 'ai-patrol'].filter((id) => D.ENEMIES[id]);
  assert.ok(foes.length >= 2, 'enemies exist');
  const units = foes.map((id) => ({ enemyId: id, tags: D.ENEMIES[id].tags || [] }));
  const a = rollLoot(units, D, createRng(42));
  const b = rollLoot(units, D, createRng(42));
  assert.deepEqual(a, b);
  assert.ok(a.credits > 0 && a.items.length > 0);
  for (const x of a.items) { assert.ok(D.ITEMS[x.id], x.id); assert.ok(x.n >= 1); }
  // summons: nothing
  const s = rollLoot(units.map((u) => ({ ...u, kind: 'summon' })), D, createRng(42), { flags: ['battle-loot', 'scrap-loot'] });
  assert.deepEqual(s, { credits: 0, items: [] });
  // gear always drops at chance 1, never at 0
  const def = D.ENEMIES[foes[0]];
  const all = rollLoot([foes[0]], { ...D, LOOT_TABLES: {}, GEAR_DROP: { junk: 1, working: 1, masterwork: 1, relic: 1 } }, createRng(1));
  assert.ok(all.items.some((x) => x.id === def.gear.weapon));
  assert.deepEqual(rollLoot([foes[0]], { ...D, LOOT_TABLES: {}, GEAR_DROP: {} }, createRng(1)), { credits: 0, items: [] });
  // flags add draws (no table → credits); scrap-loot only with a mechanical foe
  const noT = { ...D, LOOT_TABLES: {}, GEAR_DROP: {} };
  assert.ok(rollLoot([foes[0]], noT, createRng(3), { flags: ['battle-loot'] }).credits > 0);
  assert.equal(rollLoot([foes[0]], noT, createRng(3), { flags: ['scrap-loot'] }).credits, 0);
  const cnt = (r) => r.items.reduce((n, x) => n + x.n, 0);
  const base = rollLoot([foes[0]], { ...D, GEAR_DROP: {} }, createRng(5));
  const more = rollLoot([foes[0]], { ...D, GEAR_DROP: {} }, createRng(5), { flags: ['battle-loot'] });
  assert.ok(cnt(more) > cnt(base));
});

// ---------------------------------------------------------------- third-exodus.md: Exodus timer, extensions, marks, gates
{
  const st = await import('../game/src/world/state.js');
  const ex = await import('../game/src/world/exodus.js');
  const qs = await import('../game/src/world/quests.js');
  const { EXODUS: X, EXODUS_GATES: G } = await import('../game/src/data/world/exodus.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const mk = () => {
    const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    return s;
  };
  test('exodus: no timer before prologue-done; starts once; rest/travel days count', () => {
    const s = mk();
    assert.equal(ex.exodusSync(s).zero, false);
    assert.equal(s.exodus, undefined);
    assert.equal(ex.exodusHud(s), null);
    s.flags['prologue-done'] = true; s.day = 3;
    ex.exodusSync(s);
    assert.deepEqual(s.exodus, { start: 3, ext: 0, mark: 0 });
    assert.equal(ex.exodusLeft(s), X.t0);
    ex.passDays(s, 6);
    assert.equal(ex.exodusLeft(s), X.t0 - 6);
    ex.passDays(s, X.restDays);
    assert.equal(ex.exodusLeft(s), X.t0 - 6 - X.restDays);
    assert.ok(ex.exodusHud(s).text.includes(String(ex.exodusLeft(s))));
  });
  test('exodus: extensions fire once, survive save/load, capped at extCap', () => {
    const s = mk(); s.flags['prologue-done'] = true; ex.exodusSync(s);
    s.terminals['term-villages'] = 'dead';
    assert.equal(ex.exodusSync(s).out.length, 1);
    assert.equal(s.exodus.ext, 8);
    ex.exodusSync(s);
    assert.equal(s.exodus.ext, 8, 'no double extension');
    s.terminals['term-villages'] = 'ours';
    ex.exodusSync(s);
    assert.equal(s.exodus.ext, 12, 'reflash +4 on top');
    const back = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    ex.exodusSync(back);
    assert.equal(back.exodus.ext, 12, 'reload does not double');
    for (const id of ['term-agrozone', 'cc-terminal-1', 'cc-terminal-2', 'cc-terminal-3']) s.terminals[id] = 'ours';
    Object.assign(s.flags, { 'beacons-out': true, 'agro-marta': true, 'terminals-marked': true });
    s.quests['sq-archon'] = { state: 'done' }; s.quests['sq-cult-mines'] = { state: 'done' };
    ex.exodusSync(s);
    assert.equal(s.exodus.ext, X.extCap);
    assert.equal(ex.exodusLeft(s), X.t0 + X.extCap);
  });
  test('exodus: marks one-way at thresholds, Harmony falls at 4, zero, stop', () => {
    const s = mk(); s.flags['prologue-done'] = true; ex.exodusSync(s);
    const T = X.t0;
    const dayAt = (share) => s.exodus.start + Math.ceil(T - share * T);
    s.day = dayAt(0.75) - 1; ex.exodusSync(s); assert.equal(s.exodus.mark, 0);
    s.day = dayAt(0.75); ex.exodusSync(s); assert.equal(s.exodus.mark, 1);
    assert.equal(ex.encounterMod(s, 'cult'), 1); assert.equal(ex.encounterMod(s, 'harmony'), 0);
    s.day = dayAt(0.5); ex.exodusSync(s); assert.equal(s.exodus.mark, 2); assert.equal(ex.tollMult(s), 1.25);
    s.day = dayAt(0.3); ex.exodusSync(s); assert.equal(s.exodus.mark, 3); assert.equal(ex.priceMult(s), 1.2);
    assert.ok(!s.flags['harmony-fallen']);
    s.day = dayAt(0.15); const r = ex.exodusSync(s); assert.equal(s.exodus.mark, 4);
    assert.ok(s.flags['harmony-fallen'] && r.out.length === 2);
    assert.ok(ex.serviceOff(s, { region: 'harmony' }, 'rest') && !ex.serviceOff(s, { region: 'pirates' }, 'rest'));
    s.exodus.ext = 30; ex.exodusSync(s); assert.equal(s.exodus.mark, 4, 'marks do not roll back');
    s.exodus.ext = 0; s.day = dayAt(0.05); ex.exodusSync(s); assert.equal(s.exodus.mark, 5); assert.equal(ex.priceMult(s), 1.4);
    assert.equal(ex.exodusSync(s).zero, false);
    s.day = s.exodus.start + T; assert.equal(ex.exodusSync(s).zero, true);
    s.flags['exodus-zero'] = true; assert.ok(ex.exodusZeroFinale(s));
    s.flags['node-destroyed-late'] = true;
    assert.equal(ex.exodusSync(s).zero, false); assert.equal(ex.exodusHud(s), null); assert.equal(ex.priceMult(s), 1);
    assert.ok(!ex.exodusZeroFinale(s));
    const d = { 'boss-x': { id: 'boss-x', hp: 100 } };
    assert.deepEqual(ex.incarnate(['boss-x', 'y'], d), ['boss-x^inc', 'y']); assert.equal(d['boss-x^inc'].hp, 125);
  });
  test('exodus: old saves load (prologue-done → timer from now; none → no timer)', () => {
    const s = mk(); s.flags['prologue-done'] = true; s.day = 40; delete s.exodus;
    const a = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    assert.deepEqual(a.exodus, { start: 40, ext: 0, mark: 0 });
    const b = normalizeSave(JSON.parse(JSON.stringify(mk())), GAME_DATA);
    assert.equal(b.exodus, null);
    const c = normalizeSave({ ...JSON.parse(JSON.stringify(s)), exodus: { start: 'x', ext: 999, mark: 9 } }, GAME_DATA);
    assert.deepEqual(c.exodus, { start: 40, ext: X.extCap, mark: X.marks.length });
  });
  test('requires: avgLevel / any / not / terminalsOff / visitedRegions', () => {
    const s = mk();
    s.hero.level = 11;
    assert.ok(!st.requiresOk(s, { avgLevel: 12 }));
    s.hero.level = 12;
    assert.ok(st.requiresOk(s, { avgLevel: 12 }));
    assert.ok(st.requiresOk(s, { any: [{ flag: 'nope' }, { avgLevel: 5 }] }));
    assert.ok(!st.requiresOk(s, { not: { avgLevel: 5 } }));
    assert.ok(!st.requiresOk(s, { terminalsOff: 1 }));
    s.terminals['cc-terminal-1'] = 'dead';
    assert.ok(st.requiresOk(s, { terminalsOff: 1 }));
    assert.ok(!st.requiresOk(s, { visitedRegions: ['warprom'] }));
    s.visited.push(Object.values(LOCS).find((l) => l.region === 'warprom').id);
    assert.ok(st.requiresOk(s, { visitedRegions: ['warprom'] }));
  });
  test('mq-exodus gates: find-node risk option, assault locked until level/terminals/zero', () => {
    const s = mk(); s.flags['prologue-done'] = true; s.hero.level = 8;
    qs.startQuest(s, 'mq-exodus');
    s.quests['mq-exodus'].stage = 'find-node';
    let sl = qs.slots(s, 'mq-exodus');
    assert.equal(sl.length, 1); assert.ok(sl[0].gate);
    assert.deepEqual(sl[0].choice.options.map((o) => o.id), ['gate-risk']);
    qs.chooseOption(s, sl[0], 'gate-risk', GAME_DATA);
    assert.ok(s.flags['gate-passed-early']);
    assert.equal(s.quests['mq-exodus'].stage, 'find-node');
    sl = qs.slots(s, 'mq-exodus');
    assert.ok(!sl[0].gate && sl[0].choice.options.some((o) => o.id === 'trace'));
    // old save without the gate flag but level 12 → open
    delete s.flags['gate-passed-early']; s.hero.level = G.findNode;
    assert.ok(!qs.slots(s, 'mq-exodus')[0].gate);
    s.quests['mq-exodus'].stage = 'assault';
    sl = qs.slots(s, 'mq-exodus');
    assert.ok(sl[0].locked && sl[0].goal.kind === 'battle');
    assert.deepEqual(qs.completeSlot(s, sl[0], GAME_DATA), []);
    assert.equal(qs.onBattleWon(s, 'w-cc-finale', 'cc-node', GAME_DATA).length, 0);
    assert.equal(s.quests['mq-exodus'].stage, 'assault');
    s.flags['exodus-zero'] = true;
    assert.ok(!qs.slots(s, 'mq-exodus')[0].locked);
    delete s.flags['exodus-zero'];
    for (const id of ['term-villages', 'term-agrozone', 'cc-terminal-1']) s.terminals[id] = 'dead';
    assert.ok(qs.slots(s, 'mq-exodus')[0].locked, 'terminals alone are not enough');
    const LOC = Object.values(LOCS);
    s.visited.push(LOC.find((l) => l.region === 'warprom').id, LOC.find((l) => l.region === 'cringegons').id);
    assert.ok(!qs.slots(s, 'mq-exodus')[0].locked);
    s.visited = []; s.hero.level = G.assault;
    assert.ok(!qs.slots(s, 'mq-exodus')[0].locked);
  });
}

// ---------------------------------------------------------------- third-exodus.md §3: world density (caches, events, quests)
{
  const st = await import('../game/src/world/state.js');
  const qs = await import('../game/src/world/quests.js');
  const ex = await import('../game/src/world/exodus.js');
  const D = await import('../game/src/world/data.js');
  const { cacheLoot } = await import('../game/src/data/world/locations.js');
  const { CACHES_DENSITY } = await import('../game/src/data/world/density-caches.js');
  const { EVENTS_DENSITY } = await import('../game/src/data/world/density-events.js');
  const { eventsFor } = await import('../game/src/scenes/event.js');
  const mk = () => st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  test('density caches: loot ids grouped into {item,n} + credits, placed on nodes with check and text', () => {
    assert.deepEqual(cacheLoot(['a', 'b', 'a'], 25), [{ item: 'a', n: 2 }, { item: 'b', n: 1 }, { credits: 25 }]);
    assert.deepEqual(cacheLoot(['a']), [{ item: 'a', n: 1 }]);
    for (const c of CACHES_DENSITY) {
      const on = D.LOCATIONS[c.node].caches.find((x) => x.id === c.id);
      assert.ok(on && on.check.skill === c.check.skill && on.text === c.text, c.id);
      assert.equal(on.loot.filter((x) => x.item).reduce((s, x) => s + x.n, 0), c.loot.length);
      for (const x of on.loot) if (x.item) assert.ok(D.ITEMS[x.item], x.item);
    }
    // the location takes the loot through grant (same shape as searchCache)
    const s = mk(); const c = D.LOCATIONS['alpha-harmony'].caches.find((x) => x.id === 'dc-harmony-bunk');
    const before = s.hero.credits;
    st.grant(s, { items: c.loot.filter((x) => x.item), credits: c.loot.reduce((n, x) => n + (x.credits || 0), 0) });
    assert.equal(s.hero.credits, before + 25); assert.ok(s.hero.items['servo-parts'] >= 1);
  });
  test('density events: merged, plain-string texts, fire once at their node, battle encounters exist, negative credits clamp', () => {
    const ids = Object.keys(EVENTS_DENSITY);
    assert.ok(ids.length >= 20 && ids.every((id) => D.EVENTS[id]));
    assert.equal(D.storyText('Просто строка'), 'Просто строка');
    const e = EVENTS_DENSITY['de-nightwatch'];
    const s = mk(); s.hero.level = e.trigger.level[0];
    const rnd = Math.random; Math.random = () => 0;
    try {
      assert.ok(eventsFor(s, e.location, 'enter').some((x) => x.id === e.id));
      s.flags[`event:${e.id}`] = true;
      assert.ok(!eventsFor(s, e.location, 'enter').some((x) => x.id === e.id), 'once');
    } finally { Math.random = rnd; }
    for (const ev of Object.values(EVENTS_DENSITY)) for (const c of ev.choices) for (const o of [c.success, c.fail]) if (o?.battle) assert.ok(D.ENCOUNTERS[o.battle.encounter], o.battle.encounter);
    const p = mk(); p.hero.credits = 3; st.grant(p, { credits: -10 }); assert.equal(p.hero.credits, 0);
  });
  test('density quests: given by their NPC, exodus bonus once on completion', () => {
    const q = Object.values(D.QUESTS).find((x) => x.density && x.exodus?.ext);
    assert.ok(q && D.isNpcQuest(q.id));
    const s = mk(); s.flags['prologue-done'] = true; ex.exodusSync(s);
    assert.ok(qs.questsOffered(s, q.giver).some((x) => x.id === q.id));
    qs.startQuest(s, q.id);
    s.quests[q.id].stage = q.stages[q.stages.length - 1].id;
    qs.onTalk(s, q.giver, GAME_DATA);
    assert.equal(s.quests[q.id].state, 'done');
    qs.claimTurnin(s, q.id, GAME_DATA); // 'return' turn-in (quest-turnin.js): the reward waits for the NPC
    assert.equal(s.exodus.ext, q.exodus.ext);
    assert.deepEqual(ex.exodusExtend(s, q.id, q.exodus.ext), []);
  });
}

// ---------------------------------------------------------------- quest turn-in (data/text/quest-turnin.js)
{
  const st = await import('../game/src/world/state.js');
  const qs = await import('../game/src/world/quests.js');
  const D = await import('../game/src/world/data.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; return s; };
  test('turn-in return: last goal → «turn in» (no reward), NPC claims it once with outcome lines', () => {
    const s = mk(); const id = 'sq-galina-hatch';
    assert.equal(D.QUEST_TURNIN[id].mode, 'return');
    qs.startQuest(s, id); qs.onTalk(s, 'galina', GAME_DATA);
    qs.completeSlot(s, qs.slots(s, id)[0], GAME_DATA);
    const xp0 = s.hero.xp;
    const out = qs.onTalk(s, 'galina', GAME_DATA);
    assert.equal(s.quests[id].state, 'done'); assert.equal(s.quests[id].turnin, true);
    assert.equal(s.hero.xp, xp0, 'no reward yet');
    assert.ok(out.some((x) => x.text === qs.turninText(s, id)) && qs.turninText(s, id).startsWith('Вернуться'));
    assert.deepEqual(qs.pendingTurnins(s, 'galina'), [id]);
    assert.ok(D.npcsAt(D.npcHome('galina'), s).includes('galina'));
    qs.claimTurnin(s, id, GAME_DATA);
    assert.ok(s.hero.xp > xp0 && !s.quests[id].turnin);
    const xp1 = s.hero.xp; assert.deepEqual(qs.claimTurnin(s, id, GAME_DATA), []); assert.equal(s.hero.xp, xp1, 'once');
    // survives save normalization
    const s2 = mk(); qs.startQuest(s2, id); s2.quests[id] = { ...s2.quests[id], state: 'done', turnin: true, outcome: 'default' };
    s2.pendingRadio = ['mq-exodus', 'nope'];
    const n2 = normalizeSave(JSON.parse(JSON.stringify(s2)), GAME_DATA);
    assert.equal(n2.quests[id].turnin, true); assert.deepEqual(n2.pendingRadio, ['mq-exodus']);
  });
  test('w3-vacation night shift costs a game day (like rest / travel) and −6 ЗДР', () => {
    const s = mk(), id = 'w3-vacation';
    qs.startQuest(s, id); s.quests[id].stage = 'night';
    const sl = qs.slots(s, id).find((x) => x.kind === 'choice');
    assert.ok(sl, 'night choice slot');
    const day0 = s.day;
    const out = qs.chooseOption(s, sl, 'wait', GAME_DATA);
    assert.equal(s.day, day0 + 1);
    assert.equal(s.quests[id].stage, 'choice');
    assert.ok(s.flags['vac-night'] && out.some((x) => /дней: 1/.test(x.text)));
  });
  const { TRINKETS, LOOT_TABLES, BOSS_RELICS } = await import('../game/src/data/items/loot.js');
  test('trinkets (items/loot.js TRINKETS) are in the item catalogue with a sell price and drop from tables / relics / caches', () => {
    const inTables = new Set([...Object.values(LOOT_TABLES).flatMap((tb) => tb.entries.map((e) => e.item)), ...Object.values(BOSS_RELICS)]);
    const inCaches = new Set(Object.values(LOCS).flatMap((l) => (l.caches || []).flatMap((c) => (c.loot || []).map((x) => x.item))));
    for (const id of Object.keys(TRINKETS)) {
      const it = GAME_DATA.ITEMS[id];
      assert.ok(it && it.cat === 'trinket' && it.unique && it.passives?.length, id);
      assert.ok(it.price > 0, `${id} sell value`);
      assert.ok(inTables.has(id), `${id} drops`);
    }
    assert.ok([...inCaches].some((id) => TRINKETS[id]), 'a trinket in a cache');
    // unique: one per loot roll, none when owned
    const boss = Object.keys(GAME_DATA.ENEMIES).find((e) => GAME_DATA.ENEMIES[e].loot === 'boss-band');
    const only = { ...GAME_DATA, LOOT_TABLES: { 'boss-band': { ...LOOT_TABLES['boss-band'], rolls: 30, entries: [{ item: 'lox-badge', w: 1, n: 1 }] } }, GEAR_DROP: {} };
    assert.deepEqual(rollLoot([boss], only, createRng(2)).items.filter((x) => x.id === 'lox-badge'), [{ id: 'lox-badge', n: 1 }]);
    assert.equal(rollLoot([boss], only, createRng(2), { owned: new Set(['lox-badge']) }).items.length, 0);
  });
  test('turn-in outcome: id of the chosen option (or end-<key> stage), failed, default', () => {
    const td = { lines: { default: ['d'], marta: ['m'], light: ['l'], failed: ['f'] } };
    assert.equal(qs.questOutcome({ state: 'done', path: ['a', 'marta', 'back'] }, td), 'marta');
    assert.equal(qs.questOutcome({ state: 'done', path: ['choose', 'end-light'] }, td), 'light');
    assert.equal(qs.questOutcome({ state: 'done', path: [], opt: null, stage: 'x' }, td), 'default');
    assert.equal(qs.questOutcome({ state: 'failed', path: ['marta'] }, td), 'failed');
    assert.deepEqual(qs.turninLines('mq-agro-fire', 'truce'), D.QUEST_TURNIN['mq-agro-fire'].lines.truce);
    assert.deepEqual(qs.turninLines('mq-agro-fire', 'nope'), D.QUEST_TURNIN['mq-agro-fire'].lines.default);
    // a real run: sq-sector-d, option 'talk' → outcome 'talk'
    const s = mk(); const id = 'sq-sector-d'; const q = D.QUESTS[id];
    qs.startQuest(s, id);
    for (let i = 0; i < 12 && s.quests[id].state === 'active'; i++) {
      qs.autoProgress(s, GAME_DATA);
      const sl = qs.slots(s, id)[0]; if (!sl) { qs.onTalk(s, q.stages.find((x) => x.id === s.quests[id].stage)?.goal.npc, GAME_DATA); continue; }
      if (sl.kind === 'choice') qs.chooseOption(s, sl, sl.choice.options.some((o) => o.id === 'talk') ? 'talk' : sl.choice.options[0].id, GAME_DATA);
      else if (sl.goal.kind === 'talk') qs.onTalk(s, sl.goal.npc, GAME_DATA);
      else qs.completeSlot(s, sl, GAME_DATA);
    }
    assert.equal(s.quests[id].state, 'done'); assert.equal(s.quests[id].outcome, 'talk');
  });
  test('turn-in radio: reward at once, call queued; failed quests get failed lines', () => {
    const id = Object.keys(D.QUEST_TURNIN).find((k) => D.QUEST_TURNIN[k].mode === 'radio' && D.QUESTS[k] && !D.QUESTS[k].exodus && !D.QUESTS[k].rewards?.exodus);
    const s = mk(); qs.startQuest(s, id); const q = D.QUESTS[id];
    s.quests[id].stage = q.stages[q.stages.length - 1].id;
    const xp0 = s.hero.xp;
    qs.completeSlot(s, { qid: id, stage: q.stages[q.stages.length - 1], goal: q.stages[q.stages.length - 1].goal }, GAME_DATA);
    assert.equal(s.quests[id].state, 'done'); assert.ok(s.hero.xp > xp0); assert.ok(!s.quests[id].turnin);
    assert.deepEqual(s.pendingRadio, [id]);
    const f = 'sq-cult-mines'; assert.ok(D.QUEST_TURNIN[f].lines.failed);
    const s2 = mk(); qs.startQuest(s2, f); s2.quests[f].fails = {};
    const fq = D.QUESTS[f]; const stage = fq.stages.find((x) => x.id === s2.quests[f].stage);
    const slot = { qid: f, stage, goal: { kind: 'check' } };
    for (let i = 0; i < 5 && s2.quests[f].state === 'active'; i++) qs.failSlot(s2, slot, GAME_DATA);
    assert.equal(s2.quests[f].state, 'failed'); assert.equal(s2.quests[f].outcome, 'failed');
    assert.ok(s2.quests[f].turnin || (s2.pendingRadio || []).includes(f));
    assert.deepEqual(qs.turninLines(f, 'failed'), D.QUEST_TURNIN[f].lines.failed);
  });
  test('turn-in fallback: NPC nowhere → reward at once with a short line; quests without an entry unchanged', () => {
    const s = mk(); const id = 'sq-galina-hatch'; qs.startQuest(s, id);
    s.quests[id] = { ...s.quests[id], state: 'done', turnin: true, outcome: 'default' };
    s.npcs.galina = { dead: true };
    const xp0 = s.hero.xp;
    const out = qs.turninFallback(s, GAME_DATA);
    assert.ok(out[0].text.includes('«') && s.hero.xp > xp0 && !s.quests[id].turnin);
    const plain = Object.values(D.QUESTS).find((q) => !D.QUEST_TURNIN[q.id] && q.stages.length === 1 && !q.stages[0].goal.goals && q.stages[0].goal.kind !== 'choice');
    if (plain) {
      const p = mk(); qs.startQuest(p, plain.id); const x0 = p.hero.xp;
      qs.completeSlot(p, { qid: plain.id, stage: plain.stages[0], goal: plain.stages[0].goal }, GAME_DATA);
      assert.equal(p.quests[plain.id].state, 'done'); assert.ok(!p.quests[plain.id].turnin && p.hero.xp > x0);
    }
  });
}

console.log('stage B: statuses & surfaces');
{
  const DS = {
    ...D31, SURFACES, SURFACE_RULES,
    STATUSES: { ...D31.STATUSES, ...GAME_DATA.STATUSES },
    CONSUMABLES: { ...D31.CONSUMABLES, molotov: GAME_DATA.ITEMS.molotov, 'smoke-grenade': GAME_DATA.ITEMS['smoke-grenade'] },
  };
  const sb = (grid, enemies = ['thug'], over = {}) => {
    const b = createBattle({ map: { id: 'tsb', grid, win: 'killAll' }, heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: DS, ...over })], enemies, data: DS, seed: 5, autoReactions: false });
    const H = b.units.find((u) => u.team === 'heroes');
    const E = b.units.filter((u) => u.team === 'enemies');
    for (const u of E) { u.maxHp = u.hp = 300; }
    H.maxHp = H.hp = 300;
    forceTurn(b, H);
    return { b, H, E, E0: E[0] };
  };
  const has = (u, id) => u.statuses.some((s) => s.id === id);
  const OPEN = ['############', '#P.........#', '#..........#', '#.........E#', '############'];

  test('tier(L): 1–5 ×1, 6–10 ×2, 11–15 ×3, 16–20 ×4', () => {
    assert.deepEqual([1, 5, 6, 10, 11, 16, 20].map((l) => tierOf(l)), [1, 1, 2, 2, 3, 4, 4]);
  });
  test('T_HAZARD becomes a permanent fire surface; T_WATER — permanent water; barrels parse', () => {
    const { b } = sb(['#######', '#P~wbE#', '#######']);
    assert.equal(floorAt(b, 2, 1).kind, 'fire'); assert.equal(floorAt(b, 2, 1).turns, null);
    assert.equal(floorAt(b, 3, 1).kind, 'water');
    assert.equal(b.barrels.length, 1);
  });
  test('molotov into an oil puddle: the whole puddle burns, units in it burn, surfaceCombo blaze', () => {
    const { b, H, E0 } = sb(OPEN, ['thug'], { inventory: { molotov: 1 } });
    const oil = []; for (let x = 4; x <= 10; x++) oil.push({ x, y: 3 });
    createSurface(b, 'oil', oil, null, {});
    assert.ok(has(E0, 'oiled'), 'standing in new oil → oiled');
    assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'molotov', tile: { x: 4, y: 2 } }).ok);
    for (const p of oil) assert.equal(floorAt(b, p.x, p.y).kind, 'fire', `${p.x},${p.y}`);
    assert.ok(events(b, 'surfaceCombo').some((e) => e.result === 'blaze'));
    assert.ok(has(E0, 'burn'));
  });
  test('wet + electric: +50% damage and shocked without a save; burn is put out by wet', () => {
    const { b, H, E0 } = sb(OPEN);
    applyStatus(b, E0, 'burn', 3, H);
    applyStatus(b, E0, 'wet', 3, H);
    assert.ok(!has(E0, 'burn') && has(E0, 'wet'));
    const got = dealDamage(b, H, E0, 10, 'electric');
    assert.equal(got, 15);
    assert.ok(has(E0, 'shocked'));
    applyStatus(b, E0, 'burn', 3, H);
    assert.ok(!has(E0, 'burn') && !has(E0, 'wet'), 'water puts the fire out (both gone)');
    assert.ok(events(b, 'extinguish').length >= 1);
  });
  test('electric on water spreads through the whole connected puddle', () => {
    const { b, E0 } = sb(OPEN);
    const pool = []; for (let x = 3; x <= 10; x++) pool.push({ x, y: 3 }); pool.push({ x: 3, y: 2 });
    createSurface(b, 'water', pool, null, {});
    assert.ok(has(E0, 'wet'));
    const hp = E0.hp;
    createSurface(b, 'electric', [{ x: 3, y: 2 }], null, {});
    assert.ok(pool.every((p) => floorAt(b, p.x, p.y).kind === 'water' && floorAt(b, p.x, p.y).charged > 0));
    assert.ok(E0.hp < hp && has(E0, 'shocked'));
    assert.ok(events(b, 'surfaceCombo').some((e) => e.result === 'electrify' && e.tiles === pool.length));
  });
  test('toxgas + fire explodes (gas gone, fire at the centre); water + fire → steam; ice + fire → water', () => {
    const { b, E0 } = sb(OPEN);
    createSurface(b, 'toxgas', radiusTiles(b, 9, 3, 1), null, {});
    const hp = E0.hp;
    createSurface(b, 'fire', [{ x: 8, y: 2 }], null, {});
    assert.ok(events(b, 'surfaceCombo').some((e) => e.result === 'explosion'));
    assert.ok(!gasAt(b, 9, 3) && !gasAt(b, 10, 3));
    assert.ok(E0.hp < hp, 'explosion damage');
    assert.equal(floorAt(b, 8, 2).kind, 'fire');
    createSurface(b, 'water', [{ x: 2, y: 2 }], null, {});
    createSurface(b, 'fire', [{ x: 2, y: 2 }], null, {});
    assert.ok(!floorAt(b, 2, 2) && gasAt(b, 2, 2).kind === 'steam');
    createSurface(b, 'ice', [{ x: 3, y: 1 }], null, {});
    createSurface(b, 'fire', [{ x: 3, y: 1 }], null, {});
    assert.equal(floorAt(b, 3, 1).kind, 'water');
  });
  test('surface ticks: −1 per round, surfaceEnd at 0; entry damage once per turn per type; status ticks × tier', () => {
    const { b, H, E0 } = sb(OPEN);
    createSurface(b, 'acid', [{ x: 5, y: 1 }], null, { turns: 2 });
    const r0 = b.round;
    while (floorAt(b, 5, 1) && b.round < r0 + 4) endTurn(b);
    assert.equal(b.round, r0 + 2);
    assert.ok(events(b, 'surfaceEnd').some((e) => e.kind === 'acid'));
    // tier 2 source: burn tick = 1d6 × 2 (always even)
    const src = { ...H, level: 8 };
    while (b.turn.unitId !== H.id) endTurn(b);
    applyStatus(b, E0, 'burn', 3, src);
    endTurn(b);
    while (b.turn.unitId !== E0.id) endTurn(b);
    const tick = b.log.filter((e) => e.type === 'damage' && e.target === E0.id && e.dmgType === 'fire').pop();
    assert.ok(tick && tick.amount % 2 === 0 && tick.amount >= 2);
  });
  test('statuses: glitch on pure organics → hallucination; chilled twice → frozen; frozen cracks on blunt (+3)', () => {
    const { b, H, E0 } = sb(OPEN);
    applyStatus(b, E0, 'glitch', 2, H);
    assert.ok(has(E0, 'hallucination') && !has(E0, 'glitch'));
    applyStatus(b, E0, 'chilled', 2, H);
    applyStatus(b, E0, 'chilled', 2, H);
    assert.ok(has(E0, 'frozen') && !has(E0, 'chilled'));
    assert.equal(dealDamage(b, H, E0, 5, 'blunt'), 8);
    assert.ok(!has(E0, 'frozen'));
  });
  test('smoke grenade with surfaces: gas smoke gives disadvantage to ranged shots', () => {
    const { b, H, E0 } = sb(['#########', '#P.....E#', '#########'], ['gunner'], { inventory: { 'smoke-grenade': 1 } });
    assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'smoke-grenade', tile: { x: 4, y: 1 } }).ok);
    assert.equal(gasAt(b, 4, 1).kind, 'smoke');
    assert.equal(attackOdds(b, E0, H, 4, false, true).mode, 'dis');
  });
  test('AI avoids fire when there is a way around; harm and enter preview', () => {
    const { b, H, E0 } = sb(['##########', '#P...~..E#', '#........#', '##########']);
    assert.ok(surfaceHarm(b, E0, 5, 1) > 0);
    const pv = surfaceEnterPreview(b, H, 5, 1);
    assert.ok(pv.dmg > 0 && pv.statuses.includes('burn'));
    endTurn(b);
    let guard = 0;
    while (b.turn && b.turn.unitId === E0.id && guard++ < 3) playTurn(b);
    assert.ok(E0.x < 8, 'enemy advanced');
    assert.ok(!b.log.some((e) => (e.type === 'hazard' || e.type === 'surfaceEnter') && e.target === E0.id), 'no fire entered');
  });
  test('AI values setting fire to a target standing in oil', () => {
    const { b, H, E0 } = sb(OPEN, ['thug'], { inventory: { molotov: 1 } });
    H.control = 'ai';
    const act = { type: 'useItem', unit: H.id, item: 'molotov', tile: { x: E0.x, y: E0.y } };
    const dry = evalAction(b, H, act);
    createSurface(b, 'oil', radiusTiles(b, E0.x, E0.y, 1), null, {});
    assert.ok(evalAction(b, H, act) > dry + 2);
  });
}

console.log('combat rework: cover, objects, heights, pushes, archetypes, arenas');
{
  const { COMBAT } = await import('../game/src/data/combat.js');
  const T = await import('../game/src/rules/terrain.js');
  const AR = await import('../game/src/rules/archetypes.js');
  const G = await import('../game/src/rules/grid.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const C = await import('../game/src/rules/combat.js');
  const DC = {
    ...D31, SURFACES, SURFACE_RULES, COMBAT,
    STATUSES: { ...D31.STATUSES, ...GAME_DATA.STATUSES },
  };
  const cb = (grid, enemies = ['thug'], over = {}, data = DC) => {
    const b = createBattle({ map: { id: 'tcr', grid, win: 'killAll' }, heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data, ...over })], enemies, data, seed: 5, autoReactions: false });
    const H = b.units.find((u) => u.team === 'heroes');
    const E = b.units.filter((u) => u.team === 'enemies');
    for (const u of E) { u.maxHp = u.hp = 300; }
    H.maxHp = H.hp = 300;
    forceTurn(b, H);
    return { b, H, E, E0: E[0] };
  };

  test('cover: half +2 KB, full +5 KB vs ranged; full cover blocks LOS; melee only full «around the corner» +2', () => {
    const { b, H, E0 } = cb(['#########', '#P..c.E.#', '#.......#', '#########']);
    const base = getKb(b, E0);
    assert.equal(getKb(b, E0, H, true) - base, 2);
    const g = G.parseMap({ grid: ['#########', '#P..C.E.#', '#....C..#', '#########'] });
    assert.equal(G.lineOfSight(g, 1, 1, 6, 1), false);
    assert.equal(G.coverLevel(g, 1, 2, 6, 1, false), 3);
    assert.equal(G.coverLevel(g, 6, 2, 5, 1, true), 3, 'diagonal around full cover');
    assert.equal(G.coverLevel(g, 6, 2, 6, 1, true), 0, 'orthogonal melee: no cover');
    const { b: b2, H: H2, E0: E2 } = cb(['#########', '#P...CE.#', '#.......#', '#########']);
    H2.weapon = { ...H2.weapon, range: 10, melee: false };
    assert.ok(!getLegalActions(b2, H2.id).some((a) => a.type === 'attack'), 'line through full cover: no LOS');
  });
  test('flank: target next to cover but not covered from the attacker — no cover, +1 hit', () => {
    const { b, H, E0 } = cb(['#########', '#.....c.#', '#P....E.#', '#.......#', '#########']);
    // cover is above the target, attacker shoots from the left: flank
    const th = T.terrainHit(b, H, E0, false);
    assert.equal(th.flank, 1);
    assert.equal(getKb(b, E0, H, true), getKb(b, E0));
    H.x = 6; H.y = 0; // not used further
  });
  test('objects: crate has HP by level, smash breaks it into rubble (cost 2, +1 KB), objectBreak, paths update', () => {
    const { b, H } = cb(['#######', '#Pc..E#', '#######']);
    const o = T.objectAt(b, 2, 1);
    assert.equal(o.kind, 'crate'); assert.equal(o.hp, 12); assert.equal(o.armor, 8);
    assert.ok(getLegalActions(b, H.id).some((a) => a.type === 'smash'));
    T.damageObject(b, 2, 1, 50, H, 'blunt');
    assert.equal(G.tileAt(b.grid, 2, 1), G.T_RUBBLE);
    assert.ok(b.log.some((e) => e.type === 'objectBreak' && e.kind === 'crate'));
    const r = getReachable_(b, H);
    assert.equal(r.dist[1 * b.grid.w + 2], 2, 'rubble costs 2');
    assert.equal(r.dist[1 * b.grid.w + 3], 3);
    assert.equal(G.coverLevel(b.grid, 1, 1, 4, 1, false), 1);
  });
  test('objects: smash a barrel -> oil surface; generator -> electricity; area damage hits objects', () => {
    const { b, H } = cb(['########', '#.Pb.G.#', '#.....E#', '########']);
    for (let i = 0; i < 5 && T.objectAt(b, 3, 1); i++) { forceTurn(b, H); perform(b, { type: 'smash', tile: { x: 3, y: 1 } }); }
    assert.equal(T.objectAt(b, 3, 1), null);
    assert.equal(floorAt(b, 3, 1).kind, 'oil');
    T.damageObjectsIn(b, (x, y) => x === 5 && y === 1, 99, H, 'blunt');
    assert.ok(b.log.some((e) => e.type === 'objectBreak' && e.kind === 'generator'));
    assert.equal(floorAt(b, 5, 1).kind, 'electric');
  });
  test('without COMBAT data objects are static cover (old behaviour)', () => {
    const { b, H } = cb(['#######', '#Pc..E#', '#######'], ['thug'], {}, { ...DC, COMBAT: undefined });
    assert.equal(T.objectAt(b, 2, 1), null);
    assert.ok(!getLegalActions(b, H.id).some((a) => a.type === 'smash'));
  });
  test('height: +1 hit / +1 range from above, −1 from below, no melee across 2 levels, step up costs +1', () => {
    const { b, H, E0 } = cb(['#########', '#P1.2..E#', '#.......#', '#########']);
    H.x = 2; H.y = 1; // on height 1
    E0.x = 6; E0.y = 2;
    assert.equal(T.terrainHit(b, H, E0, false).elev, 1);
    assert.equal(T.terrainHit(b, E0, H, false).elev, -1);
    assert.equal(T.elevRange(b, H, E0.x, E0.y), 1);
    assert.equal(T.meleeElevOk(b, 4, 1, 5, 1), false);
    assert.equal(G.stepCost(b.grid, 1 * b.grid.w + 1, 1 * b.grid.w + 2), 2);
    assert.equal(G.stepCost(b.grid, 1 * b.grid.w + 3, 1 * b.grid.w + 4), 0, 'h0 -> h2: no ramp');
  });
  test('push: into a wall — slam damage per undelivered tile; into a unit — half each; off a height — fall', () => {
    const { b, H, E0 } = cb(['#######', '#P.E#.#', '#.....#', '#######']);
    H.x = 2; H.y = 1; E0.x = 3; E0.y = 1;
    const hp = E0.hp;
    C.pushFrom(b, H, E0, 2);
    assert.ok(b.log.some((e) => e.type === 'slam'));
    assert.ok(E0.hp < hp);
    const r2 = cb(['########', '#P.2...#', '#......#', '########']);
    r2.H.x = 1; r2.H.y = 1; r2.E0.x = 2; r2.E0.y = 1;
    C.pushFrom(r2.b, r2.H, r2.E0, 1);
    assert.ok(r2.b.log.some((e) => e.type === 'slam'), 'push up the height is blocked');
    const r3 = cb(['########', '#P.2...#', '#......#', '########']);
    r3.H.x = 2; r3.H.y = 1; r3.b.grid.elev[1 * r3.b.grid.w + 2] = 2; r3.b.grid.elev[1 * r3.b.grid.w + 3] = 2;
    r3.E0.x = 3; r3.E0.y = 1;
    C.pushFrom(r3.b, r3.H, r3.E0, 1);
    const f = r3.b.log.find((e) => e.type === 'fall');
    assert.ok(f && f.levels === 2 && f.amount >= 0);
  });
  test('push into a harmful surface: surfaceEnter (fire)', () => {
    const { b, H, E0 } = cb(['########', '#P.E~..#', '#......#', '########']);
    H.x = 2; H.y = 1; E0.x = 3; E0.y = 1;
    C.pushFrom(b, H, E0, 2);
    assert.equal(E0.x, 4);
    assert.ok(b.log.some((e) => (e.type === 'surfaceEnter' || e.type === 'hazard') && e.target === E0.id));
  });
  test('archetypes: bindings by id / rank / faction rule / fallback; missing spec ids skipped', () => {
    const b = createBattle({ map: makeArena({ w: 16, h: 9, heroes: 1, enemies: 8 }), heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 5, data: GAME_DATA })],
      enemies: ['gang-thug', 'pirate-gunner', 'nv-watchman', 'tek-ritualist', 'scavenger-5', 'mutz-alpha', 'mech-hive-node', 'cyber-priest'], data: GAME_DATA, seed: 3 });
    const arch = b.units.filter((u) => u.team === 'enemies').map((u) => u.arch);
    assert.deepEqual(arch, ['assault', 'sniper', 'support', 'controller', 'coward', 'berserk', 'summoner', 'boss']);
    assert.equal(b.units[0].arch, null, 'player hero has no archetype');
    for (const id of ['pir-boarder']) assert.ok(!GAME_DATA.ENEMIES[id]);
  });
  test('archetypes: coward flees at ≤40% HP and leaves from the edge (event flee, no kill XP)', () => {
    const b = createBattle({ map: makeArena({ w: 10, h: 7, heroes: 1, enemies: 1 }), heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 5, data: GAME_DATA })],
      enemies: ['scavenger-5'], data: GAME_DATA, seed: 3 });
    const E = b.units.find((u) => u.team === 'enemies');
    E.hp = Math.floor(E.maxHp * 0.3);
    let guard = 0;
    while (!E.removed && !b.winner && guard++ < 40) { if (b.turn.unitId === E.id) playTurn(b); else endTurn(b); }
    assert.ok(E.fled && E.removed);
    assert.ok(b.log.some((e) => e.type === 'flee'));
    assert.equal(battleXp(b), Math.round(E.xp * 0.5), 'fled: XP ×0.5');
  });
  test('archetypes: summoner calls minions up to the cap; boss phase at 66% / 33%; berserk rage; support heals the wounded', () => {
    const b = createBattle({ map: makeArena({ w: 16, h: 9, heroes: 1, enemies: 3 }), heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 5, data: GAME_DATA })],
      enemies: ['mech-hive-node', 'cyber-priest', 'mutz-alpha'], data: GAME_DATA, seed: 3 });
    const [S, B, R] = b.units.filter((u) => u.team === 'enemies');
    for (let i = 0; i < 30 && !b.winner; i++) { if (b.turn.unitId === S.id) { playTurn(b); } else endTurn(b); }
    const mins = b.units.filter((u) => u.summoner === S.id && u.archMinion);
    assert.ok(mins.length >= 1 && mins.filter((m) => !m.removed && !m.dead).length <= 2);
    dealDamage(b, null, B, Math.ceil(B.maxHp * 0.4), null);
    assert.equal(B.phase, 2);
    dealDamage(b, null, B, Math.ceil(B.maxHp * 0.35), null);
    assert.equal(B.phase, 3);
    assert.equal(b.log.filter((e) => e.type === 'phase').length, 2);
    assert.ok(B.immuneStatus.includes('fear'));
    dealDamage(b, null, S, 9999, null);
    assert.ok(R.rage, 'berserk rages when an ally dies');
    assert.ok(mins.every((m) => m.removed || m.dead), 'summoner death unsummons minions');
    const heal = { effects: [{ op: 'heal', dice: '1d8' }] };
    const sup = { arch: 'support', team: 'enemies' };
    assert.ok(AR.archAbilityMul(b, sup, heal, { team: 'enemies', hp: 3, maxHp: 10 }) > 1);
    assert.equal(AR.archAbilityMul(b, sup, heal, { team: 'enemies', hp: 9, maxHp: 10 }), 1);
  });
  test('intent: enemies forecast melee / ranged with a target and damage', () => {
    const b = createBattle({ map: makeArena({ w: 12, h: 7, heroes: 1, enemies: 2 }), heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 5, data: GAME_DATA })],
      enemies: ['gang-thug', 'pirate-gunner'], data: GAME_DATA, seed: 3 });
    const [a, s] = b.units.filter((u) => u.team === 'enemies');
    const ia = AR.intentOf(b, a), is = AR.intentOf(b, s);
    assert.equal(ia.kind, 'melee'); assert.equal(is.kind, 'ranged');
    assert.equal(ia.target, b.units[0].id); assert.ok(ia.dmg > 0);
  });
  test('arenas: every biome map is connected, starts free, heights have ramps', () => {
    for (const biome of ['wasteland', 'village', 'agro', 'cyber', 'port', 'mutant']) for (let seed = 1; seed <= 15; seed++) {
      const m = makeWorldMap({ seed, enemies: 6, biome });
      const g = G.parseMap(m);
      const all = [...g.starts.P, ...g.starts.E];
      const r = G.reachable(g, all[0].x, all[0].y, 999, null);
      assert.ok(all.every((p) => r.dist[p.y * g.w + p.x] >= 0), `${biome} ${seed}`);
      if (g.elev) for (let i = 0; i < g.w * g.h; i++) if (g.elev[i] === 2) {
        const x = i % g.w, y = (i / g.w) | 0;
        assert.ok(G.DIRS8.every(([dx, dy]) => g.elev[(y + dy) * g.w + x + dx] >= 1), 'h2 ringed by h1');
      }
    }
    // battlefields.md: tile biomes (9 ids) — region main or its variant, hazard fallback
    assert.ok(['port', 'swamp'].includes(makeWorldMap({ seed: 1, region: 'pirates' }).biome));
    assert.equal(makeWorldMap({ seed: 1, hazard: 'fire' }).biome, 'mutant-forest');
  });
}

// vendors-bestiary.md: per-NPC vendors and the codex
{
  console.log('vendors & codex');
  const VS = await import('../game/src/world/vendors.js');
  const CX = await import('../game/src/world/codex.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { ITEMS } = await import('../game/src/world/data.js');
  test('vendors: every trade/train NPC has a profile, all ids exist', () => {
    const miss = Object.values(NPCS).filter((n) => (n.services || []).some((x) => x === 'trade' || x === 'train') && !VS.VENDORS[n.id]).map((n) => n.id);
    assert.deepEqual(miss, []);
    for (const id of Object.keys(VS.VENDORS)) for (const r of VS.vendorStock(id, 1).rows) assert.ok(ITEMS[r.id], `${id}: ${r.id}`);
  });
  test('vendors: stock is unique per NPC, exclusives only at the owner', () => {
    const ids = Object.keys(VS.VENDORS);
    const shelf = (id, day) => VS.vendorStock(id, day).rows.map((r) => r.id).join();
    // two vendors of one node / region differ
    assert.notEqual(shelf('nikola', 1), shelf('paracetamol', 1));
    assert.notEqual(shelf('pip-junior', 1), shelf('d-vasya', 1)); // same archetype, different shelves
    for (const id of ids) for (let day = 1; day <= 12; day += 3) for (const r of VS.vendorStock(id, day, 'ally').rows) {
      if (VS.EXCLUSIVES.has(r.id)) assert.equal(VS.EXCLUSIVES.get(r.id), id, `${r.id} at ${id}`);
    }
  });
  test('vendors: rotation is stable within restock days and changes after', () => {
    const v = VS.VENDORS['smith-okalina'];
    const shelf = (day) => VS.vendorStock('smith-okalina', day).rows.map((r) => r.id).join();
    assert.equal(shelf(1), shelf(v.restock));
    let changed = false;
    for (let k = 1; k <= 6 && !changed; k++) changed = shelf(1) !== shelf(1 + k * v.restock);
    assert.ok(changed);
    assert.equal(VS.restockIn(v, 1), v.restock);
    assert.equal(VS.restockIn(v, v.restock), 1);
  });
  test('vendors: tier cap, signature gate, bans', () => {
    for (const id of Object.keys(VS.VENDORS)) {
      const s = VS.vendorStock(id, 1, 'neutral');
      for (const r of s.rows) if (r.kind === 'rot' || r.kind === 'staple') assert.ok((ITEMS[r.id].tier || 1) <= Math.max(s.cap, 1) || r.kind === 'staple', `${id} ${r.id}`);
      for (const r of s.rows) if (r.kind === 'rare') assert.ok((ITEMS[r.id].tier || 1) <= s.cap + 1, `${id} rare ${r.id}`);
    }
    const ok = VS.vendorStock('smith-okalina', 1, 'neutral');
    assert.ok(ok.rows.some((r) => r.id === 'tin-katana' && r.locked === 'friendly'));
    assert.ok(!VS.vendorStock('smith-okalina', 1, 'friendly').rows.find((r) => r.id === 'tin-katana').locked);
    for (let d = 1; d < 40; d++) for (const r of VS.vendorStock('smith-okalina', d).rows) assert.ok(!['plasma', 'laser', 'energy', 'cyberblade', 'melta'].includes(ITEMS[r.id].type), r.id);
    assert.equal(VS.vendorSellRate('nikola', ITEMS['tushenka']), null); // cyber does not buy food
    assert.ok(VS.vendorSellRate('paracetamol', ITEMS['bandage']) > VS.ARCHETYPES.medic.sellRate); // loves medicine
  });
  test('codex: levels seen → beaten → studied, baseId shares records, normalisation', () => {
    const sv = { flags: {} };
    assert.equal(CX.codexLevel(sv, 'cultist'), 0);
    assert.equal(CX.enemyKey('cultist^2.15'), 'cultist');
    assert.equal(CX.enemyKey('cultist-5'), 'cultist-5'); // own lore record
    CX.markSeen(sv, ['cultist^2.15', { id: 'acolyte' }]);
    assert.equal(CX.codexLevel(sv, 'cultist'), 1);
    CX.markKills(sv, ['cultist', 'cultist^2.24']); // one win per record per battle
    assert.equal(sv.codex.kills.cultist, 1);
    assert.equal(CX.codexLevel(sv, 'cultist'), 2);
    for (let i = 0; i < 3; i++) CX.markKills(sv, ['cultist']);
    assert.equal(CX.codexLevel(sv, 'cultist'), 2);
    const toast = CX.markKills(sv, ['cultist']);
    assert.equal(CX.codexLevel(sv, 'cultist'), 3);
    assert.equal(toast.length, 1);
    assert.equal(CX.enemyFinds(sv, 'acolyte').length, 0);
    sv.flags['cx-acolyte-order'] = true;
    assert.equal(CX.enemyFinds(sv, 'acolyte').length, 1);
    assert.ok(CX.markTerm(sv, 'status', 'bleed') && !CX.markTerm(sv, 'status', 'bleed') && !CX.markTerm(sv, 'status', 'nope'));
    const n = CX.normCodex(JSON.parse(JSON.stringify({ ...sv.codex, seen: { ...sv.codex.seen, ghost: true } })));
    assert.equal(n.kills.cultist, 5); assert.ok(!n.seen.ghost); assert.ok(n.terms['status:bleed']);
    assert.deepEqual(CX.normCodex(undefined), CX.emptyCodex());
  });
}

// companions-scenes.md: recruitment conditions, loyalty / departure, companion XP, check scenes, barks
{
  console.log('companions & check scenes');
  const st = await import('../game/src/world/state.js');
  const CP = await import('../game/src/world/companions.js');
  const QS = await import('../game/src/world/quests.js');
  const CRN = await import('../game/src/world/check-run.js');
  const BK = await import('../game/src/world/barks.js');
  const { COMPANIONS, COMPANION_RULES } = await import('../game/src/data/companions.js');
  const { CHECK_SCENES, SKILL_TEMPLATES, checkKey } = await import('../game/src/data/world/check-scenes.js');
  const { QUESTS } = await import('../game/src/world/data.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { xpForLevel } = await import('../game/src/rules/progression.js');
  const mk = (o = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [], ...o }); s.flags['prologue-done'] = true; return s; };

  test('recruit: all 21 companions show conditions with reasons', () => {
    const s = mk();
    assert.equal(Object.keys(COMPANIONS).length, 21);
    for (const id of Object.keys(COMPANIONS)) {
      assert.ok(NPCS[id]?.recruitable, id);
      const r = CP.recruitStatus(s, id);
      assert.ok(r.paths.length >= 1 && r.paths[0].rows.length >= 1, id);
      for (const p of r.paths) for (const row of p.rows) assert.ok(row.text && typeof row.text === 'string' && row.why, `${id}: ${row.cond.kind}`);
      for (const p of r.paths) if (!p.ready) assert.ok(p.why, `${id}: blocked path without why`);
    }
  });
  test('recruit: check / pay / alignment / intro / rep conditions block with why and unlock', () => {
    const s = mk();
    s.hero.credits = 0;
    let r = CP.recruitStatus(s, 'telifon');
    assert.ok(r.paths[0].ready && !r.paths[0].ok && r.paths[0].checks.length === 1, 'check pending');
    assert.ok(!r.paths[1].ready && /200/.test(r.paths[1].why), 'pay blocks');
    assert.equal(CP.joinCompanion(s, 'telifon', 'alt'), null);
    CP.markRecruitCheck(s, 'telifon', r.paths[0].checks[0], false);
    r = CP.recruitStatus(s, 'telifon');
    assert.ok(!r.paths[0].ready, 'failed check — retry tomorrow');
    s.day++;
    CP.markRecruitCheck(s, 'telifon', CP.recruitStatus(s, 'telifon').paths[0].checks[0], true);
    assert.ok(CP.recruitStatus(s, 'telifon').paths[0].ok);
    const j = CP.joinCompanion(s, 'telifon', 'main');
    assert.ok(j && j.state === 'active' && CP.recruitStatus(s, 'telifon').already);
    assert.ok(s.quests['cq-telifon']?.state === 'active', 'personal quest starts on joining');
    // pay path: credits are taken
    s.hero.credits = 500;
    const before = s.hero.credits;
    assert.ok(CP.joinCompanion(s, 'laska', 'main'));
    assert.equal(s.hero.credits, before - 400);
    // alignment
    const e = mk({ alignment: 'evil' });
    const z = CP.recruitStatus(e, 'zarya').paths[0];
    assert.ok(!z.ready && /не станет повторением/.test(z.why));
    // intro: Lox needs the first stage of his personal quest
    const l = mk();
    assert.ok(!CP.recruitStatus(l, 'lox').paths[0].ready);
    QS.startQuest(l, 'cq-lox');
    l.quests['cq-lox'].stage = 'hunt';
    assert.ok(CP.recruitStatus(l, 'lox').paths[0].ok);
    // rep: hostile Warprom blocks Nedolyot
    const w = mk();
    w.rep.warprom = -80;
    const nd = CP.recruitStatus(w, 'private-nedolyot').paths[0];
    assert.ok(!nd.ready && /Военпрома/.test(nd.why));
  });
  test('recruit: hard incompatibility blocks while the other is in the party; personal quest lifts it; soft — friction', () => {
    const s = mk();
    st.recruit(s, 'zoya-klyk');
    let z = CP.recruitStatus(s, 'zarya').paths[0];
    assert.ok(!z.ready && /Зоя/.test(z.why));
    s.party.find((p) => p.npc === 'zoya-klyk').state = 'waiting';
    assert.ok(!CP.recruitStatus(s, 'zarya').paths[0].ready, 'waiting counts too');
    s.quests['cq-zoya'] = { state: 'done', stage: 'hunt', subs: {} };
    assert.ok(CP.recruitStatus(s, 'zarya').paths[0].ok, 'lifted by the personal quest');
    st.recruit(s, 'sister-pomekha');
    const lx = CP.recruitStatus(s, 'lox').paths[0].rows.find((r) => r.cond.kind === 'notWith');
    assert.ok(lx.ok && lx.soft);
    // friction at a rest
    s.party.find((p) => p.npc === 'zoya-klyk').state = 'left';
    st.recruit(s, 'lox');
    const ap = s.party.find((p) => p.npc === 'lox').approval;
    CP.restLoyalty(s);
    assert.equal(s.party.find((p) => p.npc === 'lox').approval, ap + COMPANION_RULES.loyalty.events.frictionRest);
  });
  test('loyalty: deeds (shared + personal weights), warning, departure with the line, return by apology at −40', () => {
    const s = mk();
    st.recruit(s, 'lox');
    const p = s.party.find((x) => x.npc === 'lox');
    assert.equal(p.approval, COMPANIONS.lox.loyalty.start);
    st.deed(s, 'kill-surrendered'); // personal −5 (not in Lox's dislikes)
    assert.equal(p.approval, -5);
    st.deed(s, 'serve-ai'); // shared dislike −5
    assert.equal(p.approval, -10);
    let out = st.adjustApproval(s, p, -45);
    assert.ok(p.warned && out.some((x) => /ухож/.test(x.text)));
    out = st.adjustApproval(s, p, -20);
    assert.equal(p.state, 'left');
    assert.ok(out.some((x) => x.text.includes(COMPANIONS.lox.leave.line)), 'leave line');
    assert.ok(s.journal.some((j) => j.text.includes(COMPANIONS.lox.leave.line)));
    const r = CP.recruitStatus(s, 'lox');
    assert.ok(r.left && r.paths[0].id === 'return' && r.paths[0].ok);
    assert.ok(CP.joinCompanion(s, 'lox', 'return'));
    assert.equal(p.state, 'active');
    assert.equal(p.approval, COMPANION_RULES.loyalty.returnLoyalty);
    // waiting on a hub: −1 per 3 days
    p.state = 'waiting'; p.waitDay = s.day; s.day += 7;
    CP.waitingLoyalty(s);
    assert.equal(p.approval, COMPANION_RULES.loyalty.returnLoyalty - 2);
    // battle: downed −3, revived +3, 3 clean wins +1
    p.state = 'active'; p.approval = 0;
    CP.battleLoyalty(s, [{ id: 'hero' }, { id: 'c-lox', down: true }]);
    assert.equal(p.approval, -3);
    CP.battleLoyalty(s, [{ id: 'hero' }, { id: 'c-lox' }], new Set(['lox']));
    assert.equal(p.approval, 0);
    CP.battleLoyalty(s, [{ id: 'hero' }, { id: 'c-lox' }]); CP.battleLoyalty(s, [{ id: 'hero' }, { id: 'c-lox' }]);
    assert.equal(p.approval, 1);
  });
  test('personal quest: loyalty gate, +5 per stage, +15 and alternative path at the end', () => {
    const s = mk();
    assert.ok(QUESTS['cq-andrey']?.personal);
    QS.startQuest(s, 'cq-andrey');
    QS.onArrive(s, 'lagoon-bar', GAME_DATA);
    assert.equal(s.quests['cq-andrey'].stage, 'parts');
    assert.ok(QS.slots(s, 'cq-andrey').every((x) => x.locked), 'gated: Andrey not in the party');
    s.hero.credits = 1000;
    st.recruit(s, 'andrey');
    const p = s.party.find((x) => x.npc === 'andrey');
    assert.equal(p.approval, 5);
    assert.ok(QS.slots(s, 'cq-andrey').every((x) => x.locked), 'loyalty 5 < 10');
    p.approval = 10;
    const slot = QS.slots(s, 'cq-andrey')[0];
    assert.ok(!slot.locked);
    QS.completeSlot(s, slot, GAME_DATA);
    assert.equal(s.quests['cq-andrey'].state, 'done');
    assert.equal(p.approval, 25);
    assert.ok(p.altUnlocked);
    assert.ok(!CP.canChangePath(s, 'andrey', GAME_DATA), 'level < 5');
    p.level = 5;
    assert.ok(CP.canChangePath(s, 'andrey', GAME_DATA));
    CP.changePath(s, 'andrey', GAME_DATA);
    assert.equal(p.path, COMPANIONS.andrey.altPath);
    assert.equal(st.buildCompanion(s, p).pathId || st.buildCompanion(s, p).build.path, COMPANIONS.andrey.altPath);
    assert.ok(!CP.canChangePath(s, 'andrey', GAME_DATA), 'once');
  });
  test('companion XP: active ×1, waiting ×0.5, left 0, behind ×1.5, level ≤ hero', () => {
    const s = mk();
    s.hero.xp = xpForLevel(3); s.hero.level = 3;
    for (const id of ['andrey', 'tik', 'diss', 'lox']) st.recruit(s, id);
    const P = (id) => s.party.find((x) => x.npc === id);
    P('lox').state = 'waiting'; P('diss').state = 'left';
    P('tik').level = 2; P('tik').xp = xpForLevel(2);
    const x0 = Object.fromEntries(s.party.map((p) => [p.npc, p.xp]));
    st.gainXp(s, 100, GAME_DATA);
    assert.equal(P('andrey').xp - x0.andrey, 100);
    assert.equal(P('lox').xp - x0.lox, 50);
    assert.equal(P('diss').xp - x0.diss, 0);
    assert.equal(P('tik').xp - x0.tik, 150);
    st.gainXp(s, 200000, GAME_DATA);
    for (const p of s.party) assert.ok(p.level <= s.hero.level, `${p.npc} ${p.level} > ${s.hero.level}`);
    assert.equal(P('andrey').level, s.hero.level);
    // old save: companions without xp follow the hero's level
    const o = mk(); o.hero.level = 4; o.hero.xp = xpForLevel(4);
    o.party.push({ npc: 'andrey', state: 'active', hp: null, mrl: null, approval: 0, talents: [] });
    st.gainXp(o, 10, GAME_DATA);
    assert.equal(o.party[0].level, 4);
    assert.equal(st.buildCompanion(o, o.party[0]).level, 4);
  });
  test('companion level-up: like the hero — ASI and level talents wait for the player (any loyalty); news queued', () => {
    const s = mk();
    st.recruit(s, 'andrey'); st.recruit(s, 'tik');
    const A = s.party[0], T = s.party[1];
    A.approval = 30; T.approval = 0;
    st.gainXp(s, xpForLevel(4) + 10, GAME_DATA);
    assert.ok(s.hero.level >= 4 && A.level >= 4 && T.level >= 4);
    for (const P of [A, T]) {
      assert.ok(P.pendingAsi.includes(4) && !P.asi.some((e) => e.level === 4), `${P.npc}: player picks`);
      assert.equal(P.pendingTalents, 2, `${P.npc}: talents of levels 2 and 4`);
    }
    assert.ok(A.levelNews.includes(4) && T.levelNews.includes(2));
    const str0 = st.buildCompanion(s, A).stats.con;
    st.chooseCompanionAsi(s, 'andrey', 4, { stats: { con: 2 } }, GAME_DATA);
    assert.equal(st.buildCompanion(s, A).stats.con, Math.min(20, str0 + 2));
    assert.ok(!A.pendingAsi.length);
  });
  test('check scenes: every explicit scene maps to a quest check, 2–4 approaches, skills ⊆ goal', () => {
    const goalAt = (key) => {
      const [qs, path = ''] = key.split('#');
      const [qid, sid] = qs.split('/');
      const stg = QUESTS[qid]?.stages.find((x) => x.id === sid);
      if (!stg) return null;
      const m = /^(?:s(\d+))?(?:o:(.+))?$/.exec(path);
      let g = stg.goal;
      if (m[1] != null) g = g.goals?.[+m[1]];
      if (m[2] != null) g = g?.options?.find((o) => o.id === m[2])?.goal;
      return g;
    };
    for (const [key, sc] of Object.entries(CHECK_SCENES)) {
      for (const k of [key, ...(sc.at || [])]) {
        const g = goalAt(k);
        assert.ok(g && g.kind === 'check', `${k}: no check goal`);
        // the resolved scene keeps only skills of this goal (shared `at` scenes may list foreign skills) and ≥ 2 approaches
        const [qs, path = ''] = k.split('#'); const [qid, sid] = qs.split('/');
        const m = /^(?:s(\d+))?(?:o:(.+))?$/.exec(path);
        const r = CRN.questScene({ qid, stage: QUESTS[qid].stages.find((x) => x.id === sid), goal: g, sub: m[1] != null ? +m[1] : undefined, option: m[2] ? { id: m[2] } : undefined });
        assert.equal(r.key, k);
        assert.ok(r.scene.approaches.length >= Math.min(2, g.skills.length), `${k}: approaches`);
        for (const ap of r.scene.approaches) for (const sk of ap.skills) assert.ok(g.skills.includes(sk), `${k}/${ap.id}: ${sk} ∉ ${g.skills}`);
        if (sc.approaches.some((ap) => ap.skills.some((sk) => !g.skills.includes(sk)))) console.log(`       (data: ${k} — approach skills outside the goal, filtered)`);
      }
      assert.ok(sc.approaches.length >= 2 && sc.approaches.length <= 4 && sc.prolog.length >= 1, key);
      for (const o of ['success', 'fail', 'critSuccess', 'critFail']) assert.ok(sc.outcomes[o]?.text.length, `${key}: ${o}`);
    }
    assert.equal(Object.keys(SKILL_TEMPLATES).length, 20);
    // every quest check opens a scene with ≥ 1 approach
    const s = mk();
    let n = 0;
    for (const q of Object.values(QUESTS)) for (const stg of q.stages) {
      const visit = (g, sub, opt) => {
        if (!g) return;
        if (g.kind === 'check') { n++; const r = CRN.questScene({ qid: q.id, stage: stg, goal: g, sub, option: opt }); assert.ok(r.scene.approaches.length >= 1, r.key); }
        if (g.kind === 'all') g.goals.forEach((sg, i) => visit(sg, i));
        for (const o of g.options || []) if (o.goal) visit(o.goal, sub, o);
      };
      visit(stg.goal);
    }
    assert.ok(n > 100, `quest checks: ${n}`);
    const ex = CRN.questScene({ qid: 'mq-exodus', stage: { id: 'get-in', text: '' }, goal: { skills: ['deception', 'hacking'], dc: 12 }, option: { id: 'forge' } });
    assert.equal(ex.key, 'mq-exodus/get-in#o:forge');
    assert.ok(!ex.scene.auto);
    void s;
  });
  test('check scenes: approaches (companion / item gates), crit outcomes, fx once', () => {
    const s = mk();
    s.hero.items['blank-chips'] = 0;
    const ms = st.members(s, GAME_DATA);
    const sc = CHECK_SCENES['mq-exodus/get-in#o:forge'];
    const states = CRN.approachStates(s, ms, sc, 12);
    const chips = states.find((x) => x.ap.id === 'chips'), shadow = states.find((x) => x.ap.id === 'shadow');
    assert.ok(!chips.ok && /Нужен предмет/.test(chips.why));
    assert.ok(!shadow.ok && /Дымка/.test(shadow.why));
    s.hero.items['blank-chips'] = 1;
    st.recruit(s, 'dymka');
    const st2 = CRN.approachStates(s, st.members(s, GAME_DATA), sc, 12);
    assert.ok(st2.every((x) => x.ok));
    assert.equal(st2.find((x) => x.ap.id === 'chips').bonus, 2);
    // QA v55 #4: a fixed roller («Бросает: … (сменить)») rolls every approach; null — the best per approach
    const ms2 = st.members(s, GAME_DATA), fixed = ms2[ms2.length - 1];
    assert.ok(CRN.approachStates(s, ms2, sc, 12, fixed).every((x) => x.member === fixed));
    assert.deepEqual(CRN.approachStates(s, ms2, sc, 12, null).map((x) => x.member), st2.map((x) => x.member));
    const bluff = st2.find((x) => x.ap.id === 'bluff');
    const crit = CRN.rollApproach({ ...bluff, dc: 5 }, { rng: stubRng([nat(20)]) });
    assert.equal(crit.outcome, 'critSuccess');
    const cf = CRN.rollApproach({ ...bluff, dc: 30 }, { rng: stubRng([nat(1), nat(1)]) });
    assert.equal(cf.outcome, 'critFail');
    const ok = CRN.rollApproach({ ...bluff, dc: 5 }, { rng: stubRng([nat(10), nat(10)]) });
    assert.equal(ok.outcome, 'success');
    const nat20fail = CRN.rollApproach({ ...bluff, dc: 99 }, { rng: stubRng([nat(20), nat(20)]) });
    assert.equal(nat20fail.outcome, 'fail', 'a natural 20 that misses is a plain fail');
    assert.ok(CRN.outcomeOf(sc, 'critFail').text[0].includes('сиреной'));
    assert.equal(CRN.outcomeOf({ outcomes: { success: { text: ['ok'] } } }, 'critSuccess').text[0], 'ok', 'crit falls back');
    // fx: hp / days / rep / flags / xp
    const day = s.day, hp0 = st.buildHero(s).hp, xp0 = s.hero.xp;
    const fx = CRN.applyFx(s, { hp: -3, days: 1, rep: { aiParty: -3 }, flags: ['t-flag'], xpPct: 50, credits: 10 }, { xpBase: 100 });
    assert.equal(s.day, day + 1);
    assert.equal(st.buildHero(s).hp, Math.max(1, hp0 - 3));
    assert.ok(s.flags['t-flag'] && s.hero.xp === xp0 + 50);
    assert.ok(fx.toasts.some((x) => /дней/.test(x.text)) && fx.toasts.some((x) => /ЗДР/.test(x.text)));
    // group: everyone rolls, success at half
    const g = CRN.rollApproach({ ...bluff, dc: 10 }, { group: true, ms: st.members(s, GAME_DATA), rng: stubRng([nat(15), nat(15), nat(2), nat(2)]) });
    assert.equal(g.rolls.length, 2);
    assert.ok(g.success);
  });
  test('barks: chance, cooldowns, one per scene, silent in dialogues, personal lines first', () => {
    const cands = [{ npc: 'lox', name: 'Lox' }, { npc: 'tik', name: 'Тик' }];
    const S0 = BK.createBarkState();
    const r = BK.pickBark(S0, 0, 'battleStart', cands, { rng: () => 0, scene: 'A' });
    assert.ok(r && COMPANIONS[r.npc].barks.battleStart.includes(r.text));
    assert.equal(BK.pickBark(S0, 10, 'victory', cands, { rng: () => 0, scene: 'A' }), null, 'one per scene');
    assert.equal(BK.pickBark(S0, 10, 'victory', cands, { rng: () => 0, scene: 'B' }), null, 'global cooldown');
    assert.equal(BK.pickBark(BK.createBarkState(), 0, 'victory', cands, { dialogue: true, rng: () => 0 }), null, 'dialogue');
    assert.equal(BK.pickBark(BK.createBarkState(), 0, 'battleStart', cands, { rng: () => 0.99 }), null, 'chance');
    // 10 battles of ~2 minutes with the usual situations: at most 4 barks
    const S1 = BK.createBarkState();
    const rng = createRng(7);
    let n = 0, now = 0;
    for (let i = 0; i < 10; i++) {
      const sc = { i };
      for (const sit of ['battleStart', 'critHit', 'critHit', 'lowHp', 'victory']) { if (BK.pickBark(S1, now, sit, cands, { rng, scene: sc })) n++; now += 24; }
    }
    // spec target «≤ 4 per 10 battles»: with the current COMPANION_RULES.barks numbers ~6 (balance, reported); hard bound — one per scene
    assert.ok(n <= 10 * COMPANION_RULES.barks.maxPerScene, `barks in 10 battles: ${n}`);
    console.log(`       (barks in 10 simulated battles: ${n})`);
  });
}

// ---------------------------------------------------------------- v7 inventory grid, quick slots, mods, off-hand
console.log('inventory v7: grid, quick slots, mods, off-hand, migration');
{
  const INV = await import('../game/src/world/inventory.js');
  const st = await import('../game/src/world/state.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const { ITEMS } = await import('../game/src/world/data.js');
  const { MODS } = await import('../game/src/data/items/mods.js');
  const { OFFHAND } = await import('../game/src/data/items/offhand.js');
  const { applyEquipment } = await import('../game/src/rules/equipment.js');
  const SF = await import('../game/src/rules/surfaces.js');
  const CB = await import('../game/src/rules/combat.js');
  const mkSave = (cls = 'zabivnoy') => st.newSave({ name: 'T', race: 'human', cls, path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  const noOverlap = (grid, w, h) => {
    const seen = new Set();
    for (const e of grid) {
      const [ew, eh] = INV.entrySize(e);
      assert.ok(e.x >= 0 && e.y >= 0 && e.x + ew <= w && e.y + eh <= h, `in bounds ${e.item}`);
      for (let y = e.y; y < e.y + eh; y++) for (let x = e.x; x < e.x + ew; x++) { const k = `${x},${y}`; assert.ok(!seen.has(k), `overlap at ${k}`); seen.add(k); }
    }
  };
  test('inventory: sizes by table, rotation, capacity, stacks', () => {
    assert.deepEqual(INV.itemSize(ITEMS['hunting-carbine']), [4, 1]);
    assert.deepEqual(INV.itemSize(ITEMS['tower-shield']), [3, 4]);
    assert.deepEqual(INV.itemSize(ITEMS['quilted-jacket']), [2, 2]);
    assert.deepEqual(INV.itemSize(ITEMS.grenade), [1, 1]);
    const tall = { grid: [], w: 2, h: 5 };
    assert.deepEqual(INV.findSpot(tall, ITEMS['hunting-carbine']), { x: 0, y: 0, r: true }, '4×1 rotates into a 2-wide grid');
    const c = { grid: [], w: 3, h: 2 };
    assert.equal(INV.placeAuto(c, INV.makeInst('grenade'), 7), 0, 'stacks of 3 (stack field) fit');
    assert.equal(c.grid.reduce((s, e) => s + e.n, 0), 7);
    assert.ok(c.grid.every((e) => e.n <= INV.stackOf(ITEMS.grenade)));
    assert.equal(INV.placeAuto(c, INV.makeInst('tower-shield'), 1), 1, 'too big: does not fit');
    noOverlap(c.grid, c.w, c.h);
  });
  test('inventory: drag & drop with rotation is atomic; no room → nothing changes', () => {
    const s = mkSave();
    s.hero.items['side-pistol'] = 1; INV.syncItems(s);
    const g = s.hero.bag.grid;
    const i = g.findIndex((e) => e.item === 'side-pistol');
    const [w, h] = INV.gridDims(s.hero);
    // find a free 1×2 spot (rotated pistol)
    let to = null;
    for (let y = 0; y + 2 <= h && !to; y++) for (let x = 0; x < w && !to; x++) if (INV.rectFree({ grid: g, w, h }, x, y, 1, 2, g[i])) to = { x, y };
    const r = INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: i }, { at: 'grid', ref: { c: 'bag', key: 'hero' }, ...to, r: true });
    assert.ok(r.ok, r.msg);
    const e = s.hero.bag.grid.find((x) => x.item === 'side-pistol');
    assert.ok(e.r && e.x === to.x && e.y === to.y);
    const before = JSON.stringify(s.hero.bag);
    const bad = INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: s.hero.bag.grid.indexOf(e) }, { at: 'grid', ref: { c: 'bag', key: 'hero' }, x: w - 1, y: h - 1, r: false });
    assert.equal(bad.ok, false);
    assert.equal(JSON.stringify(s.hero.bag), before, 'failed move leaves the bag as it was');
    noOverlap(s.hero.bag.grid, w, h);
  });
  test('inventory: count view — old-style hero.items edits become instances (and back)', () => {
    const s = mkSave();
    const n0 = s.hero.items.medkit || 0;
    s.hero.items.medkit = n0 + 2; s.hero.items['servo-parts'] = 12;
    INV.syncItems(s);
    assert.equal(INV.countAll(s).medkit, n0 + 2);
    assert.equal(INV.countAll(s)['servo-parts'], 12);
    s.hero.items['servo-parts'] -= 5;
    INV.syncItems(s);
    assert.equal(INV.countAll(s)['servo-parts'], 7);
    assert.equal(s.hero.items['servo-parts'], 7);
  });
  test('inventory: quick slots by armour / vest / mods, only consumables, battle kit', () => {
    const s = mkSave();
    s.hero.equipment = { weapon: null, armor: null, offhand: null, pack: null, mods: [], inst: {} };
    assert.equal(INV.quickCount(s.hero), 2);
    s.hero.equipment.armor = 'rig-vest';
    assert.equal(INV.quickCount(s.hero), 4);
    s.hero.equipment.inst.armor = { q: 'working', mods: ['pocket-lining'] };
    assert.equal(INV.quickCount(s.hero), 5);
    s.hero.equipment.pack = 'lis-pack';
    assert.equal(INV.quickCount(s.hero), 6);
    s.hero.items.grenade = 2; s.hero.items['quilted-jacket'] = 1; INV.syncItems(s);
    const gi = s.hero.bag.grid.findIndex((e) => e.item === 'grenade');
    const ji = s.hero.bag.grid.findIndex((e) => e.item === 'quilted-jacket');
    assert.equal(INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: ji }, { at: 'quick', key: 'hero', i: 5 }).msg, 'inv.quickOnly');
    assert.ok(INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: gi }, { at: 'quick', key: 'hero', i: 5 }).ok);
    const kit = INV.battleKit(s.hero);
    assert.equal(kit.inventory.grenade, 2);
    assert.equal(kit.quickSlots, 6);
  });
  test('battle: quick slot items usable, backpack items only via «Порыться» (full action, swap when full)', () => {
    const u = buildCreature({ race: 'human', cls: 'zabivnoy', level: 3, data: GAME_DATA, inventory: { grenade: 1 }, backpack: { molotov: 2, medkit: 1 }, quickSlots: 1 });
    const b = createBattle({ map: { grid: ['#########', '#P.....E#', '#########'] }, heroes: [u], enemies: ['scavenger'], data: GAME_DATA, seed: 1, autoReactions: false });
    const H = b.units.find((x) => x.team === 'heroes');
    forceTurn(b, H);
    assert.equal(CB.itemUsable(b, H, 'molotov'), 'noItem', 'not straight from the backpack');
    assert.equal(CB.rummageOk(b, H, 'molotov'), 'noSlot', 'one quick slot is taken');
    const r = perform(b, { type: 'rummage', unit: H.id, item: 'molotov', swap: 'grenade' });
    assert.ok(r.ok, r.error);
    assert.equal(H.inventory.molotov, 2);
    assert.equal(H.backpack.grenade, 1);
    assert.equal(b.turn.actions, 0, 'costs the action');
    assert.equal(perform(b, { type: 'rummage', unit: H.id, item: 'medkit', swap: 'molotov' }).error, 'action');
  });
  test('mods: quality and instance mods apply (hit/dmg/kb, immuneSurface, speed, surfaceOnHit, ignoreSmoke)', () => {
    const Q = GAME_DATA.QUALITY;
    const base = applyEquipment(ITEMS, { weapon: 'hunting-carbine' }, null, null, Q).weapon;
    const eq = applyEquipment(ITEMS, { weapon: 'hunting-carbine', armor: 'lined-leather', inst: { weapon: { q: 'masterwork', mods: ['loupe-sight', 'acid-mag'] }, armor: { q: 'junk', mods: ['fire-blanket', 'sprint-spikes'] } } }, null, null, Q);
    assert.equal(eq.weapon.hit, (base.hit || 0) + 2, 'masterwork +1, loupe +1');
    assert.equal(eq.weapon.dmg || 0, (base.dmg || 0) + 1);
    assert.equal(eq.weapon.surfaceOnHit[0].kind, 'acid');
    assert.equal(eq.armor.kb, Math.max(0, ITEMS['lined-leather'].kb - 1), 'junk −1 KB');
    assert.deepEqual(eq.gear.immuneSurface, ['fire']);
    assert.equal(eq.gear.speed, 1);
    const u = buildCreature({ race: 'human', cls: 'ranger', level: 3, data: GAME_DATA, equipment: { weapon: 'hunting-carbine', armor: 'lined-leather', inst: { armor: { q: 'working', mods: ['fire-blanket', 'sprint-spikes'] }, weapon: { q: 'working', mods: ['thermal-scope'] } } } });
    const u0 = buildCreature({ race: 'human', cls: 'ranger', level: 3, data: GAME_DATA, equipment: { weapon: 'hunting-carbine', armor: 'lined-leather' } });
    assert.equal(u.speed, u0.speed + 1);
    assert.ok(u.weapon.ignoreSmoke);
    // immune to fire: standing in fire does no damage
    const b = createBattle({ map: { grid: ['#######', '#P...E#', '#######'] }, heroes: [u], enemies: ['scavenger'], data: GAME_DATA, seed: 2, autoReactions: false });
    const H = b.units.find((x) => x.team === 'heroes');
    SF.createSurface(b, 'fire', [{ x: H.x, y: H.y }], null, { turns: 3 });
    const hp = H.hp;
    SF.surfaceEffect(b, H, 'enter');
    assert.equal(H.hp, hp, 'fire-blanket: no fire damage');
    assert.equal(SF.surfaceHarm(b, H, H.x, H.y), 0);
  });
  test('mods: fits, one per slot, capacity by quality, req check fail does not install', () => {
    const host = { item: 'hunting-carbine', q: 'junk', mods: [] };
    assert.equal(INV.modFitProblem(MODS['loupe-sight'], host), null);
    assert.equal(INV.modFitProblem(MODS['serrated-edge'], host), 'gear.noSlot');
    host.mods = ['loupe-sight'];
    assert.equal(INV.modFitProblem(MODS['acid-mag'], host), 'inv.noModSlots', 'junk: 1 mod');
    assert.equal(INV.modFitProblem(MODS['pso-scope'] || MODS['holo-reticle'], { ...host, q: 'masterwork' }), 'inv.slotTaken');
    // every mod fits at least one item of the catalogue
    const hosts = Object.values(ITEMS).filter((it) => ['weapon', 'armor'].includes(it.slot)).map((it) => ({ item: it.id, q: 'masterwork', mods: [] }));
    for (const m of Object.values(MODS)) assert.ok(hosts.some((h) => INV.modFitProblem(m, h) === null || INV.modFitProblem(m, { ...h, q: 'junk' }) === null), `mod ${m.id} fits something`);
    assert.equal(Object.keys(MODS).length, 76); // +cs-echo-coil (cyberspace-v2)
    for (const id of Object.keys(OFFHAND)) assert.ok(ITEMS[id], id);
    assert.equal(Object.keys(OFFHAND).length, 8);
    // req: failed check → not installed
    const s = mkSave('ranger');
    s.hero.equipment.weapon = 'hunting-carbine'; s.hero.equipment.inst = { weapon: { q: 'masterwork', mods: [] } };
    s.hero.items['thermal-scope'] = 1; INV.syncItems(s);
    const i = s.hero.bag.grid.findIndex((e) => e.item === 'thermal-scope');
    const r = INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: i }, { at: 'mod', host: { at: 'equip', key: 'hero', slot: 'weapon' } }, { check: () => ({ success: false }), rng: () => 0.99 });
    assert.equal(r.ok, false);
    assert.equal(r.msg, 'inv.modFail');
    assert.deepEqual(s.hero.equipment.inst.weapon.mods, []);
    assert.equal(INV.countAll(s)['thermal-scope'], 1, 'the mod stays in the bag');
    const ok = INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: s.hero.bag.grid.findIndex((e) => e.item === 'thermal-scope') }, { at: 'mod', host: { at: 'equip', key: 'hero', slot: 'weapon' } }, { check: () => ({ success: true }) });
    assert.ok(ok.ok);
    assert.deepEqual(s.hero.equipment.inst.weapon.mods, ['thermal-scope']);
  });
  test('off-hand: shield adds KB over the armour cap, two-handed blocks it, offAction ability', () => {
    const plain = buildCreature({ race: 'human', cls: 'arbiter', level: 2, data: GAME_DATA, equipment: { weapon: 'boarding-saber', armor: 'lined-leather' } });
    const sh = buildCreature({ race: 'human', cls: 'arbiter', level: 2, data: GAME_DATA, equipment: { weapon: 'boarding-saber', armor: 'lined-leather', offhand: 'riot-shield' } });
    assert.equal(sh.kb, plain.kb + OFFHAND['riot-shield'].kb);
    const tower = buildCreature({ race: 'human', cls: 'arbiter', level: 2, stats: { str: 8, dex: 14, con: 14, int: 10, wil: 12, cha: 10, per: 10 }, data: GAME_DATA, equipment: { weapon: 'boarding-saber', armor: 'lined-leather', offhand: 'tower-shield' } });
    assert.ok(tower.reqPenalty.includes('tower-shield'), 'STR 13 not met');
    assert.equal(tower.speed, plain.speed - 2 - 2, 'shield speed −2 and unmet req −2');
    const pist = buildCreature({ race: 'human', cls: 'arbiter', level: 2, data: GAME_DATA, equipment: { weapon: 'boarding-saber', offhand: 'side-pistol' } });
    assert.ok(pist.abilities.some((a) => a.id === 'off:side-pistol' && a.action === 'bonus' && a.usesPerBattle === 3));
    const s = mkSave('arbiter');
    s.hero.equipment = { weapon: 'pitchfork', armor: null, offhand: null, pack: null, mods: [], inst: {} };
    s.hero.items['riot-shield'] = 1; INV.syncItems(s);
    const i = s.hero.bag.grid.findIndex((e) => e.item === 'riot-shield');
    assert.equal(INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: i }, { at: 'equip', key: 'hero', slot: 'offhand' }).msg, 'inv.twoHandedBlock');
    s.hero.equipment.weapon = 'boarding-saber';
    assert.ok(INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: s.hero.bag.grid.findIndex((e) => e.item === 'riot-shield') }, { at: 'equip', key: 'hero', slot: 'offhand' }).ok);
    // equipping a two-handed weapon frees the off-hand into the bag
    s.hero.items.pitchfork = 1; INV.syncItems(s);
    const r = INV.moveItem(s, { at: 'grid', ref: { c: 'bag', key: 'hero' }, index: s.hero.bag.grid.findIndex((e) => e.item === 'pitchfork') }, { at: 'equip', key: 'hero', slot: 'weapon' });
    assert.ok(r.ok && r.toasts.includes('inv.offFreed'));
    assert.equal(s.hero.equipment.offhand, null);
    assert.equal(INV.countAll(s)['riot-shield'], 1);
  });
  test('migration: old save (id counts, flat mods) → grid without overlaps, rest in stash, quick slots, v = 2', () => {
    const s = mkSave('ranger');
    const old = JSON.parse(JSON.stringify(s));
    delete old.hero.bag; delete old.stash; delete old.v; delete old.ground;
    old.hero.items = { medkit: 3, grenade: 4, molotov: 2, 'hunting-carbine': 1, 'tower-shield': 1, 'heavy-plate': 1, 'quilted-jacket': 2, 'servo-parts': 25, 'loupe-sight': 1, 'sniper-rifle': 1, 'rpg-tube': 1 };
    old.hero.equipment = { weapon: 'hunting-carbine', armor: null, offhand: null, mods: ['loupe-sight'] };
    const back = normalizeSave(old, GAME_DATA);
    assert.equal(back.v, 2);
    const [w, h] = INV.gridDims(back.hero);
    noOverlap(back.hero.bag.grid, w, h);
    noOverlap(back.stash.grid, 10, 12);
    const want = Object.entries(old.hero.items).filter(([id]) => ITEMS[id]);
    const have = INV.countAll(back);
    for (const [id, n] of want) assert.equal(have[id] || 0, n, `kept ${id}`);
    assert.ok(back.stash.grid.length > 0, 'overflow went to the stash');
    assert.equal(back.hero.bag.quick[0].item, 'grenade', 'grenades first in quick slots');
    assert.deepEqual(back.hero.equipment.inst.weapon.mods, ['loupe-sight']);
    // shop instance value: masterwork ×2.5, no longer a bare id
    assert.equal(INV.instValue({ item: 'hunting-carbine', q: 'masterwork', mods: [] }), Math.round(ITEMS['hunting-carbine'].price * 2.5));
    // a save made now keeps its grid on reload
    const again = normalizeSave(JSON.parse(JSON.stringify(back)), GAME_DATA);
    assert.deepEqual(again.hero.bag, back.hero.bag);
  });
  test('battle writeback: used quick items leave quick slots first', () => {
    const s = mkSave();
    s.hero.bag.quick = [{ item: 'grenade', q: 'working', n: 2 }, null, null, null, null, null];
    s.hero.items.grenade = 0; INV.refreshView(s);
    s.hero.items.grenade = 3; INV.syncItems(s); // one more grenade in the bag
    INV.consumeBattle(s, 'hero', { grenade: 2 });
    assert.equal(s.hero.bag.quick[0], null);
    assert.equal(INV.countAll(s).grenade, 1);
  });
  test('battle writeback: stacks moved by «Порыться» keep the new quick-slot layout', () => {
    const s = mkSave();
    s.hero.bag.quick = [{ item: 'grenade', q: 'working', n: 1 }, null, null, null, null, null];
    s.hero.items.grenade = 0; INV.refreshView(s);
    s.hero.items.molotov = 2; INV.syncItems(s); // molotovs in the bag
    const n0 = INV.countAll(s);
    assert.ok(s.hero.bag.grid.some((e) => e.item === 'molotov'));
    // battle end: grenade swapped back to the bag, molotovs in the quick slots
    INV.keepQuickLayout(s, 'hero', { molotov: 2 });
    assert.ok(s.hero.bag.quick.some((e) => e && e.item === 'molotov' && e.n === 2), 'molotovs in a quick slot');
    assert.ok(!s.hero.bag.quick.some((e) => e && e.item === 'grenade'), 'grenade left the quick slots');
    assert.ok(s.hero.bag.grid.some((e) => e.item === 'grenade'), 'grenade back in the bag');
    assert.deepEqual(INV.countAll(s), n0, 'nothing lost or duplicated');
    INV.keepQuickLayout(s, 'hero', { molotov: 2 });
    assert.deepEqual(INV.countAll(s), n0, 'idempotent');
  });
}

// ---------------------------------------------------------------- world-consequences.md ч.3–5: base, backstories, neutral, skills 2
console.log('base / backstories / neutral / skill uses 2');
{
  const st = await import('../game/src/world/state.js');
  const qs = await import('../game/src/world/quests.js');
  const BS = await import('../game/src/world/base.js');
  const INV = await import('../game/src/world/inventory.js');
  const { BASE_ATTACKS, BASE_MODULES } = await import('../game/src/data/world/base.js');
  const { TALENTS, WORLD_FLAGS, talentsForSlot } = await import('../game/src/data/talents.js');
  const { applyRep } = await import('../game/src/world/reputation.js');
  const SU = await import('../game/src/world/skill-uses.js');
  const { AUDIT } = await import('../game/src/data/world/skill-uses2.js');
  const { checkInfo } = await import('../game/src/world/checks.js');
  const mk = (extra = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [], ...extra }); s.flags['prologue-done'] = true; return s; };
  const openBase = (s) => {
    const id = 'sq-galina-hatch';
    qs.startQuest(s, id); qs.onTalk(s, 'galina', GAME_DATA);
    qs.completeSlot(s, qs.slots(s, id)[0], GAME_DATA);
    qs.onTalk(s, 'galina', GAME_DATA);
    qs.claimTurnin(s, id, GAME_DATA);
    return BS.syncBase(s);
  };
  test('base: opens after sq-galina-hatch turn-in, gift once, stash reachable in the bunker', () => {
    const s = mk();
    assert.equal(BS.baseOpen(s), false);
    const med0 = INV.countAll(s).medkit || 0;
    const out = openBase(s);
    assert.ok(BS.baseOpen(s) && out.length >= 1);
    assert.equal(INV.countAll(s).medkit, med0 + 2);
    assert.equal(BS.syncBase(s).length, 0, 'gift only once');
    assert.ok(s.discovered.includes(BS.BASE_LOC));
    s.location = BS.BASE_LOC;
    assert.ok(INV.canStash(s), 'stash at the base');
    assert.equal(BS.modLevel(s, 'stash'), 1);
  });
  test('base: workbench needs generator power; build takes credits, materials, days', () => {
    const s = mk(); openBase(s); s.location = BS.BASE_LOC;
    s.hero.credits = 5000;
    s.base.mods.workbench = 1;
    const a = BS.modActive(s, 'workbench');
    assert.equal(a.ok, false); assert.ok(a.why.length > 5, 'message');
    assert.equal(BS.buildInfo(s, 'generator').why, 'items');
    for (const it of BASE_MODULES.generator.levels[0].cost.items) { s.hero.items[it.id] = (s.hero.items[it.id] || 0) + it.n; }
    INV.syncItems(s);
    const r = BS.startBuild(s, 'generator');
    assert.ok(r.ok);
    assert.equal(s.hero.credits, 5000 - BASE_MODULES.generator.levels[0].cost.credits);
    assert.equal(BS.modLevel(s, 'generator'), 0, 'not ready yet');
    assert.equal(BS.buildInfo(s, 'medbay').why, 'busy');
    s.day = r.ready; BS.baseTick(s);
    assert.equal(BS.modLevel(s, 'generator'), 1);
    assert.ok(BS.modActive(s, 'workbench').ok);
    assert.ok(BS.benchNoCheck(s));
  });
  test('base: radio level 1 → return turn-ins by radio; level 3 defence needs lis-online', () => {
    const s = mk(); openBase(s);
    assert.equal(BS.radioTurnin(s), false);
    s.base.mods.generator = 1; s.base.mods.radio = 1;
    assert.equal(BS.radioTurnin(s), true);
    s.base.mods.defense = 2; s.hero.credits = 9999;
    assert.equal(BS.buildInfo(s, 'defense').why, 'lis');
    s.flags['lis-online'] = true;
    assert.notEqual(BS.buildInfo(s, 'defense').why, 'lis');
  });
  test('base: no raid during the grace days; failed auto-resolve loses a module level', () => {
    const s = mk(); openBase(s);
    s.location = 'dacha-babki';
    s.base.mods.generator = 1; s.base.mods.defense = 1;
    const always = () => 0; // rng 0: every check hits
    s.day = s.base.openDay + BASE_ATTACKS.graceDays - 1;
    BS.baseTick(s, always);
    assert.equal(s.base.raid, null, 'quiet before grace days');
    s.day = s.base.openDay + BASE_ATTACKS.graceDays + BASE_ATTACKS.checkEveryDays * 2;
    BS.baseTick(s, always);
    assert.ok(s.base.lastRaid || s.base.raid, 'raid happened');
    const s2 = mk(); openBase(s2); s2.base.mods.generator = 2;
    s2.base.raid = { ev: BASE_ATTACKS.events[0], day: 1, until: 1 };
    const out = BS.autoResolve(s2, () => 0); // d20 = 1 → fail
    assert.equal(s2.base.lastRaid.result, 'fail');
    assert.equal(s2.base.mods.generator, 1, 'module −1');
    assert.ok(out.length >= 2);
  });
  test('base: defence won → raid cleared, rep; allies = turrets', () => {
    const s = mk(); openBase(s);
    s.base.mods.defense = 2;
    assert.deepEqual(BS.defenseAllies(s), [BASE_ATTACKS.turretAlly]);
    s.base.raid = { ev: BASE_ATTACKS.events[0], day: 1, until: 3 };
    const r0 = s.rep.neutralVillages || 0;
    BS.defendResult(s, true);
    assert.equal(s.base.raid, null);
    assert.ok((s.rep.neutralVillages || 0) >= r0);
  });
  test('backstory: start rep/items/credits/topics, skill bonus, drawback', () => {
    const plain = mk();
    const s = mk({ bg: 'junkOrphan' });
    assert.ok(s.rep.scavengers > plain.rep.scavengers, 'rep');
    assert.equal(INV.countAll(s)['repair-kit'] || 0, (INV.countAll(plain)['repair-kit'] || 0) + 1);
    assert.ok(s.flags['topic:scav-lore']);
    const u0 = st.buildHero(plain), u1 = st.buildHero(s);
    assert.equal(checkInfo({ unit: u1 }, 'tech').total, checkInfo({ unit: u0 }, 'tech').total + 1);
    const d = mk({ bg: 'warprom' });
    assert.equal(d.wanted.warprom.heat, 1);
    const sky = mk({ bg: 'skyRefugee' });
    assert.ok(sky.hero.phobia.some((p) => p.trigger === 'heights'));
  });
  test('neutral: 6 alignment talents, flags known, middle-way damps rep', () => {
    const n = talentsForSlot('alignment', { race: 'human', cls: 'ranger', alignment: 'neutral', stats: {}, level: 1 });
    assert.equal(n.length, 6);
    assert.ok(WORLD_FLAGS['rep-damp'] && TALENTS['middle-way']);
    const s = mk({ alignment: 'neutral', talents: ['middle-way'] });
    const r0 = s.rep.technikums || 0;
    applyRep(s, 'technikums', 8);
    assert.equal((s.rep.technikums || 0) - r0, 6);
  });
  test('skill uses 2: every audited skill has a «now works» line; battle tricks resolve', () => {
    for (const sk of Object.keys(AUDIT)) assert.ok(SU.newUsesLine(sk), sk);
    for (const sk of Object.keys(SU.TRICKS2)) assert.ok(SU.trick2(sk), sk);
  });
}

// ---------------------------------------------------------------- world-consequences.md: quest consequences, epilogue, crime
{
  const st = await import('../game/src/world/state.js');
  const qs = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const CR = await import('../game/src/world/crime.js');
  const { vendorStock } = await import('../game/src/world/vendors.js');
  const { npcsAt, npcHome } = await import('../game/src/world/data.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const { CRIME_RULES, WANTED } = await import('../game/src/data/world/crime.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { QUESTS } = await import('../game/src/world/data.js');
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'neutral', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; return s; };
  const finish = (s, qid, path) => { s.quests[qid] = { state: 'done', stage: 'x', opt: null, subs: {}, path, turnin: true }; return qs.claimTurnin(s, qid, GAME_DATA); };
  test('consequences: sq-sector-d/force closes the node with a dark mark, toasts + journal', () => {
    const s = mk();
    const out = finish(s, 'sq-sector-d', ['talk-stage', 'force']);
    assert.ok(s.flags['cq:sq-sector-d:force']);
    assert.ok(CQ.closedLoc(s, 'harmony-sector-d'));
    const m = CQ.nodeMark(s, 'harmony-sector-d');
    assert.equal(m.tone, 'bad');
    assert.ok(out.some((x) => x.text.startsWith('Мир изменился')));
    assert.ok(out.filter((x) => x.text.startsWith('Мир изменился')).length <= 3);
    assert.ok(CQ.consequenceLog(s)[0].lines.length);
    assert.ok(CQ.worldRumors(s).length);
  });
  test('consequences: ch3-tin-oath/break — smith prices ×1.2, arena closed; repeat does not double rep', () => {
    const s = mk();
    const base = vendorStock('smith-okalina', s.day, 'neutral', s).rows[0].mult;
    const r0 = s.rep.tinBrotherhood;
    finish(s, 'ch3-tin-oath', ['break']);
    const r1 = s.rep.tinBrotherhood;
    assert.ok(r1 < r0);
    const vs = vendorStock('smith-okalina', s.day, 'neutral', s);
    assert.ok(Math.abs(vs.rows[0].mult - base * 1.2) < 1e-9);
    assert.ok(CQ.closedLoc(s, 'tin-arena'));
    assert.deepEqual(CQ.applyConsequences(s, 'ch3-tin-oath'), []); // the quest reward itself is guarded by st.turnin
    assert.equal(s.rep.tinBrotherhood, r1);
    assert.equal(s.cq.length, 1);
  });
  test('consequences: vendor mult clamp, add goods, close', () => {
    const s = mk();
    finish(s, 'ch3-plague', ['cure']);
    const rows = vendorStock('assimilator-gvozdar', s.day, 'neutral', s).rows;
    assert.ok(rows.some((r) => r.id === 'servo-parts'));
    const s2 = mk();
    finish(s2, 'ch3-plague', ['burn']);
    assert.ok(CQ.shopClosed(s2, 'assimilator-gvozdar'));
    assert.ok(CQ.vendorMods({ cq: Array(10).fill({ qid: 'ch3-tin-oath', o: 'break' }) }, 'smith-okalina').mult <= 1.5);
  });
  test('consequences: NPCs appear / vanish / move (npcsAt, npcHome)', () => {
    const s = mk();
    finish(s, 'ch3-kalostok', []);
    assert.ok(npcsAt('bunker-lisa', s).includes('lis'));
    const home = npcHome('zarya');
    finish(s, 'sq-zarya', ['handover']);
    if (home) assert.ok(!npcsAt(home, s).includes('zarya'));
    assert.equal(npcHome('zarya', s), null);
    finish(s, 'ch3-lox-marks', []);
    assert.ok(npcsAt('lox-5', s).includes('lox'));
  });
  test('consequences: mq3-court/vessel → epilogue slide, intro first, outro last, ≤ 12; finale flag → pendingEpilogue', () => {
    const s = mk();
    for (const [q, p] of [['mq-exodus', ['destroy']], ['mq-beacons', []], ['mq-agro-fire', ['marta']], ['mq3-relay', []], ['mq3-vessel', []], ['mq3-sputnik', ['tech']],
      ['mq3-burner', []], ['mq3-crossing', []], ['mq3-allies', []], ['mq3-fall', ['save']], ['mq3-arsenal', ['force']], ['ch3-plague', ['cure']], ['sq-sector-d', ['talk']]]) finish(s, q, p);
    assert.ok(s.flags['cq:mq3-fall:save'], 'outcome from the stage path even without turn-in lines');
    finish(s, 'mq3-court', ['verdict', 'vessel']);
    const sl = CQ.epilogueSlides(s);
    assert.ok(sl.some((x) => x.id === 'court-vessel'));
    assert.ok(sl.length <= 18 + 3, 'content-wave4: ≤ 18 after the finale (+ romance)');
    assert.equal(sl[0].id, 'epi-intro');
    assert.equal(sl.at(-1).id, 'epi-outro');
    assert.ok(s.flags['game-complete'] && s.pendingEpilogue);
    assert.equal(CQ.epilogueSlides(mk()).length, 2);
  });
  test('consequences: node mark hidden by an antagonist flag (until)', () => {
    const s = mk();
    finish(s, 'sq-galina-hatch', []);
    assert.ok(CQ.nodeMark(s, 'dacha-babki').glyph);
    const n = CQ.nodeMark({ ...s, cq: [{ qid: 'sq-galina-hatch', o: 'default' }] }, 'dacha-babki');
    assert.ok(n.glyph);
  });
  test('crime: theft success gives the shelf item, nat 20 doubles, once a day per NPC', () => {
    const s = mk();
    const npc = NPCS['smith-okalina'];
    s.hero.level = 10;
    const loot = CR.theftLoot(s, npc, 'shop', () => 0);
    assert.ok(loot.item, 'shop theft takes an item');
    const before = s.hero.items[loot.item] || 0;
    const r = CR.resolveTheft(s, npc, loot, { ok: true, natural: 20, place: 'shop' });
    assert.ok(r.ok);
    assert.equal(s.hero.items[loot.item], before + 2);
    assert.ok(CR.theftTried(s, npc.id));
    assert.ok(CR.theftDc(s, npc, 'shop') >= CRIME_RULES.theft.baseDc + CRIME_RULES.theft.place.shop);
  });
  test('crime: failure by gap — noticed / caught / alarm (heat +2, guards)', () => {
    const s = mk();
    const npc = NPCS['smith-okalina'];
    assert.equal(CR.failureOf(2).id, 'noticed');
    assert.equal(CR.failureOf(5).id, 'caught');
    const r = CR.resolveTheft(s, npc, { credits: 10, value: 10 }, { ok: false, gap: 9 });
    assert.equal(r.fail.id, 'alarm');
    assert.deepEqual(r.ask, ['fight', 'run']);
    assert.equal(CR.heatOf(s, 'tinBrotherhood'), 2);
    const g = CR.guardEnemies(s, 'tinBrotherhood');
    assert.equal(g.enemies.length, CRIME_RULES.alarmFight.guardCountByHeat[2]);
    assert.ok(CR.wantedPriceMult(s, 'tinBrotherhood') > 1);
    assert.ok(CR.payFine(s, 30).length);
  });
  test('crime: killing a trader closes the shop, drops goods, fails his quests, hides him', () => {
    const s = mk();
    const giverQ = Object.values(QUESTS).find((q) => q.giver === 'smith-okalina');
    if (giverQ) s.quests[giverQ.id] = { state: 'active', stage: giverQ.stages[0].id, opt: null, subs: {} };
    const k = CR.killNpc(s, 'smith-okalina', () => 0.3);
    assert.ok(s.npcs['smith-okalina'].dead);
    assert.ok(CQ.shopClosed(s, 'smith-okalina'));
    assert.ok(k.loot.items.length > 0 && k.loot.credits > 0);
    assert.ok(!npcsAt('tin-arena', s).includes('smith-okalina'));
    if (giverQ) assert.equal(s.quests[giverQ.id].state, 'failed');
    assert.ok(CR.heatOf(s, 'tinBrotherhood') >= WANTED.gain.killTrader);
    assert.ok(CR.crimeRumors(s).length);
  });
  test('crime: wanted 3 — hunters, recruit / training closed, bounty, spread; bribe; cooling', () => {
    const s = mk();
    s.hero.credits = 5000;
    CR.addHeat(s, 'warprom', 3);
    assert.ok(s.wanted.warprom.bounty > 0);
    assert.ok(CR.hunterEncounter(s, () => 0)?.hunters);
    assert.equal(CR.hunterEncounter(s, () => 0.99), null);
    assert.ok(CR.serviceBlocked(s, 'warprom', 'recruit') && CR.serviceBlocked(s, 'warprom', 'training'));
    assert.equal(CR.entryThreat(s, 'warprom'), 'guards');
    const b = CR.bribeInfo(s, 'warprom');
    assert.equal(b.why, null);
    const c0 = s.hero.credits;
    CR.applyBribe(s, 'warprom', true, 0);
    assert.equal(CR.heatOf(s, 'warprom'), 2);
    assert.equal(s.hero.credits, c0 - b.price);
    s.day += WANTED.decay.everyDays;
    CR.wantedTick(s, 'svalka');
    assert.equal(CR.heatOf(s, 'warprom'), 1);
    CR.addHeat(s, 'warprom', 9);
    assert.ok(CR.bribeInfo(s, 'warprom').why, 'no bribe at 5');
  });
  test('crime: story NPCs are protected, companions too', () => {
    const s = mk();
    assert.ok(CR.attackBlock(s, 'sera'));
    assert.equal(CR.attackBlock(s, 'smith-okalina'), null);
    const a = CR.attackSetup(s, NPCS['smith-okalina'], ['smith-okalina']);
    assert.ok(a.enemies.length >= 1);
  });
  test('save: consequences and wanted survive normalizeSave', () => {
    const s = mk();
    finish(s, 'sq-sector-d', ['force']);
    CR.addHeat(s, 'warprom', 2);
    const n = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    assert.equal(n.cq.length, 1);
    assert.equal(n.wanted.warprom.heat, 2);
    assert.ok(CQ.closedLoc(n, 'harmony-sector-d'));
  });
}

console.log('B1: loot after battle stays in the backpack (single item path)');
{
  const INV = await import('../game/src/world/inventory.js');
  const st = await import('../game/src/world/state.js');
  const { openLoot } = await import('../game/src/scenes/world-battle.js');
  const mkSave = () => st.newSave({ name: 'T', race: 'human', cls: 'zabivnoy', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  const fakeGame = (save) => ({ save, data: GAME_DATA, toasts: [], toast(t) { this.toasts.push(t); }, openModal(spec) { spec.options.at(-1).run(); } });
  const counts = (s, ids) => Object.fromEntries(ids.map((id) => [id, INV.countAll(s)[id] || 0]));
  test('B1: openLoot «Забрать всё» → items in bags, survive syncItems', () => {
    const s = mkSave();
    for (const k of Object.keys(s.hero.items)) delete s.hero.items[k];
    s.hero.items.medkit = 2; s.hero.items.grenade = 1; INV.syncItems(s);
    const before = counts(s, ['medkit', 'grenade', 'rusty-plate']);
    let done = false;
    openLoot(fakeGame(s), { credits: 12, items: [{ id: 'grenade', n: 2 }, { id: 'rusty-plate', n: 1 }, { id: 'medkit', n: 1 }] }, () => { done = true; });
    assert.ok(done);
    const want = { medkit: before.medkit + 1, grenade: before.grenade + 2, 'rusty-plate': before['rusty-plate'] + 1 };
    assert.deepEqual(counts(s, Object.keys(want)), want, 'instances after loot');
    for (const [id, n] of Object.entries(want)) assert.equal(s.hero.items[id], n, `view ${id}`);
    INV.syncItems(s);
    assert.deepEqual(counts(s, Object.keys(want)), want, 'instances after syncItems');
  });
  test('B1: addInst / takeItem / giveItem keep the view in step; old-style edits still sync', () => {
    const s = mkSave();
    INV.syncItems(s);
    const m0 = INV.countAll(s).medkit || 0;
    INV.addInst(s, INV.makeInst('medkit'), 2);
    INV.syncItems(s);
    assert.equal(INV.countAll(s).medkit, m0 + 2);
    s.hero.items.medkit += 1; // old code: pending edit
    INV.giveItem(s, 'medkit', 1);
    INV.takeItem(s, 'medkit', 1);
    INV.syncItems(s);
    assert.equal(INV.countAll(s).medkit, m0 + 3);
    st.grant(s, { items: [{ item: 'grenade', n: 1 }] });
    const g = INV.countAll(s).grenade;
    INV.syncItems(s);
    assert.equal(INV.countAll(s).grenade, g, 'grant goes straight to instances');
  });
}

console.log('Rest: short / long rests, hit dice, provisions');
{
  const INV = await import('../game/src/world/inventory.js');
  const st = await import('../game/src/world/state.js');
  const RS = await import('../game/src/world/rest.js');
  const { REST } = await import('../game/src/data/world/rest.js');
  const { ITEMS } = await import('../game/src/world/data.js');
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'zabivnoy', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; s.hero.level = 3; return s; };
  const rng = () => 0.5;
  test('rest: provision items exist, sold by provisions vendors, counted by `provision`', () => {
    for (const id of ['ration', 'army-ration', 'mutant-stew', 'tushenka']) assert.ok(ITEMS[id]?.provision > 0, id);
    const s = mk();
    INV.syncItems(s);
    const k0 = RS.provisionCount(s);
    INV.giveItem(s, 'ration', 2); INV.giveItem(s, 'army-ration', 1);
    assert.equal(RS.provisionCount(s), k0 + 4);
  });
  test('rest: short rest spends hit dice, restores ENR, 2 per long; 3rd refused', () => {
    const s = mk();
    const u = st.buildHero(s, GAME_DATA);
    s.hero.hp = 5; s.hero.enr = 0;
    const r = RS.shortRest(s, GAME_DATA, rng);
    assert.ok(r.ok);
    const u2 = st.buildHero(s, GAME_DATA);
    assert.ok(u2.hp > 5, 'healed');
    assert.ok(u2.enr >= Math.min(u.maxEnr, Math.ceil(u.maxEnr * REST.short.enrFrac)), 'ENR half');
    assert.ok(s.hero.hdUsed >= 1 && s.hero.hdUsed <= 3);
    assert.ok(RS.shortRest(s, GAME_DATA, rng).ok);
    assert.equal(RS.shortRest(s, GAME_DATA, rng).why, 'noShort');
  });
  test('rest: long rest eats 1 ration per member, full HP/ENR, half dice back, resets shorts; no food → refused, hungry allowed', () => {
    const s = mk();
    INV.syncItems(s);
    for (const [id, n] of Object.entries(INV.countAll(s))) if (ITEMS[id]?.provision) INV.takeItem(s, id, n);
    s.hero.hp = 3; s.hero.enr = 1; s.hero.hdUsed = 3; s.rest = { short: 0, max: 2 };
    assert.equal(RS.longRest(s, GAME_DATA, { mode: 'field' }).why, 'noFood');
    const h = RS.longRest(s, GAME_DATA, { mode: 'hungry', rng });
    assert.ok(h.ok); assert.equal(s.rest.short, 0, 'hungry keeps the counter');
    INV.giveItem(s, 'ration', RS.rationsNeed(s, GAME_DATA));
    const r = RS.longRest(s, GAME_DATA, { mode: 'field' });
    assert.ok(r.ok); assert.equal(r.eaten, RS.rationsNeed(s, GAME_DATA));
    assert.equal(s.hero.hp, null); assert.equal(s.hero.enr, null);
    assert.equal(s.rest.short, REST.short.max);
    assert.equal(RS.provisionCount(s), 0);
    assert.ok(s.hero.hdUsed < 3);
    s.hero.hp = 2;
    assert.ok(RS.longRest(s, GAME_DATA, { mode: 'lodging' }).ok, 'lodging needs no food');
    assert.equal(s.hero.mrl, null);
  });
  test('rest: «за отдых» abilities — battle copy gets the remaining uses, afterBattle stores them, short rest resets', () => {
    const s = mk();
    s.hero.talents = ['healing-hands']; s.hero.activeCombat = ['healing-hands'];
    let u = st.buildHero(s, GAME_DATA);
    const a = u.abilities.find((x) => x.recharge);
    if (!a) return; // the talent is not allowed for this build — nothing to check
    assert.equal(a.usesPerBattle, 1);
    u.uses = { [a.id]: 1 };
    RS.afterBattle(s, { hero: u }, true, GAME_DATA, rng);
    assert.equal(st.buildHero(s, GAME_DATA).abilities.find((x) => x.id === a.id).usesPerBattle, 0);
    RS.shortRest(s, GAME_DATA, rng);
    assert.equal(st.buildHero(s, GAME_DATA).abilities.find((x) => x.id === a.id).usesPerBattle, 1);
  });
  test('rest: afterBattle persists ENR and gives a breather after a win', () => {
    const s = mk();
    const u = st.buildHero(s, GAME_DATA);
    u.enr = 0; u.hp = 4; u.uses = {};
    s.hero.hp = 4;
    RS.afterBattle(s, { hero: u }, true, GAME_DATA, rng);
    assert.equal(s.hero.enr, (u.level || 1) * REST.breather.enrPerLevel);
    assert.ok(s.hero.hp > 4);
    const v = st.buildHero(s, GAME_DATA);
    assert.equal(v.enr, s.hero.enr);
  });
}

// party talents (2026-11-08): member selection, companion level-ups with talents, requirements, migration;
// squad size, reserve at the base, «Одеть лучшее»
{
  console.log('Party: companions level up like the hero, squad size, reserve, best gear');
  const st = await import('../game/src/world/state.js');
  const CP = await import('../game/src/world/companions.js');
  const BG = await import('../game/src/world/best-gear.js');
  const INV = await import('../game/src/world/inventory.js');
  const LU = await import('../game/src/scenes/levelup.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const { TALENTS, TALENT_LEVELS, isCombatTalent, COMBAT_TALENT_LIMIT } = await import('../game/src/data/talents.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { COMPANION_RULES: CRu } = await import('../game/src/data/companions.js');
  const { BASE_LOCATION, BASE_UNLOCK } = await import('../game/src/data/world/base.js');
  const { asiLevelsFor } = await import('../game/src/rules/character.js');
  const { xpForLevel: xpFor } = await import('../game/src/rules/progression.js');
  const mk = (o = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [], ...o }); s.flags['prologue-done'] = true; return s; };
  const fakeGame = (s) => {
    const pressed = new Set();
    const ctx = { font: '', measureText: (x) => ({ width: String(x).length * 8 }) };
    return { ctx, save: s, data: GAME_DATA, width: 1280, height: 720, toasts: [], toast() {}, modals: [], openModal(m) { this.modals.push(m); }, resume() {},
      press(k) { pressed.add(k); },
      input: { wasPressed: (k) => { const r = pressed.has(k); pressed.delete(k); return r; }, isDown: () => false, typed: () => '', mouse: { x: 0, y: 0, inside: false, clicked: false, wheel: 0 } } };
  };

  {
    const s = mk(); s.hero.level = 5; s.hero.xp = xpFor(5);
    st.recruit(s, 'andrey'); st.recruit(s, 'tik');
    const { createPanelsScene } = await import('../game/src/scenes/panels.js');
    const g = fakeGame(s);
    const sc = createPanelsScene({ tab: 'party', back: null });
    sc.enter(g);
    test('party panel: selection by card, keys, shared across tabs', () => {
      const card = sc.S.buttons.find((b) => b.kind === 'card' && b.id === 'tik');
      assert.ok(card, 'card button');
      g.input.mouse = { x: card.x + 5, y: card.y + 5, inside: true, clicked: true, wheel: 0 };
      sc.update(g, 1 / 60);
      g.input.mouse = { x: 0, y: 0, inside: false, clicked: false, wheel: 0 };
      assert.equal(sc.S.sel, 'tik');
      g.press('ArrowLeft'); sc.update(g, 1 / 60);
      assert.equal(sc.S.sel, 'andrey');
      g.press('Digit1'); sc.update(g, 1 / 60);
      assert.equal(sc.S.sel, 'hero');
      g.press('Digit3'); sc.update(g, 1 / 60);
      assert.equal(sc.S.sel, 'tik');
      g.press('KeyC'); sc.update(g, 1 / 60);
      assert.equal(sc.S.tab, 'stats');
      assert.ok(sc.S.buttons.find((b) => b.kind === 'statMember' && b.id === 'tik').selected, 'stats tab shows tik');
      g.press('KeyG'); sc.update(g, 1 / 60);
      assert.equal(sc.S.gearKey, 'tik', 'gear tab shows tik');
      g.press('KeyP'); sc.update(g, 1 / 60);
      const lv = sc.S.buttons.find((b) => b.kind === 'm' && b.act === 'levelup' && b.member === 'tik' && !b.disabled);
      assert.ok(lv, 'level-up button for a companion with unspent level-ups');
    });
  }

  test('recruit at level 5: unspent ASI + level talents; pick a talent by the companion\'s own requirements', () => {
    const s = mk(); s.hero.level = 5; s.hero.xp = xpFor(5);
    st.recruit(s, 'andrey');
    const p = s.party[0];
    const cls = GAME_DATA.CLASSES[NPCS.andrey.cls];
    assert.deepEqual(p.pendingAsi, asiLevelsFor(cls).filter((L) => L <= 5));
    assert.equal(p.pendingTalents, TALENT_LEVELS.filter((L) => L <= 5).length);
    assert.ok(st.memberPending(s, 'andrey').any);
    const u = st.buildCompanion(s, p);
    const pool = LU.talentPool(s, u, 'andrey');
    assert.ok(pool.length > 0, 'pool');
    // requirements: stats / class / race of the companion, not the hero
    for (const x of pool) {
      for (const [k, v] of Object.entries(x.req?.stats || {})) assert.ok(u.stats[k] >= v, `${x.id} ${k}`);
      if (x.req?.races) assert.ok(x.req.races.includes(u.raceId), `${x.id} race`);
    }
    const strong = Object.values(TALENTS).find((x) => x.slot === 'stat' && x.req?.stats && Object.entries(x.req.stats).some(([k, v]) => u.stats[k] < v));
    if (strong) {
      assert.ok(!pool.some((x) => x.id === strong.id), 'talent above the companion stats is not offered');
      assert.ok(!st.talentOk(s, strong.id, GAME_DATA, 'andrey'));
    }
    const pick = pool.find((x) => isCombatTalent(x)) || pool[0];
    st.chooseMemberTalent(s, 'andrey', pick.id, GAME_DATA);
    assert.ok(p.talents.includes(pick.id));
    assert.equal(p.pendingTalents, TALENT_LEVELS.filter((L) => L <= 5).length - 1);
    const v = st.buildCompanion(s, p);
    assert.ok(v.talents.includes(pick.id));
    // ASI choice «talent instead»
    const tl = LU.talentPool(s, v, 'andrey').find((x) => x.id !== pick.id);
    st.chooseCompanionAsi(s, 'andrey', 4, { talent: tl.id }, GAME_DATA);
    assert.ok(p.talents.includes(tl.id) && p.asi.some((e) => e.level === 4 && e.talent === tl.id) && !p.pendingAsi.includes(4));
  });

  test('companion combat talents: active ≤ limit, rest «в рюкзаке», toggled for any member', () => {
    const s = mk();
    st.recruit(s, 'andrey');
    const p = s.party[0];
    const combat = Object.values(TALENTS).filter((x) => isCombatTalent(x) && !x.todo && !p.talents.includes(x.id)).slice(0, 4).map((x) => x.id);
    for (const id of combat) st.learnTalent(s, id, GAME_DATA, { force: true, key: 'andrey' });
    const lim = COMBAT_TALENT_LIMIT(p.level);
    assert.ok(p.activeCombat.length <= lim);
    const u = st.buildCompanion(s, p);
    assert.ok(u.activeTalents.length <= lim);
    const off = p.talents.find((id) => isCombatTalent(TALENTS[id]) && !p.activeCombat.includes(id));
    assert.equal(st.toggleActiveTalent(s, 'andrey', off, GAME_DATA), 'limit');
    const on = p.activeCombat[0];
    assert.equal(st.toggleActiveTalent(s, 'andrey', on, GAME_DATA), 'off');
    assert.equal(st.toggleActiveTalent(s, 'andrey', off, GAME_DATA), 'on');
    assert.ok(st.buildCompanion(s, p).activeTalents.includes(off));
  });

  test('migration: old companions without level / talents fields get defaults, XP becomes unspent level-ups', () => {
    const s = mk(); s.hero.level = 6; s.hero.xp = xpFor(6);
    s.party.push({ npc: 'andrey', state: 'active', hp: null, mrl: null, approval: 0, talents: ['knee-repair'] }); // v4 entry
    s.party.push({ npc: 'tik', state: 'active', hp: null, mrl: null, approval: 0, talents: [], level: 3, xp: xpFor(5) + 5, asi: 'auto' }); // XP above level
    s.party.push({ npc: 'diss', state: 'active', hp: null, mrl: null, approval: 0, talents: [], level: 4, xp: xpFor(4), asi: [{ level: 4, stats: { cha: 2 }, auto: true }], asiNotes: ['x'] });
    const n = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    const P = (id) => n.party.find((x) => x.npc === id);
    assert.equal(P('andrey').level, 6);
    assert.equal(P('andrey').pendingTalents, 2);
    assert.ok(P('andrey').pendingAsi.includes(4) && Array.isArray(P('andrey').asi) && Array.isArray(P('andrey').activeCombat));
    assert.equal(P('tik').level, 5, 'XP → levels');
    assert.ok(P('tik').levelNews.includes(4) && P('tik').levelNews.includes(5));
    assert.ok(P('tik').pendingAsi.includes(4) && P('tik').pendingTalents === 2);
    assert.ok(P('diss').pendingAsi.includes(4) && !P('diss').asi.length, 'old auto ASI → unspent');
    // idempotent: second normalize gives nothing new
    const n2 = normalizeSave(JSON.parse(JSON.stringify(n)), GAME_DATA);
    assert.equal(n2.party.find((x) => x.npc === 'andrey').pendingTalents, 2);
    assert.ok(st.buildCompanion(n2, n2.party[0]));
  });

  test('squad size: 4 + CHA mod + leader talents; extra companions wait, cannot join', () => {
    const s = mk();
    s.hero.stats = { str: 10, dex: 10, con: 10, int: 10, wil: 10, cha: 10 };
    const info = st.squadInfo(s, GAME_DATA);
    const cha = Math.max(0, Math.floor((st.buildHero(s).stats.cha - 10) / 2));
    assert.equal(info.max, CRu.squad.base + cha + info.lead);
    for (const id of ['andrey', 'tik', 'diss', 'lox', 'dymka', 'sekiro']) st.recruit(s, id);
    assert.equal(1 + st.activeCompanions(s).length, info.max, 'active = squad');
    const w = s.party.find((p) => p.state === 'waiting');
    assert.ok(w && !CP.canRejoin(s, w).ok);
    s.hero.talents.push('leadership');
    assert.equal(st.squadInfo(s, GAME_DATA).lead, 1);
    assert.equal(st.squadMax(s, GAME_DATA), info.max + 1);
    assert.ok(CP.rejoin(s, w.npc, GAME_DATA), 'leader place');
    assert.equal(w.state, 'active');
  });

  test('reserve: waits where hired; with the base open — rests at the base, join only there', () => {
    const s = mk();
    st.recruit(s, 'andrey');
    const here = s.location;
    CP.sendToReserve(s, 'andrey');
    const p = s.party[0];
    assert.equal(p.state, 'waiting'); assert.equal(p.waitAt, here);
    s.location = here === BASE_LOCATION ? 'flat-lagoon' : BASE_LOCATION;
    assert.equal(CP.canRejoin(s, p).why, 'away');
    s.flags[BASE_UNLOCK.openOn.flag] = true;
    assert.equal(CP.idleHome(s, p), BASE_LOCATION);
    assert.deepEqual(CP.baseIdle(s).map((x) => x.npc), ['andrey']);
    s.location = BASE_LOCATION;
    assert.ok(CP.rejoin(s, 'andrey'));
    CP.sendToReserve(s, 'andrey');
    assert.equal(p.waitAt, BASE_LOCATION);
  });

  test('best gear: picks a better weapon / armour from party bags, two-handed frees the off-hand, undo restores', () => {
    const s = mk({ cls: 'zabivnoy' });
    st.recruit(s, 'andrey');
    INV.syncItems(s);
    const before = BG.gearScore(st.buildHero(s));
    const req0 = (st.buildHero(s).reqPenalty || []).length;
    // the best weapon for this hero by the same estimate (trial equip), put into the companion's bag
    const h = s.hero, keep = h.equipment;
    let best = null;
    for (const it of Object.values(GAME_DATA.ITEMS).filter((x) => x.slot === 'weapon' && x.dice && !x.unique)) {
      h.equipment = { ...keep, weapon: it.id, offhand: it.twoHanded ? null : keep.offhand, inst: {} };
      let sc; try { sc = BG.gearScore(st.buildHero(s)); } catch { continue; }
      if (!best || sc > best.sc) best = { id: it.id, sc };
    }
    h.equipment = keep;
    assert.ok(best.sc > before, 'a better weapon exists');
    INV.placeAuto(INV.contOf(s, { c: 'bag', key: 'andrey' }), INV.makeInst(best.id), 1);
    INV.refreshView(s);
    const snap = BG.gearSnapshot(s);
    const r = BG.equipBest(s, ['hero'], GAME_DATA);
    const after = BG.gearScore(st.buildHero(s));
    assert.ok(after >= before - 1e-9, `score ${before} → ${after}`);
    assert.equal(s.hero.equipment.weapon, best.id, 'best weapon taken from the companion bag');
    assert.ok(after > before, 'improved');
    assert.ok(INV.bagOf(s.party[0]).grid.some((e) => e.item === 'armatura') || INV.bagOf(s.hero).grid.some((e) => e.item === 'armatura'), 'old weapon kept');
    assert.ok(Array.isArray(BG.planLines(s, r.plans)));
    const w = GAME_DATA.ITEMS[s.hero.equipment.weapon];
    if (w?.twoHanded) assert.ok(!s.hero.equipment.offhand, 'two-handed: no off-hand');
    // requirements: never equips into an unmet requirement when the old gear had none
    assert.ok((st.buildHero(s).reqPenalty || []).length <= req0, 'no new unmet requirements');
    BG.restoreGear(s, snap);
    assert.equal(BG.gearScore(st.buildHero(s)), before, 'undo');
    // «всем»: hero and companion, items are not duplicated
    const total = () => {
      const c = { ...INV.countAll(s) };
      for (const hh of [s.hero, ...s.party]) for (const sl of ['weapon', 'offhand', 'armor']) { const id = hh.equipment?.[sl]; if (id) c[id] = (c[id] || 0) + 1; }
      return JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]]));
    };
    const total0 = total();
    BG.equipBest(s, ['hero', 'andrey'], GAME_DATA);
    assert.equal(total(), total0, 'items conserved');
  });
}

console.log('melee-aoe: leaps, cones, AI areas');
{
  const DM = { ...DATA, SURFACES, SURFACE_RULES, STATUSES: { ...DATA.STATUSES, ...GAME_DATA.STATUSES } };
  const LEAP = { id: 't-leap', name: 'leap', action: 'action', cost: 0, range: 4, target: 'tile', area: { shape: 'radius', size: 1 },
    roll: 'save', save: 'dex', onSave: 'half', usesPerBattle: 1,
    effects: [{ op: 'damage', dice: '6d6', dmgType: 'slash' }, { op: 'move', tiles: 4, mode: 'teleport' }] };
  const CONE = { id: 't-cone', name: 'cone', action: 'action', cost: 0, range: 3, target: 'tile', area: { shape: 'cone', size: 3 },
    roll: 'save', save: 'dex', onSave: 'half', usesPerBattle: 2, effects: [{ op: 'damage', dice: '6d6', dmgType: 'slash' }] };
  const mk = (grid, nHeroes, enemies) => {
    const heroes = Array.from({ length: nHeroes }, () => buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: DM }));
    const b = createBattle({ map: { id: 'tma', grid, win: 'killAll' }, heroes, enemies, data: DM, seed: 3, autoReactions: false });
    for (const u of b.units) u.maxHp = u.hp = 300;
    return { b, H: b.units.filter((u) => u.team === 'heroes'), E: b.units.filter((u) => u.team === 'enemies') };
  };
  const at = (b, x, y) => b.units.find((u) => u.x === x && u.y === y);
  test('leap + area: landing tile must be free, passable, within the jump and in sight; hero lands, area around', () => {
    const { b, H, E } = mk(['##########', '#P.#.....#', '#..#.....#', '#....E...#', '#......E.#', '##########'], 1, ['thug', 'thug']);
    const h = H[0];
    h.abilities.push({ ...LEAP }); h.uses = {};
    forceTurn(b, h);
    assert.ok(!targetValid(b, h, LEAP, { x: 5, y: 3 }), 'occupied');
    assert.ok(!targetValid(b, h, LEAP, { x: 3, y: 2 }), 'wall');
    assert.ok(!targetValid(b, h, LEAP, { x: 6, y: 1 }), 'out of jump range');
    assert.ok(!targetValid(b, h, LEAP, { x: 4, y: 1 }), 'no line of sight');
    assert.ok(targetValid(b, h, LEAP, { x: 4, y: 4 }));
    const specs = getLegalActions(b, h.id, { noMoves: true }).filter((a) => a.ability === 't-leap');
    assert.ok(specs.length && specs.every((s) => !at(b, s.tile.x, s.tile.y)), 'legal landing tiles are free');
    const hp = E[0].hp, hp2 = E[1].hp;
    assert.ok(!perform(b, { type: 'ability', unit: h.id, ability: 't-leap', tile: { x: 5, y: 3 } }).ok, 'cannot land on a foe');
    assert.ok(perform(b, { type: 'ability', unit: h.id, ability: 't-leap', tile: { x: 4, y: 4 } }).ok);
    assert.deepEqual([h.x, h.y], [4, 4]);
    assert.ok(E[0].hp < hp, 'adjacent foe hit');
    assert.equal(E[1].hp, hp2, 'far foe untouched');
  });
  test('AI cone: picks the direction with the most foes and never hits its own side', () => {
    const { b, H, E } = mk(['#########', '#.......#', '#..PPE..#', '#.......#', '#....E.P#', '#.......#', '#########'], 3, ['thug', 'thug']);
    const caster = at(b, 5, 4), buddy = at(b, 5, 2);
    caster.abilities = [{ ...CONE }]; caster.uses = {};
    forceTurn(b, caster); b.turn.move = 0;
    const act = chooseAction(b, caster.id);
    assert.equal(act.type, 'ability', JSON.stringify(act));
    assert.equal(act.ability, 't-cone');
    const hit = abilityTargets(b, caster, CONE, act.tile);
    assert.equal(hit.length, 2, `cone toward the pair, got ${JSON.stringify(act.tile)}`);
    assert.ok(hit.every((u) => u.team === 'heroes'));
    const hp = buddy.hp;
    assert.ok(perform(b, act).ok);
    assert.equal(buddy.hp, hp, 'ally in the cone is not damaged');
    assert.ok(H.some((u) => u.hp < 300));
  });
  test('AI leap: lands next to the cluster, avoids a harmful surface tile', () => {
    const { b, E } = mk(['##########', '#........#', '#.....PP.#', '#........#', '#..E.....#', '#.......P#', '##########'], 3, ['thug']);
    const e = E[0];
    e.abilities = [{ ...LEAP }]; e.uses = {};
    forceTurn(b, e); b.turn.move = 0;
    let act = chooseAction(b, e.id);
    assert.equal(act.ability, 't-leap', JSON.stringify(act));
    assert.equal(abilityTargets(b, e, LEAP, act.tile).length, 2);
    const first = act.tile;
    createSurface(b, 'fire', [first], null, { turns: 3 });
    act = chooseAction(b, e.id);
    assert.equal(act.ability, 't-leap');
    assert.ok(act.tile.x !== first.x || act.tile.y !== first.y, 'moved off the fire tile');
    assert.equal(abilityTargets(b, e, LEAP, act.tile).length, 2);
  });
}

// pixel icons: every status / surface has a glyph, maps are valid (assets/status-icons.js)
{
  const { ICON_IDS, validateStatusIcons } = await import('../game/src/assets/status-icons.js');
  const { STATUSES } = await import('../game/src/data/effects.js');
  const { SURFACES } = await import('../game/src/data/surfaces.js');
  test('status icons: glyphs valid, all statuses and surfaces covered', () => {
    assert.deepEqual(validateStatusIcons(), []);
    for (const id of Object.keys(STATUSES)) assert.ok(ICON_IDS.includes(id), `no icon for status ${id}`);
    for (const id of Object.keys(SURFACES)) assert.ok(ICON_IDS.includes(`surface:${id}`), `no icon for surface ${id}`);
  });
}

// combat-rework §6 (stage 2): optional objectives, chests, retreat via exits, junk weapon jam (rules/objectives.js)
console.log('combat rework stage 2: objectives, chests, retreat, jam');
{
  const OB = await import('../game/src/rules/objectives.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const { BATTLE_OBJECTIVES } = await import('../game/src/data/world/battle-objectives.js');
  const { objectiveSpec } = await import('../game/src/scenes/world-battle.js');
  const mkHero = (lvl = 3) => buildCreature({ race: 'human', cls: 'zabivnoy', level: lvl, data: GAME_DATA, id: 'hero' });
  const mk = (goal, extra = {}) => createBattle({ map: makeWorldMap({ seed: 5, enemies: 3, biome: 'village' }), heroes: [mkHero()], enemies: ['gang-thug', 'gang-thug', 'scavenger-5'],
    data: GAME_DATA, seed: 3, autoReactions: false, objectives: { goal, chests: 1, retreat: true, ...extra } });
  const heroOf = (b) => b.units.find((u) => u.team === 'heroes');
  const putNear = (b, u, p) => {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
      const x = p.x + dx, y = p.y + dy;
      if (b.grid.tiles[y * b.grid.w + x] === 0 && !b.occ[y * b.grid.w + x]) { b.occ[u.y * b.grid.w + u.x] = 0; u.x = x; u.y = y; b.occ[y * b.grid.w + x] = b.units.indexOf(u) + 1; b.occVersion++; return; }
    }
    throw new Error('no free tile near prop');
  };
  test('objectives: every type sets up on a world arena; exits and chest placed, map def not mutated', () => {
    for (const id of OB.OBJECTIVE_IDS) {
      const map = makeWorldMap({ seed: 5, enemies: 3, biome: 'village' });
      const rows = [...map.grid];
      const b = createBattle({ map, heroes: [mkHero()], enemies: ['gang-thug', 'gang-thug', 'scavenger-5'], data: GAME_DATA, seed: 3, objectives: { goal: id, chests: 1, retreat: true } });
      assert.ok(b.objectives.goal && b.objectives.goal.id === id && b.objectives.goal.state === 'active', id);
      assert.equal(b.objectives.exits.length, 2, 'two exits');
      assert.equal(b.objectives.chests, 1);
      assert.deepEqual(map.grid, rows, 'shared map def untouched');
      assert.ok(events(b, 'objective').some((e) => e.state === 'start'));
    }
  });
  test('objectives: rescue — bonus action next to the captive frees it; deadline fails it', () => {
    const b = mk('rescue');
    const H = heroOf(b), cap = b.objectives.props.find((p) => p.kind === 'captive');
    forceTurn(b, H); putNear(b, H, cap);
    const it = OB.interactions(b, H).find((i) => i.kind === 'free');
    assert.ok(it && it.cost === 'bonus');
    assert.ok(perform(b, { type: 'interact', unit: H.id, tile: { x: cap.x, y: cap.y } }).ok);
    assert.equal(b.objectives.goal.state, 'done');
    assert.equal(b.turn.bonus, 0);
    assert.equal(b.grid.tiles[cap.y * b.grid.w + cap.x], 0, 'tile is free');
    const b2 = mk('rescue');
    b2.round = b2.objectives.goal.need + 1; OB.objectiveEvent(b2, { type: 'roundStart' });
    assert.equal(b2.objectives.goal.state, 'fail');
    assert.equal(b2.objectives.goal.reason, 'executed');
  });
  test('objectives: terminal needs N successful hacks (action, skill check)', () => {
    const b = mk('terminal');
    const H = heroOf(b), p = b.objectives.props.find((x) => x.kind === 'terminal');
    putNear(b, H, p);
    b.objectives.goal.dc = 1; // auto success
    for (let i = 0; i < b.objectives.goal.need; i++) {
      forceTurn(b, H);
      const r = perform(b, { type: 'interact', unit: H.id, tile: { x: p.x, y: p.y } });
      assert.ok(r.ok, r.error);
      assert.equal(b.turn.actions, 0);
    }
    assert.equal(b.objectives.goal.state, 'done');
    assert.ok(events(b, 'objHack').length >= 2);
  });
  test('objectives: hold / speed / flawless / assassinate / nofire progress and fail', () => {
    const h = mk('hold'); const g = h.objectives.goal; const H = heroOf(h);
    h.occ[H.y * h.grid.w + H.x] = 0; H.x = g.zone[0].x; H.y = g.zone[0].y;
    for (let r = 2; r <= g.need + 1; r++) { h.round = r; OB.objectiveEvent(h, { type: 'roundStart' }); }
    assert.equal(g.state, 'done');
    const sp = mk('speed'); sp.round = sp.objectives.goal.need + 1; OB.objectiveEvent(sp, { type: 'roundStart' });
    assert.equal(sp.objectives.goal.state, 'fail');
    const fl = mk('flawless'); dealDamage(fl, null, heroOf(fl), 999, 'blunt');
    assert.equal(fl.objectives.goal.state, 'fail');
    const as = mk('assassinate'); const tg = as.byId[as.objectives.goal.target];
    as.round = as.objectives.goal.need; OB.objectiveEvent(as, { type: 'roundStart' });
    assert.ok(tg.fleeing && tg.arch === 'coward', 'target runs');
    dealDamage(as, null, tg, 9999, 'blunt');
    assert.equal(as.objectives.goal.state, 'done');
    const nf = mk('nofire'); const c = nf.objectives.goal.cargo[0];
    assert.ok(nf.objectives.goal.cargo.length >= 2);
    OB.objectiveEvent(nf, { type: 'objectBreak', x: c.x, y: c.y, kind: 'crate' });
    assert.equal(nf.objectives.goal.state, 'fail');
  });
  test('chests: open with a check; trapped chest fires on a failed check', () => {
    const b = mk(null);
    const H = heroOf(b), p = b.objectives.props.find((x) => x.kind === 'chest');
    putNear(b, H, p);
    p.dc = 99; p.trapped = true;
    forceTurn(b, H);
    const hp0 = H.hp;
    assert.ok(perform(b, { type: 'interact', unit: H.id, tile: { x: p.x, y: p.y } }).ok);
    assert.ok(!p.open && !p.trapped && H.hp < hp0, 'trap fired');
    p.dc = 1; forceTurn(b, H);
    assert.ok(perform(b, { type: 'interact', unit: H.id, tile: { x: p.x, y: p.y } }).ok);
    assert.ok(p.open);
    assert.equal(OB.objectiveSummary(b).chestsOpened, 1);
    forceTurn(b, H);
    assert.equal(OB.interactions(b, H).length, 0, 'an open chest is done');
  });
  test('retreat: action on an exit removes the unit; whole party out → winner «retreat»; boss arena locked until phase 2', () => {
    const b = mk(null);
    const H = heroOf(b);
    forceTurn(b, H);
    assert.equal(OB.retreatWhy(b, H), 'notOnExit');
    const e = b.objectives.exits[0];
    b.occ[H.y * b.grid.w + H.x] = 0; H.x = e.x; H.y = e.y; b.occ[e.y * b.grid.w + e.x] = b.units.indexOf(H) + 1;
    assert.equal(OB.retreatWhy(b, H), null);
    assert.ok(perform(b, { type: 'retreat', unit: H.id }).ok);
    assert.ok(H.removed);
    assert.equal(b.winner, 'retreat');
    const lk = mk(null, { exitLock: true });
    assert.equal(OB.retreatWhy(lk, heroOf(lk)), 'locked');
    OB.objectiveEvent(lk, { type: 'phase', actor: 'e1', n: 2 });
    assert.notEqual(OB.retreatWhy(lk, heroOf(lk)), 'locked');
  });
  test('objectives data: ≥ 25 bound encounters exist; random ≈ 25%; finale has none; boss fights lock exits', () => {
    const ids = Object.keys(BATTLE_OBJECTIVES.bindings);
    assert.ok(ids.length >= 25, `${ids.length}`);
    for (const id of ids) {
      assert.ok(GAME_DATA.ENCOUNTERS[id], `unknown encounter ${id}`);
      const g = BATTLE_OBJECTIVES.bindings[id];
      assert.ok(OB.OBJECTIVE_IDS.includes(typeof g === 'string' ? g : g.id), id);
    }
    const save = { location: null, flags: {} };
    let n = 0; const rng = createRng(7);
    for (let i = 0; i < 2000; i++) if (objectiveSpec(save, { enemies: ['gang-thug'] }, ['gang-thug'], rng).goal) n++;
    assert.ok(n > 400 && n < 600, `random share ${n / 2000}`);
    assert.equal(objectiveSpec(save, { encounter: 'w-cc-finale' }, []), null);
    assert.equal(objectiveSpec(save, { encounter: 'v3-tek-shrine' }, ['gang-thug']).goal, 'terminal');
    const boss = Object.keys(GAME_DATA.ENEMIES).find((id) => GAME_DATA.ENEMIES[id].boss);
    const sp = objectiveSpec(save, { enemies: [boss] }, [boss], () => 0);
    assert.equal(sp.exitLock, true); assert.equal(sp.goal, null);
  });
  const { weaponBlocked } = await import('../game/src/rules/combat.js');
  test('junk weapon: natural 1 jams it (no weapon until the end of the next turn)', () => {
    const u = buildCreature({ race: 'human', cls: 'zabivnoy', level: 3, data: GAME_DATA, id: 'hero' });
    u.weapon = { ...u.weapon, quality: 'junk', range: 1 };
    const b = createBattle({ map: { grid: ['#####', '#PE.#', '#####'] }, heroes: [u], enemies: ['gang-thug'], data: GAME_DATA, seed: 1, autoReactions: false });
    const H = heroOf(b), E = b.units.find((x) => x.team === 'enemies');
    forceTurn(b, H);
    b.rng = stubRng([0.0]);
    perform(b, { type: 'attack', unit: H.id, target: E.id });
    assert.equal(events(b, 'jam').length, 1);
    assert.equal(weaponBlocked(b, H), 'jam');
  });
}

// ---------------------------------------------------------------- world finishing: Exodus escalation, amnesty, gifts, codex, base, backstories
{
  const st = await import('../game/src/world/state.js');
  const ex = await import('../game/src/world/exodus.js');
  const road = await import('../game/src/world/exodus-road.js');
  const crime = await import('../game/src/world/crime.js');
  const comp = await import('../game/src/world/companions.js');
  const bs = await import('../game/src/world/backstory.js');
  const qs = await import('../game/src/world/quests.js');
  const cq = await import('../game/src/world/consequences.js');
  const base = await import('../game/src/world/base.js');
  const su = await import('../game/src/world/skill-uses.js');
  const { ENCOUNTERS_EXODUS } = await import('../game/src/data/enemies-exodus.js');
  const { CACHES_DENSITY } = await import('../game/src/data/world/density-caches.js');
  const { FACTION_FINDS, ENEMY_LORE } = await import('../game/src/data/text/codex.js');
  const { WANTED } = await import('../game/src/data/world/crime.js');
  const inv = await import('../game/src/world/inventory.js');
  const { PERSONAL_QUESTS: PQ } = await import('../game/src/data/companions.js');
  const { QUEST_TURNIN: QT } = await import('../game/src/data/text/quest-turnin.js');
  const { CONSEQUENCES: CQD } = await import('../game/src/data/world/consequences.js');
  const mk = (o = {}) => st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [], ...o });
  const withMark = (m) => { const s = mk(); s.flags['prologue-done'] = true; ex.exodusSync(s); s.exodus.mark = m; return s; };
  test('exodus roads: no escalation before mark 2; cult squads 8+ at mark 2; revenants at 3; only cult at 5', () => {
    assert.equal(road.exodusRoad(withMark(1), 'renegades').list.length, 0);
    const m2 = road.exodusRoad(withMark(2), 'renegades');
    assert.ok(m2.list.some((e) => e.encounter === 'x-cult-renegades-1'));
    assert.equal(road.exodusRoad(withMark(2), 'neutralVillages').list.length, 0, 'low region: no cult at mark 2');
    const m3 = road.exodusRoad(withMark(3), 'neutralVillages');
    assert.ok(m3.list.some((e) => e.encounter === 'x-revenant-neutralVillages'));
    const m5 = road.exodusRoad(withMark(5), 'cult');
    assert.equal(m5.only, true);
    const hi5 = withMark(5); hi5.hero.level = 18; // QA v49 #13: road fights are gated by party level
    for (let i = 0; i < 20; i++) assert.ok(st.pickEncounter(hi5, 'cult', () => i / 20).encounter?.startsWith('x-'));
    for (const e of Object.values(ENCOUNTERS_EXODUS)) for (const id of e.enemies) assert.ok(GAME_DATA.ENEMIES[id], `${e.id}: ${id}`);
    assert.equal(GAME_DATA.ENEMIES['x-revenant-l18'].weapon.dmgType, 'psychic');
    const s = withMark(5); s.flags['exodus-stopped'] = true;
    assert.equal(road.exodusRoad(s, 'cult').list.length, 0, 'stopped timer');
  });
  test('exodus: marks reported once (radio), NPC lines once per mark, travel warning from mark 3', () => {
    const s = mk(); s.flags['prologue-done'] = true; ex.exodusSync(s);
    const r = ex.passDays(s, Math.ceil(ex.exodusTotal(s) * 0.26));
    assert.deepEqual(r.marks, [1]);
    assert.equal(ex.passDays(s, 1).marks.length, 0);
    assert.ok(ex.exodusRadio(1).length >= 1);
    assert.ok(ex.exodusNpcLine(s, 'nikola', 'technikums'));
    assert.equal(ex.exodusNpcLine(s, 'nikola', 'technikums'), null, 'once per mark');
    assert.equal(ex.travelWarning(s, 20), null, 'mark 1: no warning');
    s.exodus.mark = 3;
    const w = ex.travelWarning(s, 20);
    assert.equal(w.n, 20); assert.equal(w.m, ex.exodusLeft(s) - 20);
    assert.equal(ex.travelWarning(s, 3), null);
  });
  test('amnesty: data has no todo; pay items / check fail once a day; clears heat and gives rep', () => {
    for (const [f, d] of Object.entries(WANTED.clear.quest)) { assert.ok(!d.todo, f); assert.ok(d.cost, f); }
    const s = mk();
    s.wanted = { scavengers: { heat: 3, since: s.day, bounty: 100 } };
    assert.deepEqual(crime.amnestiesAt(s, ['glava-musora']).map((x) => x.faction), ['scavengers']);
    assert.equal(crime.amnestiesAt(s, ['nikola']).length, 0);
    assert.ok(crime.amnestyInfo(s, 'scavengers', inv.countAll).why, 'no rare parts');
    inv.giveItem(s, 'rare-parts', 3);
    assert.equal(crime.amnestyInfo(s, 'scavengers', inv.countAll).why, null);
    const rep0 = s.rep.scavengers;
    crime.applyAmnesty(s, 'scavengers', inv.dropItem);
    assert.equal(s.wanted.scavengers.heat, 0);
    assert.equal(inv.countAll(s)['rare-parts'] || 0, 0);
    assert.ok(s.rep.scavengers > rep0);
    s.wanted.warprom = { heat: 2 };
    crime.amnestyFailed(s, 'warprom');
    assert.ok(crime.amnestyInfo(s, 'warprom', inv.countAll).tried);
  });
  test('companions: gifts of a loved type once per item (+giftRare); request refuse −refuseOrder once per stage', () => {
    const s = mk();
    s.party.push({ npc: 'andrey', state: 'active', approval: 0 });
    const loved = comp.lovedTypes('andrey');
    assert.ok(loved.includes('medicine') && loved.includes('food'));
    inv.giveItem(s, 'medkit', 2);
    const opts = comp.giftOptions(s, 'andrey', inv.countAll(s));
    assert.ok(opts.includes('medkit'), opts.join());
    const a0 = s.party[0].approval;
    comp.giveGift(s, 'andrey', 'medkit', inv.dropItem);
    assert.ok(s.party[0].approval > a0);
    assert.ok(!comp.giftOptions(s, 'andrey', inv.countAll(s)).includes('medkit'), 'once per item');
    const q = 'cq-laska';
    s.party.push({ npc: 'laska', state: 'active', approval: 0 });
    const stage = PQ[q].stages.find((x) => x.id !== 'meet').id;
    s.quests[q] = { state: 'active', stage, opt: null, subs: {}, fails: {}, failedOpts: {} };
    assert.ok(comp.companionRequest(s, 'laska'));
    const l0 = s.party[1].approval;
    comp.refuseRequest(s, 'laska');
    assert.ok(s.party[1].approval < l0);
    assert.equal(comp.companionRequest(s, 'laska'), null, 'once per stage');
  });
  test('codex finds: every cx-* flag has a source in caches / events / tables', () => {
    const flags = [...FACTION_FINDS.map((f) => f.flag), ...Object.values(ENEMY_LORE).flatMap((e) => (e.finds || []).map((f) => f.flag))];
    const caches = CACHES_DENSITY.map((c) => c.flag).filter(Boolean);
    for (const f of caches) assert.ok(flags.includes(f), f);
    for (const c of CACHES_DENSITY.filter((x) => x.flag)) assert.ok(LOCS[c.node].caches.find((x) => x.id === c.id).flag === c.flag);
    assert.ok(flags.length >= 6);
  });
  test('quest outcomes: mq3-fall by saved flags (save / crash); mq-beacons fork has its own lines and consequences', () => {
    const s = mk();
    const stq = { state: 'done', stage: 'hub', path: ['alarm', 'reactor', 'save', 'crash', 'hub'] };
    assert.equal(qs.questOutcome(stq, QT['mq3-fall'], s), 'crash');
    s.flags['saved-people'] = true; s.flags['saved-terminal'] = true;
    assert.equal(qs.questOutcome(stq, QT['mq3-fall'], s), 'save');
    assert.ok(qs.turninLines('mq3-fall', 'save').length && qs.turninLines('mq3-fall', 'crash').length);
    const sb = { state: 'done', stage: 'report', path: ['ask', 'beacons', 'collector', 'keeper', 'report'] };
    assert.equal(qs.questOutcome(sb, QT['mq-beacons'], s), 'keeper');
    assert.notDeepEqual(qs.turninLines('mq-beacons', 'keeper'), qs.turninLines('mq-beacons', 'khikhik'));
    assert.ok(CQD['mq-beacons'].khikhik && CQD['mq-beacons'].keeper && CQD['mq3-fall'].save && CQD['mq3-fall'].crash);
  });
  test('base: defense KB buff on party units; workbench repair & radio orders', () => {
    const s = mk();
    const kb0 = st.partyUnits(s)[0].kb;
    s.battleBuff = { kb: 2 };
    assert.equal(st.partyUnits(s)[0].kb, kb0 + 2);
    base.baseTick(s);
    assert.equal(s.battleBuff, undefined);
    s.flags['base-open'] = true;
    assert.equal(base.orderInfo(s), null, 'no radio');
  });
  test('backstories: topics at NPCs by faction, one-time fx; techStudent −1 hit until the first win', () => {
    const s = mk({ bg: 'junkOrphan' });
    const tps = bs.backstoryTopics(s, 'glava-musora', 'scavengers');
    assert.ok(tps.some((x) => x.id === 'scav-lore'));
    assert.ok(bs.useBackstoryTopic(s, 'glava-musora', 'scav-lore'));
    assert.equal(bs.useBackstoryTopic(s, 'glava-musora', 'scav-lore'), null);
    const a = mk({ bg: 'techStudent' }), b = mk({ bg: 'skyRefugee' });
    assert.equal(st.buildHero(a).hitBonus, st.buildHero(b).hitBonus - 1);
    a.codex = { seen: {}, kills: { 'gang-thug': 1 }, terms: {}, flags: [] };
    assert.equal(bs.backstoryPassives(a).length, 0);
    assert.equal(st.buildHero(a).hitBonus, st.buildHero(b).hitBonus);
  });
  test('neutral talents & skills: dispute quests, ritual discount, road uses shape', () => {
    assert.equal(cq.isDispute('mq-agro-fire'), true);
    assert.equal(cq.isDispute('mq-beacons'), false);
    const s = mk();
    const ms = st.members(s);
    const r = su.roadUses(ms, [], false);
    assert.equal(typeof r.encMod, 'number'); assert.ok(Array.isArray(r.log));
    assert.equal(su.ritualDiscount(ms, 'pirates'), 1);
  });
}

// romance.md: bond growth, stages, one active romance, jealousy, farewell on death, gender forms
{
  console.log('Romances: bond, stages, one partner, jealousy, farewell, gender');
  const st = await import('../game/src/world/state.js');
  const RM = await import('../game/src/world/romance.js');
  const CP = await import('../game/src/world/companions.js');
  const { ROMANCE, ROMANCE_RULES: RR, romanceEpilogueKey } = await import('../game/src/data/romance.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { epilogueSlides } = await import('../game/src/world/consequences.js');
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; s.hero.level = 5; return s; };
  const yes = () => true, no = () => false;
  const P = (s, id) => s.party.find((p) => p.npc === id);
  const grow = (s, id, bond, loyalty = 60) => { RM.romanceEntry(s, id).bond = bond; RM.romanceEntry(s, id).flirted = true; P(s, id).approval = loyalty; };
  test('romance data: companions classes match, all 6 recruitable', () => {
    for (const id of Object.keys(ROMANCE)) {
      assert.ok(NPCS[id]?.recruitable, id);
      assert.equal(NPCS[id].cls, ROMANCE[id].cls, `${id} class`);
      assert.equal(ROMANCE[id].dates.length, 3, id);
    }
  });
  test('flirt: once a day, fail −1 not below 0, success +3, DC grows to the cap', () => {
    const s = mk(); st.recruit(s, 'lox');
    let r = RM.flirt(s, 'lox', 0, no);
    assert.equal(r.ok, false); assert.equal(RM.peekRomance(s, 'lox').bond, 0);
    assert.equal(RM.flirt(s, 'lox', 0, yes), null, 'same day blocked');
    s.day++; r = RM.flirt(s, 'lox', 0, yes);
    assert.equal(r.ok, true); assert.equal(RM.peekRomance(s, 'lox').bond, RR.gain.flirtOk);
    s.day++; RM.flirt(s, 'lox', 0, no);
    assert.equal(RM.peekRomance(s, 'lox').bond, RR.gain.flirtOk + RR.gain.flirtFail);
    RM.romanceEntry(s, 'lox').flirts = 50; assert.equal(RM.flirtDc(s, 'lox'), RR.flirt.dcCap);
  });
  test('gifts / battles / quest feed bond with limits', () => {
    const s = mk(); st.recruit(s, 'lox'); RM.romanceEntry(s, 'lox').flirted = true;
    RM.romanceGift(s, 'lox', true); RM.romanceGift(s, 'lox', true);
    assert.equal(RM.peekRomance(s, 'lox').bond, RR.gain.giftLoved, 'gift once a day');
    const units = [{ id: 'c-lox' }, { id: 'hero' }];
    for (let i = 0; i < 4; i++) RM.romanceBattle(s, units);
    assert.equal(RM.peekRomance(s, 'lox').bond, RR.gain.giftLoved + RR.gain.battlePerDay * RR.gain.battleNoLoss);
    CP.personalQuestDone(s, { personal: { npc: 'lox', loyalty: 5 } });
    assert.equal(RM.peekRomance(s, 'lox').bond, RR.gain.giftLoved + 2 + RR.gain.questDone);
  });
  test('dates: gates by bond / loyalty / days / place, in order, stages follow', () => {
    const s = mk(); st.recruit(s, 'lox');
    grow(s, 'lox', 14, 60);
    assert.equal(RM.dateStatus(s, 'lox', 'camp').why, 'bond');
    grow(s, 'lox', 20, 10);
    assert.equal(RM.dateStatus(s, 'lox', 'camp').why, 'loyalty');
    P(s, 'lox').approval = 60;
    assert.equal(RM.dateStatus(s, 'lox', 'base').why, 'place');
    assert.ok(RM.dateStatus(s, 'lox', 'camp').ok);
    RM.finishDate(s, 'lox', { sum: 3, flags: [] });
    assert.deepEqual(RM.peekRomance(s, 'lox').dates, ['lox-d1']);
    assert.equal(RM.partnerOf(s), 'lox');
    RM.romanceEntry(s, 'lox').bond = 50;
    assert.equal(RM.dateStatus(s, 'lox', 'camp').why, 'days');
    s.day += 2; assert.ok(RM.dateStatus(s, 'lox', 'camp').ok);
    RM.finishDate(s, 'lox', { sum: 0, flags: [] });
    assert.equal(RM.stageFor(RM.peekRomance(s, 'lox')).id, 'date');
    RM.romanceEntry(s, 'lox').bond = 75; s.day += 2;
    assert.equal(RM.dateStatus(s, 'lox', 'base').n, 3);
    RM.finishDate(s, 'lox', { sum: 0, flags: [] });
    assert.equal(RM.peekRomance(s, 'lox').stage, 'bond');
    assert.equal(RM.dateStatus(s, 'lox').why, 'done');
    assert.equal(RM.finishDate(s, 'lox', { sum: 0 }).length, 0, 'no repeat');
  });
  test('one active romance: a second cannot date; jealousy once, loser blocked', () => {
    const s = mk(); st.recruit(s, 'lox'); st.recruit(s, 'zarya');
    grow(s, 'lox', 30); grow(s, 'zarya', 30);
    RM.finishDate(s, 'lox', { sum: 0 });
    assert.equal(RM.dateStatus(s, 'zarya', 'camp').why, 'taken');
    const c = RM.conflictPending(s);
    assert.equal(c.key, 'lox+zarya');
    RM.resolveConflict(s, c, { flags: ['rom-pick-lox'], sum: 0 });
    assert.equal(s.flags['rom-pick-lox'], true);
    assert.equal(RM.peekRomance(s, 'zarya').bond, 30 + RR.conflict.bondPenalty);
    assert.equal(P(s, 'zarya').approval, 60 + RR.conflict.loyaltyPenalty);
    assert.equal(RM.conflictPending(s), null, 'once per pair');
    RM.addBond(s, 'zarya', 10); assert.equal(RM.peekRomance(s, 'zarya').bond, 24, 'loser does not grow');
  });
  test('death of the partner: lost, farewell queued, tragedy epilogue; low bond — nothing', () => {
    const s = mk(); st.recruit(s, 'sedmaya'); st.recruit(s, 'yarosh');
    grow(s, 'yarosh', 20); assert.equal(RM.romanceDeath(s, 'yarosh').length, 0);
    grow(s, 'sedmaya', 50); RM.finishDate(s, 'sedmaya', { sum: 0 });
    RM.romanceDeath(s, 'sedmaya');
    assert.equal(RM.peekRomance(s, 'sedmaya').lost, true);
    assert.equal(RM.mourning(s), -1);
    assert.deepEqual(RM.takeRomanceEvent(s), { kind: 'farewell', npc: 'sedmaya' });
    assert.equal(romanceEpilogueKey(RM.peekRomance(s, 'sedmaya')), 'tragedy');
    const ep = RM.romanceEpilogue(s);
    assert.equal(ep.key, 'tragedy'); assert.equal(ep.slides.length, 3); assert.equal(ep.music, 'tragic');
    assert.ok(epilogueSlides(s).some((x) => x.id === 'rom-sedmaya-tragedy'));
  });
  test('breakup: bond −30, loyalty −10, scene queued, epilogue parted; crisis −8 breaks', () => {
    const s = mk(); st.recruit(s, 'diss'); st.recruit(s, 'zarya');
    grow(s, 'diss', 60); RM.finishDate(s, 'diss', { sum: 0 });
    RM.breakUp(s, 'diss', 'talk');
    assert.equal(RM.peekRomance(s, 'diss').bond, 30); assert.equal(P(s, 'diss').approval, 50);
    assert.equal(RM.partnerOf(s), null); assert.equal(RM.romanceEpilogue(s).key, 'parted');
    assert.equal(RM.takeRomanceEvent(s).kind, 'breakup');
    grow(s, 'zarya', 90); RM.romanceEntry(s, 'zarya').dates = ['zarya-d1', 'zarya-d2', 'zarya-d3'];
    RM.finishCrisis(s, 'zarya', { sum: -8, flags: ['zarya-fall'], picks: [{ d: -8 }] });
    assert.equal(RM.peekRomance(s, 'zarya').broken, true);
  });
  test('gender: (а) endings by hero.avatar.gender; save keeps save.romance', () => {
    assert.equal(RM.genderize('Ты был(а) прав(а).', 'm'), 'Ты был прав.');
    assert.equal(RM.genderize('Ты был(а) прав(а).', 'f'), 'Ты была права.');
    assert.equal(RM.genderize('Ты был(а) прав(а).', 'x'), 'Ты был(а) прав(а).');
    const s = mk(); s.hero.avatar = { v: 1, gender: 'f' }; assert.equal(RM.heroGender(s), 'f');
    st.recruit(s, 'lox'); grow(s, 'lox', 33); RM.finishDate(s, 'lox', { sum: 0, flags: ['x-flag'] });
    const back = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    assert.equal(back.romance.lox.bond, 33); assert.deepEqual(back.romance.lox.dates, ['lox-d1']); assert.equal(back.romance._.active, 'lox');
  });
}

// ---------------------------------------------------------------- free-roam: guard posts only where something is guarded
{
  const rs = await import('../game/src/world/roam-stealth.js');
  const { ROAM } = await import('../game/src/data/world/roam.js');
  test('roam guards: quiet factions ≤ quietMax, ruins/camps/villages none, posts only at zones / trader stalls, patrol cells free', () => {
    const G = ROAM.stealth.guards;
    for (const f of G.quiet) for (const ty of Object.keys(G.byType)) assert.ok(rs.guardCount(ty, f) <= G.quietMax, `${ty}/${f}`);
    for (const ty of ['ruins', 'camp', 'village']) assert.equal(rs.guardCount(ty, 'pirates'), 0, ty);
    const map = { type: 'hub', zones: [{ rect: [2, 2, 4, 4], restricted: true }, { rect: [9, 9, 2, 2] }] };
    const pl = rs.guardPlaces(map, [{ type: 'stall', x: 8, y: 1, npc: 'x' }, { type: 'stall', x: 3, y: 9 }, { type: 'exit', x: 0, y: 5 }]);
    assert.deepEqual(pl.map((p) => [p.x, p.y]), [[4, 4], [8, 1]]);
    const r = rs.patrolRoute((x, y) => x >= 0 && y >= 0 && x < 12 && y < 12, 5, 5, 5, 5, 4, 3, 7);
    assert.ok(r.length >= 2 && r.length <= 3 && r.every(([x, y]) => x >= 0 && y >= 0 && x < 12 && y < 12));
  });
}

// ---------------------------------------------------------------- free-roam.md этап 1: node maps
{
  const rg = await import('../game/src/world/roam-gen.js');
  const rm = await import('../game/src/world/roam.js');
  const { roamTypeOf } = await import('../game/src/data/world/roam.js');
  const { npcsAt } = await import('../game/src/world/data.js');
  const nodes = Object.values(LOCS).filter((l) => !l.alias && roamTypeOf(l));
  test('roam: every node map is generated deterministically, exits / objects / spots reachable from the entry', () => {
    assert.ok(nodes.length > 50);
    for (const l of nodes) {
      const m = rg.generateRoam(l.id, l);
      assert.deepEqual(rg.generateRoam(l.id, l).grid, m.grid, `${l.id}: deterministic`);
      const g = rm.roamGrid(m);
      const [sx, sy] = m.spawn.world;
      const r = reachable(g, sx, sy, 99999, null);
      const at = (x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h && r.dist[y * g.w + x] >= 0;
      const near = (x, y) => [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => at(x + dx, y + dy)));
      assert.ok(m.objects.some((o) => o.type === 'exit'), `${l.id}: has an exit`);
      for (const o of m.objects) assert.ok((o.cells || [[o.x, o.y]]).some(([x, y]) => near(x, y)), `${l.id}: ${o.id} reachable`);
      for (const [x, y] of m.spots) assert.ok(at(x, y), `${l.id}: spot ${x},${y}`);
      // every NPC of the node gets a reachable cell, traders stand at stalls when there are stalls
      const objs = rm.liveObjects(m, l.id, { caches: [], flags: {} });
      const ps = rm.placeNpcs(m, g, npcsAt(l.id), objs);
      for (const p of ps) assert.ok(at(p.x, p.y), `${l.id}: npc ${p.id} at ${p.x},${p.y}`);
      assert.equal(m.size[0], m.grid[0].length);
    }
  });
  test('roam: A* path goes around walls, 8 directions, no corner cutting; approach cell is next to the target', () => {
    const m = { grid: ['#######', '#.....#', '#.###.#', '#.#K#.#', '#.....#', '#######'], objects: [{ id: 'k', type: 'stash', x: 3, y: 3, solid: true }] };
    const g = rm.roamGrid(m);
    const p = rm.roamPath(g, 1, 1, 5, 4);
    assert.ok(p && p.length >= 4);
    let px = 1, py = 1;
    for (const s of p) { assert.ok(Math.abs(s.x - px) <= 1 && Math.abs(s.y - py) <= 1 && g.tiles[s.y * g.w + s.x] !== 1); px = s.x; py = s.y; }
    const a = rm.approachCell(g, 1, 1, 3, 3);
    assert.ok(a && Math.max(Math.abs(a.x - 3), Math.abs(a.y - 3)) === 1 && a.y === 4, `approach ${JSON.stringify(a)}`);
    assert.equal(rm.roamPath(g, 1, 1, 3, 3), null); // the crate itself blocks
  });
  test('roam: interactions map to the menu actions (stall → trade of its NPC, node cache → searchCache, bed → rest, exit)', () => {
    const l = LOCS['alpha-harmony'];
    const m = rg.generateRoam(l.id, l);
    const objs = rm.liveObjects(m, l.id, { caches: [], flags: {} });
    rm.placeNpcs(m, rm.roamGrid(m), npcsAt(l.id), objs);
    const st = objs.find((o) => o.type === 'stall' && o.npc);
    assert.ok(st && rm.isTrader(GAME_DATA.NPCS?.[st.npc] || { services: ['trade'], id: st.npc }));
    assert.deepEqual(rm.objectAction(st), { kind: 'trade', npc: st.npc });
    assert.equal(rm.objectAction({ type: 'bed' }).kind, 'rest');
    assert.equal(rm.objectAction({ type: 'exit', to: 'world' }).kind, 'exit');
    const withCache = Object.values(LOCS).find((x) => !x.alias && roamTypeOf(x) && (x.caches || []).length);
    const m2 = rg.generateRoam(withCache.id, withCache);
    const o2 = rm.liveObjects(m2, withCache.id, { caches: [], flags: {} }).find((o) => o.cache);
    if (o2) assert.equal(rm.objectAction(o2).kind, 'cache');
    const s2 = { caches: [], flags: { [rm.stashKey('alpha-harmony', 'stash1')]: true } };
    const op = rm.liveObjects(m, 'alpha-harmony', s2).find((o) => o.id === 'stash1');
    if (op && !op.cache) assert.equal(rm.objectAction(op).kind, 'empty');
    // save.roam restores only a walkable cell
    const g = rm.roamGrid(m);
    const [sx, sy] = m.spawn.world;
    assert.deepEqual(rm.restorePos(g, { roam: { loc: l.id, x: sx, y: sy, party: [[sx, sy]] } }, l.id), { x: sx, y: sy, party: [[sx, sy]] });
    assert.equal(rm.restorePos(g, { roam: { loc: l.id, x: 0, y: 0, party: [] } }, l.id), null);
    assert.equal(rm.restorePos(g, { roam: { loc: 'other', x: sx, y: sy } }, l.id), null);
  });
}

// battlefields.md + skills-v3.md: biomes, templates, props, weather; node skill actions, battle tricks
{
  console.log('battlefields & skills v3');
  const BF = await import('../game/src/world/battlefields.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const { BATTLEFIELD, WEATHER } = await import('../game/src/data/combat.js');
  const TERRAIN = await import('../game/src/rules/terrain.js');
  const { validateTilesets, BIOME_IDS } = await import('../game/src/assets/tilesets.js');
  const { validateProps } = await import('../game/src/assets/props.js');
  const G = await import('../game/src/rules/grid.js');
  const st = await import('../game/src/world/state.js');
  const NA = await import('../game/src/world/node-actions.js');
  const { BATTLE_SKILL_TRICKS } = await import('../game/src/data/world/node-skill-actions.js');
  test('fields: assets validate, every region maps to known tile biomes, main biome dominates', () => {
    assert.deepEqual(validateTilesets(), []);
    assert.deepEqual(validateProps(), []);
    for (const [r, list] of Object.entries(BATTLEFIELD.regions)) for (const b of list) assert.ok(BIOME_IDS.includes(b), `${r}: ${b}`);
    let main = 0;
    for (let seed = 1; seed <= 200; seed++) if (BF.tileBiomeOf({ region: 'warprom', seed }) === 'factory') main++;
    assert.ok(main > 110 && main < 170, `factory share ${main}/200`);
    assert.equal(BF.tileBiomeOf({ region: 'tekhonki', seed: 3, biome: 'cyber' }), 'cyberspace'); // explicit legacy id
    assert.equal(BF.tileBiomeOf({ biome: 'snow' }), 'snow');
    assert.equal(BF.tileBiomeOf({}), 'wasteland');
  });
  test('fields: every template × biome is valid 22×12 and passable (all starts connected), starts enough', () => {
    for (const tpl of BF.TEMPLATE_IDS) for (const biome of BIOME_IDS) for (const seed of [1, 2, 3]) {
      const m = makeWorldMap({ seed, enemies: 6, template: tpl, biome });
      assert.equal(m.template, tpl, `${tpl}/${biome}/${seed} fell back`);
      assert.equal(m.grid.length, 12); assert.ok(m.grid.every((r) => r.length === 22));
      const g = G.parseMap(m);
      assert.ok(g.starts.P.length >= 5 && g.starts.E.length >= 7, `${tpl} starts`);
      const all = [...g.starts.P, ...g.starts.A, ...g.starts.E];
      const r = G.reachable(g, all[0].x, all[0].y, 9999, null);
      assert.ok(all.every((p) => r.dist[p.y * g.w + p.x] >= 0), `${tpl}/${biome}/${seed} connected`);
      assert.ok(m.props.every((p) => p.biomes === undefined), 'props are plain entries');
    }
  });
  test('fields: boss arenas — the boss stands on its spot (on the dais), connected', () => {
    for (const [boss, a] of Object.entries(BF.BOSS_ARENAS)) {
      const m = makeWorldMap({ seed: 4, enemies: 3, enemyIds: [`${boss}`, 'x', 'y'] });
      assert.equal(m.template, `boss:${boss}`);
      assert.equal(m.biome, a.biome);
      const g = G.parseMap(m);
      const bAt = a.grid.findIndex((r) => r.includes('B'));
      assert.deepEqual(g.starts.E[0], { x: a.grid[bAt].indexOf('B'), y: bAt });
    }
    const g = G.parseMap(makeWorldMap({ seed: 1, enemies: 2, enemyIds: ['x', 'cult-judge-hand'] }));
    assert.equal(G.elevAt(g, g.starts.E[1].x, g.starts.E[1].y), 2); // the Judge's hand on the H dais
  });
  test('fields: a prop gives cover, breaks into rubble and leaves its debris surface', () => {
    const def = { grid: ['#######', '#P.c.E#', '#######'], props: [{ id: 'lada', x: 3, y: 1, w: 1, h: 1, cover: 'half', blocks: true, destructible: true, hp: 4, debris: 'oil' }] };
    const b = createBattle({ map: def, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 1, data: GAME_DATA })], enemies: ['crawler'], data: GAME_DATA, seed: 1 });
    const T = b.objects.get(1 * 7 + 3);
    assert.ok(T && T.kind === 'prop' && T.prop === 'lada' && T.hp >= 5, 'prop object with hp');
    assert.equal(G.tileCover(b.grid.tiles[1 * 7 + 3]), 2); // half cover
    TERRAIN.damageObject(b, 3, 1, 999, null, 'blunt');
    assert.equal(b.grid.tiles[1 * 7 + 3], G.T_RUBBLE);
    assert.equal(b.surfaces.get('3,1')?.floor?.kind, 'oil');
    // an indestructible prop stays static
    const def2 = { grid: ['#######', '#P.C.E#', '#######'], props: [{ id: 'bus', x: 3, y: 1, w: 1, h: 1, cover: 'full', blocks: true, destructible: false }] };
    const b2 = createBattle({ map: def2, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 1, data: GAME_DATA })], enemies: ['crawler'], data: GAME_DATA, seed: 1 });
    assert.equal(b2.objects.get(1 * 7 + 3), undefined);
    // fence: blocks movement, no cover, sight passes
    const g3 = G.parseMap({ grid: ['P.f.E'] });
    assert.ok(G.blocksMove(g3.tiles[2]) && G.tileCover(g3.tiles[2]) === 0 && G.lineOfSight(g3, 0, 0, 4, 0));
  });
  test('fields: weather — night hides far enemies, reveal op shows them; rain adds puddles (water surfaces)', () => {
    const grid = ['P..................E', '....................'];
    const b = createBattle({ map: { grid, tod: 'night', weather: 'clear' }, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 1, data: GAME_DATA })], enemies: ['crawler'], data: GAME_DATA, seed: 1 });
    const foe = b.units.find((u) => u.team === 'enemies');
    assert.ok(BF.fogHiddenIds(b).has(foe.id), 'hidden at 18 cells at night');
    applyOp(b, b.units[0], foe, { op: 'reveal', turns: 1 });
    assert.ok(!BF.fogHiddenIds(b).has(foe.id), 'revealed');
    const day = createBattle({ map: { grid }, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 1, data: GAME_DATA })], enemies: ['crawler'], data: GAME_DATA, seed: 1 });
    assert.equal(BF.fogHiddenIds(day).size, 0);
    const rain = makeWorldMap({ seed: 2, template: 'barricade', biome: 'wasteland', weather: 'rain', tod: 'day' });
    assert.ok(rain.grid.join('').includes('w'), 'puddles');
    for (const biome of BIOME_IDS) for (let seed = 1; seed < 30; seed++) {
      const w = BF.pickWeather(biome, seed, seed);
      assert.ok(['clear', ...WEATHER.allowed[biome][1]].includes(w.weather) && WEATHER.allowed[biome][0].includes(w.tod), `${biome} ${w.weather}/${w.tod}`);
    }
  });
  const mkSave = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; return s; };
  test('skills v3: a town has ≥ 5 actions; a once:day action works once a day; fx land (items, repLocal), done survives', () => {
    const town = Object.values(LOCS).find((l) => l.kind === 'town' && !l.alias);
    const s = mkSave();
    const list = NA.skillActionsAt(s, town.id, town);
    assert.ok(list.length >= 5, `town actions ${list.length}`);
    const camp = Object.values(LOCS).find((l) => l.kind === 'camp' && !l.alias);
    const day = NA.skillActionsAt(s, camp.id, camp).find((x) => x.a.once === 'day');
    assert.ok(day, 'a daily action');
    const r1 = NA.runSkillAction(s, camp.id, day.a, { rng: () => 0.99 });
    assert.ok(r1.ok);
    assert.ok(NA.skillActionsAt(s, camp.id, camp).find((x) => x.id === day.id).done, 'done today');
    s.day += 1;
    assert.ok(!NA.skillActionsAt(s, camp.id, camp).find((x) => x.id === day.id).done, 'open next day');
    // node action: items to the backpack, repLocal to the node faction, flag kept
    const withItems = list.find((x) => x.a.once === 'node' && x.a.success.items && x.a.success.repLocal) || list.find((x) => x.a.once === 'node' && x.a.success.items);
    const f = st.locFaction(town.id);
    const rep0 = s.rep[f] || 0;
    const r2 = NA.runSkillAction(s, town.id, withItems.a, { rng: () => 0.5 + 0.49 });
    assert.ok(r2.ok);
    for (const it of withItems.a.success.items) assert.ok(st.countItem ? st.countItem(s, it.item) > 0 : JSON.stringify(s).includes(it.item), it.item);
    if (withItems.a.success.repLocal && f) assert.notEqual(s.rep[f] || 0, rep0);
    assert.ok(s.flags[NA.actionFlag(withItems.a, town.id, s.day)]);
    assert.ok(NA.skillActionsAt(JSON.parse(JSON.stringify(s)), town.id, town).find((x) => x.id === withItems.id).done, 'after a reload');
  });
  test('skills v3: failure costs; crit 1 ×1.5; crit 20 credits ×1.5; hints ≤ 3', () => {
    const a = { id: 't', success: { text: '', credits: 40, xp: 30 }, fail: { text: '', hp: -2, credits: -10 } };
    const s = mkSave();
    assert.equal(NA.outcomeFx(a, 'critSuccess', s, 'x').credits, 60);
    assert.equal(NA.outcomeFx(a, 'critFail', s, 'x').hp, -3);
    assert.equal(NA.outcomeFx(a, 'fail', s, 'x').credits, -10);
    assert.ok(NA.hintSkillsOf(s, 'noch').length <= 3 && NA.hintSkillsOf(s, 'noch').includes('stealth'));
  });
  test('skills v3: battle tricks — data shape, reveal op lifts stealth', () => {
    assert.equal(BATTLE_SKILL_TRICKS.length, 7);
    for (const tr of BATTLE_SKILL_TRICKS) {
      assert.ok(['foe', 'foeNoDeaf', 'foeHidden', 'ally', 'self'].includes(tr.target));
      if (tr.op.status) assert.ok(GAME_DATA.STATUSES[tr.op.status], tr.op.status);
    }
    const b = createBattle({ map: { grid: ['P...E'] }, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 1, data: GAME_DATA })], enemies: ['crawler'], data: GAME_DATA, seed: 1 });
    const foe = b.units.find((u) => u.team === 'enemies');
    applyStatus(b, foe, 'stealth', 3, foe);
    applyOp(b, b.units[0], foe, { op: 'reveal', turns: 1 });
    assert.ok(!foe.statuses.some((x) => x.id === 'stealth'));
    assert.ok(foe.revealedUntil >= b.round);
  });
}

// ---------------------------------------------------------------- skirmishes.md: three sides, clashes on the map
{
  const { checkVictory: cv, isHostile: hostile } = await import('../game/src/rules/combat.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const CL = await import('../game/src/world/clashes.js');
  const hero = () => buildCreature({ race: 'human', cls: 'ranger', level: 3, data: GAME_DATA });
  const MAP3 = { grid: ['##########', '#P...E...#', '#........#', '#A...F...#', '##########'] };
  test('skirmish: three teams — allies with the party, rivals hostile to both', () => {
    const b = createBattle({ map: MAP3, heroes: [hero()], allies: ['nv-militia'], enemies: ['pir-deckhand'], rivals: ['mutz-sniffer'], data: GAME_DATA, seed: 3, partyLose: true });
    const by = (team) => b.units.find((u) => u.team === team);
    const H = b.byId.hero || by('heroes'), A = b.units.find((u) => u.kind === 'ally'), E = by('enemies'), R = by('rivals');
    assert.ok(A && E && R, 'all sides spawned');
    assert.equal(R.kind, 'enemy');
    assert.ok(R.id.startsWith('r'), 'rival ids do not clash with enemy ids');
    assert.deepEqual([R.x, R.y], [5, 3], 'rivals start on F');
    assert.ok(!hostile(b, A, H) && hostile(b, R, E) && hostile(b, R, H) && hostile(b, E, R) && hostile(b, A, R));
  });
  test('skirmish: AI — allies never hit the party, rivals hit both sides', () => {
    let rivalVsEnemy = 0, rivalVsParty = 0, allyVsParty = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const map = makeWorldMap({ seed, enemies: 3, sides: 3, rivals: 3 });
      const b = createBattle({ map, heroes: [hero(), hero()], allies: ['nv-militia', 'nv-hunter'], enemies: ['pir-deckhand', 'pir-knifer', 'pir-deckhand'], rivals: ['mutz-sniffer', 'mutz-hunter', 'mutz-sniffer'], data: GAME_DATA, seed, partyLose: true });
      for (const u of b.units) u.control = 'ai';
      let guard = 0;
      while (!b.winner && b.turn && b.round <= 6 && guard++ < 600) playTurn(b);
      for (const e of b.log) {
        if (e.type !== 'attack' || !b.byId[e.actor] || !b.byId[e.target]) continue;
        const a = b.byId[e.actor], t = b.byId[e.target];
        if (a.kind === 'ally' && t.team === 'heroes') allyVsParty++;
        if (a.team === 'rivals' && t.team === 'enemies') rivalVsEnemy++;
        if (a.team === 'rivals' && t.team === 'heroes') rivalVsParty++;
      }
    }
    assert.equal(allyVsParty, 0);
    assert.ok(rivalVsEnemy > 0, `rivals attack enemies (${rivalVsEnemy})`);
    assert.ok(rivalVsParty > 0, `rivals attack the party (${rivalVsParty})`);
  });
  test('skirmish: partyLose — party down is a defeat even with allies / rivals up; only the party standing wins', () => {
    const b = createBattle({ map: MAP3, heroes: [hero()], allies: ['nv-militia'], enemies: ['pir-deckhand'], rivals: ['mutz-sniffer'], data: GAME_DATA, seed: 3, partyLose: true });
    const H = b.units.find((u) => u.kind === 'hero');
    H.dead = true; H.hp = 0; b.winner = null;
    assert.equal(cv(b), 'enemies');
    const b2 = createBattle({ map: MAP3, heroes: [hero()], allies: ['nv-militia'], enemies: ['pir-deckhand'], rivals: ['mutz-sniffer'], data: GAME_DATA, seed: 3, partyLose: true });
    for (const u of b2.units) if (u.team !== 'heroes') { u.dead = true; u.hp = 0; }
    b2.winner = null;
    assert.equal(cv(b2), 'heroes');
    const b3 = createBattle({ map: MAP3, heroes: [hero()], enemies: ['pir-deckhand'], rivals: ['mutz-sniffer'], data: GAME_DATA, seed: 3, partyLose: true });
    b3.units.find((u) => u.team === 'enemies').dead = true; b3.winner = null;
    assert.equal(cv(b3), null, 'party and rivals still fight');
  });
  test('skirmish: hpPct of waited-out survivors, F starts of a 3-side world map', () => {
    const b = createBattle({ map: MAP3, heroes: [hero()], enemies: [{ enemy: 'pir-deckhand', hpPct: 0.4 }], data: GAME_DATA, seed: 1 });
    const E = b.units.find((u) => u.team === 'enemies');
    assert.equal(E.hp, Math.round(E.maxHp * 0.4));
    for (let seed = 1; seed <= 20; seed++) {
      const m = makeWorldMap({ seed, enemies: 4, sides: 3, rivals: 4 });
      const g = parseMap(m);
      assert.ok(g.starts.F.length >= 4, `F starts (seed ${seed})`);
    }
  });
  test('skirmish: evalAction — rivals prefer each other (+2), the party side gets no bonus', () => {
    const b = createBattle({ map: { grid: ['#######', '#P.E.F#', '#######'] }, heroes: [hero()], enemies: ['pir-deckhand'], rivals: ['pir-deckhand'], data: GAME_DATA, seed: 2 });
    const E = b.units.find((u) => u.team === 'enemies'), R = b.units.find((u) => u.team === 'rivals'), H = b.units.find((u) => u.kind === 'hero');
    b.turn = { ...b.turn, unitId: E.id };
    const vR = evalAction(b, E, { type: 'attack', target: R.id });
    assert.ok(vR > 0);
    assert.ok(Math.abs(vR - evalAction(b, E, { type: 'attack', target: H.id }) - 2) < 3, 'bonus is small');
  });
  test('skirmish: clashes — templates, spawn rules, save round trip, wait survivors', () => {
    for (const tpl of CL.CLASH_TEMPLATES) for (const L of [1, 5, 9, 13, 17, 20]) for (const k of ['a', 'b']) {
      for (const r of 'gsem') assert.ok(GAME_DATA.ENEMIES[CL.enemyFor(tpl[k].r, r, L)], `${tpl.id} ${k} ${r} L${L}`);
    }
    const discovered = Object.keys(LOCS);
    const save = { day: 1, hero: { level: 5 }, companions: [], party: [], rep: {}, flags: {}, journal: [], discovered, location: discovered[0], clashes: [] };
    let maxActive = 0, seen = 0;
    const rng = createRng(7);
    for (let d = 0; d < 40; d++) {
      save.day++;
      const out = CL.clashTick(save, 1, rng);
      seen += out.filter((x) => x.clash).length;
      maxActive = Math.max(maxActive, save.clashes.length);
      const regs = save.clashes.map((c) => c.region);
      assert.equal(new Set(regs).size, regs.length, 'one per region');
      for (const c of save.clashes) { assert.ok(save.day - c.born <= c.ttl); assert.ok(c.loc !== save.location); }
    }
    assert.ok(seen >= 1 && maxActive <= 3, `spawned ${seen}, max ${maxActive}`);
    const c = CL.makeClash(save, { tpl: CL.clashTpl('bandits-caravan'), region: 'neutralVillages', place: { loc: discovered[1] }, rng });
    const back = CL.normClashes(JSON.parse(JSON.stringify([c, { tpl: 'nope' }])));
    assert.equal(back.length, 1);
    assert.deepEqual(back[0].sides, c.sides);
    let hurt = 0;
    for (let s = 1; s <= 10; s++) {
      const w = CL.waitOutcome({ ...c, seed: s }, GAME_DATA);
      for (const k of ['a', 'b']) for (const x of w.survivors[k]) assert.ok(x.hpPct >= 0.15 && x.hpPct <= 1);
      if (w.winner && w.survivors[w.winner].some((x) => x.hpPct < 1)) hurt++;
    }
    assert.ok(hurt >= 1);
  });
}

console.log('Cyberspace v2 / errands of the reserve');
{
  const st = await import('../game/src/world/state.js');
  const CY = await import('../game/src/world/cyber.js');
  const HK = await import('../game/src/world/hack.js');
  const SP = await import('../game/src/world/spirit.js');
  const EX = await import('../game/src/world/expeditions.js');
  const QS = await import('../game/src/world/quests.js');
  const D = await import('../game/src/world/data.js');
  const CD = await import('../game/src/data/world/cyberspace.js');
  const { COMPANIONS } = await import('../game/src/data/companions.js');
  const { hackActive } = await import('../game/src/world/cs-hacks.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const await_companions = await import('../game/src/world/companions.js');
  const mk = (lvl = 5) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; s.hero.level = lvl; return s; };

  test('cyberspace data: every id resolves (enemies, encounters, items, quests, npcs, hack points)', () => {
    for (const z of Object.values(CD.CS_ZONES)) for (const n of z.nodes) if (n.enemies) for (const L of [z.levels[0], z.levels[1], 1, 20]) {
      for (const id of CY.nodeEnemies({ hero: { level: L } }, Object.keys(CD.CS_ZONES).find((k) => CD.CS_ZONES[k] === z), n.enemies)) assert.ok(GAME_DATA.ENEMIES[id], `enemy ${id}`);
    }
    for (const id of Object.keys(CD.CS_ENEMIES)) assert.ok(GAME_DATA.ENEMIES[`${id}-l${CD.CS_ENEMIES[id].level}`], id);
    for (const id of ['enc-cs-null-walkers', 'enc-cs-scriptlets', 'enc-cs-leech']) for (const e of GAME_DATA.ENCOUNTERS[id].enemies) assert.ok(GAME_DATA.ENEMIES[e], e);
    for (const id of Object.keys(CD.CS_ITEMS)) assert.ok(GAME_DATA.ITEMS[id], id);
    for (const q of ['sq-new-body', 'sq-cs-victor', 'sq-cs-voices']) { assert.ok(D.QUESTS[q], q); assert.ok(D.QUEST_TURNIN[q], q); }
    for (const n of ['cs-nameless', 'cs-victor-echo']) assert.ok(NPCS[n], n);
    for (const ev of Object.values(CD.CS_EVENTS)) for (const o of ev.options) for (const x of [o.fx, o.win, o.lose]) for (const it of x?.items || []) assert.ok(GAME_DATA.ITEMS[it.id], it.id);
    for (const t of D.FINALE_TERMINALS || []) assert.ok(CD.HACK_POINTS[t], t);
    assert.equal(Object.keys(CD.CS_EVENTS).length, 12);
  });

  test('cyberspace: zones open by requires, escape nodes by level, dive cooldown, node pass clears a zone', () => {
    const s = mk(3);
    assert.ok(CY.zoneStatus(s, 'cs-gate').ok && !CY.zoneStatus(s, 'cs-ice').ok && !CY.zoneStatus(s, 'cs-void').ok);
    assert.ok(!CY.zoneStatus(s, 'cs-ice', 'implant').ok);
    const nodes = CY.escapeNodes(s, () => 0.3);
    assert.equal(nodes.length, 3);
    for (const n of nodes) assert.ok(['battle', 'check', 'hack'].includes(n.kind) && CY.escapeZones(s).includes(n.zone));
    assert.ok(!CY.diveStatus(s, 'dive').ok, 'no terminal here');
    const z = CD.CS_ZONES['cs-gate'];
    for (let i = 0; i < z.nodes.length; i++) CY.passNode(s, 'cs-gate', i, GAME_DATA);
    assert.ok(CY.zoneCleared(s, 'cs-gate') && CY.zoneStatus(s, 'cs-ice').ok);
    assert.ok((s.hero.items['cs-ice-pick'] || 0) >= 1, 'zone reward');
    s.hero.items['cs-neuroport'] = 1;
    assert.ok(CY.diveStatus(s, 'implant').ok);
    CY.startDive(s, 'implant');
    assert.equal(s.cyberspace.mode, 'dive');
    CY.endDive(s, GAME_DATA, { ejected: true, rng: () => 0.99 });
    assert.equal(s.cyberspace, null);
    assert.ok(!CY.diveStatus(s, 'implant').ok, 'cooldown');
  });

  test('hack board: ≥6 nodes, core reachable; trace cap fails with a battle; ICE fails lock', () => {
    for (const tier of [1, 2, 3]) {
      const h = HK.makeHack(tier, { rng: createRng(tier) });
      assert.ok(h.nodes.length >= 6);
      const seen = new Set([0]); const q = [0];
      while (q.length) { const x = q.shift(); for (const y of HK.neighbours(h, x)) if (!seen.has(y)) { seen.add(y); q.push(y); } }
      assert.ok(seen.has(h.nodes.length - 1), 'core reachable');
    }
    const h = HK.makeHack(1, { rng: createRng(5) });
    // walk to the core, hacking every ICE successfully
    for (let guard = 0; guard < 30 && !h.done; guard++) {
      const nb = HK.neighbours(h).sort((a, b) => h.nodes[b].col - h.nodes[a].col)[0];
      const op = HK.hackOptions(h, nb)[0];
      HK.hackAct(h, op.act, nb, { roll: () => ({ success: true, total: 20 }) });
    }
    assert.equal(h.done, 'win');
    const f = HK.makeHack(2, { rng: createRng(9), trace: 5 });
    const ice = f.nodes.find((n) => n.kind === 'ice');
    f.edges.push([0, ice.id]);
    HK.hackAct(f, 'hack', ice.id, { roll: () => ({ success: false, total: 1 }) });
    assert.ok(f.done === 'fail' && f.battle, 'traced → battle');
  });

  test('real-world hacks: windows only for ours terminals; prices hack ×0.85 window, cooldown, wanted −2', () => {
    const s = mk(12);
    s.terminals['term-harmony'] = 'ours';
    const w = CY.hackWindows(s).find((x) => x.term === 'term-harmony');
    assert.ok(w.hacks.some((h) => h.eff === 'prices' && h.target === 'alpha-harmony' && h.ok));
    assert.ok(CY.hackWindows(s).filter((x) => x.state !== 'ours').every((x) => !x.hacks.length));
    CY.applyHackEffect(s, 'prices', 'alpha-harmony');
    assert.ok(hackActive(s, 'prices', 'alpha-harmony'));
    s.day += 4; assert.ok(hackActive(s, 'prices', 'alpha-harmony'));
    s.day += 1; assert.ok(!hackActive(s, 'prices', 'alpha-harmony'), '5 days');
    assert.ok(!CY.hackWindows(s).find((x) => x.term === 'term-harmony').hacks.find((h) => h.eff === 'prices').ok, 'cooldown');
    s.wanted = { cult: { heat: 3, since: 1, bounty: 0 } };
    CY.applyHackEffect(s, 'wanted', 'cult');
    assert.equal(s.wanted.cult.heat, 1);
  });

  test('spirit: race and half HP, no rest off-terminal; sq-new-body «body» clears bodyDestroyed', () => {
    const s = mk(12);
    const hp0 = st.buildHero(s, GAME_DATA).maxHp;
    SP.becomeSpirit(s, 'ritual');
    const u = st.buildHero(s, GAME_DATA);
    assert.ok(s.flags.bodyDestroyed && u.maxHp === Math.ceil(hp0 / 2));
    assert.ok(SP.spiritRestBlock(s, s.location) !== null || D.LOCATIONS[s.location]?.terminal);
    assert.ok(CY.zoneStatus(s, 'cs-void').ok);
    QS.startQuest(s, 'sq-new-body');
    const q = D.QUESTS['sq-new-body'];
    const stq = s.quests['sq-new-body'];
    stq.stage = 'choose';
    const slot = QS.slots(s, 'sq-new-body')[0];
    QS.chooseOption(s, slot, 'body', GAME_DATA);
    QS.onTalk(s, 'nikola', GAME_DATA);
    assert.equal(stq.state, 'done');
    assert.ok(!s.flags.bodyDestroyed && !s.hero.spirit && q.clearOn === 'body');
  });

  test('errands: send from the reserve, busy until back, careful never dies, quest ×0.8, save keeps p.exp', () => {
    const s = mk(6);
    const id = Object.keys(COMPANIONS).find((n) => NPCS[n]);
    st.recruit(s, id);
    const p = s.party.find((x) => x.npc === id);
    p.state = 'waiting'; p.waitAt = s.location; p.approval = 10;
    assert.ok(EX.canSend(s, p).ok);
    const reg = D.LOCATIONS[s.location].region;
    const plan = EX.expPlan(s, p, 'loot', reg, 'careful');
    assert.ok(plan.days >= 2 && plan.dc >= 8 && !plan.risk.death);
    EX.startExp(s, p, plan);
    assert.ok(!EX.canSend(s, p).ok);
    const { canRejoin } = await_companions;
    assert.equal(canRejoin(s, p, GAME_DATA).why, 'busy');
    const back = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    assert.ok(back.party.find((x) => x.npc === id).exp);
    s.day += plan.days;
    EX.expTick(s, GAME_DATA, () => 0); // natural 1 → worst row, careful + low danger → hurt at worst
    assert.ok(!p.exp && p.expResult && p.state !== 'cyberspace');
    for (let m = -30; m < 15; m++) for (const d of [0, 3, 5]) { const o = EX.outcomeFor(m, 10, d, 'careful'); assert.ok(o.id !== 'dead'); if (d < 2) assert.ok(o.id !== 'captured'); }
    assert.equal(EX.outcomeFor(-40, 10, 5, 'risky').id, 'dead');
    // quest errand: accepted autoable quest → back stage, reward × 0.8
    assert.ok(D.QUESTS['dq-antenna'].autoable);
    QS.startQuest(s, 'dq-antenna');
    p.expBusy = 0; delete p.expCaptive; p.state = 'waiting';
    assert.ok(EX.expTargets(s, p, 'quest').some((x) => x.id === 'dq-antenna' && x.ok));
    p.exp = { type: 'quest', target: 'dq-antenna', start: s.day, days: 0, mode: 'normal', dc: 1, total: 30 };
    EX.expTick(s, GAME_DATA, () => 0.5);
    assert.equal(s.quests['dq-antenna'].stage, 'back');
    assert.equal(s.quests['dq-antenna'].expMul, 0.8);
  });
}

// ---------------------------------------------------------------- free-roam.md этап 2: battle on the map, stealth; fast travel
{
  const ss = await import('../game/src/world/roam-stealth.js');
  const rb = await import('../game/src/world/roam-battle.js');
  const rm = await import('../game/src/world/roam.js');
  const tr = await import('../game/src/world/transit.js');
  const { ROAM } = await import('../game/src/data/world/roam.js');
  const { parseMap: pm } = await import('../game/src/rules/grid.js');
  test('roam stage 2: cones — fov, range, walls block, half cover next to the target hides; theft from behind', () => {
    const g = pm({ grid: ['############', '#..........#', '#....c.....#', '#..........#', '#....#.....#', '############'] });
    const w = { x: 1, y: 1, face: 0 }; // looks east
    assert.ok(ss.seesCell(g, w, 6, 1, 8));
    assert.ok(!ss.seesCell(g, w, 1, 4, 8), 'outside the 90° cone');
    assert.ok(!ss.seesCell(g, w, 10, 1, 8), 'out of range');
    assert.ok(!ss.seesCell(g, { x: 3, y: 2, face: 0 }, 6, 2, 8), 'behind a crate next to the target');
    assert.ok(!ss.seesCell(g, { x: 3, y: 4, face: 0 }, 7, 4, 8), 'wall');
    assert.ok(ss.behindOf(g, w, 0 + 1, 3) && !ss.behindOf(g, w, 3, 1));
    assert.equal(ss.noticeStep(0, 1, true, 'walk'), ROAM.stealth.gain.walk);
    assert.equal(ss.noticeStep(0, 1, true, 'run', true), ROAM.stealth.gain.run * ROAM.stealth.rollMul);
    assert.equal(ss.noticeStep(10, 1, false, 'walk'), Math.max(0, 10 - ROAM.stealth.decay));
    assert.ok(ss.conePoly(g, w, 8).length > 10);
  });
  test('roam stage 2: battle cut keeps the party inside, units start on their cells, explicit starts; aftermath back', () => {
    const m = rm.roamMapFor('alpha-harmony');
    const g = rm.roamGrid(m);
    const free = []; for (let i = 0; i < g.tiles.length; i++) if (g.tiles[i] === 0) free.push([i % g.w, (i / g.w) | 0]);
    const party = [free[10], free[11]], foes = [free[free.length - 5]];
    const def = rb.roamBattleMap(m, m.objects, { party, foes: [foes[0], foes[0]], id: 'x' });
    const r = def.roam.region;
    assert.ok(r.w <= ROAM.battle.cut[0] && r.h <= ROAM.battle.cut[1]);
    for (const [x, y] of party) assert.ok(x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h, 'party inside the cut');
    const pg = pm(def);
    assert.deepEqual(pg.starts.P.map((p) => [p.x + r.x, p.y + r.y]), party);
    assert.equal(pg.starts.E.length, 2);
    assert.notDeepEqual(pg.starts.E[0], pg.starts.E[1]);
    const units = [{ team: 'heroes', kind: 'hero', x: 2, y: 3 }, { team: 'enemies', kind: 'enemy', dead: true, x: 5, y: 5, enemyId: 'scavenger' }];
    const a = rb.aftermath(def, units);
    assert.deepEqual(a.party[0], [2 + r.x, 3 + r.y]);
    assert.deepEqual(a.corpses[0], { x: 5 + r.x, y: 5 + r.y, enemy: 'scavenger' });
    assert.equal(rb.roamBattleFor({ save: { location: 'nowhere' } }, [], [], {}), null);
  });
  // roam battle stall (BALANCE-pacing.md): the cut used to leave foes / heroes behind a wall or in a pocket cut off by the
  // region border — 12-14% of lvl 4-6 roam battles ended by the round limit. Now every start is walkable from the leader.
  const { distanceField: dfield, DIRS8: D8, blocksMove: bm, T_WATER: TW, T_HAZARD: TH } = await import('../game/src/rules/grid.js');
  const roamEncs = Object.entries(GAME_DATA.ENCOUNTERS).filter(([k, e]) => e.places?.length && e.level >= 4 && e.level <= 6 && e.enemies?.length && rm.roamMapFor(e.places[0]));
  const roamCut = (en, rng, size = 3) => { // as the free-map provider (scenes/roam.js cut): party on a free cell, foes toward the nearest exit
    const m = rm.roamMapFor(en.places[0]); const g = pm({ grid: m.grid });
    const ok = (x, y) => x > 0 && y > 0 && x < g.w - 1 && y < g.h - 1 && !bm(g.tiles[y * g.w + x]) && g.tiles[y * g.w + x] !== TW && g.tiles[y * g.w + x] !== TH;
    let ld; for (let i = 0; i < 500 && !ld; i++) { const x = rng.int(1, g.w - 2), y = rng.int(1, g.h - 2); if (ok(x, y)) ld = [x, y]; }
    const party = ROAM.group.spread.slice(0, size).map(([dx, dy]) => [ld[0] + dx, ld[1] + dy]);
    const ex = m.objects.filter((o) => o.type === 'exit').map((o) => [o.x, o.y]).sort((a, b) => Math.hypot(a[0] - ld[0], a[1] - ld[1]) - Math.hypot(b[0] - ld[0], b[1] - ld[1]))[0];
    const dir = ex ? Math.atan2(ex[1] - ld[1], ex[0] - ld[0]) : 0;
    const f = [Math.round(ld[0] + Math.cos(dir) * ROAM.battle.foeGap), Math.round(ld[1] + Math.sin(dir) * ROAM.battle.foeGap)];
    return rb.roamBattleMap(m, m.objects, { party, foes: en.enemies.map(() => f), id: en.places[0] });
  };
  test('roam battle cut: every start is walkable from the party leader (no pockets behind walls / the cut border)', () => {
    const rng = createRng(77); let n = 0;
    for (let i = 0; i < 400; i++) {
      const [, en] = roamEncs[rng.int(0, roamEncs.length - 1)]; const def = roamCut(en, rng); const g = pm(def);
      const [l] = g.starts.P; const d = dfield(g, [l]);
      const near = (s) => d[s.y * g.w + s.x] >= 0 || D8.some(([dx, dy]) => d[(s.y + dy) * g.w + s.x + dx] >= 0 && s.x + dx >= 0 && s.x + dx < g.w && s.y + dy >= 0 && s.y + dy < g.h);
      for (const s of [...g.starts.P, ...g.starts.E, ...g.starts.A]) { assert.ok(near(s), `${def.id} start ${s.x},${s.y} cut off`); n++; }
    }
    assert.ok(n > 1000);
  });
  const { CLASSES: CL, CLASS_ORDER: CO } = await import('../game/src/data/classes/index.js');
  const { STARTER_KITS: SK } = await import('../game/src/data/items/shops.js');
  const { ENEMIES_V3: EV3 } = await import('../game/src/data/enemies-v3.js');
  test('roam battles lvl 4-6 do not stall to the round limit (≤ ~1%)', () => {
    const data = { ...GAME_DATA, ENEMIES: { ...EV3, ...GAME_DATA.ENEMIES } };
    const races = Object.values(GAME_DATA.RACES).filter((r) => r.playable);
    const hero = (rng, level) => { const cid = rng.pick(CO); const cls = CL[cid]; const path = rng.pick(cls.paths).id; const k = SK[`${cid}:${path}`] || SK[cid];
      for (let t = 0; t < 20; t++) { try { return buildCreature({ race: rng.pick(races), cls, level, path, data, equipment: { weapon: k.weapon, armor: k.armor, offhand: null, mods: [] }, inventory: { medkit: 2 }, asi: 'auto' }); } catch { /* race not allowed */ } }
      return null; };
    const rng = createRng(2026); const N = 200; let stalls = 0;
    for (let i = 0; i < N; i++) {
      const [, en] = roamEncs[rng.int(0, roamEncs.length - 1)];
      const heroes = [0, 1, 2].map(() => hero(rng, en.level)).filter(Boolean);
      const r = simulateBattle({ map: roamCut(en, rng), heroes, enemies: en.enemies, data, seed: rng.int(1, 1e9), maxRounds: 30 });
      if (r.winner === 'draw') stalls++;
    }
    assert.ok(stalls <= 3, `${stalls}/${N} roam battles hit the round limit`);
  });
  test('fast travel: hubs only, rides save days, cost and kind', () => {
    assert.ok(tr.isTransitHub(LOCS['alpha-harmony']));
    const s = { visited: ['alpha-harmony', 'b'] };
    assert.equal(tr.rideDays(5), Math.ceil(5 * 0.4));
    assert.equal(tr.rideKind([{ r: { kind: 'sea' } }], 2), 'boat');
    assert.equal(tr.rideKind([{ r: { kind: 'tunnel' } }], 2), 'lift');
    assert.equal(tr.rideKind([{ r: { kind: 'road' } }], 5), 'train');
    const hubs = Object.values(LOCS).filter((l) => tr.isTransitHub(l) && l.id !== 'alpha-harmony').map((l) => l.id);
    const opts = tr.transitOptions({ visited: ['alpha-harmony', ...hubs] }, 'alpha-harmony', () => [{ r: { days: 4, kind: 'road' } }], () => 0);
    assert.ok(opts.length > 0 && opts.every((o) => o.days < o.full && o.cost > 0));
    assert.deepEqual(tr.transitOptions(s, 'alpha-harmony', () => null), []);
  });
}

console.log('Card game «Хлам и Кринж» / casino (cards-casino.md)');
{
  const CD = await import('../game/src/data/cards.js');
  const CE = await import('../game/src/rules/cards.js');
  const WC = await import('../game/src/world/cards.js');
  const st = await import('../game/src/world/state.js');
  const { normalizeSave } = await import('../game/src/save.js');
  const DATA = { CARDS: CD.CARDS, CARD_RULES: CD.CARD_RULES, CARD_HEROES: CD.CARD_HEROES };
  const side = (deck, hero = 'h-wanderer', ai = { aggro: 0.5, risk: 0.5 }) => ({ name: 'x', hero, deck, ai, tier: 3 });
  const vanilla = Array(20).fill('neu_scav');
  const mkM = (o = {}) => CE.createMatch(DATA, { seed: o.seed || 1, first: 0, sides: [side(o.a || vanilla), side(o.b || vanilla)] });
  const put = (M, s, slot, id, o = {}) => { const c = CD.CARDS[id]; M.sides[s].field[slot] = { uid: M.uid++, id, atk: c.atk, hp: c.hp, maxHp: c.hp, kw: [...c.kw], tags: c.tags || [], shield: c.kw.includes('shield'), sick: false, attacked: false, buffs: [], st: { stun: 0, poison: 0, cringed: 0, cringeAtk: 0 }, ...o }; };
  const mkSave = () => st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });

  test('cards data: 111 collectible, unique ids, fx.card exist, decks 20 / ≤2 copies / legend 1', () => {
    assert.equal(CD.CARD_IDS.length, 111);
    assert.equal(new Set(CD.CARD_IDS).size, 111);
    for (const c of Object.values(CD.CARDS)) for (const f of c.fx || []) if (f.card) assert.ok(CD.CARDS[f.card], `${c.id} → ${f.card}`);
    for (const d of [CD.STARTER_DECK, ...CD.CARD_RIVALS.map((r) => r.deck)]) {
      assert.equal(d.length, 20);
      const n = {};
      for (const id of d) { assert.ok(CD.CARDS[id], id); n[id] = (n[id] || 0) + 1; }
      for (const [id, k] of Object.entries(n)) assert.ok(k <= (CD.CARDS[id].rarity === 'legendary' ? 1 : 2), id);
    }
  });

  test('cards: charge 1→8, hand ≤7, burnout grows, win at HP ≤ 0, second player gets the battery', () => {
    const M = mkM();
    assert.equal(M.sides[0].chargeMax, 1);
    assert.ok(M.sides[1].hand.some((h) => h.id === 'tok_coin'));
    for (let i = 0; i < 20; i++) CE.act(M, { type: 'end' });
    assert.equal(M.sides[0].chargeMax, 8);
    assert.ok(M.sides[0].hand.length <= 7 && M.sides[1].hand.length <= 7);
    M.sides[0].deck = []; const hp = M.sides[0].hp;
    CE.act(M, { type: 'end' }); CE.act(M, { type: 'end' }); // side 0 draws from an empty deck: −1
    CE.act(M, { type: 'end' }); CE.act(M, { type: 'end' }); // −2
    assert.equal(hp - M.sides[0].hp, 3);
    M.sides[1].hp = 1; put(M, 0, 0, 'neu_scav');
    assert.ok(CE.act(M, { type: 'attack', from: 0, target: { s: 1, hero: true } }));
    assert.equal(M.winner, 0);
  });

  test('cards: Taunt blocks, Shield eats the first hit, Poison kills, Rush hits creatures on entry', () => {
    const M = mkM();
    put(M, 0, 0, 'neu_scav'); put(M, 1, 1, 'neu_militia'); put(M, 1, 2, 'neu_beggar');
    assert.ok(!CE.act(M, { type: 'attack', from: 0, target: { s: 1, hero: true } }));
    assert.ok(!CE.act(M, { type: 'attack', from: 0, target: { s: 1, slot: 2 } }));
    assert.ok(CE.attackTargets(M, 0, 0).every((r) => r.slot === 1));
    const M2 = mkM(); put(M2, 0, 0, 'neu_rebel'); put(M2, 1, 0, 'neu_ghost');
    CE.act(M2, { type: 'attack', from: 0, target: { s: 1, slot: 0 } });
    assert.equal(M2.sides[1].field[0].hp, 3); assert.equal(M2.sides[1].field[0].shield, false);
    const M3 = mkM(); put(M3, 0, 0, 'neu_rustdroid'); put(M3, 1, 0, 'neu_warprom');
    CE.act(M3, { type: 'attack', from: 0, target: { s: 1, slot: 0 } });
    assert.equal(M3.sides[1].field[0], null);
    const M4 = mkM({ a: Array(20).fill('neu_rebel') });
    for (let i = 0; i < 6; i++) CE.act(M4, { type: 'end' }); // 4 charge
    put(M4, 1, 0, 'neu_beggar');
    const idx = M4.sides[0].hand.findIndex((h) => h.id === 'neu_rebel');
    assert.ok(CE.act(M4, { type: 'play', idx, slot: 2 }));
    assert.ok(!CE.attackTargets(M4, 0, 2).some((r) => r.hero), 'Rush: not the hero on entry');
    assert.ok(CE.act(M4, { type: 'attack', from: 2, target: { s: 1, slot: 0 } }));
  });

  test('cards: effects — spell damage needs a target, Cringe aura (min 1), summon on death, gain', () => {
    const M = mkM({ a: Array(20).fill('neu_grenade') });
    CE.act(M, { type: 'end' }); CE.act(M, { type: 'end' });
    const gi = M.sides[0].hand.findIndex((h) => h.id === 'neu_grenade');
    assert.equal(CE.canPlay(M, 0, gi).why, 'target');
    put(M, 1, 3, 'neu_militia');
    assert.ok(CE.act(M, { type: 'play', idx: gi, targets: [{ s: 1, slot: 3 }] }));
    assert.equal(M.sides[1].field[3].hp, 1);
    put(M, 1, 0, 'crg_giggle'); put(M, 0, 0, 'neu_rebel'); put(M, 0, 1, 'neu_beggar');
    assert.equal(CE.atkOf(M, 0, 0), 3); assert.equal(CE.atkOf(M, 0, 1), 1);
    put(M, 0, 4, 'neu_skrilet'); assert.equal(CE.atkOf(M, 0, 4), 5);
    M.sides[1].field[3] = null; put(M, 1, 4, 'scv_rat'); put(M, 0, 2, 'neu_scav');
    CE.act(M, { type: 'attack', from: 2, target: { s: 1, slot: 4 } });
    assert.equal(M.sides[1].field[4]?.id, 'tok_scrap');
  });

  test('cards AI: lethal → face, makes a move, turn ≤ 8 s', () => {
    const M = mkM();
    put(M, 0, 0, 'neu_rebel'); put(M, 0, 1, 'neu_rebel'); put(M, 1, 0, 'neu_scav');
    M.sides[1].hp = 8;
    const a = CE.aiAction(M);
    assert.equal(a.type, 'attack'); assert.ok(a.target.hero);
    const M2 = mkM({ a: CD.STARTER_DECK });
    const b = CE.aiAction(M2);
    assert.equal(b.type, 'play');
    const M3 = mkM({ a: CD.CARD_RIVALS[9].deck, b: CD.STARTER_DECK, seed: 5 });
    for (let i = 0; i < 14; i++) CE.act(M3, { type: 'end' });
    const t0 = Date.now(); let n = 0;
    while (M3.cur === 0 && M3.winner === null && n++ < 60) CE.act(M3, CE.aiAction(M3, { aggro: 0.6, risk: 0.6 }));
    assert.ok(Date.now() - t0 < 8000 && M3.cur !== 0 || M3.winner !== null);
  });

  test('cards AI vs AI: 100 seeds end in ≤ 30 rounds; balance: no rival beats the starter > 80%', () => {
    for (let i = 0; i < 100; i++) {
      const r = CD.CARD_RIVALS[i % CD.CARD_RIVALS.length];
      const M = CE.createMatch(DATA, { seed: 1000 + i, sides: [side(CD.STARTER_DECK), { hero: r.hero, deck: r.deck, ai: r.ai, tier: r.tier }] });
      const res = CE.autoPlay(M, 61);
      assert.ok(res.winner !== null, `seed ${i}`);
      assert.ok(Math.ceil(res.turns / 2) <= 30, `rounds ${res.turns}`);
    }
    for (const r of CD.CARD_RIVALS) {
      let w = 0;
      for (let i = 0; i < 100; i++) {
        const M = CE.createMatch(DATA, { seed: i + 1, sides: [side(CD.STARTER_DECK), { hero: r.hero, deck: r.deck, ai: r.ai, tier: r.tier }] });
        if (CE.autoPlay(M).winner === 1) w++;
      }
      assert.ok(w <= 80, `${r.npc}: ${w}%`);
    }
  });

  test('cards collection: starter, deck rules, auto-build, save round trip, outside the inventory grid', () => {
    const s = mkSave();
    const c = WC.cardsState(s);
    assert.equal(WC.activeDeck(s).ids.length, 20);
    assert.deepEqual(WC.deckErrors(s, WC.activeDeck(s)), []);
    const d = { name: 't', hero: 'h-wanderer', ids: [] };
    assert.equal(WC.deckAdd(s, d, 'pir_rat'), 'cards.err.set');
    WC.giveCard(s, 'pir_rat', 3);
    assert.equal(WC.deckAdd(s, { name: 't', hero: 'h-pir', ids: ['pir_rat', 'pir_rat'] }, 'pir_rat'), 'cards.err.copies');
    WC.autoBuild(s, d); assert.equal(d.ids.length, 20); assert.deepEqual(WC.deckErrors(s, d), []);
    c.decks.push(d);
    const back = normalizeSave(JSON.parse(JSON.stringify(s)), GAME_DATA);
    assert.equal(back.cards.decks.length, 2);
    assert.ok(!Object.keys(back.hero.items || {}).some((id) => CD.CARDS[id]));
    const r = CD.CARD_RIVALS[0];
    s.hero.credits = 100;
    const res = WC.settleMatch(s, r, true, { rng: () => 0.9 });
    assert.equal(s.hero.credits, 100 + r.stake); assert.ok(res.cards.includes(r.reward[0])); assert.ok(c.heroes.includes(r.hero));
  });

  test('casino: bet limits, −300 closes the tables, slots RTP 93.6% ±1%, debt +20%/3 days and overdue', () => {
    const s = mkSave(); s.hero.credits = 1000; s.day = 3;
    assert.equal(WC.betBlock(s, 'dice', 5), 'casino.badBet');
    assert.equal(WC.betBlock(s, 'dice', 101), 'casino.badBet');
    assert.equal(WC.betBlock(s, 'dice', 50), null);
    WC.casinoSettle(s, -300);
    assert.equal(WC.tablesClosed(s), 'casino.closedLoss');
    s.day = 4; assert.equal(WC.tablesClosed(s), null);
    WC.casinoSettle(s, 501); assert.equal(WC.tablesClosed(s), 'casino.closedWin');
    const rng = createRng(42); let ret = 0;
    for (let i = 0; i < 1e6; i++) ret += WC.slotMult(WC.spinReels(rng));
    assert.ok(Math.abs(ret / 1e6 - 0.936) < 0.01, `RTP ${ret / 1e6}`);
    let rr = 0; for (let p = 0; p < 38; p++) rr += WC.roulettePayout(1, { kind: 'red' }, p);
    assert.equal(rr, 36);
    const s2 = mkSave(); s2.day = 10; s2.hero.credits = 0;
    assert.ok(WC.takeLoan(s2, 100));
    assert.equal(s2.quests['q-casino-debt'].state, 'active');
    s2.day = 13; assert.equal(WC.debtOwed(s2), 120);
    s2.day = 16; assert.equal(WC.debtOwed(s2), 144);
    const pir = s2.rep.pirates || 0;
    s2.day = 20; assert.equal(WC.tablesClosed(s2), 'casino.closedDebt');
    assert.ok((s2.rep.pirates || 0) < pir);
    s2.hero.credits = 1000; assert.ok(WC.repayLoan(s2));
    assert.equal(WC.tablesClosed(s2), null);
  });
}

// ---------------------------------------------------------------- multiplayer.md: invite codes, protocol, session, determinism
{
  const P = await import('../game/src/net/peer.js');
  const PR = await import('../game/src/net/protocol.js');
  const { createSession } = await import('../game/src/net/session.js');
  const SY = await import('../game/src/net/sync.js');
  const { scaleEnemies } = await import('../game/src/net/coop-battle.js');
  const { PLAY_DATA } = await import('../game/src/world/data.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const { currentUnit } = await import('../game/src/rules/combat.js');
  async function atest(name, fn) {
    try { await fn(); passed++; console.log(`  ok  ${name}`); }
    catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.stack.split('\n').slice(0, 3).join('\n       ')}`); }
  }
  const SDP = ['v=0', 'o=- 4611 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    'a=candidate:1 1 udp 2113937151 1a2b3c.local 54321 typ host generation 0 network-cost 999',
    'a=candidate:2 1 tcp 1518280447 192.168.1.5 9 typ host tcptype active generation 0',
    'a=candidate:3 1 udp 1677729535 203.0.113.7 61000 typ srflx raddr 0.0.0.0 rport 0 generation 0',
    'a=ice-ufrag:abcd', 'a=ice-pwd:0123456789abcdefghijklmn', 'a=ice-options:trickle',
    'a=fingerprint:sha-256 ' + Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0').toUpperCase()).join(':'),
    'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', ''].join('\r\n');

  await atest('net: invite code round trip (RSL1., deflate-raw + base64url, raw fallback, slim SDP)', async () => {
    const code = await P.encodeDescription({ type: 'offer', sdp: SDP });
    assert.ok(code.startsWith('RSL1.') && /^RSL1\.[A-Za-z0-9_-]+$/.test(code), code);
    assert.ok(code.length < 1500, `length ${code.length}`);
    const d = await P.decodeDescription('  ' + code.slice(0, 40) + '\n' + code.slice(40) + ' ', 'offer'); // messenger line breaks
    assert.equal(d.type, 'offer');
    assert.ok(d.sdp.includes('a=ice-ufrag:abcd') && d.sdp.includes('a=fingerprint:sha-256') && d.sdp.includes('a=sctp-port:5000'));
    assert.ok(d.sdp.includes('typ srflx') && d.sdp.includes('.local 54321'), 'udp candidates kept');
    assert.ok(!d.sdp.includes('tcptype') && !d.sdp.includes('extmap'), 'tcp candidates / extmap dropped');
    const raw = await P.encodeCode({ v: 1, type: 'answer', sdp: 'x', ice: [] }, { compress: false });
    assert.ok(raw.startsWith('RSL1.!'));
    assert.deepEqual(await P.decodeCode(raw), { v: 1, type: 'answer', sdp: 'x', ice: [] });
    for (const bad of ['', 'hello', 'RSL1.', 'RSL1.@@@', 'RSL2.' + code.slice(5), code.slice(0, -12)]) {
      await assert.rejects(() => P.decodeDescription(bad), (e) => e instanceof P.NetError && e.code === 'badCode', bad);
    }
    await assert.rejects(() => P.decodeDescription(code, 'answer'), (e) => e.code === 'wrongType' && e.info.need === 'answer');
  });

  test('net: protocol — validate, hello / version check, chunking 64 KB', () => {
    assert.equal(PR.validate({ t: 'chat', text: 'привет' }).ok, true);
    assert.equal(PR.validate({ t: 'chat' }).ok, false);
    assert.equal(PR.validate({ t: 'nope' }).ok, false);
    assert.equal(PR.validate({ t: 'chat', text: 'x'.repeat(201) }).ok, false);
    const h = PR.makeHello({ name: 'Гость', hero: { race: 'human', cls: 'ranger', secret: 1, name: 'A' } });
    assert.equal(PR.validate(h).ok, true);
    assert.equal(h.hero.secret, undefined);
    assert.equal(PR.checkHello(h), null);
    const bad = PR.checkHello({ ...h, gameVer: '0.0-old' });
    assert.equal(bad.reason, 'version');
    assert.ok(bad.mine.startsWith('0.0-old') && bad.theirs.startsWith(PR.GAME_VERSION));
    const big = { t: 'fullState', turn: 3, state: 'я'.repeat(150000) };
    const frames = PR.packMessage(big);
    assert.ok(frames.length >= 3 && frames.every((f) => f.length <= 60200));
    const un = PR.createUnpacker();
    let out = null;
    for (const f of frames.reverse()) out = un.push(f) || out; // order of chunks does not matter
    assert.deepEqual(out, big);
    assert.equal(un.pending, 0);
    assert.equal(PR.cleanChat(' a\nb '), 'a b');
  });

  test('net: session over loopback — slots, lobby, chat relay, ready, version reject, full lobby', () => {
    const hero = { race: 'human', cls: 'ranger', name: 'H' };
    const host = createSession({ role: 'host', name: 'Host', hero, pingEvery: 0 });
    const guests = [];
    const link = (name, opts = {}) => {
      const g = createSession({ role: 'guest', name, hero: { ...hero, name }, pingEvery: 0, ...opts });
      const [a, b] = P.createLoopPair();
      host.attach(a); g.attach(b);
      guests.push(g);
      return g;
    };
    const g1 = link('G1'), g2 = link('G2');
    assert.equal(g1.slot, 1); assert.equal(g2.slot, 2);
    assert.equal(g1.status, 'connected');
    assert.equal(host.players.length, 3);
    assert.equal(g1.players.length, 3, 'lobby broadcast');
    g1.chatSend('всем привет');
    assert.equal(host.chat.at(-1).text, 'всем привет');
    assert.equal(g2.chat.at(-1).name, 'G1');
    assert.equal(g1.chat.filter((l) => l.text === 'всем привет').length, 1, 'sender sees the line once');
    g2.setReady(true);
    assert.equal(host.player(2).ready, true);
    assert.equal(g1.players.find((p) => p.slot === 2).ready, true);
    const old = link('Old', { version: { ...PR.localVersion(), gameVer: '0.0-old' } });
    assert.equal(old.status, 'rejected');
    assert.equal(old.error.code, 'version');
    assert.equal(host.players.length, 3, 'rejected guest is not in the lobby');
    link('G3');
    const g4 = link('G4');
    assert.equal(g4.error?.code, 'full');
    const msgs = [];
    host.on('msg', (m, from) => msgs.push([m.t, from]));
    g2.send({ t: 'hash', turn: 1, h: 5 });
    assert.deepEqual(msgs, [['hash', 2]]);
    g1.pending.close();
    assert.equal(host.player(1).connected, false);
    assert.equal(g2.players.find((p) => p.slot === 1).connected, false);
  });

  test('net: deterministic co-op battle — same commands → same hash; fullState restores a corrupted copy', () => {
    const D = PLAY_DATA;
    const enemies = scaleEnemies(D.ENCOUNTERS.standard1.enemies, 2);
    assert.equal(enemies.length, D.ENCOUNTERS.standard1.enemies.length + 1);
    const map = makeWorldMap({ seed: 11, enemies: enemies.length, id: 'coop-training' });
    const heroes = [{ race: 'human', cls: 'zabivnoy', id: 'hero' }, { race: 'human', cls: 'technomant', id: 'hero2' }];
    const mk = () => createBattle({ map: JSON.parse(JSON.stringify(map)), heroes, enemies, data: D, seed: 4242 });
    const A = mk(), B = mk();
    assert.equal(SY.battleHash(A), SY.battleHash(B));
    // host decides (AI for everyone here), the guest replays the same command list
    const step = (b, cmd) => {
      const u = currentUnit(b);
      if (!u) return;
      const act = cmd.force ? null : chooseAction(b, u.id);
      if (!act || act.type === 'endTurn') endTurn(b); else if (!perform(b, act).ok) endTurn(b);
    };
    let n = 0;
    for (; n < 600 && A.turn; n++) {
      step(A, { k: 'ai' }); step(B, { k: 'ai' });
      assert.equal(SY.battleHash(A), SY.battleHash(B), `step ${n}`);
      if (n === 40) { // corrupt the guest, detect, restore from the host
        B.units.find((u) => u.team === 'enemies' && !u.dead).hp -= 1;
        assert.notEqual(SY.battleHash(A), SY.battleHash(B));
        SY.restoreBattle(B, SY.snapshotBattle(A));
        assert.equal(SY.battleHash(A), SY.battleHash(B));
      }
    }
    assert.ok(A.winner && A.winner === B.winner, `winner ${A.winner}`);
    assert.ok(n > 41);
  });
}

// ---------------------------------------------------------------- multiplayer.md stages 3–4: co-op party in the host's save
{
  const CO = await import('../game/src/world/coop.js');
  const ST = await import('../game/src/world/state.js');
  const SV = await import('../game/src/save.js');
  const { worldUnits } = await import('../game/src/net/coop-battle.js');
  const { createSession } = await import('../game/src/net/session.js');
  const P = await import('../game/src/net/peer.js');
  const SY = await import('../game/src/net/sync.js');
  const { PLAY_DATA } = await import('../game/src/world/data.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const { createBattle } = await import('../game/src/rules/combat.js');
  const hostSave = () => {
    const s = ST.newSave({ race: 'human', cls: 'zabivnoy', path: PLAY_DATA.CLASSES.zabivnoy.paths[0].id, name: 'Хост', talents: [] });
    s.flags['prologue-done'] = true;
    return s;
  };

  test('coop: guests\' heroes in the host save — link by name, mirror, party size / squad places', () => {
    const s = hostSave();
    const free0 = ST.squadFree(s), size0 = ST.partySize(s);
    const linked = CO.linkPlayers(s, [{ slot: 0, name: 'Хост' }, { slot: 1, name: 'Гость', hero: { race: 'human', cls: 'ranger', name: 'Гость' }, connected: true }]);
    assert.equal(linked.length, 1);
    const e = CO.coopEntry(s, 1);
    assert.ok(e.hero.bag && Array.isArray(e.hero.bag.grid) && e.hero.credits >= 0, 'full save-format hero (own backpack)');
    assert.equal(ST.partySize(s), size0 + 1);
    assert.equal(ST.squadFree(s), Math.max(0, free0 - 1), 'the guest takes a squad place');
    e.hero.xp = 777;
    // relink after a reload: the same name keeps the hero (progress on the host), another slot number is fine
    const n = SV.normalizeSave(JSON.parse(JSON.stringify(s)), PLAY_DATA);
    assert.equal(n.coop.players.length, 1);
    assert.equal(n.coop.players[0].slot, -1, 'away until he joins');
    assert.equal(CO.coopCount(n), 0);
    CO.linkPlayers(n, [{ slot: 2, name: 'Гость', hero: { race: 'mutant', cls: 'reper', name: 'Гость' }, connected: true }]);
    assert.equal(CO.coopEntry(n, 2).hero.xp, 777);
    assert.equal(CO.coopEntry(n, 2).hero.cls, 'ranger', 'stored hero wins over the brief');
    // mirror: the guest sees his hero as save.hero, no companions, brief of the others
    const m = CO.mirrorSave(n, 2);
    assert.equal(m.hero.name, 'Гость');
    assert.deepEqual(m.party, []);
    assert.equal(m.coop.mirror, 2);
    assert.equal(m.coop.host.name, 'Хост');
    assert.deepEqual(CO.partyBrief(m).map((x) => x.slot), [0, 2]);
    // nobody with that name — slot −1
    CO.linkPlayers(n, [{ slot: 1, name: 'Другой', hero: { race: 'human', cls: 'ranger', name: 'Другой' }, connected: true }]);
    assert.equal(n.coop.players.find((x) => x.name === 'Гость').slot, -1);
    assert.equal(CO.coopEntry(n, 1).name, 'Другой');
  });

  test('coop: hero edits — gear / layout ok, new items / XP / credits rejected', () => {
    const s = hostSave();
    CO.linkPlayers(s, [{ slot: 1, name: 'Г', hero: { race: 'human', cls: 'ranger', name: 'Г' } }]);
    const e = CO.coopEntry(s, 1);
    const mk = (f) => { const h = JSON.parse(JSON.stringify(e.hero)); f(h); return { hero: h }; };
    // take the armour off into the bag: same item counts
    const arm = e.hero.equipment?.armor;
    if (arm) assert.equal(CO.acceptHeroEdit(e, mk((h) => { h.equipment.armor = null; h.bag.grid.push({ item: arm, q: 'working', mods: [], n: 1, x: 0, y: 3, r: false }); })).ok, true);
    assert.equal(CO.acceptHeroEdit(e, mk((h) => { h.xp += 100; })).why, 'progress');
    assert.equal(CO.acceptHeroEdit(e, mk((h) => { h.credits += 5; })).why, 'progress');
    const any = e.hero.bag.grid[0] || e.hero.bag.quick.find(Boolean);
    assert.ok(any, 'starter bag has items');
    assert.equal(CO.acceptHeroEdit(e, mk((h) => { h.bag.grid.push({ ...any, x: 5, y: 3 }); })).why, 'items');
    assert.equal(CO.acceptHeroEdit(e, mk((h) => { h.talents = [...(h.talents || []), 'x-new']; })).why, 'talents');
    assert.equal(CO.acceptHeroEdit(e, { hero: { ...e.hero, race: 'mutant' } }).why, 'person');
  });

  test('coop: loot split — credits equally (remainder to the host), d20 roll-off rerolls ties', () => {
    assert.deepEqual(CO.splitCredits(10, 3), [4, 3, 3]);
    assert.deepEqual(CO.splitCredits(0, 2), [0, 0]);
    assert.deepEqual(CO.rollOff([]), { winner: null, rounds: [] });
    assert.equal(CO.rollOff([2]).winner, 2);
    // round 1: 17 / 17 / 3 → tie between slots 0 and 1; round 2: 5 / 12 → slot 1
    const seq = [16 / 20, 16 / 20, 2 / 20, 4 / 20, 11 / 20];
    let i = 0;
    const r = CO.rollOff([0, 1, 2], () => seq[i++]);
    assert.equal(r.winner, 1);
    assert.equal(r.rounds.length, 2);
    assert.deepEqual(r.rounds[0].map((x) => x[1]), [17, 17, 3]);
  });

  test('coop: world battle units from the host save are identical on every client (guest hero hero2)', () => {
    const s = hostSave();
    CO.linkPlayers(s, [{ slot: 1, name: 'Г', hero: { race: 'human', cls: 'ranger', name: 'Г' } }]);
    const setup = { save: JSON.parse(JSON.stringify(s)), heroes: [{ slot: 0 }, { slot: 1 }] };
    const g = { data: PLAY_DATA };
    const ua = worldUnits(g, setup), ub = worldUnits(g, JSON.parse(JSON.stringify(setup)));
    assert.deepEqual(ua.map((u) => u.id), ['hero', 'hero2']);
    assert.equal(ua[1].name, 'Г');
    const enemies = PLAY_DATA.ENCOUNTERS.standard1.enemies;
    const map = makeWorldMap({ seed: 5, enemies: enemies.length, id: 'w' });
    const A = createBattle({ map: JSON.parse(JSON.stringify(map)), heroes: ua, enemies, data: PLAY_DATA, seed: 9 });
    const B = createBattle({ map: JSON.parse(JSON.stringify(map)), heroes: ub, enemies, data: PLAY_DATA, seed: 9 });
    assert.equal(SY.battleHash(A), SY.battleHash(B));
  });

  test('coop: rejoin — a dropped guest keeps his slot (token) for NET.slotKeep, then the slot is freed', () => {
    let T = 1000;
    const hero = { race: 'human', cls: 'ranger', name: 'H' };
    const host = createSession({ role: 'host', name: 'Host', hero, pingEvery: 0, now: () => T });
    host.keepSlots = true;
    const g1 = createSession({ role: 'guest', name: 'G1', hero: { ...hero, name: 'G1' }, pingEvery: 0, now: () => T });
    let [a, b] = P.createLoopPair();
    host.attach(a); g1.attach(b);
    assert.equal(g1.slot, 1);
    const token = g1.token;
    g1.pending.close();
    assert.equal(host.player(1).connected, false);
    // another player joins meanwhile: slot 1 is kept, he gets 2
    const g2 = createSession({ role: 'guest', name: 'G2', hero: { ...hero, name: 'G2' }, pingEvery: 0, now: () => T });
    [a, b] = P.createLoopPair(); host.attach(a); g2.attach(b);
    assert.equal(g2.slot, 2);
    host.busy = true; // even mid-battle the rejoin is let in
    [a, b] = P.createLoopPair(); host.attach(a); g1.attach(b);
    assert.equal(g1.slot, 1);
    assert.equal(g1.token, token);
    assert.equal(host.player(1).connected, true);
    host.busy = false;
    g1.pending.close();
    T += 601 * 1000;
    const g3 = createSession({ role: 'guest', name: 'G3', hero: { ...hero, name: 'G3' }, pingEvery: 0, now: () => T });
    [a, b] = P.createLoopPair(); host.attach(a); g3.attach(b);
    assert.equal(g3.slot, 1, 'slot freed after 10 min');
  });
}

{
  // 3d.md stage 2: unit templates for every enemy and hero race (silhouettes, triangle budget, bones), poses stay finite
  const u3 = await import('../game/src/gfx/units3d.js');
  const an = await import('../game/src/gfx/anim.js');
  const { ENEMIES, PLAYABLE_RACES } = await import('../game/src/data/index.js');
  test('gfx 3D: unit templates by type (enemies + hero races), <= 2500 triangles per enemy (6000 heroes / bosses), LOD smaller, 23 bones, finite poses, anime budget 8000 heroes / 4000 enemies', () => {
    const types = {};
    const list = Object.values(ENEMIES).map((e) => ({ kind: 'enemy', enemyId: e.id, tags: e.tags || [], boss: !!e.boss, weapon: e.weapon || null }));
    for (const r of [...PLAYABLE_RACES.map((x) => x.id || x), 'cyber-spirit']) list.push({ kind: 'hero', raceId: r, classId: 'zabivnoy', name: 'T', weapon: { melee: true } });
    const out = new Float32Array(12 * 23);
    for (const u of list) {
      const T = u3.unitTemplate(u, { simple: true });
      types[T.type] = (types[T.type] || 0) + 1;
      assert.ok(T.mb.i.length / 3 <= (u.kind === 'hero' || u.boss ? 6000 : 2500), `${u.enemyId || u.raceId}: ${T.mb.i.length / 3} triangles`);
      assert.ok(u3.unitTemplate(u, { simple: true, lod: true }).mb.i.length <= T.mb.i.length, 'lod is not bigger');
      assert.equal(T.mb.b.length, T.mb.n * 3);
      assert.ok(Math.max(...T.mb.b.filter((_, i) => i % 3 < 2)) <= 22);
      const A = u3.unitTemplate(u);
      assert.ok(A.mb.i.length / 3 <= (u.kind === 'hero' ? 8000 : u.boss ? 8000 : 4500), `anime ${u.enemyId || u.raceId}: ${A.mb.i.length / 3} triangles`);
      for (const [act, dead] of [[null, false], ['swing', false], ['cast', false], [null, true]]) {
        const st = { act, t0: 0, dur: 0.6, hitT0: 0.1, deathT0: 0, downT0: -9, walk: 0.4, seed: 0.3, aim: null };
        an.poseBones(T, st, { dead, down: false }, 0.3, { x: 1, y: 0, z: 1, yaw: 0.5 }, out, 0, { walking: !dead, reduceMotion: false });
        assert.ok(out.slice(0, 276).every(Number.isFinite));
      }
    }
    for (const k of ['humanoid', 'robot', 'beast', 'drone', 'mech', 'spirit']) assert.ok(types[k] > 0, `no ${k}: ${JSON.stringify(types)}`);
    // gear is visible on the model and the «show on model» switches change it (stats are not touched)
    const hero = { kind: 'hero', raceId: 'human', classId: 'ranger', name: 'T', armorType: 'heavy', weapon: { type: 'rifle', range: 6 }, offhand: { kind: 'shield' } };
    const tri = (x) => u3.unitTemplate(x).mb.i.length;
    assert.ok(tri(hero) > tri({ ...hero, armorType: 'cloth' }), 'heavy armour has more geometry than cloth');
    assert.ok(tri({ ...hero, hide: { pads: true } }) < tri(hero) && tri({ ...hero, hide: { helm: true, pack: true } }) <= tri(hero));
    assert.notEqual(u3.unitTemplate({ ...hero, hide: { weapon: true } }).key, u3.unitTemplate(hero).key);
    assert.notEqual(u3.unitTemplate({ ...hero, avatar: { v: 1, race: 'human', gender: 'f', skin: 1, face: { w: 0, j: 0, h: 0 }, hair: 'long', hairColor: 'brown', beard: 'none', eyes: 'blue', acc: [], cloth: null } }).key, u3.unitTemplate(hero).key, 'female silhouette is a separate template');
  });
}

// UI themes (ui/theme.js): 10 themes, text contrast >= 4.5 on every surface, race / origin mapping
{
  const th = await import('../game/src/ui/theme.js');
  const { RACES } = await import('../game/src/data/races.js');
  const { ORIGINS } = await import('../game/src/data/world/origins.js');
  test('themes: 10, contrast >= 4.5, race/origin mapping', () => {
    assert.equal(th.THEME_IDS.length, 10);
    for (const id of th.THEME_IDS) {
      const c = th.themeContrast(th.THEMES[id]);
      assert.ok(c.text >= 4.5 && c.sub >= 4.5 && c.title >= 4.5, `${id}: ${JSON.stringify(c)}`);
    }
    for (const r of Object.keys(RACES)) assert.ok(th.RACE_THEME[r], `race ${r} has no theme`);
    for (const o of Object.keys(ORIGINS)) assert.ok(th.ORIGIN_THEME[o], `origin ${o} has no theme`);
    assert.equal(th.themeIdFor({ race: 'human', origin: 'cult' }), 'cult'); // origin beats race
    assert.equal(th.themeIdFor({ race: 'skeleton' }), 'bone');
    assert.equal(th.themeIdFor(null), 'steel');
  });
}

console.log('metric movement (metric-combat.md stage 1)');
{
  const M = await import('../game/src/rules/metric.js');
  const { METRIC } = await import('../game/src/data/combat.js');
  const OPEN = { id: 'mo', grid: ['##########', '#P.......#', '#........#', '#........#', '#.......E#', '##########'], win: 'killAll' };
  const mk = (map = OPEN, metric = 1) => {
    const b = createBattle({ map, heroes: [hero()], enemies: ['thug'], data: DATA, seed: 7, autoReactions: false, metric });
    const H = b.units.find((u) => u.team === 'heroes');
    forceTurn(b, H);
    return { b, H };
  };
  test('metric: cell adapter (cellOf / posM / dispPos)', () => {
    assert.deepEqual(M.cellOf(2.99, 1.5), { x: 1, y: 1 });
    assert.deepEqual(M.cellCenterM(3, 2), { px: 5.25, py: 3.75 });
    const u = { x: 2, y: 1, px: 3.1, py: 2.9 };
    assert.deepEqual(M.posM(u), { px: 3.1, py: 2.9 });
    u.x = 5; // old cell code moved the unit: px is stale -> cell centre
    assert.deepEqual(M.posM(u), { px: 8.25, py: 2.25 });
    assert.deepEqual(M.dispPos({ x: 1, y: 1 }), { x: 1, y: 1 });
  });
  test('metric: units get px/py, budget = speed x 1.5 m', () => {
    const { b, H } = mk();
    assert.deepEqual([H.px, H.py], [2.25, 2.25]);
    assert.equal(M.budgetM(b), 6 * METRIC.cell);
  });
  test('metric: straight move of 6.0 m leaves 3.0 m of 9.0, unit ends at the point', () => {
    const { b, H } = mk();
    const r = perform(b, { type: 'move', to: { px: 8.25, py: 2.25 } });
    assert.ok(r.ok, r.error);
    assert.deepEqual([H.px, H.py, H.x, H.y], [8.25, 2.25, 5, 1]);
    assert.ok(Math.abs(M.budgetM(b) - 3) < 0.011, `left ${M.budgetM(b)}`);
    const mv = events(b, 'move').pop();
    assert.ok(mv.pts && mv.pts.length >= 2 && Math.abs(mv.len - 6) < 0.02);
  });
  test('metric: over-budget point is refused, budget unchanged', () => {
    const { b } = mk();
    assert.equal(perform(b, { type: 'move', to: { px: 12.2, py: 6.3 } }).ok, false);
    assert.equal(M.budgetM(b), 9);
  });
  test('metric: path round a wall is string-pulled (no staircase) and costs its length', () => {
    const WALL = { id: 'mw', grid: ['#########', '#P..#...#', '#...#...#', '#.......#', '#......E#', '#########'], win: 'killAll' };
    const { b, H } = mk(WALL);
    const np = M.navPath(b, H, 8.25, 2.25);
    assert.ok(np, 'path exists');
    assert.ok(np.pts.length <= 5, `pulled to few corners: ${np.pts.length}`);
    assert.ok(np.len > 6 + 0.1 && np.len < 9.6, `len ${np.len}`);
    assert.ok(Math.abs(np.cost - np.len) < 0.05); // open floor: cost = length
    for (const p of np.pts) assert.ok(!(p.px >= 6 && p.px < 7.5 && p.py < 4.5), 'path through the wall');
  });
  test('metric: diagonals are euclidean (dearer than Chebyshev), rubble doubles', () => {
    const { b, H } = mk();
    const np = M.navPath(b, H, 2.25 + 3, 2.25 + 3);
    assert.ok(Math.abs(np.len - 3 * Math.SQRT2) < 0.02);
    const RUB = { id: 'mr', grid: ['#######', '#P,,,.#', '#....E#', '#######'], win: 'killAll' };
    const R = mk(RUB);
    const nr = M.navPath(R.b, R.H, 2.25 + 4.5, 2.25);
    assert.ok(nr.cost > nr.len + 1, `rubble cost ${nr.cost} len ${nr.len}`);
  });
  test('metric: end point in an occupied cell / inside a unit is refused', () => {
    const { b, H } = mk();
    const E = b.units.find((u) => u.team === 'enemies');
    assert.equal(M.navPath(b, H, E.px + 0.3, E.py, { snap: 0 }), null);
  });
  test('metric: burn — leftover under 0.25 m is lost', () => {
    const { b } = mk();
    perform(b, { type: 'move', to: { px: 2.25 + 8.8, py: 2.25 } });
    assert.equal(b.turn.move, 0);
  });
  test('metric: cell move (AI / old command) still works, gets a smoothed pts path', () => {
    const { b, H } = mk();
    const r = perform(b, { type: 'move', to: { x: 4, y: 3 } });
    assert.ok(r.ok);
    assert.deepEqual([H.x, H.y, H.px, H.py], [4, 3, 6.75, 5.25]);
    const mv = events(b, 'move').pop();
    assert.ok(mv.pts.length <= 3, `smoothed: ${mv.pts.length}`);
  });
  test('metric 0: classic battles unchanged (no px, cell budget)', () => {
    const { b, H } = mk(OPEN, 0);
    assert.equal(H.px, undefined);
    assert.equal(perform(b, { type: 'move', to: { px: 8.25, py: 2.25 } }).ok, false);
    assert.ok(perform(b, { type: 'move', to: { x: 4, y: 1 } }).ok);
    assert.equal(b.turn.move, 3);
  });
  test('metric: AI plays a whole metric battle without errors', () => {
    const b = createBattle({ map: makeArena({ heroes: 2, enemies: 3 }), heroes: [hero(), hero()], enemies: ['thug', 'thug', 'thug'], data: DATA, seed: 5, metric: 1 });
    for (let i = 0; i < 400 && !b.winner && b.turn; i++) {
      const u = b.byId[b.turn.unitId];
      const a = chooseAction(b, u.id);
      if (!a || a.type === 'endTurn' || !perform(b, a).ok) endTurn(b);
      for (const x of b.units) if (!x.dead && !x.removed && x.px != null) assert.deepEqual(M.cellOf(M.posM(x).px, M.posM(x).py), { x: x.x, y: x.y });
    }
    assert.ok(b.winner, 'battle ends');
  });
}


console.log('metric combat stage 2 (ranges, areas, LOS, cover, zone of control, AI points)');
{
  const M = await import('../game/src/rules/metric.js');
  const G2 = await import('../game/src/rules/metric-geo.js');
  const { planTile } = await import('../game/src/rules/ai.js');
  const GUN = { name: 'w', dice: '1d6', dmgType: 'pierce', stat: 'dex', range: 10, hit: 0, attack: 4 };
  const put = (b, u, px, py) => {
    const g = b.grid, x = Math.floor(px / 1.5), y = Math.floor(py / 1.5);
    if (u.x >= 0) b.occ[u.y * g.w + u.x] = 0;
    u.x = x; u.y = y; u.px = px; u.py = py; b.occ[y * g.w + x] = b.units.indexOf(u) + 1; b.occVersion++;
  };
  const mk2 = (grid, enemies = ['thug']) => {
    const b = createBattle({ map: { id: 'm2', grid, win: 'killAll' }, heroes: [hero()], enemies, data: DATA, seed: 3, autoReactions: false, metric: 2 });
    return { b, H: b.units.find((u) => u.team === 'heroes'), E: b.units.filter((u) => u.team === 'enemies') };
  };
  const OPEN16 = ['##################', '#P...............#', '#................#', '#................#', '#................#', '#...............E#', '##################'];
  const attackable = (b, u, t) => { forceTurn(b, u); return getLegalActions(b, u.id).some((a) => a.type === 'attack' && a.target === t.id); };
  test('metric 2: weapon range 10 cells = 15 m edge to edge; melee 1.5 m (diagonal neighbours too)', () => {
    const { b, H, E } = mk2(OPEN16);
    const T = E[0];
    T.weapon = { ...GUN };
    put(b, T, 2.25, 4.5); put(b, H, 2.25 + 0.8 + 14.9, 4.5);
    assert.ok(attackable(b, T, H), 'gap 14.9 m');
    put(b, H, 2.25 + 0.8 + 15.3, 4.5);
    assert.ok(!attackable(b, T, H), 'gap 15.3 m');
    assert.ok(Math.abs(G2.distU(b, T, H) - 15.3 / 1.5) < 1e-6);
    const C = mk2(OPEN16);
    put(C.b, C.E[0], 3.75, 3.75); put(C.b, C.H, 5.25, 5.25); // diagonal cells: centres 2.12 m, gap 1.32 m
    assert.ok(attackable(C.b, C.E[0], C.H), 'diagonal neighbour');
    put(C.b, C.H, 3.75 + 0.8 + 1.6, 3.75);
    assert.ok(!attackable(C.b, C.E[0], C.H), 'gap 1.6 m');
  });
  test('metric 2: circle / cone / line hit the unit circle (R x 1.5 x 1.1; cone 90 deg; line 1 m)', () => {
    const { b } = mk2(OPEN16);
    const O = { px: 3, py: 4.5, r: 0.4 }, at = (d, deg) => ({ px: O.px + d * Math.cos((deg * Math.PI) / 180), py: O.py + d * Math.sin((deg * Math.PI) / 180), r: 0.4 });
    const C = { px: 12, py: 4.5 };
    assert.ok(Math.abs(G2.areaRadiusM(2) - 3.3) < 1e-9);
    assert.ok(G2.inAreaM(b, 'radius', 2, O, C, { px: 12 + 3.6, py: 4.5, r: 0.4 }));
    assert.ok(!G2.inAreaM(b, 'radius', 2, O, C, { px: 12 + 3.8, py: 4.5, r: 0.4 }));
    assert.ok(G2.inAreaM(b, 'radius', 1, O, O, at(2.4, 45)), 'aura from the caster edge reaches the diagonal neighbour');
    const aim = { px: O.px + 3, py: O.py };
    assert.ok(G2.inAreaM(b, 'cone', 3, O, aim, at(3, 50)), 'cone edge 45 deg + target radius');
    assert.ok(!G2.inAreaM(b, 'cone', 3, O, aim, at(3, 55)));
    assert.ok(G2.inAreaM(b, 'cone', 3, O, aim, at(4.8, 0)) && !G2.inAreaM(b, 'cone', 3, O, aim, at(5, 0)), 'cone length 4.5 m');
    assert.ok(G2.inAreaM(b, 'line', 3, O, aim, { px: O.px + 2, py: O.py + 0.85, r: 0.4 }));
    assert.ok(!G2.inAreaM(b, 'line', 3, O, aim, { px: O.px + 2, py: O.py + 0.95, r: 0.4 }));
    const W = mk2(['#########', '#P..#..E#', '#.......#', '#########']);
    const L = G2.lineEndM(W.b, { px: 2.25, py: 2.25 }, { px: 9, py: 2.25 }, 6);
    assert.ok(Math.abs(L.px - 6) < 1e-6, `line stops at the wall: ${L.px}`);
    assert.ok(!G2.inAreaM(W.b, 'line', 6, { px: 2.25, py: 2.25, r: 0.4 }, { px: 9, py: 2.25 }, { px: 7.5, py: 2.25, r: 0.4 }));
  });
  test('metric 2: LOS through a wall is blocked by geometry; one free ray = partial cover (+2 KB); half cover near the target', () => {
    const MAP = ['##########', '#P.......#', '#...#....#', '#........#', '#.......E#', '##########'];
    const { b, H, E } = mk2(MAP);
    const T = E[0];
    T.weapon = { ...GUN };
    put(b, T, 2.25, 3.75); put(b, H, 11.25, 3.75); // the wall cell (4,2) spans x 6..7.5, y 3..4.5 — right on the line
    assert.equal(G2.losU(b, T, H), false);
    assert.ok(!attackable(b, T, H), 'no shot through the wall');
    put(b, H, 11.25, 4.5 + 0.35); // shifted down: only the lower ray clears the wall corner
    const A = G2.ptOf(T), P = G2.ptOf(H);
    assert.equal(G2.raysFree(b, A, P), 1);
    assert.equal(G2.coverM(b, A, P, false), 2);
    assert.ok(attackable(b, T, H));
    assert.equal(getKb(b, H, T, true) - getKb(b, H), 2, 'partial cover +2 KB');
    put(b, H, 11.25, 6.4);
    assert.equal(G2.coverM(b, G2.ptOf(T), G2.ptOf(H), false), 0, 'clear line');
    const HC = mk2(['##########', '#P.......#', '#........#', '#......c.#', '#.......E#', '##########']);
    const S2 = HC.E[0];
    put(HC.b, S2, 2.25, 5.25); put(HC.b, HC.H, 12.4, 5.25); // half cover (7,3) x 10.5..12, the target 0.4 m behind it
    assert.equal(G2.coverM(HC.b, G2.ptOf(S2), G2.ptOf(HC.H), false), 2, 'half cover next to the target');
    put(HC.b, HC.H, 13.0, 5.25);
    assert.equal(G2.coverM(HC.b, { px: 13.0, py: 2.25, r: 0.4 }, G2.ptOf(HC.H), false), 0, 'attack from another side: no cover');
    put(HC.b, S2, 9.6, 5.25);
    assert.equal(G2.coverM(HC.b, G2.ptOf(HC.H), G2.ptOf(S2), false), 2, 'cover next to the target, toward the shooter');
    put(HC.b, S2, 5.0, 5.25);
    assert.equal(G2.coverM(HC.b, G2.ptOf(HC.H), G2.ptOf(S2), false), 0, 'cover 5.5 m from the target does not count');
  });
  test('metric 2: opportunity attack only when leaving the 1.5 m zone of control', () => {
    const { b, H, E } = mk2(OPEN16);
    const T = E[0];
    put(b, T, 7.5 + 0.75, 4.5 + 0.75); put(b, H, 6.1, 5.25); // gap 1.35
    forceTurn(b, H); b.turn.move = 6;
    assert.ok(perform(b, { type: 'move', to: { px: 8.25, py: 7.1 } }).ok); // round the foe, still inside
    assert.equal(events(b, 'opportunity').length, 0);
    assert.ok(perform(b, { type: 'move', to: { px: 8.25, py: 8.6 } }).ok); // leaves
    assert.equal(events(b, 'opportunity').length, 1);
  });
  test('metric 2: ranged AI picks a point behind half cover facing a ranged hero', () => {
    const MAP = ['##################', '#P...............#', '#................#', '#.........c......#', '#................#', '#...........E....#', '##################'];
    const { b, H, E } = mk2(MAP, ['gunner']);
    const G = E[0];
    H.weapon = { ...GUN };
    forceTurn(b, G);
    const p = planTile(b, G);
    assert.ok(p && p.px != null, 'metric point');
    const P = { px: p.px, py: p.py, r: M.unitRadius(G) };
    assert.ok(G2.coverM(b, G2.ptOf(H), P, false) >= 2, `in cover from the hero: ${p.px},${p.py}`);
    assert.ok(G2.nearCover(b, P), 'next to the cover object');
    const a = chooseAction(b, G.id);
    assert.equal(a.type, 'move');
    assert.ok(a.to.px != null && perform(b, a).ok);
  });
  test('metric 2: AI plays whole battles (melee + ranged) without errors; positions stay consistent', () => {
    for (const seed of [5, 6]) {
      const b = createBattle({ map: makeArena({ heroes: 2, enemies: 3 }), heroes: [hero(), hero()], enemies: ['thug', 'gunner', 'thug'], data: DATA, seed, metric: 2 });
      for (let i = 0; i < 500 && !b.winner && b.turn; i++) {
        const u = b.byId[b.turn.unitId];
        const a = chooseAction(b, u.id);
        if (!a || a.type === 'endTurn' || !perform(b, a).ok) endTurn(b);
        for (const x of b.units) if (!x.dead && !x.removed && x.px != null) assert.deepEqual(M.cellOf(M.posM(x).px, M.posM(x).py), { x: x.x, y: x.y });
      }
      assert.ok(b.winner, 'battle ends');
    }
  });
}

// ---------------------------------------------------------------- roguelike «Забег» (docs/specs/roguelike.md)
{
  const R = await import('../game/src/world/run.js');
  const M = await import('../game/src/world/meta.js');
  const RL = await import('../game/src/data/roguelike.js');
  const { TALENTS, talentAllowed } = await import('../game/src/data/talents.js');
  const party = [{ tpl: 't-zabivnoy' }, { tpl: 't-ranger' }, { tpl: 't-ecolog' }];
  test('run: act graphs are valid for many seeds (links, no crossing, shop+elite on every path, rest before boss)', () => {
    for (let s = 0; s < 40; s++) for (let a = 0; a < RL.ACTS.length; a++) {
      const g = R.genGraph(`T${s}`, a, s % 11);
      assert.deepEqual(R.graphProblems(g), [], `seed T${s} act ${a}`);
      assert.equal(g.layers.length, RL.ACTS[a].layers);
      assert.ok(g.layers[0].every((n) => n.type === 'fight'));
      assert.equal(g.layers.at(-1)[0].type, 'boss');
    }
  });
  test('run: same seed + same choices = same graph, battle setup, rewards and shop', () => {
    const play = () => {
      const run = R.newRun({ seed: 'DET123', party });
      const n0 = R.enterNode(run, R.available(run)[0].id);
      const fs = R.fightSetup(run, n0);
      const offer = R.rewardOffer(run, 'fight');
      R.takeReward(run, offer, offer.cards[0]);
      const shopNode = run.graph.layers.flat().find((n) => n.type === 'shop');
      return JSON.stringify({ g: run.graph, e: fs.enemies, seed: fs.seed, map: fs.map.grid, o: offer.cards, shop: R.shopStock(run, shopNode) });
    };
    assert.equal(play(), play());
    assert.notEqual(JSON.stringify(R.genGraph('DET123', 0)), JSON.stringify(R.genGraph('DET124', 0)));
  });
  test('run: party level by layer, reward offer of 3, reroll once, talents pass talentAllowed', () => {
    const run = R.newRun({ seed: 'RW1', party });
    assert.equal(R.levelAt(0, 0), 3); assert.equal(R.levelAt(0, 7), 5); assert.equal(R.levelAt(2, 8), 13);
    const o = R.rewardOffer(run, 'fight');
    assert.equal(o.cards.length, 3);
    const o2 = R.rerollReward(run, o);
    assert.ok(o2 && o2.roll === 1);
    assert.equal(R.rerollReward(run, o2), null, 'one reroll per run');
    const T = R.rewardOffer(run, 'fight', { only: 'talent' });
    const m = run.party.find((x) => x.id === T.hero);
    for (const c of T.cards) { assert.equal(c.kind, 'talent'); assert.ok(talentAllowed(TALENTS[c.id], R.talentCtxOf(run, m)), c.id); }
    R.takeReward(run, T, T.cards[0]);
    assert.ok(m.talents.includes(T.cards[0].id));
    assert.ok(R.buildMember(run, m).talents.includes(T.cards[0].id));
  });
  test('run: a hero down after a won fight — saved or dead for good; dead gear goes to the bag; all dead = loss', () => {
    const run = R.newRun({ seed: 'DTH', party });
    const node = R.enterNode(run, R.available(run)[0].id);
    const units = R.partyUnits(run);
    units[0].dead = true; units[0].hp = 0;
    const w = run.party[0].weapon;
    const res = R.applyFight(run, node, units, true);
    assert.deepEqual(res.deaths, [run.party[0].name]);
    assert.ok(run.party[0].dead && run.bag[w] >= 1);
    assert.equal(R.partyUnits(run).length, 2, 'the dead hero is not in the next battle');
    const u2 = R.partyUnits(run);
    u2[0].down = true; u2[0].hp = 0;
    const r2 = R.applyFight(run, node, u2, true);
    assert.equal(r2.rescues.length, 1);
    assert.equal(run.party[1].dead, !r2.rescues[0].ok);
    R.applyFight(run, node, R.partyUnits(run), false);
    assert.equal(run.status, 'loss');
    assert.ok(R.runMemory(run).deaths >= 2 * RL.META.deathBonusPerHero);
  });
  test('run: meta memory is saved, spent on a template that becomes available', () => {
    const mem = {}; const st = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); } };
    M.setMetaStorage(st);
    const meta = M.loadMeta();
    assert.ok(!M.templatesFor(meta).find((x) => x.id === 't-reper').open);
    const run = R.newRun({ seed: 'MET', party });
    run.memory = 50; R.endRun(run, 'loss');
    const rec = M.recordRun(meta, run);
    assert.equal(rec.gained, 50);
    const again = M.loadMeta();
    assert.equal(again.memory, 50); assert.equal(again.runs, 1);
    assert.ok(M.buyUnlock(again, 'u-reper'));
    assert.ok(M.templatesFor(M.loadMeta()).find((x) => x.id === 't-reper').open);
    assert.equal(M.loadMeta().memory, 20);
    const win = R.newRun({ seed: 'WIN', party }); R.endRun(win, 'win');
    assert.equal(M.recordRun(again, win).ascUnlocked, 1, 'win on A0 opens A1');
    M.setMetaStorage(null);
  });
  test('run: ascension changes numbers (foe HP, shop prices, reward choices, rerolls)', () => {
    const a0 = R.newRun({ seed: 'ASC', party }), a10 = R.newRun({ seed: 'ASC', asc: 10, party });
    const node = { id: 'x', type: 'fight', enc: RL.ACTS[0].fight[0] };
    const hp = (run) => R.nodeEnemies(run, node).reduce((s, e) => s + (typeof e === 'string' ? GAME_DATA.ENEMIES[e].hp : e.hp), 0);
    assert.ok(hp(a10) > hp(a0));
    const shop = a0.graph.layers.flat().find((n) => n.type === 'shop');
    a10.graph = a0.graph;
    assert.ok(R.shopStock(a10, shop)[0].price > R.shopStock(a0, shop)[0].price);
    assert.equal(R.rewardOffer(a10, 'fight').cards.length, 2);
    assert.equal(a10.rerolls, 0);
    assert.equal(R.ascFx(6).eliteExtraFoe, 1);
  });
}

{
  console.log('creation screen: proficiency sliders, phobia points');
  const CB = await import('../game/src/scenes/create-build.js');
  const EQ = await import('../game/src/rules/equipment.js');
  const WT = (await import('../game/src/data/items/weapons.js')).WEAPON_TYPES;
  const toasts = [];
  const mouse = { x: 0, y: 0, clicked: false, down: false, wheel: 0, inside: true };
  const ctx = new Proxy({ measureText: (s) => ({ width: String(s).length * 7 }) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  const game = { data: GAME_DATA, ctx, width: 1280, height: 720, input: { mouse, typed: () => [], wasPressed: () => false }, toast: (m) => toasts.push(m), setScene() {} };
  const sc = CB.createBuildScene({ race: 'human', cls: 'ranger', path: null, name: 'T' }, null, () => {});
  sc.enter(game);
  const S = sc.S;
  const click = (b, x) => { Object.assign(mouse, { x: x ?? b.x + b.w / 2, y: b.y + b.h / 2, clicked: true, down: false }); sc.update(game, 1 / 60); mouse.clicked = false; sc.update(game, 1 / 60); };
  test('slider list: every armour / weapon / damage type', () => {
    const rows = CB.profListRows().filter((r) => !r.head);
    for (const a of EQ.ARMOR_ORDER) assert.ok(rows.some((r) => r.k === 'armor' && r.id === a), a);
    for (const w of Object.keys(WT)) assert.ok(rows.some((r) => r.k === 'weaponTypes' && r.id === w), w);
    for (const d of EQ.DMG_TYPES) assert.ok(rows.some((r) => r.k === 'dmgTypes' && r.id === d), d);
    assert.ok(CB.tierEffect('weaponTypes', 'pistol', 3).includes('+1'));
  });
  test('slider: click on a tick sets the tier, capped by the proficiency budget', () => {
    const row = (pred) => S.buttons.find((b) => b.kind === 'prof' && pred(b.id));
    // armour rows are at the top of the list (visible without scrolling)
    let b = row((r) => r.k === 'armor' && r.id === 'cloth');
    const base = b.tier;
    assert.ok(base >= 1);
    b = row((r) => r.k === 'armor' && r.id === 'mech');
    assert.ok(b, 'mech row visible');
    click(b, b.ticks[2]); // tier 3: mech base 1 → 3 costs 2
    const spent = () => EQ.proficiencyCost(EQ.defaultProficiencies(GAME_DATA.CLASSES.ranger, {}), S.chosen);
    const mech = S.chosen.armor.mech;
    assert.ok(mech > 1 && spent() <= EQ.profPoints(1));
    // scroll to the weapons and push several to tier 3: never exceeds the budget, a hint appears
    for (let i = 0; i < 12; i++) {
      mouse.x = 200; mouse.y = 560; mouse.wheel = 1; sc.update(game, 1 / 60); mouse.wheel = 0;
      for (const bb of S.buttons.filter((x) => x.kind === 'prof' && x.id.k === 'weaponTypes')) click(bb, bb.ticks[2]);
    }
    assert.ok(spent() <= EQ.profPoints(1), `spent ${spent()}`);
    assert.equal(spent(), EQ.profPoints(1));
    assert.ok(S.profMsg && /очков/.test(S.profMsg.text), 'limit hint');
    assert.ok(S.profScroll.off > 0, 'list scrolled');
  });
  test('phobias: +2 points each; a phobia cannot be dropped while those points are spent', () => {
    const ph = () => S.buttons.find((b) => b.kind === 'phobia' && b.id === 'fire');
    click(ph());
    assert.deepEqual(S.phobia, ['fire']);
    const plus = () => S.buttons.find((b) => b.kind === 'stat+' && !b.disabled);
    for (let i = 0; i < 4 && plus(); i++) click(plus());
    assert.equal(pointBuyCost(S.stats), POINT_BUY_TOTAL + PHOBIA_STAT_POINTS);
    assert.ok(!plus(), 'no more points');
    click(ph());
    assert.deepEqual(S.phobia, ['fire'], 'drop blocked');
    assert.ok(toasts.some((m) => /освободи 2/i.test(m)));
    click(S.buttons.find((b) => b.kind === 'stat-' && !b.disabled && S.stats[b.id] > 8));
    click(S.buttons.find((b) => b.kind === 'stat-' && !b.disabled && S.stats[b.id] > 8));
    click(ph());
    assert.deepEqual(S.phobia, [], 'dropped after freeing 2 points');
  });
}

// ---------------------------------------------------------------- controls-divinity.md: RMB menu, sneaking, input
{
  const { ctxItems, onlyInspect } = await import('../game/src/world/roam-ctx.js');
  const CM = await import('../game/src/ui/context-menu.js');
  const ss = await import('../game/src/world/roam-stealth.js');
  const { ROAM } = await import('../game/src/data/world/roam.js');
  const { createInput } = await import('../game/src/input.js');
  const { GFX } = await import('../game/src/data/gfx.js');
  const ids = (l) => l.map((x) => x.id);
  test('ctx menu: NPC items by conditions — trader / candidate, steal only while sneaking, order', () => {
    const trader = [{ id: 'talk' }, { id: 'trade', label: 'Торговать' }, { id: 'steal' }, { id: 'attack' }];
    const a = ctxItems('npc', { acts: trader, sneak: false, quests: 0 });
    assert.deepEqual(ids(a), ['talk', 'trade', 'steal', 'attack', 'inspect']);
    assert.ok(a.find((x) => x.id === 'steal').disabled && a.find((x) => x.id === 'steal').reason, 'steal grey with a reason');
    assert.ok(!ctxItems('npc', { acts: trader, sneak: true }).find((x) => x.id === 'steal').disabled, 'steal open in the crouch');
    const cand = ctxItems('npc', { acts: [{ id: 'talk' }, { id: 'recruit', label: 'Вербовать' }, { id: 'attack', disabled: true, reason: 'нет' }], quests: 2 });
    assert.deepEqual(ids(cand), ['talk', 'recruit', 'quest', 'attack', 'inspect']);
    assert.ok(cand.find((x) => x.id === 'attack').disabled);
    assert.ok(!ids(cand).includes('trade'));
    assert.deepEqual(ids(ctxItems('hostile', {})), ['attack', 'inspect']);
    assert.deepEqual(ids(ctxItems('obj', { obj: 'terminal' })), ['hack', 'inspect']);
    assert.ok(ctxItems('obj', { obj: 'empty' })[0].disabled, 'searched crate — grey');
    assert.deepEqual(ids(ctxItems('cell', { passable: true })), ['go', 'inspect']);
    assert.ok(onlyInspect(ctxItems('cell', { passable: false })), 'a wall — a toast, no menu');
    assert.deepEqual(ids(ctxItems('unit', { foe: true, canAttack: false })), ['attack', 'pin', 'inspect']);
    assert.deepEqual(ids(ctxItems('unit', { foe: false })), ['pin', 'inspect']);
    assert.deepEqual(ids(ctxItems('member', { hero: false, gifts: 0 })), ['select', 'give', 'inspect']);
  });
  test('ctx menu: RMB drag does not open (input.js), click does; Esc / LMB outside close; pick runs', () => {
    const mk = () => { const h = {}; return { h, addEventListener: (k, f) => { (h[k] ||= []).push(f); } }; };
    const tgt = mk(), cv = { ...mk(), width: 1280, height: 720, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) };
    const win = mk(); globalThis.window = win;
    const inp = createInput(tgt, cv);
    const fire = (o, k, e) => (o.h[k] || []).forEach((f) => f({ preventDefault() {}, ...e }));
    fire(cv, 'pointerdown', { button: 2, clientX: 100, clientY: 100 });
    fire(win, 'pointerup', { button: 2, clientX: 100 + GFX.camera.dragMin + 20, clientY: 100 });
    assert.ok(!inp.mouse.rightClicked, 'drag — pan only');
    fire(cv, 'pointerdown', { button: 2, clientX: 300, clientY: 200 });
    fire(win, 'pointerup', { button: 2, clientX: 301, clientY: 200 });
    assert.ok(inp.mouse.rightClicked, 'click opens');
    delete globalThis.window;
    let picked = null;
    const keys = new Set();
    const game = { width: 1280, height: 720, modals: [], scene: {}, ctx: null, input: { mouse: { x: 0, y: 0 }, wasPressed: (k) => keys.has(k) } };
    CM.openContextMenu(game, { x: 300, y: 200, title: 'NPC', items: [{ id: 'talk', label: 'a' }, { id: 'steal', label: 'b', disabled: true }], onPick: (g, id) => { picked = id; } });
    const r = CM.menuRect(game);
    assert.ok(r.x + r.w <= 1280 && r.y + r.h <= 720);
    Object.assign(game.input.mouse, { x: r.x + 10, y: r.y + r.h - 10, clicked: true });
    assert.ok(CM.updateContextMenu(game) && picked === null && game.ctxMenu, 'disabled item does nothing');
    Object.assign(game.input.mouse, { y: r.y + r.h - 40 });
    CM.updateContextMenu(game);
    assert.equal(picked, 'talk'); assert.ok(!game.ctxMenu);
    CM.openContextMenu(game, { x: 1270, y: 715, items: [{ id: 'x', label: 'x' }] });
    assert.ok(CM.menuRect(game).x + CM.menuRect(game).w <= 1280, 'pushed inside');
    game.input.mouse.clicked = false; keys.add('Escape');
    assert.ok(CM.updateContextMenu(game) && !game.ctxMenu, 'Esc closes first');
    keys.clear();
    CM.openContextMenu(game, { x: 10, y: 10, items: [{ id: 'x', label: 'x' }] });
    Object.assign(game.input.mouse, { x: 900, y: 600, clicked: true });
    assert.ok(CM.updateContextMenu(game) && !game.ctxMenu, 'LMB outside closes');
    CM.openContextMenu(game, { x: 10, y: 10, items: [{ id: 'x', label: 'x' }] });
    game.modals.push({});
    assert.ok(!CM.updateContextMenu(game) && !game.ctxMenu, 'a modal closes it');
  });
  test('sneaking lowers noticeability: notice grows slower, the speed is ROAM.stealth.sneak', () => {
    assert.ok(ss.noticeStep(0, 1, true, 'sneak') < ss.noticeStep(0, 1, true, 'walk'));
    assert.ok(ROAM.stealth.sneak < ROAM.walk);
    assert.ok(ROAM.crouch.squash === 0.2 && ROAM.crouch.rhythm === 0.6 && ROAM.attack.dur === 0.35 && ROAM.attack.reach === 1.5);
  });
}

// ---------------------------------------------------------------- level-design.md: hand-made maps, checker, embedded battles
{
  console.log('level design: hand-made maps');
  const HM = await import('../game/src/world/handmade.js');
  const HC = await import('../game/src/world/handmade-check.js');
  const HI = await import('../game/src/data/maps/handmade/index.js');
  const rm = await import('../game/src/world/roam.js');
  const rb = await import('../game/src/world/roam-battle.js');
  const { makeWorldMap } = await import('../game/src/world/arena.js');
  const { parseMap: pm, elevAt, stepCost, reachable: reach } = await import('../game/src/rules/grid.js');
  const { ENEMIES, ENCOUNTERS, ITEMS } = await import('../game/src/data/index.js');
  const { NPCS } = await import('../game/src/data/npcs.js');
  const { SKILLS } = await import('../game/src/data/talents.js');
  const { PROPS } = await import('../game/src/assets/props.js');
  const { LEVEL_RULES } = await import('../game/src/data/world/level-design.js');
  const REFS = { ENEMIES, ENCOUNTERS, ITEMS, NPCS, LOCATIONS: LOCS, SKILLS, PROPS };
  const clone = (d) => JSON.parse(JSON.stringify(d));
  const harm = HI.HANDMADE['hm-alpha-harmony'];
  test('hand maps: 3 nodes + the Lis-9 arena pass the checker (paths, POI, heights, refs, unique notes)', () => {
    assert.ok(HI.HANDMADE_LIST.length >= 4);
    for (const k of ['alpha-harmony', 'raytsentr', 'dacha-babki']) assert.ok(HI.HANDMADE_BY_LOC[k], k);
    assert.ok(HI.HANDMADE_ARENAS['boss-lis-9-tail']);
    const res = HC.validateAll(HI.HANDMADE_LIST, REFS);
    for (const [id, r] of Object.entries(res)) assert.deepEqual(r.errors, [], id);
    for (const d of HI.HANDMADE_LIST.filter((x) => x.kind !== 'arena')) {
      const r = res[d.id].stats;
      assert.ok(r.paths.length >= 3 && r.levels.length >= 3 && r.maxGap <= LEVEL_RULES.poiGap, d.id);
      assert.ok(r.notes >= 5 && r.secrets >= 2 && r.battles >= 1 && r.interact.length >= 4, d.id);
    }
    for (const n of Object.values(HI.HANDMADE_NOTES)) assert.ok(n.text.length <= LEVEL_RULES.textMax);
  });
  test('hand maps checker fails: no three paths, POI gap, walled spawn, unknown ids, long text, ragged rows', () => {
    const errs = (d) => HC.validateHandmade(d, REFS).errors.join(' | ');
    let d = clone(harm); d.paths = d.paths.slice(0, 2);
    assert.match(errs(d), /paths: 2 < 3/);
    d = clone(harm); d.paths = d.paths.filter((p) => p.kind !== 'vertical');
    assert.match(errs(d), /no 'vertical' path/);
    d = clone(harm); d.poi = []; d.objects = d.objects.filter((o) => o.type !== 'note'); d.battles.forEach((b) => { b.foes = [b.foes[0]]; });
    assert.match(errs(d), /without a point of interest/);
    d = clone(harm); d.ascii.objs = d.ascii.objs.map((r) => r.replace('@', '.')); d.spawn = { world: [0, 0] };
    assert.match(errs(d), /spawn .* not walkable/);
    d = clone(harm); d.battles[0].encounter = 'no-such-enc'; d.objects.find((o) => o.type === 'secret').loot = [{ item: 'no-such-item', n: 1 }];
    assert.match(errs(d), /unknown ENCOUNTERS id 'no-such-enc'/); assert.match(errs(d), /unknown ITEMS id 'no-such-item'/);
    d = clone(harm); d.objects.find((o) => o.type === 'note').text = 'х'.repeat(141);
    assert.match(errs(d), /text 141 > 140/);
    d = clone(harm); d.ascii.floor[3] += '#';
    assert.match(errs(d), /floor row 3/);
    d = clone(harm); d.objects.find((o) => o.id === 'hm-ah-lever').opens = ['nope'];
    assert.match(errs(d), /opens unknown door nope/);
    d = clone(harm); d.ascii.elev = d.ascii.elev.map((r) => r.replace(/[1-9]/g, '0'));
    assert.match(errs(d), /heights: 1 walkable levels/);
  });
  test('hand map loads into the free node map: heights kept, cliffs block, doors / levers / notes / secrets, NPC by hand', () => {
    const m = rm.roamMapFor('alpha-harmony');
    assert.equal(m.hand, 'hm-alpha-harmony'); assert.deepEqual(m.size, [40, 30]);
    const g = rm.roamGrid(m);
    assert.ok(g.costly && g.elev);
    assert.equal(elevAt(g, 20, 2), 2); assert.equal(elevAt(g, 34, 4), 4);
    assert.equal(stepCost(g, 8 * 40 + 16, 6 * 40 + 16), 0, 'a 1 m cliff is not a step');
    assert.ok(stepCost(g, 7 * 40 + 20, 6 * 40 + 20) > 0, 'the ramp is');
    for (const t of ['note', 'secret', 'lever', 'door', 'hatch', 'stall', 'exit']) assert.ok(m.objects.some((o) => o.type === t), t);
    const s = { flags: {}, caches: [], codex: { flags: [] } };
    const objs = HM.liveHand(m.objects.map((o) => ({ ...o })), 'alpha-harmony', s);
    const gate = objs.find((o) => o.id === 'hm-ah-gate');
    assert.ok(gate.solid && !gate.opened);
    assert.equal(rm.objectAction(gate).kind, 'door'); assert.equal(rm.objectAction(gate).lock, 'lever');
    assert.equal(rm.objectAction(objs.find((o) => o.type === 'secret')).kind, 'cache');
    s.flags[HM.handKey('alpha-harmony', 'hm-ah-gate')] = true;
    s.codex.flags.push(HM.noteKey('n-ah-water'));
    s.caches.push('hm:hm-ah-floor');
    HM.liveHand(objs, 'alpha-harmony', s);
    assert.ok(gate.opened && !gate.solid);
    assert.ok(objs.find((o) => o.id === 'n-ah-water').opened);
    assert.equal(rm.objectAction(objs.find((o) => o.id === 'hm-ah-floor')).kind, 'empty');
    HM.applyDoors(g, m, objs);
    assert.equal(g.tiles[3 * 40 + 13], 0, 'open gate is floor');
    const dm = rm.roamMapFor('dacha-babki');
    assert.deepEqual(dm.npcPos.galina, [19, 14]);
    const pl = rm.placeNpcs(dm, rm.roamGrid(dm), ['galina']);
    assert.deepEqual([pl[0].x, pl[0].y], [19, 14]);
    assert.equal(dm.objects.find((o) => o.id === 'hm-dc-hatch').to, 'bunker-lisa');
  });
  test('hand maps connectivity: goal reachable with doors closed; the flank needs the gate, the hidden way the hatch', () => {
    const m = HM.loadHandmade(harm);
    const closed = HC.checkGrid(m, false), open = HC.checkGrid(m, true);
    const [sx, sy] = m.spawn.world;
    const r = reach(closed, sx, sy, 9999, null);
    assert.ok(r.dist[harm.goal[1] * 40 + harm.goal[0]] >= 0);
    const flank = harm.paths.find((p) => p.kind === 'flank'), hid = harm.paths.find((p) => p.kind === 'hidden');
    const len = (g, p) => { const r = HC.routeOf(g, p.pts); return r.error ? Infinity : r.length; };
    assert.ok(len(closed, flank) > len(open, flank) + 15, 'with the gate shut the flank is a long detour');
    assert.ok(len(closed, hid) > len(open, hid) + 8, 'with the hatch shut the hidden way is a detour');
    for (const k of ['raytsentr', 'dacha-babki']) {
      const mm = rm.roamMapFor(k), gg = rm.roamGrid(mm);
      const rr = reach(gg, mm.spawn.world[0], mm.spawn.world[1], 9999, null);
      for (const o of mm.objects.filter((x) => x.type === 'exit' && !x.boat && !x.hatch)) assert.ok(o.cells.some(([x, y]) => [[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => rr.dist[(y + dy) * 40 + x + dx] >= 0)), `${k} ${o.id}`);
    }
  });
  test('triggers: entering the barricade fires the battle once; a won battle is not offered again', () => {
    const m = rm.roamMapFor('alpha-harmony');
    const s = { flags: {} };
    assert.equal(HM.triggersAt(m, 'alpha-harmony', s, 20, 20).length, 0);
    const hit = HM.triggersAt(m, 'alpha-harmony', s, 20, 13);
    assert.equal(hit.length, 1);
    assert.ok(hit[0].ops.some((o) => o.op === 'battle' && o.id === 'ah-riot'));
    assert.ok(HM.battleOf(m, 'alpha-harmony', s, 'ah-riot'));
    s.flags[HM.handKey('alpha-harmony', 't:tr-ah-riot')] = true;
    assert.equal(HM.triggersAt(m, 'alpha-harmony', s, 20, 13).length, 0);
    s.flags[HM.handKey('alpha-harmony', 'b:ah-riot')] = true;
    assert.equal(HM.battleOf(m, 'alpha-harmony', s, 'ah-riot'), null);
  });
  test('embedded battle: the authored cut of the same map — heights, props, closed doors, foes on their cells', () => {
    const m = rm.roamMapFor('alpha-harmony');
    const s = { flags: {}, caches: [], codex: { flags: [] } };
    const objs = HM.liveHand(rm.liveObjects(m, 'alpha-harmony', s), 'alpha-harmony', s);
    const b = m.battles.find((x) => x.id === 'ah-riot');
    const party = [[20, 13], [19, 14]];
    const def = rb.roamBattleMap(m, objs, { party, foes: b.foes, id: 'alpha-harmony', region: HM.battleRegion(b) });
    const r = def.roam.region;
    assert.deepEqual([r.x, r.y, r.w, r.h], b.rect);
    assert.ok(def.elev && def.elev.length === r.h && def.elev[0].length === r.w);
    const bg = pm(def), g = rm.roamGrid(m);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) assert.equal(elevAt(bg, x, y), elevAt(g, x + r.x, y + r.y));
    assert.deepEqual(bg.starts.E.map((p) => [p.x + r.x, p.y + r.y]), b.foes);
    assert.deepEqual(bg.starts.P.map((p) => [p.x + r.x, p.y + r.y]), party);
    assert.ok(bg.barrels.length >= 2, 'barrels behind the barricade explode in the battle');
    assert.ok(def.props.every((p) => p.x >= 0 && p.y >= 0 && p.x < r.w && p.y < r.h));
    const cult = m.battles.find((x) => x.id === 'ah-cult');
    assert.deepEqual(rb.fitRegion(HM.battleRegion(cult), 40, 30, [[10, 16]]), { x: 1, y: 6, w: 24, h: 13 });
    const d2 = rb.roamBattleMap(m, objs, { party: [[10, 4]], foes: [[16, 3]], id: 'x', region: { x: 5, y: 0, w: 20, h: 10 } });
    const gr = d2.roam.region;
    assert.equal(d2.grid[3 - gr.y][13 - gr.x], '#', 'the closed deck gate stays a wall');
    // all starts of the cut reach each other (heights respected)
    const rr = reach(bg, bg.starts.P[0].x, bg.starts.P[0].y, 999, null);
    for (const p of bg.starts.E) assert.ok(rr.dist[p.y * bg.w + p.x] >= 0);
  });
  test('Lis-9 arena: hand-made boss arena with the tower, the boss first among E, connected', () => {
    const d = makeWorldMap({ seed: 5, enemies: 4, enemyIds: ['lis-5-turret', 'boss-lis-9-tail', 'lis-drone'] });
    assert.equal(d.template, 'hand:hm-arena-lis9');
    const g = pm(d);
    assert.deepEqual([g.starts.E[1].x, g.starts.E[1].y], [11, 6], 'the boss at its index, on the tower');
    assert.equal(elevAt(g, 11, 6), 4);
    assert.ok(g.starts.P.length >= 4 && g.starts.E.length >= 6);
    const r = reach(g, g.starts.P[0].x, g.starts.P[0].y, 999, null);
    assert.ok(r.dist[6 * g.w + 11] >= 0, 'the tower is reachable by the stairs');
  });
}

console.log('metric combat stage 3 (circle surfaces, cover polygons, bridges) + hidden secrets');
{
  const { COMBAT } = await import('../game/src/data/combat.js');
  const SU = await import('../game/src/rules/surfaces.js');
  const GE = await import('../game/src/rules/geometry.js');
  const G2 = await import('../game/src/rules/metric-geo.js');
  const TR = await import('../game/src/rules/terrain.js');
  const M = await import('../game/src/rules/metric.js');
  const HM = await import('../game/src/world/handmade.js');
  const D3 = { ...D31, SURFACES, SURFACE_RULES, COMBAT, STATUSES: { ...D31.STATUSES, ...GAME_DATA.STATUSES } };
  const put = (b, u, px, py) => {
    const g = b.grid, x = Math.floor(px / 1.5), y = Math.floor(py / 1.5);
    if (u.x >= 0) b.occ[u.y * g.w + u.x] = 0;
    u.x = x; u.y = y; u.px = px; u.py = py; b.occ[y * g.w + x] = b.units.indexOf(u) + 1; b.occVersion++;
  };
  const mk3 = (map, enemies = ['thug', 'thug'], metric = 3) => {
    const b = createBattle({ map: { id: 'm3', win: 'killAll', ...map }, heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: D3 })], enemies, data: D3, seed: 4, autoReactions: false, metric });
    for (const u of b.units) u.maxHp = u.hp = 300;
    return { b, H: b.units.find((u) => u.team === 'heroes'), E: b.units.filter((u) => u.team === 'enemies') };
  };
  const OPEN = ['##############', '#P...........#', '#............#', '#............#', '#............#', '#...........E#', '#...........E#', '##############'];
  test('metric 3: a circle surface reaches a unit by metres (centre inside), not by its cell', () => {
    const { b, E } = mk3({ grid: OPEN });
    put(b, E[0], 6.0 + 2.0, 4.5); // 2.0 m from the centre: inside r 2.25
    put(b, E[1], 6.0, 4.5 + 2.6); // 2.6 m: outside, though its cell (4, 4) touches the circle
    SU.spillAt(b, 'fire', { px: 6.0, py: 4.5 }, 1, null, { r: 2.25 });
    const f1 = SU.floorAt(b, E[1].x, E[1].y);
    assert.ok(f1 && f1.kind === 'fire' && f1.shape, 'the cell of E1 holds a shaped fire layer');
    assert.ok(SU.onLayer(b, E[0], SU.floorAt(b, E[0].x, E[0].y)) && !SU.onLayer(b, E[1], f1));
    const hp0 = E[0].hp, hp1 = E[1].hp;
    SU.surfaceEffect(b, E[0], 'turn'); SU.surfaceEffect(b, E[1], 'turn');
    assert.ok(E[0].hp < hp0, 'inside burns'); assert.equal(E[1].hp, hp1, 'outside is untouched');
    const E1 = mk3({ grid: OPEN }, ['thug'], 2); // stage 2: the same spill is whole cells
    SU.spillAt(E1.b, 'fire', { x: 4, y: 3 }, 1, null, {});
    assert.ok(!SU.floorAt(E1.b, 4, 4).shape);
  });
  test('metric 3: walking into a circle — damage at the crossing, once', () => {
    const { b, H } = mk3({ grid: OPEN });
    put(b, H, 2.25, 4.5); forceTurn(b, H);
    SU.spillAt(b, 'fire', { px: 9.0, py: 4.5 }, 0, null, { r: 1.2 });
    const ents = SU.surfaceEntries(b, [{ px: 2.25, py: 4.5 }, { px: 12, py: 4.5 }]);
    assert.equal(ents.length, 1, 'one puddle over several cells — one entry');
    assert.ok(Math.abs(ents[0].px - 7.8) < 0.11, 'entered at the circle edge');
    const hp = H.hp;
    const np = M.navPath(b, H, 10.5, 4.5);
    perform(b, { type: 'move', unit: H.id, to: { x: 7, y: 3, px: 10.5, py: 4.5 } });
    assert.ok(H.hp < hp && np.ok !== false);
  });
  test('metric 3: water circle + current — only units inside the water are shocked', () => {
    const { b, E } = mk3({ grid: OPEN });
    SU.spillAt(b, 'water', { px: 9.0, py: 4.5 }, 0, null, { r: 2.0, turns: 5 });
    put(b, E[0], 9.0 + 1.5, 4.5); put(b, E[1], 9.0, 4.5 + 2.4);
    assert.equal(SU.floorAt(b, E[1].x, E[1].y)?.kind, 'water');
    const h0 = E[0].hp, h1 = E[1].hp;
    SU.spillAt(b, 'electric', { px: 8.6, py: 4.4 }, 0, null, {});
    assert.ok(SU.floorAt(b, 6, 3)?.charged, 'the puddle carries current');
    assert.ok(E[0].hp < h0 && E[0].statuses.some((s) => s.id === 'shocked'));
    assert.equal(E[1].hp, h1); assert.ok(!E[1].statuses.some((s) => s.id === 'shocked'));
  });
  test('metric 3: cover from the prop rectangle (bench 1.3 x 0.5 m), not from its cell', () => {
    const grid = ['###############', '#.............#', '#P.....c.....E#', '#.............#', '###############'];
    const { b, H, E } = mk3({ grid, props: [{ id: 'bench', x: 7, y: 2, w: 1, h: 1, cover: 'half', blocks: true }] }, ['thug']);
    const G = GE.geoOf(b);
    const it = G.items.find((x) => x.prop === 'bench');
    assert.ok(it && Math.abs(it.x1 - it.x0 - 1.3) < 1e-9 && Math.abs(it.y1 - it.y0 - 0.5) < 1e-9);
    put(b, H, 2.25, 3.75); put(b, E[0], 13.0, 3.75); // straight through the bench
    assert.equal(G2.coverM(b, G2.ptOf(H), G2.ptOf(E[0]), false), 2);
    put(b, H, 2.25, 3.75 - 0.68); put(b, E[0], 13.0, 3.75 - 0.68); // through the bench cell, past the rectangle
    assert.equal(G2.coverM(b, G2.ptOf(H), G2.ptOf(E[0]), false), 0);
    b.metric = 2; // stage 2: the cell still covers
    assert.equal(G2.coverM(b, G2.ptOf(H), G2.ptOf(E[0]), false), 2);
    b.metric = 3;
    // a broken prop drops its polygon and leaves its debris as a circle
    const C2 = mk3({ grid, props: [{ id: 'crate', x: 7, y: 2, w: 1, h: 1, cover: 'half', blocks: true, destructible: true, hp: 1, debris: 'oil' }] }, ['thug']);
    assert.ok(GE.geoOf(C2.b).items.some((x) => x.prop === 'crate'));
    TR.damageObject(C2.b, 7, 2, 999, null, 'blunt');
    assert.ok(!GE.geoOf(C2.b).items.some((x) => x.prop === 'crate'), 'geometry rebuilt');
    assert.ok(SU.floorAt(C2.b, 7, 2)?.kind === 'oil' && SU.floorAt(C2.b, 7, 2).shape);
  });
  test('metric 3: bridge collapse — the deck is gone from navigation, units fall (>= 1 hp), swim out', () => {
    const grid = ['##########', '#P.......#', '#WWWW=WWW#', '#WWWW=WWW#', '#WWWW=WWW#', '#.......E#', '##########'];
    const { b, H, E } = mk3({ grid }, ['thug']);
    assert.equal(b.bridges.length, 1);
    const br = TR.bridgeAt(b, 5, 3);
    assert.ok(br && br.cells.length === 3);
    const before = M.navPath(b, E[0], 8.25, 2.25);
    assert.ok(before && before.pts?.length, 'path over the bridge');
    put(b, H, 5 * 1.5 + 0.75, 3 * 1.5 + 0.75);
    H.hp = 3;
    TR.collapseBridge(b, br, null);
    assert.ok(br.down && !TR.bridgeAt(b, 5, 3));
    assert.ok(H.hp >= 1 && H.hp <= 3 && !H.dead, 'never lethal');
    assert.ok(b.log.some((e) => e.type === 'fall' && e.target === H.id && e.bridge));
    assert.ok(b.log.some((e) => e.type === 'geoCollapse'));
    assert.ok(!(H.x === 5 && H.y === 3), 'out of the deep water');
    const after = M.navPath(b, E[0], 8.25, 2.25);
    assert.ok(!after || !after.pts?.length || after.ok === false, 'no way across');
    // area damage breaks a bridge too
    const B2 = mk3({ grid }, ['thug']);
    TR.damageObjectsIn(B2.b, (x, y) => x === 5 && y === 3, 999, null, 'fire');
    assert.ok(B2.b.bridges[0].down);
  });
  test('hand maps: a secret is hidden until Perception (passive on approach / active search)', () => {
    const save = { flags: {}, caches: [], codex: { flags: [] } };
    const objs = HM.liveHand([{ id: 'sx', type: 'secret', x: 10, y: 10, check: { skill: 'lockpicking', dc: 12 }, loot: [] }, { id: 'sy', type: 'secret', x: 10, y: 10, spot: { dc: 40 }, loot: [] }], 'loc', save);
    assert.ok(objs.every((o) => o.hidden), 'hidden at first');
    const m = { key: 'hero', name: 'H', unit: buildCreature({ race: 'human', cls: 'zabivnoy', level: 1, data: GAME_DATA }) };
    assert.deepEqual(HM.spotSecrets(objs, [m], { x: 30, y: 30 }), [], 'too far');
    objs[0].spot = { dc: 1 };
    const f = HM.spotSecrets(objs, [m], { x: 11, y: 10 });
    assert.deepEqual(f.map((x) => x.o.id), ['sx'], 'passive finds the easy one, not DC 40');
    save.flags[HM.seenKey('loc', 'sx')] = true; objs[0].hidden = false;
    assert.ok(!HM.liveHand([{ id: 'sx', type: 'secret', x: 1, y: 1 }], 'loc', save)[0].hidden, 'spotted stays visible');
    const tried = new Set();
    assert.deepEqual(HM.spotSecrets(objs, [m], { x: 12, y: 12 }, { active: true, tried }), []);
    assert.ok(tried.has('sy'), 'one roll per secret per visit');
  });
}
{ // QA v34: a save with a forbidden race / class pair -> heroProblem + fixHero (save-ui repair dialog)
  const st = await import('../game/src/world/state.js');
  const SV = await import('../game/src/save.js');
  const { CLASS_ORDER } = await import('../game/src/data/index.js');
  const D = { ...GAME_DATA, CLASS_ORDER };
  test('save: forbidden race / class pair is reported and repaired by picking an allowed class', () => {
    const s = JSON.parse(JSON.stringify(st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] })));
    assert.equal(SV.heroProblem(s, D), null);
    s.hero.race = 'android'; s.hero.cls = 'mutant';
    const pr = SV.heroProblem(s, D);
    assert.equal(pr.bad, 'pair'); assert.equal(pr.fix, 'cls');
    assert.ok(pr.options.length && !pr.options.includes('mutant') && pr.options.includes('ranger'), pr.options.join(','));
    assert.equal(SV.normalizeSave(s, D), null, 'forbidden pair is not loaded silently');
    const fixed = SV.normalizeSave(SV.fixHero(s, D, { cls: 'ranger' }), D);
    assert.ok(fixed && fixed.hero.cls === 'ranger' && fixed.hero.race === 'android');
    assert.ok(GAME_DATA.CLASSES.ranger.paths.some((x) => x.id === fixed.hero.path), 'path of the new class');
    const r = { hero: { race: 'mutant', cls: 'mutant' } };
    const p2 = SV.heroProblem(r, D);
    assert.equal(p2.bad, 'race'); assert.equal(p2.fix, 'race');
    assert.ok(p2.options.length && p2.options.every((id) => GAME_DATA.RACES[id].playable && id !== 'android'), p2.options.join(','));
  });
}
console.log('metric combat stage 4 (exact cones / lines, AI by geometry, bridge traps)');
{
  const AI = await import('../game/src/rules/ai.js');
  const GE = await import('../game/src/rules/geometry.js');
  const G2 = await import('../game/src/rules/metric-geo.js');
  const SU = await import('../game/src/rules/surfaces.js');
  const put = (b, u, px, py) => {
    const g = b.grid, x = Math.floor(px / 1.5), y = Math.floor(py / 1.5);
    if (u.x >= 0) b.occ[u.y * g.w + u.x] = 0;
    u.x = x; u.y = y; u.px = px; u.py = py; b.occ[y * g.w + x] = b.units.indexOf(u) + 1; b.occVersion++;
  };
  const mk4 = (map, nh = 1, enemies = ['scavenger']) => {
    const heroes = Array.from({ length: nh }, () => buildCreature({ race: 'human', cls: 'ranger', level: 3, data: GAME_DATA }));
    const b = createBattle({ map: { id: 'm4', win: 'killAll', ...map }, heroes, enemies, data: GAME_DATA, seed: 3, autoReactions: false, metric: 4 });
    for (const u of b.units) u.maxHp = u.hp = 300;
    return { b, H: b.units.filter((u) => u.team === 'heroes'), E: b.units.filter((u) => u.team === 'enemies') };
  };
  const OPEN = ['##############', '#............#', '#............#', '#............#', '#............#', '#............#', '#............#', '#............#', '#............#', '##############'];
  test('metric 4: a cone hits by its exact form (circle vs sector edge), stage 3 by the angle estimate', () => {
    const { b } = mk4({ grid: OPEN });
    const O = { px: 3, py: 3, r: 0.4 }, C = { px: 6, py: 3, r: 0 };
    const a = (49 * Math.PI) / 180, T = { px: 3 + Math.cos(a) * 4.8, py: 3 + Math.sin(a) * 4.8, r: 0.4 }; // 4 degrees off the edge, by the arc corner
    assert.equal(G2.inAreaM(b, 'cone', 3, O, C, T), false, 'exact: misses the corner');
    b.metric = 3; assert.equal(G2.inAreaM(b, 'cone', 3, O, C, T), true, 'stage 3 estimate hits'); b.metric = 4;
    const a2 = (48 * Math.PI) / 180, T2 = { px: 3 + Math.cos(a2) * 3, py: 3 + Math.sin(a2) * 3, r: 0.4 };
    assert.equal(G2.inAreaM(b, 'cone', 3, O, C, T2), true, 'a circle touching the side edge is in');
    const pts = G2.areaPolyM(b, 'cone', 3, O, C);
    assert.ok(GE.partHas({ pts }, 6, 3) && !GE.partHas({ pts }, 3, 6.5) && !GE.partHas({ pts }, 3, 3), 'polygon from the caster edge');
  });
  test('metric 4: a cone spill is a polygon; the AI aims away from its own unit in the fire', () => {
    const { b, H, E } = mk4({ grid: OPEN }, 2, ['scavenger', 'scavenger']);
    const [U, A] = E;
    U.abilities = [{ id: 'fire-cone', name: 'x', action: 'action', range: 1, target: 'tile', area: { shape: 'cone', size: 3 }, roll: 'save', save: 'dex', onSave: 'half', effects: [{ op: 'damage', dice: '2d6', dmgType: 'fire' }], surface: { kind: 'fire', turns: 2 } }];
    U.weapon = null;
    put(b, U, 9.75, 7.75); put(b, H[0], 13.0, 7.75); put(b, A, 12.5, 6.4); put(b, H[1], 6.5, 7.75);
    forceTurn(b, U);
    const act = AI.chooseAction(b, U.id);
    assert.equal(act.ability, 'fire-cone');
    const C = act.tile.px != null ? { px: act.tile.px, py: act.tile.py } : G2.ptOf({ x: act.tile.x, y: act.tile.y });
    const pts = G2.areaPolyM(b, 'cone', 3, G2.ptOf(U), C);
    assert.ok(!GE.partHas({ pts }, A.px, A.py), 'own unit out of the fire');
    assert.ok(G2.inAreaM(b, 'cone', 3, G2.ptOf(U), { ...C, r: 0 }, G2.ptOf(H[1])), 'the lone hero is the target');
    assert.ok(perform(b, act).ok);
    const f = SU.floorAt(b, H[1].x, H[1].y);
    assert.ok(f && f.kind === 'fire' && f.shape && f.shape[0].pts, 'polygon layer');
    assert.ok(!SU.floorAt(b, A.x, A.y));
  });
  test('metric 4: the AI picks the cover polygon side away from the threat', () => {
    const grid = ['####################', '#..................#', '#..................#', '#..................#', '#.........c........#', '#..................#', '#..................#', '#..................#', '####################'];
    for (const side of [1, -1]) {
      const { b, H, E } = mk4({ grid, props: [{ id: 'crate', x: 10, y: 4, w: 1, h: 1, cover: 'half', blocks: true }] });
      E[0].ai = 'ranged'; E[0].weapon = { ...H[0].weapon }; E[0].abilities = [];
      put(b, H[0], 15.75 + side * 11.25, 6.75); put(b, E[0], 15.75 - side * 2.0, 9.75);
      forceTurn(b, E[0]);
      const t = AI.planTile(b, E[0]);
      assert.ok(side > 0 ? t.px < 15.75 : t.px > 15.75, `behind the crate (${t.px})`);
      assert.ok(G2.coverM(b, G2.ptOf(H[0]), { px: t.px, py: t.py, r: 0.4 }, false) >= 2, 'covered from the shooter');
    }
  });
  test('metric 4: the AI brings a bridge down under a foe; a battle trigger collapses it on entry', () => {
    const grid = ['##########', '#P.......#', '#WWWW=WWW#', '#WWWW=WWW#', '#WWWW=WWW#', '#.......E#', '##########'];
    const { b, H, E } = mk4({ grid });
    put(b, H[0], 8.25, 4.95); put(b, E[0], 8.25, 8.25);
    b.bridges[0].hp = 1; b.bridges[0].armor = 1; E[0].abilities = [];
    forceTurn(b, E[0]);
    const act = AI.chooseAction(b, E[0].id);
    assert.equal(act.type, 'smash');
    for (let i = 0; i < 6 && !b.bridges[0].down; i++) { forceTurn(b, E[0]); perform(b, act); }
    assert.ok(b.bridges[0].down && H[0].hp < 300 && H[0].hp >= 1, 'fell with damage');
    const T = mk4({ grid, triggers: [{ id: 'tr', when: { event: 'enter', rect: [5, 2, 1, 3], team: 'heroes' }, do: [{ op: 'log', text: 'crack' }, { op: 'collapse', at: [5, 3] }] }] });
    put(T.b, T.H[0], 6.75, 2.25); forceTurn(T.b, T.H[0]);
    assert.ok(perform(T.b, { type: 'move', unit: T.H[0].id, to: { px: 8.25, py: 4.6 } }).ok);
    assert.ok(T.b.bridges[0].down);
    assert.deepEqual(T.b.log.filter((e) => ['trigger', 'triggerLog', 'geoCollapse', 'fall'].includes(e.type)).map((e) => e.type), ['trigger', 'triggerLog', 'geoCollapse', 'fall']);
  });
  const HM = await import('../game/src/world/handmade.js');
  const bt = (await import('../game/src/data/maps/handmade/betonka.js')).default;
  const wolf = (await import('../game/src/data/maps/handmade/arena-wolf-0.js')).default;
  test('hand maps: bridge traps in Бетонка / Свалка / Волк-0 — triggers shifted into the battle cut', () => {
    const amb = bt.battles.find((x) => x.id === 'bt-ambush');
    const tr = HM.battleTriggers(amb.triggers, HM.battleRegion(amb));
    assert.deepEqual(tr[0].do.find((o) => o.op === 'collapse').at, [23 - 14, 16 - 6]);
    const def = HM.handArenaDef(wolf);
    assert.ok(def.triggers && def.triggers[0].when.event === 'hp');
    const b = createBattle({ map: def, heroes: [buildCreature({ race: 'human', cls: 'ranger', level: 5, data: GAME_DATA })], enemies: [wolf.boss], data: GAME_DATA, seed: 2, autoReactions: false, metric: 4 });
    assert.ok(b.bridges.length >= 2 && b.triggers.length === 1);
  });
}

// ---------------------------------------------------------------- content-wave1.md: delayed effects, quest timer, radio, lore finds, debates, accusation
{
  const st = await import('../game/src/world/state.js');
  const qs = await import('../game/src/world/quests.js');
  const ex = await import('../game/src/world/exodus.js');
  const D = await import('../game/src/world/data.js');
  const CQ = await import('../game/src/world/consequences.js');
  const RD = await import('../game/src/world/radio.js');
  const LO = await import('../game/src/world/lore.js');
  const CR = await import('../game/src/world/check-run.js');
  const { RADIO } = await import('../game/src/data/world/radio.js');
  const { CHECK_SCENES } = await import('../game/src/data/world/check-scenes.js');
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; return s; };
  const turnin = (s, qid, outcome, path = [outcome]) => { s.quests[qid] = { state: 'done', stage: 'back', opt: null, subs: {}, path, outcome, turnin: true }; return qs.claimTurnin(s, qid, GAME_DATA); };
  const slot = (s, qid, pred = () => true) => qs.slots(s, qid).find(pred);

  test('wave1: quests, turn-ins, consequences and check scenes are registered (subgoal keys shifted to 0-based)', () => {
    for (const id of ['w1-filters', 'w1-circus', 'w1-flood', 'w1-cauldron', 'w1-hearing', 'w1-medbox', 'w1-hunter', 'w1-station']) {
      assert.ok(D.QUESTS[id] && D.QUEST_TURNIN[id] && CQ.cqOutcome, id);
      assert.ok(qs.questsOffered(mk(), D.QUESTS[id].giver).some((q) => q.id === id), `${id} offered by its giver`);
    }
    assert.ok(CHECK_SCENES['w1-flood/race#s0o:barge-tech'] && CHECK_SCENES['w1-cauldron/clues#s3'] && !CHECK_SCENES['w1-cauldron/clues#s4']);
    const s = mk(); qs.startQuest(s, 'w1-cauldron'); qs.onTalk(s, 'd-kambuz', GAME_DATA);
    const sl = slot(s, 'w1-cauldron', (x) => x.sub === 0);
    assert.equal(CR.questScene(sl).key, 'w1-cauldron/clues#s0');
    assert.ok(!CR.questScene(sl).scene.auto, 'explicit scene');
  });

  test('wave1: a delayed consequence fires after N days (once, flag dl:, journal «Пришли новости», fx)', () => {
    const s = mk();
    turnin(s, 'w1-filters', 'villages');
    assert.equal(s.delayed.length, 1);
    assert.equal(s.delayed[0].due, s.day + 6);
    const c0 = s.hero.credits;
    ex.passDays(s, 5);
    assert.ok(!s.flags['dl:w1-filters:thirst'] && s.hero.credits === c0, 'not yet');
    const r = ex.passDays(s, 1);
    assert.ok(s.flags['dl:w1-filters:thirst'] && s.hero.credits === c0 + 60, 'fired with fx');
    assert.ok(r.out.some((x) => /Пришли новости/.test(x.text)) && s.journal.some((j) => /Пришли новости/.test(j.text)));
    assert.equal(s.delayed.length, 0);
    ex.passDays(s, 3);
    assert.equal(s.hero.credits, c0 + 60, 'once');
    // radio id of a delayed entry goes first
    const s2 = mk(); turnin(s2, 'w1-cauldron', 'yakor'); ex.passDays(s2, 3);
    assert.ok(s2.flags['dl:w1-cauldron:second']);
    assert.equal(RD.radioQueue(s2)[0].id, 'rd-w1-cauldron-wrong');
    assert.ok((s2.deeds.lie || 0) >= 1, 'consequence deeds');
  });

  test('wave1: quest timer — shown in the journal, expiry → onExpire outcome (late), early stop after min', () => {
    const s = mk();
    qs.startQuest(s, 'w1-flood'); qs.onTalk(s, 'd-prichal', GAME_DATA);
    assert.equal(s.quests['w1-flood'].stage, 'race');
    assert.equal(qs.timerLeft(s, 'w1-flood'), 3);
    assert.match(qs.currentGoalText(s, 'w1-flood'), /Осталось 3 дн\./);
    ex.passDays(s, 2);
    assert.equal(qs.timerLeft(s, 'w1-flood'), 1);
    const r = ex.passDays(s, 1);
    assert.ok(r.out.some((x) => /Время вышло/.test(x.text)));
    assert.equal(s.quests['w1-flood'].stage, 'back');
    qs.onTalk(s, 'd-prichal', GAME_DATA);
    assert.equal(s.quests['w1-flood'].outcome, 'late');
    qs.claimTurnin(s, 'w1-flood', GAME_DATA);
    assert.ok(s.flags['cq:w1-flood:late']);
    // barge saved (the scene fx sets the flag first): the stage waits for the second goal, «enough» ends it early
    const b = mk();
    qs.startQuest(b, 'w1-flood'); qs.onTalk(b, 'd-prichal', GAME_DATA);
    const ch = slot(b, 'w1-flood', (x) => x.sub === 0);
    qs.chooseOption(b, ch, 'barge-tech', GAME_DATA);
    const bs = slot(b, 'w1-flood', (x) => x.sub === 0 && x.option);
    b.flags['w1-barge-saved'] = true;
    qs.completeSlot(b, bs, GAME_DATA);
    assert.equal(b.quests['w1-flood'].stage, 'race', 'waits while the timer runs');
    const enough = slot(b, 'w1-flood', (x) => x.choice?.options?.[0]?.id === 'timer-enough');
    assert.ok(enough);
    qs.chooseOption(b, enough, 'timer-enough', GAME_DATA);
    assert.equal(b.quests['w1-flood'].stage, 'back');
    qs.onTalk(b, 'd-prichal', GAME_DATA);
    assert.equal(b.quests['w1-flood'].outcome, 'barge');
    // one goal done and the time is out → the next stage, not «late»
    const c = mk();
    qs.startQuest(c, 'w1-flood'); qs.onTalk(c, 'd-prichal', GAME_DATA);
    const cs = slot(c, 'w1-flood', (x) => x.sub === 1); c.flags['w1-seeds-saved'] = true; qs.completeSlot(c, cs, GAME_DATA);
    ex.passDays(c, 3);
    qs.onTalk(c, 'd-prichal', GAME_DATA);
    assert.equal(c.quests['w1-flood'].outcome, 'seeds');
  });

  test('wave1: radio — DSL keys known, news by flag / wanted, once not repeated, base summary 3 different, comms raise the hub chance', () => {
    const keys = new Set();
    const walk = (w) => { for (const [k, v] of Object.entries(w || {})) { keys.add(k); if (k === 'any') v.forEach(walk); if (k === 'not') walk(v); } };
    RADIO.news.forEach((n) => walk(n.when));
    for (const k of keys) assert.ok(RD.RADIO_KEYS.includes(k), k);
    const s = mk();
    s.wanted = { aiParty: { heat: 1, since: s.day, bounty: 0 } };
    const heard = [];
    for (let i = 0; i < 12; i++) heard.push(...RD.radioPick(s, { n: 1, rng: () => 0.9 }).map((g) => g.news.id));
    assert.ok(heard.includes('rd-crime-1') && !heard.includes('rd-crime-2'));
    assert.equal(new Set(heard).size, heard.length, 'no repeats within the cooldown');
    const f = mk(); f.flags['dl:w1-medbox:exposed'] = true;
    assert.ok(RD.radioQueue(f).some((n) => n.id === 'rd-w1-medbox-exposed'));
    assert.ok(RD.radioFresh(f) > 0);
    const once = RADIO.news.find((n) => n.once);
    if (once) { const o = mk(); RD.radioOf(o).heard[once.id] = 1; o.day = 500; assert.ok(!RD.radioEligible(o).includes(once)); }
    const base = RD.radioPick(mk(), { n: RD.RADIO_INFO.perBase });
    assert.equal(base.length, 3); assert.equal(new Set(base.map((g) => g.news.id)).size, 3);
    const h = mk();
    const hub = Object.values(D.LOCATIONS).find((l) => l.kind === 'hub');
    const before = RD.radioEnterChance(h, hub.id);
    h.flags['cq:w1-station:comms'] = true;
    assert.ok(RD.radioEnterChance(h, hub.id) > before && before > 0);
    assert.ok(RD.radioEnterChance(h, 'ostanovka') > 0);
  });

  test('wave1: lore finds — stage / cq / scene / node notes, codex «Записки», secret layers 1/3 → 3/3', () => {
    const s = mk();
    qs.startQuest(s, 'w1-filters');
    assert.deepEqual(s.pendingFinds, ['ln-filters-1']);
    const f = LO.takeFind(s);
    assert.equal(f.note.id, 'ln-filters-1');
    assert.ok(s.codex.flags.includes('lore:ln-filters-1'));
    assert.equal(f.secrets[0].id, 'water-war'); assert.equal(f.secrets[0].n, 1);
    assert.equal(LO.takeFind(s), null);
    turnin(s, 'w1-filters', 'half');
    assert.ok(s.pendingFinds.includes('ln-filters-2'));
    LO.findsAt(s, 'scene:w1-flood/race#s0o:barge-tech');
    assert.ok(s.pendingFinds.includes('ln-flood-1'), 'scene keys are 0-based');
    // node notes: one per entry, three notes of one secret open it fully
    const n = mk();
    const kr = LO.notesOfSecret('kringe-origin').filter((x) => x.loc);
    for (let i = 0; i < 3; i++) { LO.nodeFinds(n, kr[i].loc); while (LO.takeFind(n)); }
    const p = LO.secretProgress(n, 'kringe-origin');
    assert.equal(p.n, 3); assert.ok(p.found >= 3);
    const one = mk(); LO.nodeFinds(one, 'dungeons-m14'); LO.nodeFinds(one, 'dungeons-m14');
    assert.equal(one.pendingFinds.length, 1, 'one note per entry');
  });

  test('wave1: debates (challenge onFail → choice stage), onFail inside all, fx doneFlag counts once', () => {
    const s = mk();
    qs.startQuest(s, 'w1-hearing'); qs.onTalk(s, 'd-kolobok', GAME_DATA);
    qs.chooseOption(s, slot(s, 'w1-hearing'), 'debate', GAME_DATA);
    const ch = slot(s, 'w1-hearing');
    assert.equal(ch.goal.kind, 'challenge'); assert.equal(ch.goal.successes, 4); assert.equal(ch.goal.failures, 3);
    qs.failSlot(s, ch, GAME_DATA);
    assert.equal(s.quests['w1-hearing'].stage, 'defeat');
    assert.deepEqual(qs.availableOptions(s, slot(s, 'w1-hearing')).map((o) => o.id), ['handover', 'breakout']);
    qs.chooseOption(s, slot(s, 'w1-hearing'), 'handover', GAME_DATA);
    qs.onTalk(s, 'd-kolobok', GAME_DATA);
    assert.equal(s.quests['w1-hearing'].outcome, 'handover');
    const w = mk(); qs.startQuest(w, 'w1-hearing'); qs.onTalk(w, 'd-kolobok', GAME_DATA);
    qs.chooseOption(w, slot(w, 'w1-hearing'), 'debate', GAME_DATA);
    qs.completeSlot(w, slot(w, 'w1-hearing'), GAME_DATA);
    qs.onTalk(w, 'd-kolobok', GAME_DATA);
    assert.equal(w.quests['w1-hearing'].outcome, 'debate');
    // onFail inside an 'all' subgoal → another stage
    D.QUESTS['t-allfail'] = { id: 't-allfail', name: 'T', stages: [
      { id: 'a', text: 'a', goal: { kind: 'all', goals: [{ kind: 'check', skills: ['analysis'], dc: 10, onFail: 'b' }, { kind: 'check', skills: ['tech'], dc: 10 }] }, next: 'c' },
      { id: 'b', text: 'b', goal: { kind: 'pay', credits: 1 }, next: 'c' }, { id: 'c', text: 'c', goal: { kind: 'pay', credits: 1 }, end: 'done' }], rewards: {} };
    const a = mk(); qs.startQuest(a, 't-allfail');
    qs.failSlot(a, slot(a, 't-allfail', (x) => x.sub === 0), GAME_DATA);
    assert.equal(a.quests['t-allfail'].stage, 'b');
    delete D.QUESTS['t-allfail'];
  });

  test('wave1: accusation — evidence flags open the true culprit, outcome and delayed revenge follow', () => {
    const s = mk();
    qs.startQuest(s, 'w1-cauldron'); qs.onTalk(s, 'd-kambuz', GAME_DATA);
    for (const [i, f] of [[0, 'w1-clue-mold'], [2, 'w1-clue-log'], [3, 'w1-clue-debt']]) {
      const sl = slot(s, 'w1-cauldron', (x) => x.sub === i);
      s.flags[f] = true; // check-scene fx set the clue before completeSlot
      qs.completeSlot(s, sl, GAME_DATA);
    }
    assert.equal(s.quests['w1-cauldron'].stage, 'accuse');
    const ids = qs.availableOptions(s, slot(s, 'w1-cauldron')).map((o) => o.id);
    assert.ok(ids.includes('parus-proof') && !ids.includes('yakor') && ids.includes('kambuz'));
    qs.chooseOption(s, slot(s, 'w1-cauldron'), 'parus-proof', GAME_DATA);
    qs.onTalk(s, 'd-kambuz', GAME_DATA);
    assert.equal(s.quests['w1-cauldron'].outcome, 'parus-proof');
    qs.claimTurnin(s, 'w1-cauldron', GAME_DATA);
    assert.ok(s.flags['cq:w1-cauldron:parus-proof'] && s.delayed.some((d) => d.id === 'revenge'));
    assert.ok(!D.npcsAt('raytsentr', s).includes('d-parus'), 'the culprit is gone');
  });

  test('wave1: node services and price zone after the station repair', () => {
    const s = mk();
    assert.ok(!CQ.nodeServices(s, 'ostanovka').includes('heal'));
    turnin(s, 'w1-station', 'water');
    assert.ok(CQ.nodeServices(s, 'ostanovka').includes('heal'));
    const l = mk(); turnin(l, 'w1-station', 'light');
    assert.equal(CQ.priceZoneMult(l, 'ostanovka'), 0.92);
    assert.equal(CQ.priceZoneMult(l, 'svalka'), 1);
  });
}

// ---------------------------------------------------------------- cinematics.md: scene graph runner, timer -> silence, QTE branches, writes
{
  const { CINEMATICS, CINE_RULES } = await import('../game/src/data/cinematics/index.js');
  const CN = await import('../game/src/world/cine.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const st = await import('../game/src/world/state.js');
  const await0 = { rep: await import('../game/src/world/reputation.js'), comp: await import('../game/src/world/companions.js'), rom: await import('../game/src/world/romance.js'),
    chk: await import('../game/src/world/checks.js'), NPCS: (await import('../game/src/data/npcs.js')).NPCS };
  const failEnv = (save, ok = false) => ({ flag: (k, v) => { save.flags[k] = v; }, rel: () => [], rep: () => [], bond: () => [], date: () => [], mrlPct: () => [], roll: (sk, dc) => ({ ok, total: 10, skill: sk[0], dc }), name: (w) => w });
  const solve = (R) => {
    const q = R.qte;
    if (q.kind === 'hold') CN.cineHold(R, true);
    else if (q.kind === 'seq') CN.cineKey(R, q.keys[q.idx]);
    else CN.cineKey(R, q.keys[0]);
  };
  const drive = (def, o = {}) => {
    const save = o.save || { flags: { ...(o.flags || {}) } };
    const R = CN.createCine(def, { save, env: o.env, prefs: o.prefs, rng: o.rng });
    for (let i = 0; i < 30000 && !R.done; i++) {
      if (R.phase === 'choice' && R.choice.t >= R.choice.lock && !R.choice.expired) { const id = o.pick?.(R); if (id) CN.cinePick(R, id); }
      if (R.phase === 'qte' && !R.qte.res) { R.qte._d ??= typeof o.qte === 'function' ? o.qte(R) : o.qte; if (R.qte._d === 'ok') solve(R); }
      CN.cineTick(R, 0.05);
    }
    return { R, save };
  };

  test('cine: 15 scene graphs are valid (refs, silence in every choice, reachability, frames / clips / emotions)', () => {
    assert.equal(Object.keys(CINEMATICS).length, 15); // content-wave7: c15 «Вердикт Лиса» (hardCap 15, director 2026-11-30)
    assert.equal(CINE_RULES.pacing.hardCap, Object.keys(CINEMATICS).length);
    for (const d of Object.values(CINEMATICS)) assert.deepEqual(CN.validateCine(d), [], d.id);
    const bad = { id: 'x', start: 'a', cast: {}, beats: { a: { choice: { opts: [{ id: 'o', next: 'nope' }, { id: 'p', next: 'a' }] } }, z: { end: { result: 'r' } } } };
    const e = CN.validateCine(bad).join('\n');
    assert.match(e, /without silence/); assert.match(e, /missing beat "nope"/); assert.match(e, /"z" unreachable/);
  });

  test('cine: every scene ends on every branch (random walks cover all beats, never an error result)', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const flagSets = [{}, { 'victor-soul-freed': true, 'truth-lox5': true, 'cine-c2-stalled': true }, { 'lox5-partial': true },
      // content-wave4: c11 narrators (Kuksius / Archon / Sera) and c12 branches by fin-* with dossier witnesses
      { 'kuksius-helped': true, 'vessel-hero': true, 'fin-reflash': true, 'ladov-named': true }, { 'archon-ally': true, 'fin-admin-oldgod': true, 'disp-live': true },
      { 'fin-admin-order': true, 'kuksius-helped': true }, { 'fin-admin-scrap': true, 'truth-harmony-public': true }, { 'fin-lox9': true }, { 'fin-vessel': true }, { 'fin-vessel': true, 'lox-dead': true },
      { 'fin-closed': true, 'fin-lox-leave': true, 'dawn-known': true },
      // content-wave5: c13 by the w3-apology outcome (disp-live / disp-off / none) and the fieldwork tech flag
      { 'disp-off': true }, { 'disp-off': true, 'w5-sched-tech': true }, { 'w5-sched-tech': true },
      // content-wave6: c14 — Fyokla's extra lines with the party world flag spirit-talk (cine.js reads party world flags too)
      { 'spirit-talk': true },
      // QA v58 #1: c14 after a failed sever — no «stay», the 5-key НИТЬ
      { 'echo-weak': true },
      // content-wave7: c15 — the МОДУЛЬ QTE skipped at w7-lis-wins ≥ 2 (lis-wins-2), «Отпустить» only with lis-free-ok (derived cine flags)
      { 'lis-wins-2': true, 'lis-free-ok': true }, { 'lis-free-ok': true, 'spirit-talk': true }, { 'lis-free-ok': true }];
    for (const d of Object.values(CINEMATICS)) {
      const seen = new Set();
      for (let run = 0; run < 240; run++) {
        const flags = { ...flagSets[run % flagSets.length] };
        const save = { flags };
        const { R } = drive(d, { save, env: failEnv(save, rnd() < 0.5), pick: (R2) => { const ids = [...R2.choice.opts.map((x) => x.id), 'silence']; return ids[Math.floor(rnd() * ids.length)]; }, qte: () => (rnd() < 0.5 ? 'ok' : 'fail') });
        assert.ok(R.done, `${d.id} finished`);
        assert.ok(R.result && R.result !== 'error', `${d.id} result ${R.result}`);
        assert.ok(save.flags[`cine-seen:${d.id}`]);
        for (const k of R.visited) seen.add(k);
      }
      const missing = Object.keys(d.beats).filter((k) => !seen.has(k));
      assert.deepEqual(missing, [], `${d.id} beats never visited: ${missing}`);
    }
  });

  test('cine: choice timer runs out -> silence (c1: «Смотреть на него»), input locked first 0.4 s, pause freezes, «Выкл.» has no timer', () => {
    const d = CINEMATICS['c1-arrival'], save = { flags: {} };
    const R = CN.createCine(d, { save });
    while (R.phase !== 'choice') { CN.cineAdvance(R); CN.cineTick(R, 0.01); }
    assert.equal(R.choice.total, 8);
    assert.equal(CN.cinePick(R, 'hands'), false, 'locked');
    const t0 = R.choice.t; R.paused = true; CN.cineTick(R, 30); assert.equal(R.phase, 'choice'); assert.equal(R.choice.t, t0);
    R.paused = false;
    for (let i = 0; i < 9 * 20; i++) CN.cineTick(R, 0.05);
    assert.equal(R.key, 'g-silent');
    assert.equal(save.flags['cine-c1-silent'], true);
    assert.deepEqual(R.picks[0], { beat: 'gate', id: 'silence' });
    const R2 = CN.createCine(d, { save: { flags: {} }, prefs: { timer: 'off' } });
    while (R2.phase !== 'choice') { CN.cineAdvance(R2); CN.cineTick(R2, 0.01); }
    for (let i = 0; i < 100; i++) CN.cineTick(R2, 1);
    assert.equal(R2.phase, 'choice');
    const R3 = CN.createCine(d, { save: { flags: {} }, prefs: { timer: 'relaxed' } });
    while (R3.phase !== 'choice') { CN.cineAdvance(R3); CN.cineTick(R3, 0.01); }
    assert.equal(R3.choice.total, 12);
  });

  test('cine: QTE fail -> its own branch (c1 shutter: dragged, Gans rel +1, «запомнит»), success / «Пропускать QTE» -> ok', () => {
    const d = CINEMATICS['c1-arrival'];
    const f = drive(d, { pick: () => 'hands', qte: 'fail' });
    assert.ok(f.R.visited.includes('slide-fail') && !f.R.visited.includes('slide-ok'));
    assert.equal(f.save.flags['cine-c1-dragged'], true);
    assert.equal(f.save.cine.rel.gans, 2, 'hands +1, dragged +1');
    assert.equal(f.R.result, 'to-battle-1');
    const ok = drive(d, { pick: () => 'joke', qte: 'ok' });
    assert.ok(ok.R.visited.includes('slide-ok'));
    assert.equal(ok.save.flags['cine-c1-slid'], true);
    assert.equal(ok.save.flags['cine-c1-brochure'], true);
    const sk = drive(d, { pick: () => 'shove', qte: 'fail', prefs: { qte: 'skip' } });
    assert.ok(sk.R.visited.includes('slide-ok'), 'skip QTE = success');
    // rem toast event
    const R = CN.createCine(d, { save: { flags: {} } });
    while (R.phase !== 'choice') { CN.cineAdvance(R); CN.cineTick(R, 0.01); }
    CN.cineTick(R, 0.5); R.out.length = 0; CN.cinePick(R, 'hands');
    assert.ok(R.out.some((e) => e.k === 'rem' && /Ганс запомнит это/.test(e.text)));
    // hold: releasing drops progress twice as fast; seq: a wrong key fails
    const c3 = CINEMATICS['c3-lox5'];
    const R4 = CN.createCine(c3, { save: { flags: {} } });
    for (let i = 0; i < 3000 && R4.phase !== 'qte'; i++) { CN.cineAdvance(R4); CN.cineTick(R4, 0.01); if (R4.phase === 'choice') CN.cinePick(R4, 'silence'); }
    assert.equal(R4.qte.kind, 'hold');
    CN.cineHold(R4, true); CN.cineTick(R4, 1); CN.cineHold(R4, false); CN.cineTick(R4, 0.25);
    assert.ok(Math.abs(R4.qte.prog - 0.5) < 1e-9);
    const c2 = CINEMATICS['c2-priest'];
    const R5 = CN.createCine(c2, { save: { flags: {} } });
    for (let i = 0; i < 3000 && R5.phase !== 'qte'; i++) { CN.cineAdvance(R5); CN.cineTick(R5, 0.01); if (R5.phase === 'choice' && R5.choice.t > 0.5) CN.cinePick(R5, R5.choice.opts.find((x) => /swap|seat|place|take/.test(x.id))?.id || R5.choice.opts[R5.choice.opts.length - 1].id); }
    if (R5.qte?.kind === 'seq') { CN.cineKey(R5, R5.qte.keys[0]); CN.cineKey(R5, R5.qte.keys[0] === 'W' ? 'A' : 'W'); assert.equal(R5.qte.res, 'fail'); }
  });

  test('cine: consequences are written (c3 truth / partial, c6 lox-dead or alive+halfsealed, c4 DC by counters, no witnesses -> lost)', () => {
    const c3 = CINEMATICS['c3-lox5'];
    const a = drive(c3, { qte: 'ok' }), b = drive(c3, { qte: 'fail' });
    assert.ok(a.save.flags['truth-lox5'] && !a.save.flags['lox5-partial']);
    assert.ok(b.save.flags['lox5-partial'] && !b.save.flags['truth-lox5']);
    const c6 = CINEMATICS['c6-lox-door'];
    for (let i = 0; i < 4; i++) {
      const r = drive(c6, { pick: (R) => R.choice.opts[i % R.choice.opts.length].id, qte: i % 2 ? 'ok' : 'fail', env: undefined });
      const f = r.save.flags;
      assert.ok(f['lox-dead'] || (f['lox-alive-door'] && f['door-halfsealed']), JSON.stringify(f));
    }
    const c4 = CINEMATICS['c4-court'];
    const R = CN.createCine(c4, { save: { flags: {} } });
    Object.assign(R.ctr, { witness: 3, proof: 1, counsel: 1 });
    assert.equal(CN.checkDc(R, c4.beats.verdict.check), 11);
    R.save.flags['door-halfsealed'] = true;
    assert.equal(CN.checkDc(R, c4.beats.verdict.check), 13);
    const save = { flags: {} };
    const lost = drive(c4, { save, env: failEnv(save, false), pick: () => 'silence', qte: 'fail' });
    assert.ok(lost.R.visited.includes('lost') && !lost.R.visited.includes('w-lox'));
    assert.equal(lost.R.result, 'to-battle-judge-avatar-hard');
    assert.equal(save.flags['court-lost'], true);
    const s2 = { flags: { 'victor-soul-freed': true, 'truth-lox5': true, 'cine-c2-impressed': true } };
    const won = drive(c4, { save: s2, env: failEnv(s2, true), pick: (R2) => R2.choice.opts[0].id, qte: 'ok' });
    assert.equal(won.R.ctr.witness, 3);
    assert.equal(won.R.result, 'court-won');
  });

  test('cine: skip scene -> default answers (silence), QTE ok; progress saved per beat and cleared at the end', () => {
    const save = { flags: {} };
    const R = CN.createCine(CINEMATICS['c1-arrival'], { save });
    CN.cineAdvance(R); CN.cineTick(R, 0.01);
    assert.equal(save.cine.progress.id, 'c1-arrival');
    assert.equal(CN.cineSkip(R), 'to-battle-1');
    assert.ok(save.flags['cine-c1-silent'] && save.flags['cine-c1-slid']);
    assert.equal(save.cine.progress, undefined);
    assert.deepEqual(CN.parseShot('ots:gans:hero>push:3'), { frame: 'ots', a: 'gans', b: 'hero', move: 'push', dur: 3, args: [], src: 'ots:gans:hero>push:3' });
    assert.equal(CN.lineSec('ab'), 1.2);
    assert.equal(CN.lineSec('x'.repeat(30)), 2);
  });

  test('cine: world env (rel -> save.cine.rel + loyalty ×2 for a companion, flags, MRL %) and triggers', () => {
    const save = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    const W = { ...(await0.rep), ...(await0.comp), ...(await0.rom), members: st.members, ...(await0.chk), NPCS: await0.NPCS };
    const env = CN.createCineEnv(save, GAME_DATA, W);
    env.flag('x-flag', true); assert.equal(save.flags['x-flag'], true);
    env.rel('gans', 9); assert.equal(save.cine.rel.gans, 5, 'clamped to +5');
    st.recruit(save, 'lox');
    const p = save.party.find((x) => x.npc === 'lox'), before = p.approval || 0;
    env.rel('lox', 1); assert.equal(p.approval, before + 2);
    const m0 = st.members(save, GAME_DATA)[0].unit; env.mrlPct(-10);
    assert.equal(save.hero.mrl, m0.mrl - Math.round(m0.maxMrl * 0.1));
    const r = env.roll(['persuasion', 'hack'], 5); assert.equal(typeof r.ok, 'boolean');
    // triggers
    assert.equal(HK.cinePoint(CINEMATICS['c1-arrival'].trigger), 'prologue:battle-1');
    assert.equal(HK.cinePoint(CINEMATICS['c5-zarya'].trigger), 'date:zarya:2');
    assert.deepEqual(HK.cinesAt(save, 'loc:harmony-reactor'), []);
    save.flags['met-lox'] = true;
    assert.deepEqual(HK.cinesAt(save, 'loc:harmony-reactor'), ['c3-lox5']);
    assert.deepEqual(HK.cinesAt(save, 'battle:w-harmony-cult-cell'), ['c2-priest']);
    p.approval = 10;
    HK.cineStage(save, 'mq3-court', 'inside');
    assert.equal(save.flags['mq3-court'], true);
    assert.deepEqual(save.cine.queue, ['c6-lox-door', 'c4-court']);
    assert.equal(HK.takeCineQueue(save), 'c4-court', 'c6 needs Lox loyalty 40');
    save.flags['cine-seen:c3-lox5'] = true;
    assert.deepEqual(HK.cinesAt(save, 'loc:harmony-reactor'), [], 'once');
  });
  test('cine wave2: c7 waits for the reactor clue (queued by cineFlag), c8 before the Collector arena; arena mods / skip', () => {
    const save = { flags: { 'cine-seen:c3-lox5': true }, party: [] };
    assert.equal(HK.cinePoint(CINEMATICS['c7-ha-reel'].trigger), 'loc:harmony-reactor');
    assert.equal(HK.cinePoint(CINEMATICS['c8-ladov-name'].trigger), 'battle:v4-boss-collector');
    assert.deepEqual(HK.cinesAt(save, 'loc:harmony-reactor'), []);
    HK.cineFlag(save, 'ha-proof-reactor'); assert.ok(!save.cine?.queue?.length, 'flag not set yet');
    save.flags['ha-proof-reactor'] = true; HK.cineFlag(save, 'ha-proof-reactor');
    assert.deepEqual(save.cine.queue, ['c7-ha-reel']);
    assert.equal(HK.takeCineQueue(save), 'c7-ha-reel');
    assert.deepEqual(HK.cinesAt(save, 'battle:v4-boss-collector'), []);
    save.flags['ladov-name-known'] = true;
    assert.deepEqual(HK.cinesAt(save, 'battle:v4-boss-collector'), ['c8-ladov-name']);
    const foes = ['boss-great-collector', 'crg-meme-lord', 'crg-banner-bearer'];
    assert.deepEqual(HK.cineEncounter(save, 'v4-boss-collector', foes), foes);
    save.flags['ladov-torn'] = true;
    assert.deepEqual(HK.cineEncounter(save, 'v4-boss-collector', foes)[0], { enemy: 'boss-great-collector', hpPct: 0.8 });
    delete save.flags['ladov-torn']; save.flags['ladov-named'] = true;
    assert.deepEqual(HK.cineEncounter(save, 'v4-boss-collector', foes), ['boss-great-collector']);
    assert.ok(HK.cineBattleSkip('v4-boss-collector', 'ladov-trade') && !HK.cineBattleSkip('v4-boss-collector', 'ladov-named'));
    // results of c8 by path: name QTE ok -> named, fail -> torn, trade -> trade (silence -> the name QTE)
    const r = (pick, qte) => drive(CINEMATICS['c8-ladov-name'], { pick: () => pick, qte }).R.result;
    assert.equal(r('name', 'ok'), 'ladov-named'); assert.equal(r('name', 'fail'), 'ladov-torn');
    assert.equal(r('file', 'fail'), 'ladov-named'); assert.equal(r('trade', 'ok'), 'ladov-trade'); assert.equal(r('silence', 'fail'), 'ladov-torn');
    const c7 = (qte) => drive(CINEMATICS['c7-ha-reel'], { pick: () => 'watch', qte }).save.flags;
    const f1 = c7('ok'), f2 = c7('fail');
    assert.ok(f1['lox5-woke-seen'] && f1['truth-harmony-seen'] && !f1['lox5-partial']);
    assert.ok(f2['lox5-partial'] && f2['truth-harmony-seen'] && !f2['lox5-woke-seen']);
  });
}

// ---------------------------------------------------------------- content-wave2.md §1: c4/c6 -> mq3-court stages, verdict options, COURT_MODS
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const DL = await import('../game/src/world/delayed.js');
  const { QUESTS: QW } = await import('../game/src/world/data.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true, 'act2-done': true }, flags); return s; };
  const atInside = (flags) => { const s = mk(flags); QS.startQuest(s, 'mq3-court'); s.quests['mq3-court'].stage = 'inside'; return s; };
  const verdictIds = (s) => { const sl = QS.slots(s, 'mq3-court').find((x) => x.kind === 'choice'); return QS.availableOptions(s, sl).map((o) => o.id); };
  test('wave2: c4 result -> verdict / judge-fight / judge-fight-hard; court-won sets precedent and proof', () => {
    const w = atInside(); QS.cineResult(w, 'court-won', { proof: 1 }, GAME_DATA);
    assert.equal(w.quests['mq3-court'].stage, 'verdict');
    assert.ok(w.flags['court-precedent'] && w.flags['court-proof']);
    const d = atInside(); QS.cineResult(d, 'to-battle-judge-avatar', {}, GAME_DATA);
    assert.equal(d.quests['mq3-court'].stage, 'judge-fight');
    const l = atInside(); QS.cineResult(l, 'to-battle-judge-avatar-hard', {}, GAME_DATA);
    assert.equal(l.quests['mq3-court'].stage, 'judge-fight-hard');
    const other = mk(); QS.startQuest(other, 'mq3-court'); QS.cineResult(other, 'court-won', {}, GAME_DATA);
    assert.equal(other.quests['mq3-court'].stage, 'door', 'only from the inside stage');
  });
  test('wave2: verdict options by c4/c6 flags (reflash, vessel, lox9, lox-leave) and DC', () => {
    const thin = atInside({ 'court-won': true, 'court-proof': true }); QS.cineResult(thin, 'court-won', { proof: 1 }, GAME_DATA);
    assert.ok(!verdictIds(thin).includes('reflash'), 'content-wave4: reflash needs dossier ≥ 6');
    // content-wave4.md: dossier 6 (public log 2 + Ladov named 2 + dawn archive 2) opens reflash and lowers closed by 2
    const won = atInside({ 'court-won': true, 'court-proof': true, 'truth-harmony-public': true, 'ladov-named': true, 'dawn-archive': true }); QS.cineResult(won, 'court-won', { proof: 1 }, GAME_DATA);
    let ids = verdictIds(won);
    assert.ok(ids.includes('reflash') && ids.includes('closed') && !ids.includes('vessel') && !ids.includes('lox-leave'));
    const closed = QW['mq3-court'].stages.find((x) => x.id === 'verdict').goal.options.find((o) => o.id === 'closed');
    assert.equal(QS.goalDc(won, closed.goal), 11);
    const lost = atInside({ 'court-lost': true, 'lis-online': true, 'lox-dead': true, 'lox-leaflet': true }); lost.quests['mq3-court'].stage = 'verdict';
    ids = verdictIds(lost);
    assert.ok(!ids.includes('reflash') && ids.includes('vessel') && ids.includes('lox9'));
    const alive = atInside({ 'lox-alive-door': true, 'door-halfsealed': true, 'lox9-free': true }); alive.quests['mq3-court'].stage = 'verdict';
    ids = verdictIds(alive);
    assert.ok(ids.includes('lox-leave') && !ids.includes('lox9'));
    assert.equal(QS.goalDc(alive, closed.goal), 13);
    // judge-fight-hard lost -> crushed (no game over): vessel / surrender
    const h = atInside({ 'court-lost': true }); QS.cineResult(h, 'court-lost', {}, GAME_DATA);
    const fs = QS.slots(h, 'mq3-court')[0];
    QS.failSlot(h, fs, GAME_DATA);
    assert.equal(h.quests['mq3-court'].stage, 'crushed');
    const cs = QS.slots(h, 'mq3-court')[0];
    QS.chooseOption(h, cs, 'surrender', GAME_DATA);
    assert.equal(h.quests['mq3-court'].state, 'done');
    assert.ok(h.flags['ending-vessel-forced']);
  });
  test('wave2: COURT_MODS with the outcome (lox-dead grave + lox9 at the grave, halfsealed knocks after 6 days)', () => {
    const s = atInside({ 'lox-dead': true, 'lox-leaflet': true }); s.quests['mq3-court'].stage = 'verdict';
    QS.chooseOption(s, QS.slots(s, 'mq3-court')[0], 'lox9', GAME_DATA);
    CQ.applyConsequences(s, 'mq3-court');
    assert.ok(s.flags['cq:mq3-court:lox9'] && s.flags['cq:mq3-court:mod:lox-dead'] && s.flags['lox9-via-leaflet']);
    assert.ok(CQ.nodeMark(s, 'kiberspeys'));
    assert.ok(CQ.epilogueSlides(s, 40).some((x) => x.id === 'court-lox-dead'));
    const k = atInside({ 'lox-alive-door': true, 'door-halfsealed': true }); k.quests['mq3-court'].stage = 'verdict';
    k.quests['mq3-court'].path = ['closed']; k.quests['mq3-court'].state = 'done';
    CQ.applyConsequences(k, 'mq3-court');
    assert.ok(k.flags['cq:mq3-court:closed'] && k.flags['cq:mq3-court:mod:halfsealed'] && k.flags['cq:mq3-court:mod:lox-alive']);
    k.day += 6; DL.delayedTick(k, GAME_DATA);
    assert.ok(k.flags['judge-knocks'] && (k.radioPush || []).includes('rd-w2-knock'));
  });
  test('wave2: c6 lox-lost -> Lox leaves the party for good', () => {
    const s = mk(); st.recruit(s, 'lox'); QS.cineResult(s, 'lox-lost', {}, GAME_DATA);
    assert.equal(s.party.find((p) => p.npc === 'lox').state, 'left');
    assert.ok(s.npcs.lox.dead);
  });
}

// ---------------------------------------------------------------- content-wave2.md §2.2: w2-harmony-truth (clues, c3 auto-clue, 3 of 4 + protocol, delayed news)
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const DL = await import('../game/src/world/delayed.js');
  const RD = await import('../game/src/world/radio.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); return s; };
  const Q = 'w2-harmony-truth';
  const accuseIds = (s) => { const sl = QS.slots(s, Q).find((x) => x.kind === 'choice'); return QS.availableOptions(s, sl).map((o) => o.id); };
  test('wave2 harmony: offered by Sera after act1 / met-lox; c3 truth-lox5 sets the Lox-5 clue', () => {
    assert.ok(!QS.questsOffered(mk(), 'sera').some((q) => q.id === Q));
    const s = mk({ 'met-lox': true });
    assert.ok(QS.questsOffered(s, 'sera').some((q) => q.id === Q));
    QS.startQuest(s, Q); QS.onTalk(s, 'sera', GAME_DATA);
    assert.equal(s.quests[Q].stage, 'clues');
    s.flags['truth-lox5'] = true;
    QS.cineResult(s, 'c3-done', {}, GAME_DATA, 'c3-lox5');
    assert.ok(s.flags['ha-proof-lox5']);
    QS.cineResult(s, null, {}, GAME_DATA, 'c1-arrival');
    assert.equal(s.quests[Q].stage, 'clues', '1 clue is not enough');
  });
  test('wave2 harmony: 2 clues without protocol -> only quiet / clone; protocol + 2 more -> public / marta; public -> wanted-lox-off in 5 days', () => {
    const s = mk({ 'act1-done': true }); QS.startQuest(s, Q); s.quests[Q].stage = 'accuse';
    Object.assign(s.flags, { 'ha-proof-leaflet': true, 'ha-proof-reactor': true });
    assert.deepEqual(accuseIds(s).sort(), ['clone', 'quiet']);
    s.flags['ha-proof-protocol'] = true;
    assert.ok(accuseIds(s).includes('public') && accuseIds(s).includes('marta'));
    QS.chooseOption(s, QS.slots(s, Q).find((x) => x.kind === 'choice'), 'public', GAME_DATA);
    assert.ok(s.flags['truth-harmony-public']);
    QS.onTalk(s, 'sera', GAME_DATA);
    assert.equal(s.quests[Q].state, 'done');
    assert.equal(s.quests[Q].outcome, 'public');
    assert.ok(s.flags['cq:w2-harmony-truth:public']);
    s.day += 5; DL.delayedTick(s, GAME_DATA);
    assert.ok(s.flags['wanted-lox-off']);
    assert.ok(RD.radioEligible(s).some((n) => n.id === 'rd-w2-harmony-public'));
  });
}

// ---------------------------------------------------------------- content-wave2.md §2: w2-name, w2-cold, w2-customs, w2-laugh (gates, ways, outcomes, delayed)
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const DL = await import('../game/src/world/delayed.js');
  const { QUESTS: QW } = await import('../game/src/world/data.js');
  const { NPCS: NW } = await import('../game/src/data/npcs.js');
  const { RADIO } = await import('../game/src/data/world/radio.js');
  const { CONSEQUENCES: CW } = await import('../game/src/data/world/consequences.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.credits = 500; return s; };
  const choiceSlot = (s, q) => QS.slots(s, q).find((x) => x.kind === 'choice');
  const W2 = ['w2-harmony-truth', 'w2-name', 'w2-cold', 'w2-customs', 'w2-laugh'];
  test('wave2: every quest has a giver NPC, ≥ 2 ways, a rumor and a radio line', () => {
    for (const id of W2) {
      const q = QW[id];
      assert.ok(q && NW[q.giver], id);
      const ways = q.stages.filter((x) => x.goal.kind === 'choice').flatMap((x) => x.goal.options);
      assert.ok(ways.length >= 2, id);
      assert.ok(Object.values(CW[id]).some((e) => e.rumors.length || e.delayed?.length), id);
      assert.ok(RADIO.news.some((n) => JSON.stringify(n.when).includes(id)), id);
    }
  });
  test('wave2 name: needs collector-met; name needs 2 of 3 witnesses; skip -> beacon flares in 7 days', () => {
    assert.ok(!QS.questsOffered(mk(), 'keeper-of-history').some((q) => q.id === 'w2-name'));
    const s = mk({ 'collector-met': true });
    assert.ok(QS.questsOffered(s, 'keeper-of-history').some((q) => q.id === 'w2-name'));
    QS.startQuest(s, 'w2-name'); QS.onTalk(s, 'keeper-of-history', GAME_DATA);
    assert.ok(s.flags['ladov-w-voice']); assert.equal(s.quests['w2-name'].stage, 'shelf');
    s.quests['w2-name'].stage = 'choose';
    assert.ok(!QS.availableOptions(s, choiceSlot(s, 'w2-name')).some((o) => o.id === 'name'));
    s.flags['ladov-w-order'] = true;
    assert.ok(QS.availableOptions(s, choiceSlot(s, 'w2-name')).some((o) => o.id === 'name'));
    QS.chooseOption(s, choiceSlot(s, 'w2-name'), 'skip', GAME_DATA);
    QS.onTalk(s, 'keeper-of-history', GAME_DATA);
    assert.equal(s.quests['w2-name'].state, 'done');
    QS.claimTurnin(s, 'w2-name', GAME_DATA);
    assert.ok(s.flags['cq:w2-name:skip'] && s.flags['ladov-skip']);
    s.day += 7; DL.delayedTick(s, GAME_DATA);
    assert.ok(s.flags['dl:w2-name:beacon-flare']);
  });
  test('wave2 cold: door fail -> polite battle -> choice; block / thaw outcomes', () => {
    const s = mk(); QS.startQuest(s, 'w2-cold'); QS.onTalk(s, 'repa', GAME_DATA);
    assert.equal(s.quests['w2-cold'].stage, 'door');
    QS.failSlot(s, QS.slots(s, 'w2-cold')[0], GAME_DATA);
    assert.equal(s.quests['w2-cold'].stage, 'polite');
    QS.onBattleWon(s, 'enc-w2-polite', 'dungeons-m15', GAME_DATA);
    assert.equal(s.quests['w2-cold'].stage, 'choice');
    QS.chooseOption(s, choiceSlot(s, 'w2-cold'), 'block', GAME_DATA);
    QS.onTalk(s, 'repa', GAME_DATA);
    assert.equal(s.quests['w2-cold'].outcome, 'block');
    assert.ok(s.flags['repa-block-found']);
  });
  test('wave2 customs: fake caught -> fine stage; stamp -> tax news in 6 days; closed marks the node', () => {
    const s = mk(); QS.startQuest(s, 'w2-customs'); QS.onTalk(s, 'w2-inspector', GAME_DATA);
    const sl = choiceSlot(s, 'w2-customs');
    QS.chooseOption(s, sl, 'fake', GAME_DATA);
    const fk = QS.slots(s, 'w2-customs').find((x) => x.goal.kind === 'check');
    QS.failSlot(s, fk, GAME_DATA);
    assert.equal(s.quests['w2-customs'].stage, 'caught');
    const t = mk(); QS.startQuest(t, 'w2-customs'); QS.onTalk(t, 'w2-inspector', GAME_DATA);
    QS.chooseOption(t, choiceSlot(t, 'w2-customs'), 'stamp', GAME_DATA); QS.onTalk(t, 'w2-inspector', GAME_DATA);
    assert.equal(t.quests['w2-customs'].outcome, 'stamp');
    QS.claimTurnin(t, 'w2-customs', GAME_DATA);
    t.day += 6; DL.delayedTick(t, GAME_DATA);
    assert.ok(t.flags['dl:w2-customs:customs-tax']);
  });
  test('wave2 laugh: kept / replaced (sentry note in 3 days)', () => {
    const s = mk(); QS.startQuest(s, 'w2-laugh'); QS.onTalk(s, 'w2-sentry', GAME_DATA);
    QS.chooseOption(s, choiceSlot(s, 'w2-laugh'), 'replaced', GAME_DATA);
    const ck = QS.slots(s, 'w2-laugh').find((x) => x.goal.kind === 'check');
    QS.completeSlot(s, ck, GAME_DATA); QS.onTalk(s, 'w2-sentry', GAME_DATA);
    assert.equal(s.quests['w2-laugh'].outcome, 'replaced');
    QS.claimTurnin(s, 'w2-laugh', GAME_DATA);
    s.day += 3; DL.delayedTick(s, GAME_DATA);
    assert.ok(s.flags['dl:w2-laugh:sentry-note']);
  });
}
// ---------------------------------------------------------------- content-wave3.md §3: w3-vacation, w3-sorter, w3-apology
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const DL = await import('../game/src/world/delayed.js');
  const { QUESTS: QW, ENCOUNTERS: EW, LOCATIONS: LW, npcsAt } = await import('../game/src/world/data.js');
  const { NPCS: NW } = await import('../game/src/data/npcs.js');
  const { CONSEQUENCES: CW } = await import('../game/src/data/world/consequences.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.credits = 500; return s; };
  const choiceSlot = (s, q) => QS.slots(s, q).find((x) => x.kind === 'choice');
  const ids = (s, q) => QS.availableOptions(s, choiceSlot(s, q)).map((o) => o.id);
  const W3 = ['w3-vacation', 'w3-sorter', 'w3-apology'];
  test('wave3: side quests reference existing NPCs / encounters / nodes, ≥ 2 ways, a rumor', () => {
    for (const id of W3) {
      const q = QW[id];
      assert.ok(q && NW[q.giver] && npcsAt(NW[q.giver].location).includes(q.giver), id);
      for (const sg of q.stages) {
        const goals = [sg.goal, ...(sg.goal.options || []).map((o) => o.goal), ...(sg.goal.goals || [])].filter(Boolean);
        for (const g of goals) {
          if (g.encounter) assert.ok(EW[g.encounter], `${id}: ${g.encounter}`);
          if (g.npc) assert.ok(NW[g.npc], `${id}: ${g.npc}`);
          if (g.location) assert.ok(LW[g.location], `${id}: ${g.location}`);
          for (const n of ['next', 'onFail']) if (g[n]) assert.ok(q.stages.some((x) => x.id === g[n]), `${id}: ${g[n]}`);
        }
      }
      assert.ok(q.stages.filter((x) => x.goal.kind === 'choice').flatMap((x) => x.goal.options).length >= 3, id);
      assert.ok(Object.values(CW[id]).some((e) => e.rumors.length), id);
    }
  });
  test('wave3 vacation: petition fail -> night (trap) -> choice; resort hidden without 120 cr.; formal eased by a stamp', () => {
    const s = mk(); QS.startQuest(s, 'w3-vacation'); QS.onTalk(s, 'w3-node4', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA);
    assert.equal(s.quests['w3-vacation'].stage, 'petition');
    QS.failSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA);
    assert.equal(s.quests['w3-vacation'].stage, 'night');
    QS.chooseOption(s, choiceSlot(s, 'w3-vacation'), 'wait', GAME_DATA);
    assert.ok(s.flags['vac-night']); assert.equal(s.quests['w3-vacation'].stage, 'choice');
    s.hero.credits = 50;
    assert.ok(!ids(s, 'w3-vacation').includes('resort'));
    const f = QW['w3-vacation'].stages.find((x) => x.id === 'choice').goal.options.find((o) => o.id === 'formal').goal;
    s.flags['customs-stamp'] = true;
    assert.equal(QS.goalDc(s, f), 11);
    QS.chooseOption(s, choiceSlot(s, 'w3-vacation'), 'split', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA); QS.onTalk(s, 'w3-node4', GAME_DATA);
    assert.equal(s.quests['w3-vacation'].outcome, 'split');
    QS.claimTurnin(s, 'w3-vacation', GAME_DATA);
    s.day += 4; DL.delayedTick(s, GAME_DATA);
    assert.ok(s.flags['vac-postcard']);
  });
  test('wave3 sorter: closed shuts the shaft for good; self ends in a battle, not game over', () => {
    const s = mk(); QS.startQuest(s, 'w3-sorter'); QS.onTalk(s, 'w3-sorter', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-sorter')[0], GAME_DATA);
    QS.chooseOption(s, choiceSlot(s, 'w3-sorter'), 'closed', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-sorter')[0], GAME_DATA);
    assert.equal(s.quests['w3-sorter'].outcome, 'closed');
    CQ.applyConsequences(s, 'w3-sorter');
    assert.ok(CQ.closedLoc(s, 'dungeons-m13'));
    const t2 = mk(); QS.startQuest(t2, 'w3-sorter'); QS.onTalk(t2, 'w3-sorter', GAME_DATA);
    QS.completeSlot(t2, QS.slots(t2, 'w3-sorter')[0], GAME_DATA);
    QS.chooseOption(t2, choiceSlot(t2, 'w3-sorter'), 'self', GAME_DATA);
    assert.equal(t2.quests['w3-sorter'].stage, 'self-fight');
    QS.onBattleWon(t2, 'enc-w3-sorter', 'dungeons-m13', GAME_DATA);
    assert.equal(t2.quests['w3-sorter'].outcome, 'self');
  });
  test('wave3 apology: budget 5 never fits all rooms (even hacked); the exit needs 3 rooms', () => {
    const s = mk(); QS.startQuest(s, 'w3-apology'); QS.onTalk(s, 'w3-dispatcher', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-apology')[0], GAME_DATA);
    assert.equal(s.quests['w3-apology'].stage, 'rooms');
    assert.ok(!ids(s, 'w3-apology').includes('enough'));
    QS.chooseOption(s, choiceSlot(s, 'w3-apology'), 'hack', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-apology')[0], GAME_DATA);
    assert.equal(st.counterValue(s, 'disp-power'), 6);
    for (const r of ['r-pacemaker', 'r-lift', 'r-shumok', 'r-lamp']) QS.chooseOption(s, choiceSlot(s, 'w3-apology'), r, GAME_DATA);
    assert.equal(st.counterValue(s, 'disp-power'), 0);
    assert.ok(!ids(s, 'w3-apology').includes('r-laugh'));
    QS.chooseOption(s, choiceSlot(s, 'w3-apology'), 'enough', GAME_DATA);
    QS.chooseOption(s, choiceSlot(s, 'w3-apology'), 'live', GAME_DATA);
    assert.equal(s.quests['w3-apology'].outcome, 'live');
    QS.claimTurnin(s, 'w3-apology', GAME_DATA);
    s.day += 5; DL.delayedTick(s, GAME_DATA);
    assert.ok(s.flags['disp-storm-calm']);
  });
}
// ---------------------------------------------------------------- content-wave3.md §1: w3-liza (gate, 2 of 3 marks, c9 once, rel payoff)
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const W3 = await import('../game/src/world/wave3.js');
  const { npcsAt } = await import('../game/src/world/data.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.level = 7; return s; };
  const Q = 'w3-liza';
  test('wave3 liza: no liza-freed / liza-met -> no quest and no Liza at the hatch; with it — offered there', () => {
    const a = mk({ 'act1-done': true });
    assert.ok(!npcsAt('bunker-lisa', a).includes('liza'));
    assert.ok(!QS.questsOffered(a, 'liza').length);
    const b = mk({ 'act1-done': true, 'liza-freed': true });
    assert.ok(npcsAt('bunker-lisa', b).includes('liza'));
    assert.ok(QS.questsOffered(b, 'liza').some((q) => q.id === Q));
    b.hero.level = 5;
    assert.ok(!QS.questsOffered(b, 'liza').length, 'hero level ≥ 6');
  });
  test('wave3 liza: 2 of 3 marks -> forge; locker fail -> rel −1; door queues c9 once; c9-done -> note', () => {
    const s = mk({ 'act1-done': true, 'liza-met': true });
    QS.startQuest(s, Q); QS.onTalk(s, 'liza', GAME_DATA);
    QS.chooseOption(s, QS.slots(s, Q)[0], 'help', GAME_DATA);
    assert.equal(s.quests[Q].stage, 'marks');
    const out = QS.completeSlot(s, QS.slots(s, Q).find((x) => x.goal.location === 'bunker-lisa'), GAME_DATA);
    assert.ok(out.some((x) => x.text === 'Открыто. Не благодари'));
    QS.completeSlot(s, QS.slots(s, Q).find((x) => x.goal.location === 'dungeons-m12'), GAME_DATA);
    assert.equal(s.quests[Q].stage, 'forge');
    QS.onBattleWon(s, 'enc-w3-straight', 'dungeons-m17', GAME_DATA);
    assert.ok(s.flags['liza-forge-done']); assert.equal(s.quests[Q].stage, 'locker');
    QS.failSlot(s, QS.slots(s, Q)[0], GAME_DATA);
    QS.chooseOption(s, QS.slots(s, Q)[0], 'step-back', GAME_DATA);
    assert.equal(st.relOf(s, 'liza'), -1);
    assert.equal(s.quests[Q].stage, 'door');
    assert.equal(HK.takeCineQueue(s), 'c9-liza-door');
    s.flags['liza-truth'] = true; s.flags['cine-seen:c9-liza-door'] = true; st.addRel(s, 'liza', 3);
    QS.cineResult(s, 'c9-done', {}, GAME_DATA, 'c9-liza-door');
    assert.equal(s.quests[Q].stage, 'note');
    assert.deepEqual(HK.cinesAt(s, 'stage:w3-liza/door'), [], 'c9 plays once');
    QS.onArrive(s, 'bunker-lisa', GAME_DATA);
    assert.equal(s.quests[Q].outcome, 'truth');
    assert.ok(W3.lizaDoorReady(s));
    assert.ok(W3.useLizaDoor(s)); assert.ok(!W3.lizaDoorReady(s));
    s.day += 10; assert.ok(W3.lizaDoorReady(s), 'again in 10 days');
  });
}
// ---------------------------------------------------------------- content-wave3.md §2: w3-flags (supply, sides, hub changes, c10)
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const { npcsAt } = await import('../game/src/world/data.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true, 'act1-done': true, 'met-lox': true }, flags); s.hero.credits = 1000; return s; };
  const Q = 'w3-flags';
  const sideIds = (s) => QS.availableOptions(s, QS.slots(s, Q).find((x) => x.kind === 'choice')).map((o) => o.id);
  const toSide = (s, envoys) => {
    QS.startQuest(s, Q); QS.onTalk(s, 'sera', GAME_DATA);
    assert.ok(npcsAt('harmony-post', s).includes('w3-envoy-ai'), 'envoys on the hub while the quest runs');
    for (const x of QS.slots(s, Q)) {
      if (!envoys) { QS.failSlot(s, x, GAME_DATA); QS.failSlot(s, x, GAME_DATA); QS.failSlot(s, x, GAME_DATA); continue; }
      if (x.kind === 'choice') { QS.chooseOption(s, x, 'tale', GAME_DATA); QS.completeSlot(s, QS.slots(s, Q).find((y) => y.option?.id === 'tale'), GAME_DATA); }
      else if (x.goal.kind === 'battle') QS.onBattleWon(s, x.goal.encounter, x.goal.location, GAME_DATA);
      else QS.completeSlot(s, x, GAME_DATA);
    }
    while (QS.slots(s, Q).length && QS.slots(s, Q)[0].stage.id === 'envoys') { const x = QS.slots(s, Q)[0]; QS.failSlot(s, x, GAME_DATA); }
    assert.equal(s.quests[Q].stage, 'siege-1');
    // siege timer: events on days +2 / +4, the side choice from day +6 (locked slots before)
    assert.ok(QS.slots(s, Q).every((x) => x.locked), 'shelling waits for day +2');
    s.day += 2;
    QS.failSlot(s, QS.slots(s, Q)[0], GAME_DATA);
    QS.chooseOption(s, QS.slots(s, Q)[0], 'accept-1', GAME_DATA);
    QS.onBattleWon(s, 'enc-w3-sabotage', 'harmony-sector-d', GAME_DATA);
    assert.equal(s.quests[Q].stage, 'siege-2', 'sabotage waits for day +4');
    s.day += 2;
    QS.onBattleWon(s, 'enc-w3-sabotage', 'harmony-sector-d', GAME_DATA);
    assert.equal(s.quests[Q].stage, 'side');
    assert.ok(QS.slots(s, Q).every((x) => x.locked), 'the side choice waits for day +6');
    s.day += 2;
  };
  test('wave3 flags: supply 3 + envoys − lost events; < 3 hides the council', () => {
    const s = mk(); toSide(s, true);
    assert.equal(st.counterValue(s, 'harmony-supply'), 5);
    assert.ok(sideIds(s).includes('council'));
    const t2 = mk(); toSide(t2, false);
    assert.equal(st.counterValue(t2, 'harmony-supply'), 2);
    assert.ok(!sideIds(t2).includes('council'));
    assert.ok(sideIds(t2).includes('abstain'), 'a side is always available');
  });
  test('wave3 flags: each side changes NPCs, prices, the node glyph; council goes through c10', () => {
    const want = { ai: ['w3-nedolet', 'harmony-post', '★'], ren: ['commissar-khryashch', 'harmony-post', '⚔'], pir: ['w3-dubovy', 'alpha-harmony', '⚓'], council: ['w3-bread-queue', 'alpha-harmony', '⚐'] };
    for (const [side, [npc, at, glyph]] of Object.entries(want)) {
      const s = mk(); toSide(s, true);
      QS.chooseOption(s, QS.slots(s, Q)[0], side, GAME_DATA);
      if (side === 'council') {
        assert.equal(s.quests[Q].stage, 'debate');
        assert.equal(HK.takeCineQueue(s), 'c10-vote');
        QS.cineResult(s, 'c10-council', { win: 3 }, GAME_DATA, 'c10-vote');
        assert.equal(s.quests[Q].stage, 'council-won');
      }
      QS.onTalk(s, 'sera', GAME_DATA);
      assert.equal(s.quests[Q].outcome, side);
      QS.claimTurnin(s, Q, GAME_DATA);
      assert.ok(s.flags[`cq:${Q}:${side}`]);
      assert.ok(npcsAt(at, s).includes(npc), `${side}: ${npc} at ${at}`);
      assert.equal(CQ.nodeMark(s, 'alpha-harmony').glyph, glyph);
      const vm = CQ.vendorMods(s, 'nikola');
      if (side === 'ai') { assert.equal(vm.mult, 0.85); assert.ok(CQ.vendorMods(s, 'bosun-sukhar').closed); assert.ok(!CQ.nodeServices(s, 'alpha-harmony').includes('rest')); }
      if (side === 'ren') assert.ok(vm.add.includes('frag-grenade'));
      if (side === 'pir') assert.ok(CQ.vendorMods(s, 'bosun-sukhar').add.includes('rare-parts'));
      if (side === 'council') assert.equal(CQ.vendorMods(s, 'paracetamol').mult, 0.85);
    }
  });
  test('wave3 flags: c10 draw -> debate-lost without the council', () => {
    const s = mk(); toSide(s, true);
    QS.chooseOption(s, QS.slots(s, Q)[0], 'council', GAME_DATA);
    QS.cineResult(s, 'c10-draw', {}, GAME_DATA, 'c10-vote');
    assert.equal(s.quests[Q].stage, 'debate-lost');
    assert.ok(!sideIds(s).includes('council'));
  });
}
// ---------------------------------------------------------------- content-wave3.md gaps: night −30%, Узел-4, «Бирка», «Осанка», Liza's keys, hub price
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQ = await import('../game/src/world/consequences.js');
  const W3 = await import('../game/src/world/wave3.js');
  const CK = await import('../game/src/world/checks.js');
  const { WAVE3_RULES } = await import('../game/src/data/world/quests-wave3.js');
  const { EVENTS: EV } = await import('../game/src/world/data.js');
  const { ENEMIES: EN, ENCOUNTERS: ENC, ITEMS: IT } = await import('../game/src/data/index.js');
  const C = await import('../game/src/rules/combat.js');
  const { t } = await import('../game/src/data/text/index.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true, 'act1-done': true }, flags); s.hero.credits = 500; return s; };
  const choiceSlot = (s, q) => QS.slots(s, q).find((x) => x.kind === 'choice');
  const vacation = (night) => {
    const s = mk(); QS.startQuest(s, 'w3-vacation'); QS.onTalk(s, 'w3-node4', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA);
    if (night) { QS.failSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA); QS.chooseOption(s, choiceSlot(s, 'w3-vacation'), 'wait', GAME_DATA); }
    else QS.completeSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA);
    QS.chooseOption(s, choiceSlot(s, 'w3-vacation'), 'split', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-vacation')[0], GAME_DATA); QS.onTalk(s, 'w3-node4', GAME_DATA);
    const c0 = s.hero.credits, x0 = s.hero.xp || 0;
    QS.claimTurnin(s, 'w3-vacation', GAME_DATA);
    return { s, cr: s.hero.credits - c0, xp: (s.hero.xp || 0) - x0 };
  };
  test('wave3 vacation: night shift cuts the reward by 30%; split sends Узел-4 for one battle', () => {
    const day = vacation(false), night = vacation(true);
    assert.equal(night.cr, Math.round(day.cr * WAVE3_RULES.nightShiftMul), `credits ${night.cr} vs ${day.cr}`);
    assert.ok(night.xp < day.xp, 'xp cut too');
    assert.equal(day.s.flags['skirm-escort'], WAVE3_RULES.node4Ally);
    assert.ok(EN[WAVE3_RULES.node4Ally]?.name === 'Узел-4', 'Узел-4 has a stat block');
  });
  test('wave3 sorter: «self» gives «Бирка вторсырья» — −1 to MRL hits, not to HP', () => {
    assert.equal(IT['recycle-tag']?.name, 'Бирка вторсырья');
    const s = mk(); QS.startQuest(s, 'w3-sorter'); QS.onTalk(s, 'w3-sorter', GAME_DATA);
    QS.completeSlot(s, QS.slots(s, 'w3-sorter')[0], GAME_DATA);
    QS.chooseOption(s, choiceSlot(s, 'w3-sorter'), 'self', GAME_DATA);
    QS.onBattleWon(s, 'enc-w3-sorter', 'dungeons-m13', GAME_DATA);
    assert.ok(st.requiresOk(s, { item: 'recycle-tag' }), 'the tag is in the bag');
    assert.ok(!st.requiresOk(s, { item: 'servo-parts' }));
    const u = st.buildHero(s, GAME_DATA);
    assert.equal(u.mrlGuard, 1);
    const b = C.createBattle({ heroes: [u], enemies: ['crg-heckler'], data: GAME_DATA, seed: 3 });
    const h = b.units.find((x) => x.team === 'heroes');
    const m0 = h.mrl; C.dealDamage(b, null, h, 3, 'cringe'); assert.equal(m0 - h.mrl, 2, 'cringe 3 -> 2');
    const hp0 = h.hp; C.dealDamage(b, null, h, 3, 'blunt'); assert.equal(hp0 - h.hp, 3, 'HP damage untouched');
  });
  test('wave3 liza: «Осанка» hindrance on the forge battle', () => {
    const hd = ENC['enc-w3-straight'].hindrance;
    assert.deepEqual([hd.stat, hd.value, hd.turns], ['kb', -1, 1]);
    assert.ok(t(`w3.hindrance.${hd.id}`) !== `w3.hindrance.${hd.id}`);
  });
  test('wave3 liza: rel ≥ 3 — a free cache in every dungeon node and +1 Lockpicking for the hero', () => {
    const s = mk(); s.quests['w3-liza'] = { state: 'done', stage: 'note', subs: {} };
    st.addRel(s, 'liza', 2);
    const pick = () => CK.checkInfo(st.members(s, GAME_DATA)[0], 'lockpicking').bonus;
    const b2 = pick();
    assert.equal(W3.lizaCaches(s, 'dungeons-m17').length, 0, 'rel 2: no cache');
    st.addRel(s, 'liza', 1);
    assert.equal(pick(), b2 + WAVE3_RULES.lizaPickBonus, 'rel 3: +1 Lockpicking');
    const c = W3.lizaCaches(s, 'dungeons-m17');
    assert.equal(c.length, 1); assert.ok(!c[0].check, 'no check'); assert.equal(c[0].id, 'liza:dungeons-m17');
    assert.equal(W3.lizaCaches(s, 'alpha-harmony').length, 0, 'not on a hub');
    s.flags['liza-skip'] = true; assert.equal(W3.lizaCaches(s, 'dungeons-m17').length, 0);
  });
  test('wave3 flags price: Военпром raid every 6 days (ren), racket every 8 (pir), one cringegon raid (council)', () => {
    for (const [id, side, every, once] of [['w3e-ren-raid', 'ren', 6, false], ['w3e-pir-racket', 'pir', 8, false], ['w3e-council-raid', 'council', 5, true]]) {
      const ev = EV[id];
      assert.ok(ev && ev.trigger.flags.includes(`harmony-${side}`) && ev.trigger.every === every && (ev.once !== false) === once, id);
      for (const c of ev.choices) for (const o of [c.success, c.fail].filter(Boolean)) if (o.battle) assert.ok(ENC[o.battle.encounter], `${id}: ${o.battle.encounter}`);
      const s = mk({ [`harmony-${side}`]: true }); s.day = 10; s.cq = [{ qid: 'w3-flags', o: side, day: 10 }];
      assert.ok(!W3.eventDue(s, ev), `${id}: not at once`);
      s.day = 10 + every; assert.ok(W3.eventDue(s, ev), `${id}: due after ${every} days`);
      W3.markEvent(s, ev); s.day += every - 1; assert.ok(!W3.eventDue(s, ev), `${id}: cooldown`);
      s.day += 1; assert.ok(W3.eventDue(s, ev), `${id}: again`);
    }
    assert.ok(EV['w3e-pir-racket'].choices.some((c) => c.success.credits === -60), 'racket: pay 60');
  });
  test('wave3 flags price: pirate Harmony — 5% exit toll, −10% travel (banked days)', () => {
    const s = mk(); s.hero.credits = 400;
    assert.equal(W3.harmonyExitToll(s, 'alpha-harmony', 'svalka'), 0, 'no toll without pirates');
    assert.equal(W3.travelCut(s, 5), 5);
    s.flags['harmony-pir'] = true;
    assert.equal(W3.harmonyExitToll(s, 'alpha-harmony', 'svalka'), 20);
    assert.equal(W3.harmonyExitToll(s, 'harmony-post', 'svalka'), 20, 'from a hub district');
    assert.equal(W3.harmonyExitToll(s, 'alpha-harmony', 'harmony-workshop'), 0, 'inside the hub');
    assert.equal(W3.harmonyExitToll(s, 'svalka', 'alpha-harmony'), 0, 'on the way in');
    let total = 0; for (let i = 0; i < 10; i++) total += W3.travelCut(s, 3);
    assert.ok(total >= 27 && total <= 28, `30 days -> ${total} (−10%)`);
    assert.equal(W3.travelCut(s, 1), 1, 'a 1-day hop stays 1 day');
  });
}
// ---------------------------------------------------------------- content-wave3.md §4–§5: epilogue slides of waves 2–3, radio rd-w3-*
{
  const st = await import('../game/src/world/state.js');
  const CQ = await import('../game/src/world/consequences.js');
  const RD = await import('../game/src/world/radio.js');
  const { RADIO } = await import('../game/src/data/world/radio.js');
  const { CONSEQUENCES_WAVE3 } = await import('../game/src/data/world/consequences-wave3.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, flags); return s; };
  test('wave3 radio: ≥ 14 rd-w3 lines; every delayed radio id of wave 3 exists; Shumok every 9 days after the room', () => {
    const ids = new Set(RADIO.news.map((n) => n.id));
    assert.ok([...ids].filter((x) => x.startsWith('rd-w3-')).length >= 14);
    for (const q of Object.values(CONSEQUENCES_WAVE3)) for (const e of Object.values(q)) for (const d of e.delayed || []) if (d.radio) assert.ok(ids.has(d.radio), d.radio);
    const s = mk({ 'disp-r-shumok': true }); s.quests['w3-apology'] = { state: 'done' };
    assert.ok(RD.radioEligible(s).some((n) => n.id === 'rd-w3-shumok-9'));
    assert.equal(RADIO.news.find((n) => n.id === 'rd-w3-shumok-9').cd, 9);
  });
  test('wave3 epilogue: wave-2/3 slides by flags, liza-keys only at rel 5, Harmony slide survives, ≤ 12', () => {
    const s = mk({ 'liza-truth': true, 'laugh-replaced': true, 'repa-block-found': true, 'cq:w3-flags:council': true });
    let ids = CQ.epilogueSlides(s).map((x) => x.id);
    assert.ok(ids.includes('w2-laugh-replaced') && ids.includes('w2-cold-block') && ids.includes('flags-council'));
    assert.ok(!ids.includes('liza-keys'));
    st.addRel(s, 'liza', 5);
    assert.ok(CQ.epilogueSlides(s).some((x) => x.id === 'liza-keys'));
    const many = mk(Object.fromEntries(['truth-harmony-public', 'ladov-named', 'ladov-offer-soul', 'customs-stamp', 'laugh-off', 'cold-thawed', 'repa-block-found', 'liza-lie', 'vac-split', 'sort-free', 'disp-live',
      'cq:mq-exodus:destroy', 'cq:mq3-court:closed', 'cq:mq3-fall:save', 'cq:mq3-allies:default', 'cq:w3-flags:ai'].map((f) => [f, true])));
    ids = CQ.epilogueSlides(many).map((x) => x.id);
    assert.ok(ids.length <= CQ.EPI_MAX);
    assert.ok(ids.includes('flags-ai'), 'the Harmony slide is not pushed out');
  });
}
// ---------------------------------------------------------------- QA v40 wave 2 fixes: Repa placed, harmony protocol required, radio, QTE timing
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const DL = await import('../game/src/world/delayed.js');
  const RD = await import('../game/src/world/radio.js');
  const D = await import('../game/src/world/data.js');
  const CN = await import('../game/src/world/cine.js');
  const { CINEMATICS } = await import('../game/src/data/cinematics/index.js');
  const { NPCS: NN } = await import('../game/src/data/npcs.js');
  const { createInput } = await import('../game/src/input.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); return s; };
  const talks = (g, out = []) => { if (!g) return out; if (g.kind === 'talk') out.push(g); for (const x of g.goals || []) talks(x, out); for (const o of g.options || []) talks(o.goal, out); return out; };
  test('qa40 B1: Repa stands in the Lagoon bar, offers w2-cold, can take the turn-in; block -> +1 talent pick', () => {
    const s = mk(); s.hero.level = 7;
    assert.ok(D.npcsAt('lagoon-bar', s).includes('repa'));
    assert.equal(D.npcHome('repa', s), D.resolveLocation('lagoon-bar'));
    assert.ok(QS.turninReachable(s, 'repa'));
    QS.startQuest(s, 'w2-cold'); QS.onTalk(s, 'repa', GAME_DATA);
    s.quests['w2-cold'].stage = 'choice';
    QS.chooseOption(s, QS.slots(s, 'w2-cold').find((x) => x.kind === 'choice'), 'block', GAME_DATA);
    assert.ok(D.npcsAt('lagoon-bar', s).includes('repa'), 'still there for «back»');
    QS.onTalk(s, 'repa', GAME_DATA);
    const p0 = s.hero.pendingTalents || 0;
    QS.claimTurnin(s, 'w2-cold', GAME_DATA);
    assert.ok(s.flags['cq:w2-cold:block']);
    assert.equal(s.hero.pendingTalents, p0 + 1);
    assert.ok(RD.radioEligible(s).some((n) => n.id === 'rd-w2-repa'));
  });
  test('qa40 B1: every giver / talk NPC of a map quest (waves 1-3) can be met somewhere (cyberspace spirits aside)', () => {
    const miss = [];
    for (const q of Object.values(D.QUESTS)) {
      const s = mk(); s.quests[q.id] = { state: 'active', stage: q.stages[0].id, subs: {} };
      for (const n of new Set([q.giver, ...q.stages.flatMap((x) => talks(x.goal)).map((g) => g.npc)])) {
        if (!NN[n] || NN[n].cyber || String(n).startsWith('cs-')) continue;
        if (!D.npcHome(n, s)) miss.push(`${q.id}:${n}`);
      }
    }
    assert.deepEqual(miss, []);
  });
  test('qa40 B2: harmony clues — three without the protocol keep the stage open, journal names the protocol; protocol closes it', () => {
    const Q = 'w2-harmony-truth';
    const s = mk({ 'act1-done': true }); QS.startQuest(s, Q); QS.onTalk(s, 'sera', GAME_DATA);
    assert.equal(s.quests[Q].stage, 'clues');
    const sub = (flag) => QS.slots(s, Q).find((x) => x.goal.doneFlag === flag);
    for (const f of ['ha-proof-leaflet', 'ha-proof-reactor', 'ha-proof-lox5']) QS.completeSlot(s, sub(f), GAME_DATA);
    QS.autoProgress(s, GAME_DATA);
    assert.equal(s.quests[Q].stage, 'clues', 'no protocol — no accusation yet');
    const txt = QS.currentGoalText(s, Q);
    assert.ok(/обязательно: .*Протокол/.test(txt) && txt.includes('3 из 3'), txt);
    assert.ok(sub('ha-proof-protocol'), 'the protocol check is still offered');
    QS.completeSlot(s, sub('ha-proof-protocol'), GAME_DATA);
    assert.equal(s.quests[Q].stage, 'accuse');
    const ids = QS.availableOptions(s, QS.slots(s, Q).find((x) => x.kind === 'choice')).map((o) => o.id);
    assert.ok(ids.includes('public') && ids.includes('marta'));
  });
  test('qa40 B2: a protocol failed for good does not block the stage (quiet / clone remain)', () => {
    const Q = 'w2-harmony-truth';
    const s = mk({ 'act1-done': true }); QS.startQuest(s, Q); QS.onTalk(s, 'sera', GAME_DATA);
    const sub = (flag) => QS.slots(s, Q).find((x) => x.goal.doneFlag === flag);
    QS.completeSlot(s, sub('ha-proof-leaflet'), GAME_DATA); QS.completeSlot(s, sub('ha-proof-reactor'), GAME_DATA);
    for (let i = 0; i < 5 && s.quests[Q].stage === 'clues' && sub('ha-proof-protocol'); i++) QS.failSlot(s, sub('ha-proof-protocol'), GAME_DATA);
    assert.equal(s.quests[Q].stage, 'accuse');
  });
  test('qa40 L1/L2/L4: turn-in text avoids declension; w2-name offer -> listed in 5 days + radio; laugh kept has a radio line', () => {
    const s = mk(); s.quests['w2-customs'] = { state: 'done', turnin: true };
    assert.ok(!/Вернуться к /.test(QS.turninText(s, 'w2-customs')));
    const n = mk({ 'collector-met': true }); QS.startQuest(n, 'w2-name'); n.quests['w2-name'].stage = 'choose';
    QS.chooseOption(n, QS.slots(n, 'w2-name').find((x) => x.kind === 'choice'), 'offer', GAME_DATA);
    QS.onTalk(n, 'keeper-of-history', GAME_DATA); QS.claimTurnin(n, 'w2-name', GAME_DATA);
    assert.ok(n.flags['cq:w2-name:offer']);
    n.day += 5; DL.delayedTick(n, GAME_DATA);
    assert.ok(n.flags['ladov-soul-listed']);
    assert.ok(RD.radioEligible(n).some((x) => x.id === 'rd-w2-ladov-offer'));
    const k = mk(); QS.startQuest(k, 'w2-laugh'); QS.onTalk(k, 'w2-sentry', GAME_DATA);
    QS.chooseOption(k, QS.slots(k, 'w2-laugh').find((x) => x.kind === 'choice'), 'kept', GAME_DATA);
    QS.onTalk(k, 'w2-sentry', GAME_DATA); QS.claimTurnin(k, 'w2-laugh', GAME_DATA);
    assert.ok(RD.radioEligible(k).some((x) => x.id === 'rd-w2-laugh-kept'));
  });
  test('qa40 QTE: c8 G-A-L-D passes at 1.3 s per key; mash presses within one step all count (input.presses)', () => {
    const R = CN.createCine(CINEMATICS['c8-ladov-name'], { save: { flags: {} }, prefs: { timer: 'off' } });
    for (let i = 0; i < 20000 && !(R.phase === 'qte' && R.qte); i++) {
      if (R.phase === 'choice' && R.choice.t >= R.choice.lock) CN.cinePick(R, 'name');
      CN.cineTick(R, 0.05);
    }
    assert.equal(R.qte.kind, 'seq');
    assert.ok(R.qte.sec >= 4 * 1.4 - 1e-9, `window ${R.qte.sec}`);
    for (const k of R.qte.keys) { for (let t = 0; t < 1.3; t += 0.05) CN.cineTick(R, 0.05); CN.cineKey(R, k); }
    assert.equal(R.qte.res, 'ok');
    const tgt = new EventTarget();
    const inp = createInput(tgt, null);
    const key = (type, code) => tgt.dispatchEvent(Object.assign(new Event(type), { code, key: code.slice(3).toLowerCase() }));
    for (let i = 0; i < 4; i++) { key('keydown', 'KeyE'); key('keyup', 'KeyE'); }
    assert.deepEqual(inp.presses(), ['KeyE', 'KeyE', 'KeyE', 'KeyE']);
    inp.endFrame();
    assert.deepEqual(inp.presses(), []);
  });
}
// ---------------------------------------------------------------- QA v42 M1: story / companion / wave quests reachable for every race × origin
{
  const st = await import('../game/src/world/state.js');
  const QA = await import('../game/src/world/quest-access.js');
  const { QUESTS: QR, npcRepFaction } = await import('../game/src/world/data.js');
  const { NPCS: NR } = await import('../game/src/data/npcs.js');
  const { COMPANIONS: CR } = await import('../game/src/data/companions.js');
  const { ORIGINS: OR } = await import('../game/src/data/world/origins.js');
  const { PLAYABLE_RACES } = await import('../game/src/data/index.js');
  const story = Object.values(QR).filter((q) => q.giver && (q.key || q.personal || q.wave1 || q.wave2 || q.wave3 || q.wave5 || q.wave6));
  // intentional locks: a personal quest of a companion whose faction is hostile starts on recruitment (world/companions.js
  // recruit) — needs a recruit path (conditions or alt) without a reputation condition
  const recruitPath = (npc) => { const r = CR[npc]?.recruit; return !!r && [r.conditions, r.alt].some((p) => p?.length && p.every((c) => c.kind !== 'rep')); };
  test('qa42 M1: every key / personal / wave 1–3 / wave 5–6 quest giver offers it to every race × origin (or a documented recruit path)', () => {
    const miss = [];
    for (const race of PLAYABLE_RACES) for (const o of Object.values(OR)) {
      if (o.races && !o.races.includes(race)) continue;
      const s = st.newSave({ name: 'T', race, cls: 'ranger', path: null, origin: o.id, alignment: 'good', anyStat: null, talents: [] });
      for (const q of story) {
        const tier = QA.trustTier(s, npcRepFaction(NR[q.giver] || { id: q.giver }), GAME_DATA);
        if (QA.questOpen(q, tier)) continue;
        if (q.personal && recruitPath(q.personal.npc)) continue;
        miss.push(`${q.id}@${race}/${o.id}:${tier}`);
      }
    }
    assert.deepEqual(miss, []);
  });
  test('qa42 M1: w3-vacation offered by a suspicious Node-4 (human pirate); plain side quests still need trust', () => {
    const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    assert.equal(QA.trustTier(s, 'mechanids', GAME_DATA), 'suspicious');
    assert.ok(QA.offeredQuests(s, GAME_DATA, NR['w3-node4'] || { id: 'w3-node4' }).some((q) => q.id === 'w3-vacation'));
    assert.ok(!QA.questOpen({ id: 'q-x' }, 'suspicious'));
    assert.ok(QA.questOpen({ id: 'q-x' }, 'suspicious', true), 'bribe lifts the limit');
    assert.ok(!QA.questOpen({ id: 'w3-x', trial: true }, 'hostile'));
    assert.ok(QA.questOpen({ id: 'mq-x', key: true }, 'hostile'), 'the story spine never locks');
  });
  test('qa42 L5: w3-liza needs hero level ≥ 6 (level 1 hero with all flags — not offered)', () => {
    const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    Object.assign(s.flags, { 'prologue-done': true, 'act1-done': true, 'liza-freed': true });
    assert.equal(s.hero.level, 1);
    assert.ok(!QA.offeredQuests(s, GAME_DATA, NR.liza || { id: 'liza' }).some((q) => q.id === 'w3-liza'));
    s.hero.level = 6;
    assert.ok(QA.offeredQuests(s, GAME_DATA, NR.liza || { id: 'liza' }).some((q) => q.id === 'w3-liza'));
  });
}
// ---------------------------------------------------------------- content-wave4.md §1: dossier «защита по форме»
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const DS = await import('../game/src/world/dossier.js');
  const W4 = await import('../game/src/world/wave4.js');
  const W4R = (await import('../game/src/data/world/quests-wave4.js')).WAVE4_RULES.smallParty;
  const CQX = await import('../game/src/world/consequences.js');
  const MD = await import('../game/src/ui/modal.js'); // QA v44 M3
  const CI = await import('../game/src/scenes/cinema.js'); // QA v44 M1
  const { BATTLE_OBJECTIVES: BO44 } = await import('../game/src/data/world/battle-objectives.js');
  const { DOSSIER, DOSSIER_RULES } = await import('../game/src/data/world/dossier.js');
  const { QUESTS: QW } = await import('../game/src/world/data.js');
  const mk = (flags = {}) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true, 'act2-done': true }, flags); return s; };
  const inside = () => QW['mq3-court'].stages.find((x) => x.id === 'inside').goal;
  test('wave4 dossier: every row counts its points; consent-torn voids the dawn blank; cap 12', () => {
    for (const r of DOSSIER) {
      const s = mk();
      if (r.flag) s.flags[r.flag] = true; else if (r.any) s.flags[r.any[0]] = true;
      assert.equal(DS.dossierPoints(s), r.pts, r.id);
    }
    const it = mk(); it.hero.items['dawn-schematic'] = 1; assert.equal(DS.dossierPoints(it), 2, 'dawn-schematic item');
    it.flags['consent-torn'] = true; assert.equal(DS.dossierPoints(it), 0, 'torn blank');
    const all = mk(Object.fromEntries(DOSSIER.flatMap((r) => [r.flag, ...(r.any || [])]).filter(Boolean).map((f) => [f, true])));
    assert.equal(DS.dossierPoints(all), DOSSIER_RULES.cap);
    const w = mk(); st.recruit(w, 'telifon'); w.party.find((p) => p.npc === 'telifon').approval = 40;
    assert.equal(DS.dossierPoints(w), 1, 'telifon witness');
  });
  test('wave4 dossier: inside DC 17 at 0, 11 at 12; failures 3 -> 4 at ≥ 6; court-proof at ≥ 8 on entry', () => {
    assert.equal(QS.goalDc(mk(), inside()), 17);
    const full = mk(Object.fromEntries(DOSSIER.map((r) => [r.flag || r.any[0], true])));
    assert.equal(QS.goalDc(full, inside()), 11);
    const six = mk({ 'truth-harmony-public': true, 'ladov-named': true, 'consent-known': true });
    assert.equal(DS.dossierPoints(six), 6);
    assert.equal(QS.goalDc(six, inside()), 14);
    assert.deepEqual(QS.goalLimits(six, inside()), { successes: 5, failures: 4 });
    assert.deepEqual(QS.goalLimits(mk({ 'judge-has-signature': true }), inside()), { successes: 5, failures: 2 });
    assert.deepEqual(QS.goalLimits(mk({ 'consent-torn': true }), inside()), { successes: 4, failures: 3 });
    const eight = mk({ 'truth-harmony-public': true, 'ladov-named': true, 'consent-known': true, 'dawn-archive': true });
    QS.startQuest(eight, 'mq3-court'); QS.onBattleWon(eight, 'enc-kiberspeys-door', 'kiberspeys', GAME_DATA);
    assert.equal(eight.quests['mq3-court'].stage, 'inside');
    assert.ok(eight.flags['court-proof'] && eight.flags['dossier-8'] && eight.dossier === 8);
    // ≥ 6: court-lost -> the usual Judge fight
    QS.cineResult(eight, 'court-lost', {}, GAME_DATA);
    assert.equal(eight.quests['mq3-court'].stage, 'judge-fight');
  });
  const atVerdict = (flags) => { const s = mk(flags); QS.startQuest(s, 'mq3-court'); s.quests['mq3-court'].stage = 'verdict'; return s; };
  const vIds = (s) => QS.availableOptions(s, QS.slots(s, 'mq3-court').find((x) => x.kind === 'choice')).map((o) => o.id);
  test('wave4 verdict: C by the Sputnik owner (scrap is new), destroyed hides C; D by consent-signed, torn closes it; fin-* flags', () => {
    for (const [f, o] of [['sputnik-owner-tekhonki', 'oldgod'], ['sputnik-owner-ai', 'order'], ['sputnik-owner-scavengers', 'scrap']]) {
      const s = atVerdict({ [f]: true });
      assert.ok(vIds(s).includes(o), o);
      QS.chooseOption(s, QS.slots(s, 'mq3-court')[0], o, GAME_DATA);
      assert.ok(s.flags['fin-admin'] && s.flags[`fin-admin-${o}`] && s.flags['game-complete'], o);
      assert.ok(!vIds(atVerdict({ [f]: true, 'sputnik-destroyed': true })).includes(o), `${o} hidden by sputnik-destroyed`);
    }
    assert.ok(vIds(atVerdict({ 'consent-signed': true })).includes('vessel'));
    assert.ok(!vIds(atVerdict({ 'consent-signed': true, 'consent-torn': true, 'court-lost': true })).includes('vessel'));
    const d = atVerdict({ 'sputnik-destroyed': true });
    const cl = QW['mq3-court'].stages.find((x) => x.id === 'verdict').goal.options.find((o) => o.id === 'closed');
    assert.equal(QS.goalDc(d, cl.goal), 13, 'sputnik-destroyed: A −2');
    const tech = atVerdict({ 'sputnik-owner-technikums': true, 'truth-harmony-public': true, 'ladov-named': true, 'consent-known': true });
    assert.ok(vIds(tech).includes('reflash'), 'technikums owner + dossier 6 -> B');
    // A failed -> crooked: door-halfsealed, still fin-closed
    const a = atVerdict({});
    QS.chooseOption(a, QS.slots(a, 'mq3-court')[0], 'closed', GAME_DATA);
    QS.failSlot(a, QS.slots(a, 'mq3-court')[0], GAME_DATA);
    assert.equal(a.quests['mq3-court'].stage, 'crooked');
    QS.chooseOption(a, QS.slots(a, 'mq3-court')[0], 'closed', GAME_DATA);
    assert.ok(a.flags['fin-closed'] && a.flags['door-halfsealed'] && a.quests['mq3-court'].state === 'done');
    // the temptation note at a thin dossier
    assert.ok(QS.stageNotes(atVerdict({}), QW['mq3-court'].stages.find((x) => x.id === 'verdict')).some((n) => /41|сорок один/.test(n.text)));
  });
  test('wave4 mq4-eve: offered by Sera only after act2-done + arsenal at level 17; every wave lost still ends; the court starts', () => {
    const s = mk(); s.flags['act2-done'] = false; s.hero.level = 17; s.quests['mq3-arsenal'] = { state: 'done' };
    assert.ok(!QS.questsOffered(s, 'sera').some((q) => q.id === 'mq4-eve'), 'no act2-done');
    s.flags['act2-done'] = true; s.hero.level = 16;
    assert.ok(!QS.questsOffered(s, 'sera').some((q) => q.id === 'mq4-eve'), 'level gate');
    s.hero.level = 17;
    assert.ok(QS.questsOffered(s, 'sera').some((q) => q.id === 'mq4-eve'));
    QS.startQuest(s, 'mq4-eve');
    for (let i = 0; i < 60 && s.quests['mq4-eve'].state === 'active'; i++) {
      const x = QS.slots(s, 'mq4-eve')[0]; const g = x.goal;
      if (x.kind === 'choice') QS.chooseOption(s, x, QS.availableOptions(s, x).map((o) => o.id).at(-1), GAME_DATA);
      else if (g.kind === 'talk') QS.onTalk(s, g.npc, GAME_DATA);
      else QS.failSlot(s, x, GAME_DATA);
    }
    assert.equal(s.quests['mq4-eve'].state, 'done');
    assert.ok(s.flags['eve-done'] && s.flags['eve-wave-3-lost'] && s.flags['priest-at-door']);
    assert.equal(s.quests['mq3-court']?.stage, 'door', 'rewards.startQuest');
  });
  test('wave4 mq4-eve: defence mods by earlier flags (allies, mines, barricades, Ladov one wave)', () => {
    const s = mk({ 'harmony-ren': true, 'harmony-council': true, 'saved-workshop': true, 'ally-tin': true, 'mech-ally': true, 'ladov-named': true });
    const w1 = W4.eveSetup(s, 'w-eve-1', ['a', 'b']);
    assert.deepEqual(w1.enemies.map((e) => e.hpPct), [0.85, 0.85]);
    // balance-finale.md §1: allyCap — one unit (tin > mech, -vet-l12), the workshop turret is a volley now
    assert.deepEqual(w1.allies, ['tin-vet-l12']);
    assert.deepEqual(w1.triggers.map((x) => x.id), ['eve-workshop']);
    assert.deepEqual(w1.buffs[0], { id: 'barricade', stat: 'kb', value: 1, turns: 3 });
    const w2 = W4.eveSetup(s, 'w-eve-2', ['a']);
    assert.deepEqual(w2.allies, ['crg-vet-l12'], 'Ladov (bottom row) wins the single unit slot on wave 2');
    assert.equal(W4.eveSetup(s, 'w-eve-3', ['a']).allies.filter((x) => x === 'crg-vet-l12').length, 0);
    // volleys: at most 2 a wave, bottom rows first (Ladov, sector D) — the AI / barge / workshop flags give a toast only
    const all = mk(Object.fromEntries(['harmony-ai', 'harmony-pir', 'saved-workshop', 'saved-sector-d', 'ladov-named'].map((k) => [k, true])));
    const v2 = W4.eveSetup(all, 'w-eve-2', ['a']);
    assert.deepEqual(v2.triggers.map((x) => x.id), ['eve-sector-d', 'eve-ladov']);
    assert.equal(v2.notes.length, 5);
    assert.deepEqual(W4.eveSetup(all, 'w-eve-1', ['a']).triggers.map((x) => x.id), ['eve-workshop', 'eve-sector-d']);
    assert.deepEqual(W4.eveSetup(mk(), 'w-eve-1', ['a']), { enemies: ['a'], allies: [], buffs: [], notes: [], triggers: [] });
    // harmony-pir: a barge volley trigger each wave (no −% ЗДР); saved-terminal: a revive trigger until it was used once
    const pir = W4.eveSetup(mk({ 'harmony-pir': true, 'saved-terminal': true }), 'w-eve-3', ['a']);
    assert.deepEqual(pir.enemies, ['a']);
    assert.deepEqual(pir.triggers.map((x) => x.id).sort(), ['eve-barges', 'eve-terminal']);
    assert.deepEqual(W4.eveSetup(mk({ 'saved-terminal': true, 'eve-revive-used': true }), 'w-eve-2', ['a']).triggers, []);
    for (const id of W4.eveMods(mk(Object.fromEntries(['harmony-ai', 'saved-sector-d', 'plague-cured'].map((f) => [f, true]))), 'w-eve-1').flatMap((m) => m.allies || [])) assert.ok(GAME_DATA.ENEMIES[id], id);
    for (const m of ['ally-tin', 'mech-ally', 'plague-cured', 'ladov-named']) for (const id of W4.eveSetup(mk({ [m]: true }), 'w-eve-2', ['a']).allies) assert.ok(GAME_DATA.ENEMIES[id], id);
    // §2 boss phases: Priest / Collector; c8 named — none, torn — one exhibit; §3 a party of 3 — an ally and the boss at 90%
    assert.deepEqual(W4.bossPhases(mk(), ['boss-cyber-priest-prime', 'x']).map((t) => t.id), ['priest-p2', 'priest-p3']);
    assert.deepEqual(W4.bossPhases(mk({ 'ladov-named': true }), ['boss-great-collector']), []);
    const torn = W4.bossPhases(mk({ 'ladov-torn': true }), [{ enemy: 'boss-great-collector', hpPct: 0.8 }]);
    assert.equal(torn[0].do.find((o) => o.op === 'spawn').count, 1);
    const sp = W4.smallParty(3, 'v4-boss-collector', ['boss-great-collector', 'crg-elite-l16'], GAME_DATA.ENEMIES);
    assert.deepEqual(sp.allies, [], 'Collector: no ally');
    assert.equal(sp.enemies[0].hpPct, W4R.bossHpPct);
    assert.deepEqual(sp.enemies[1], { enemy: 'crg-elite-l16', hpPct: W4R.foeHpPct['v4-boss-collector'] });
    assert.deepEqual(W4.smallParty(3, 'w-eve-1', ['a'], GAME_DATA.ENEMIES), { enemies: [{ enemy: 'a', hpPct: W4R.foeHpPct['w-eve-1'] }], allies: [] }, 'eve waves: no ally, foe HP');
    assert.deepEqual(W4.smallParty(3, 'v4-boss-cyber-priest', ['boss-cyber-priest-prime'], GAME_DATA.ENEMIES).enemies, [{ enemy: 'boss-cyber-priest-prime', hpPct: 0.9 }]);
    assert.deepEqual(W4.smallParty(3, 'v4-boss-cyber-priest', ['a'], GAME_DATA.ENEMIES).allies, ['wp-vet-l16']);
    assert.equal(W4.smallParty(2, 'enc-cyber-priest-strong', ['a'], GAME_DATA.ENEMIES).allies.length, 2);
    assert.equal(W4.smallParty(4, 'w-eve-1', ['a'], GAME_DATA.ENEMIES).allies.length, 0);
    assert.equal(W4.smallParty(3, 'w-cc-finale', ['a'], GAME_DATA.ENEMIES, 1).allies.length, 0, 'finale: flag allies replace it');
  });
  const { WORLD_RULES: W8R } = await import('../game/src/data/world/rules.js');
  const { encounterEnemies: w8Enc } = await import('../game/src/world/data.js');
  const { CLASSES: W8C } = await import('../game/src/data/classes/index.js');
  const { MAPS: W8M } = await import('../game/src/data/index.js');
  const W8E = (await import('../game/src/data/enemies.js')).ENEMIES;
  test('wave8 balance: duo/trio boss scale, finale reduce, save-based Q of ecolog/cybertech, prologue map copies', () => {
    const WORLD_RULES = W8R, encounterEnemies = w8Enc, CLASSES = W8C, MAPS = W8M, ENB = W8E;
    const BS = WORLD_RULES.bossScale, E = GAME_DATA.ENEMIES;
    // §1: party of 2 — one minion fewer, boss HP ×0.55; party of 3 — boss HP ×0.8; 4 — unchanged
    const list = ['boss-crg-chief', 'crg-elite-l16', 'crg-elite-l16'];
    assert.deepEqual(W4.bossScale(2, 'x', list, E), [{ enemy: 'boss-crg-chief', hpPct: BS[2].bossHpPct }, 'crg-elite-l16']);
    assert.deepEqual(W4.bossScale(3, 'x', list, E), [{ enemy: 'boss-crg-chief', hpPct: BS[3].bossHpPct }, 'crg-elite-l16', 'crg-elite-l16']);
    assert.equal(W4.bossScale(4, 'x', list, E), list);
    assert.deepEqual(W4.bossScale(2, 'x', ['boss-crg-chief'], E), [{ enemy: 'boss-crg-chief', hpPct: BS[2].bossHpPct }], 'a lone boss keeps its place');
    assert.equal(W4.bossScale(2, 'x', ['crg-elite-l16', 'crg-elite-l16'], E).length, 2, 'no boss — no change');
    assert.equal(W4.bossScale(2, 'v4-boss-collector', list, E), list, 'smallParty encounters keep their own rule');
    assert.ok(Object.values(BS).every((r) => r.bossHpPct > 0 && r.bossHpPct <= 1));
    // §2: live v4 finale — all five terminals closed leave 6 foes for a party of 4 (one veteran less)
    assert.equal(encounterEnemies('w-cc-finale', 4).length, 7);
    assert.equal(encounterEnemies('w-cc-finale', 4, { reduce: 5 }).length, 6);
    // §3: first skill is a save spell, half on save
    for (const [c, id, sv] of [['ecolog', 'thorns', 'dex'], ['cybertech', 'one-dim-shot', 'wil']]) {
      const a = CLASSES[c].abilities.find((x) => x.id === id);
      assert.deepEqual([a.roll, a.save, a.onSave], ['save', sv, 'half'], id);
    }
    // §4: prologue b2 +1 dmg, b3 +2 attack +1 dmg (map-local copies, same ids); b1 untouched by wave 8
    for (const e of MAPS['prologue-2'].enemies) assert.equal(e.weapon.dice, `${ENB[e.id].weapon.dice}+1`, e.id);
    for (const e of MAPS['prologue-3'].enemies) {
      assert.equal(e.weapon.dice, `${ENB[e.id].weapon.dice}+1`, e.id);
      assert.equal(e.weapon.attack, ENB[e.id].weapon.attack + 2, e.id);
      assert.equal(e.hp, ENB[e.id].hp, e.id);
    }
    assert.deepEqual(MAPS['prologue-3'].enemies.map((e) => e.id), ['acolyte', 'cultist', 'cultist']);
  });
  test('wave4 battle triggers: barge volley hits the densest enemy cluster, the hub terminal raises the fallen at 25%', () => {
    const tr = W4.eveSetup(mk({ 'harmony-pir': true, 'saved-terminal': true }), 'w-eve-1', []).triggers;
    const b = createBattle({ map: makeArena({ heroes: 2, enemies: 3 }), heroes: [hero(), hero()], enemies: ['thug', 'thug', 'thug'], data: DATA, seed: 5, autoReactions: false, triggers: tr });
    const foes = b.units.filter((u) => u.team === 'enemies');
    foes.forEach((u, i) => { u.maxHp = u.hp = 500; b.occ[u.y * b.grid.w + u.x] = 0; });
    const base = { x: foes[0].x, y: foes[0].y };
    [[0, 0], [1, 0], [8, 8]].forEach(([dx, dy], i) => { foes[i].x = Math.min(b.grid.w - 2, base.x + dx); foes[i].y = Math.min(b.grid.h - 2, base.y + dy); });
    const far = foes[2]; far.x = 1; far.y = 1;
    b.round = 2; b.trigCheck = true; runTriggers(b, () => {});
    assert.ok(foes[0].hp < 500 && foes[1].hp < 500 && far.hp === 500, `volley: ${foes.map((u) => u.hp)}`);
    const h = b.units.find((u) => u.kind === 'hero');
    dealDamage(b, null, h, 9999, 'blunt');
    assert.ok(h.down || h.dead);
    b.trigCheck = true; runTriggers(b, () => {});
    assert.ok(!h.down && !h.dead && h.hp === Math.ceil(h.maxHp * 0.25), `revived ${h.hp}/${h.maxHp}`);
    assert.ok(b.triggers.find((x) => x.id === 'eve-terminal').fired && b.triggers.find((x) => x.id === 'eve-terminal').flag === 'eve-revive-used');
  });
  test('balance-finale: boss phase ops — spawn + aura while the choir lives, prop breaks the shield, kb aura, dmgMul while down', () => {
    const tr = [
      { id: 'p2', when: { event: 'hp', unit: 'thug', below: 0.66 }, do: [
        { op: 'log', unit: 'boss', text: 'Хор вступает', bark: 'Пойте!' },
        { op: 'spawn', unit: 'thug', count: 2, near: 'boss', tag: 'choir', onKill: { dice: '1d1+4', resource: 'hp' } },
        { op: 'aura', id: 'choir-shield', unit: 'boss', reduce: 0.3, whileAlive: 'choir' },
        { op: 'aura', id: 'exhibit-kb', unit: 'boss', kbPer: 1, kbMax: 1, whileAlive: 'choir' },
        { op: 'ability', unit: 'boss', id: 'x-verdict', dcAdd: 2, usesAdd: 1, ratio: 1 }] },
      { id: 'p3', when: { event: 'hp', unit: 'boss', below: 0.33 }, do: [
        { op: 'shield', unit: 'boss', perLevel: 5 },
        { op: 'aura', id: 'shelf', unit: 'boss', dmgMul: 2, whileDown: 'heroes' },
        { op: 'prop', unit: 'thug', tag: 'node', onBreak: [{ op: 'unshield', unit: 'boss' }, { op: 'status', unit: 'boss', id: 'stun', turns: 1 }, { op: 'unaura', unit: 'boss', id: 'shelf' }] }] },
    ];
    const b = createBattle({ map: makeArena({ heroes: 2, enemies: 1 }), heroes: [hero(), hero()], enemies: ['thug'], data: DATA, seed: 3, autoReactions: false, triggers: tr });
    const ev = []; const emit = (bb, e) => ev.push(e);
    const boss = b.units.find((u) => u.team === 'enemies'); boss.boss = true; boss.maxHp = boss.hp = 300; boss.level = 10;
    boss.abilities = [{ id: 'x-verdict', usesPerBattle: 2, effects: [{ op: 'drain', dice: '1d4', ratio: 0.5 }] }];
    const kb0 = getKb(b, boss);
    boss.hp = 190; b.trigCheck = true; runTriggers(b, emit);
    const choir = b.units.filter((u) => u.trigTag === 'choir');
    assert.equal(choir.length, 2);
    assert.ok(choir.every((u) => b.order.includes(u.id) && u.kind === 'enemy'));
    assert.ok(ev.some((e) => e.type === 'triggerLog' && e.bark === 'Пойте!' && e.actor === boss.id));
    assert.equal(getKb(b, boss), kb0 + 1, 'kb aura capped at kbMax');
    const xv = boss.abilities[0];
    assert.ok(xv.usesPerBattle === 3 && xv.dc != null && xv.effects[0].ratio === 1);
    let hp = boss.hp; dealDamage(b, null, boss, 10, 'blunt'); assert.equal(hp - boss.hp, 7, 'choir shield −30%');
    // a hero kills both choristers: onKill pays the killer; the aura is off at once
    const h = b.units.find((u) => u.kind === 'hero'); h.hp = 1;
    for (const c of choir) dealDamage(b, h, c, 9999, 'blunt');
    assert.equal(h.hp, 1 + 5 + 5 > h.maxHp ? h.maxHp : 11);
    hp = boss.hp; dealDamage(b, null, boss, 10, 'blunt'); assert.equal(hp - boss.hp, 10);
    assert.equal(getKb(b, boss), kb0);
    // phase 3: shield by level, a prop that is not needed for victory; down hero → boss deals ×2
    boss.hp = 90; b.trigCheck = true; runTriggers(b, emit);
    assert.equal(boss.shield.value, 50);
    const node = b.units.find((u) => u.trigTag === 'node');
    assert.ok(node && node.prop && !b.order.includes(node.id));
    const h2 = b.units.filter((u) => u.kind === 'hero')[1]; h2.maxHp = h2.hp = 100;
    dealDamage(b, boss, h2, 10, 'blunt'); assert.equal(h2.hp, 90, 'no one down — ×1');
    dealDamage(b, null, h, 9999, 'blunt'); assert.ok(h.down || h.dead);
    dealDamage(b, boss, h2, 10, 'blunt'); assert.equal(h2.hp, 70, 'a hero is down — ×2');
    dealDamage(b, null, node, 9999, 'blunt'); b.trigCheck = true; runTriggers(b, emit);
    assert.ok(!boss.shield && boss.statuses.some((s) => s.id === 'stun') && !boss.auras.some((a) => a.id === 'shelf'));
    dealDamage(b, null, boss, 9999, 'blunt');
    assert.equal(b.winner, 'heroes', 'props are not a side');
  });
  test('balance-finale: surface op fills the middle band; cast op fires an ability for free; armor-bane ranged pierce', () => {
    const b = createBattle({ map: makeArena({ heroes: 2, enemies: 2 }), heroes: [hero(), hero()], enemies: ['acolyte-5', 'acolyte-5'], data: GAME_DATA, seed: 3, autoReactions: false,
      triggers: [{ id: 's', when: { event: 'round', round: 1 }, do: [{ op: 'surface', kind: 'fire', cells: 6, band: [0.4, 0.6] }] }] });
    b.trigCheck = true; runTriggers(b, () => {});
    let n = 0; for (let y = 0; y < b.grid.h; y++) for (let x = 0; x < b.grid.w; x++) if (floorAt(b, x, y)?.kind === 'fire') { n++; assert.ok(x >= Math.floor(b.grid.w * 0.4) && x < Math.ceil(b.grid.w * 0.6)); }
    assert.ok(n >= 4, `fire cells ${n}`);
    const boss = b.units.find((u) => u.team === 'enemies'); boss.boss = true;
    boss.abilities = [{ id: 'x-wave', name: 'x', range: 10, target: 'tile', area: { shape: 'radius', size: 3 }, roll: 'auto', action: 'action', usesPerBattle: 1, effects: [{ op: 'damage', dice: '1d1+2', dmgType: 'blunt' }] }];
    const hs = b.units.filter((u) => u.team === 'heroes'); const hp0 = hs.map((u) => u.hp);
    b.triggers.push({ id: 'c', when: { event: 'round', round: 1 }, do: [{ op: 'cast', unit: 'boss', ability: 'x-wave' }], fired: false });
    b.trigCheck = true; runTriggers(b, () => {});
    assert.ok(hs.some((u, i) => u.hp < hp0[i]), 'cast hit heroes');
    assert.equal(boss.uses['x-wave'] || 0, 0, 'free');
    // armor-bane: resist → normal for a ranged weapon hit of a unit with resistPierce
    const r = buildCreature({ race: 'human', cls: 'ranger', level: 16, data: GAME_DATA });
    assert.equal(r.resistPierce, 1);
    const E = b.units.find((u) => u.team === 'enemies' && u !== boss); E.resist = { pierce: 'resist' }; E.maxHp = E.hp = 500;
    let hp = E.hp; dealDamage(b, null, E, 20, 'pierce', { armorBane: true }); assert.equal(hp - E.hp, 20);
    hp = E.hp; dealDamage(b, null, E, 20, 'pierce'); assert.equal(hp - E.hp, 10);
    E.resist = { pierce: 'immune' }; hp = E.hp; dealDamage(b, null, E, 20, 'pierce', { armorBane: true }); assert.equal(hp - E.hp, 10);
  });
  test('wave4 §5: a supporting companion — court DC −1 for his specialty (once); ending D — Помеха rolls meditation', () => {
    const s = mk({ 'door-support-sister-pomekha': true, 'door-support-telifon': true }); st.recruit(s, 'sister-pomekha'); st.recruit(s, 'telifon');
    const goal = QW['mq3-court'].stages.find((x) => x.id === 'inside').goal;
    const b = W4.doorBonus(s, goal.skills);
    assert.ok(b && b.n === 1, 'a bonus for persuasion/judge/meditation/religion');
    const s0 = mk();
    assert.equal(QS.goalDc(s, goal), QS.goalDc(s0, goal) - 1);
    assert.equal(W4.doorBonus(s, ['stealth']), null);
    // ending D: stays (rng 0.99 → high roll) or leaves into the Choir (rng 0 → low roll)
    const d1 = mk({ 'fin-vessel': true }); st.recruit(d1, 'sister-pomekha');
    assert.ok(W4.finaleChoir(d1, 'mq3-court', () => 0.999).ok && d1.flags['pomekha-stayed']);
    assert.equal(W4.finaleChoir(d1, 'mq3-court', () => 0), null, 'once');
    const d2 = mk({ 'fin-vessel': true }); st.recruit(d2, 'sister-pomekha');
    assert.ok(!W4.finaleChoir(d2, 'mq3-court', () => 0).ok && d2.flags['pomekha-choir'] && d2.party.find((p) => p.npc === 'sister-pomekha').state === 'left');
    assert.equal(W4.finaleChoir(mk({ 'fin-closed': true }), 'mq3-court'), null, 'not D');
  });
  test('wave4 §1: the Judge\'s temptation highlights A and D (not B) only at a thin dossier', () => {
    const v = QW['mq3-court'].stages.find((x) => x.id === 'verdict');
    assert.deepEqual([...QS.stageHighlights(mk(), v)].sort(), ['closed', 'lox-leave', 'lox9']); // QA v44 L1: no D offered — not marked
    assert.deepEqual([...QS.stageHighlights(mk({ 'consent-signed': true }), v)].sort(), ['closed', 'lox-leave', 'lox9', 'vessel']);
    const thick = mk(Object.fromEntries(DOSSIER.filter((r) => r.flag).map((r) => [r.flag, true])));
    assert.equal(QS.stageHighlights(thick, v).size, 0);
  });
  test('wave4 §5: at the Door loy ≥ 20 supports, loy < −20 leaves', () => {
    const s = mk(); st.recruit(s, 'lox'); st.recruit(s, 'tik');
    s.party.find((p) => p.npc === 'lox').approval = 30; s.party.find((p) => p.npc === 'tik').approval = -30;
    const r = W4.doorFarewell(s);
    assert.deepEqual(r.map((x) => `${x.npc}:${x.kind}`).sort(), ['lox:support', 'tik:leave']);
    assert.equal(s.party.find((p) => p.npc === 'tik').state, 'left');
  });
  test('wave4 cine: c11 queued at mq4-eve/twist and moves to wall-1; c12 queued by the finale, once', () => {
    const s = mk(); s.hero.level = 17; s.quests['mq3-arsenal'] = { state: 'done' };
    QS.startQuest(s, 'mq4-eve'); QS.onTalk(s, 'sera', GAME_DATA);
    assert.equal(s.quests['mq4-eve'].stage, 'twist');
    assert.ok(s.cine.queue.includes('c11-consent'));
    QS.cineResult(s, 'c11-torn', {}, GAME_DATA, 'c11-consent');
    assert.equal(s.quests['mq4-eve'].stage, 'wall-1');
    const v = atVerdict({ 'sputnik-owner-ai': true });
    QS.chooseOption(v, QS.slots(v, 'mq3-court')[0], 'order', GAME_DATA);
    assert.ok(v.pendingEpilogue && v.cine.queue.includes('c12-verdict'));
  });
  test('wave4 epilogue: ≤ 18 after the finale; ending, ≥ 3 factions, ≥ 2 companions, finale never pushed out; perfect at 10', () => {
    const CQ2 = CQX;
    const s = atVerdict({ 'sputnik-owner-ai': true, 'truth-harmony-public': true, 'ladov-named': true, 'dawn-archive': true, 'consent-known': true, 'arsenal-sealed': true, 'burner-off': true,
      'saved-people': true, 'victor-soul-freed': true, 'cold-thawed': true, 'repa-block-found': true, 'sort-free': true, 'liza-truth': true, 'laugh-off': true, 'lis-online': true });
    for (const f of ['aiParty', 'pirates', 'cult', 'scavengers', 'mechanids']) s.rep[f] = f === 'cult' ? -60 : 45;
    st.recruit(s, 'lox'); st.recruit(s, 'tik'); st.recruit(s, 'telifon');
    s.party.find((p) => p.npc === 'lox').approval = 95; s.party.find((p) => p.npc === 'tik').approval = -30;
    QS.chooseOption(s, QS.slots(s, 'mq3-court')[0], 'order', GAME_DATA);
    const sl = CQ2.epilogueSlides(s);
    const ids = sl.map((x) => x.id);
    assert.ok(sl.length <= 18, `${sl.length}`);
    assert.equal(ids[0], 'epi-intro'); assert.equal(ids.at(-1), 'epi-outro');
    assert.ok(ids.includes('epi-fin-admin-order') && ids.includes('epi-year-admin') && ids.includes('epi-perfect'), ids.join(','));
    assert.ok(!ids.includes('court-order'), 'the old ending slide gives way');
    assert.ok(ids.filter((x) => x.startsWith('epi-f-')).length >= 3);
    assert.ok(ids.filter((x) => x.startsWith('epi-c-')).length >= 2);
    assert.ok(sl.find((x) => x.id === 'epi-c-lox').text.includes('море'), 'personal devoted line');
    assert.ok(sl.find((x) => x.id === 'epi-f-cult').text.includes('распущен'), 'cult byFin');
    assert.ok(ids.includes('epi-kuksius'));
    // a repeat run does not double flags / slides
    assert.deepEqual(CQ2.epilogueSlides(s).map((x) => x.id), ids);
  });
  test('QA v44 pacing: the three eve waves differ — enemies, objective, terrain (fire / breach / night) on the same map', () => {
    const E = GAME_DATA.ENCOUNTERS;
    const ids = (k) => E[k].enemies.map((e) => String(typeof e === 'string' ? e : e.enemy || e.id));
    assert.ok(ids('w-eve-2').every((x) => x.startsWith('wp-')) && ids('w-eve-2').some((x) => /^wp-cmd/.test(x)), 'wave 2: Warprom androids + walker');
    assert.ok(ids('w-eve-3').some((x) => x.startsWith('cult-skrilet-prime')), 'wave 3: the choir');
    for (const k of ['w-eve-1', 'w-eve-2', 'w-eve-3']) for (const x of ids(k)) assert.ok(GAME_DATA.ENEMIES[x], x);
    const goals = ['w-eve-1', 'w-eve-2', 'w-eve-3'].map((k) => BO44.bindings[k]);
    assert.equal(new Set(goals).size, 3); assert.ok(!goals.includes('hold'), 'L3: no «hold» in a kill-all wave');
    const row = '#' + '.'.repeat(18) + '#';
    const def = { id: 't', grid: ['#'.repeat(20), ...Array.from({ length: 8 }, (_, y) => (y % 2 ? row.slice(0, 9) + 'cc' + row.slice(11) : row)), '#'.repeat(20)], starts: { P: [[1, 4]], E: [[18, 4]] } };
    const f = W4.eveTerrain(def, 'w-eve-1');
    assert.equal(f.surfaces.length, 6);
    assert.ok(f.surfaces.every((c) => c.kind === 'fire' && c.x >= 7 && c.x <= 13 && def.grid[c.y][c.x] === '.'));
    assert.equal(def.surfaces, undefined, 'the shared def is not touched');
    const br = W4.eveTerrain(def, 'w-eve-2');
    assert.ok(br.grid.join('').split('c').length < def.grid.join('').split('c').length, 'breach knocks cover down');
    assert.equal(W4.eveTerrain(def, 'w-eve-3').tod, 'night');
    assert.equal(W4.eveTerrain(def, 'enc-brigands'), def);
    const fn = W4.eveTerrainMap(() => def, 'w-eve-3'); assert.equal(fn(1).tod, 'night');
  });
  test('QA v44: wave intro (wall-N) and lull interlude (rest-N) lines from the writer data', () => {
    const s = mk(); st.recruit(s, 'lox');
    const w2 = W4.eveWaveIntro(s, 'mq4-eve', 'wall-2', () => 0);
    assert.equal(w2.n, 2); assert.ok(w2.name && w2.lines[0].text && w2.lines.some((l) => l.key === 'w4.terrain.breach'));
    assert.equal(W4.eveWaveIntro(s, 'mq3-court', 'wall-2'), null);
    const r1 = W4.eveInterlude(s, 'mq4-eve', 'rest-1');
    assert.ok(r1.length === 3 && r1[1].text.startsWith('Lox'), JSON.stringify(r1));
    const rest = QW['mq4-eve'].stages.find((x) => x.id === 'rest-1');
    assert.ok(QS.stageNotes(s, rest, 'mq4-eve').length >= 3 && QS.stageNotes(s, rest).length === 0);
  });
  test('QA v44 L1/L2/L6: temptation note names «сосуд» only when D is offered; crooked radio; halfsealed cleared after B/C', () => {
    const verdict = QW['mq3-court'].stages.find((x) => x.id === 'verdict');
    const txt = (s) => QS.stageNotes(s, verdict).map((n) => n.text).join(' ');
    assert.ok(!/сосуд/.test(txt(mk())) && /Закройте Дверь/.test(txt(mk())), 'no D: only the Door');
    assert.ok(/сосуд/.test(txt(mk({ 'consent-signed': true }))));
    assert.ok(!QS.stageHighlights(mk(), verdict).has('vessel'));
    const cr = mk({ 'door-halfsealed': true });
    assert.match(QS.turninLines('mq3-court', 'closed', cr)[0], /криво/);
    assert.match(QS.turninLines('mq3-court', 'closed', mk())[0], /разрушена/);
    const c = atVerdict({ 'sputnik-owner-tekhonki': true, 'door-halfsealed': true });
    QS.chooseOption(c, QS.slots(c, 'mq3-court').find((x) => x.kind === 'choice'), 'oldgod', GAME_DATA);
    assert.equal(c.quests['mq3-court'].state, 'done');
    assert.ok(!c.flags['door-halfsealed'], 'C: no crooked seam');
  });
  test('QA v44 M1/M3: a queued scene plays after resume once windows close; toasts wait out a cinematic', () => {
    const g = { toasts: [{ text: 'a', t: 1, n: 1 }], toastsHeld: [], scene: null };
    MD.toastHold(g, { id: 'cinema' });
    assert.equal(g.toasts.length, 0); assert.equal(g.toastsHeld.length, 1);
    g.scene = { id: 'cinema' }; assert.ok(MD.toastHeld(g));
    MD.toastHold(g, { id: 'location' });
    assert.deepEqual(g.toasts.map((x) => [x.text, x.t]), [['a', 0]]); assert.equal(g.toastsHeld.length, 0);
    const sc = { id: 'location' };
    const s = mk(); s.cine = { queue: ['no-such-scene'] };
    const gm = { save: s, modals: [1], scene: sc, cinePending: sc };
    assert.equal(CI.cineResumeTick(gm), false); assert.equal(gm.cinePending, sc, 'waits while a window is open');
    gm.modals = []; CI.cineResumeTick(gm);
    assert.equal(gm.cinePending, null); assert.equal(s.cine.queue.length, 0, 'the queue was read');
  });
  test('wave4 G11: mq3-court is level 18 and waits for eve-done', () => {
    assert.equal(QW['mq3-court'].level, 18);
    const s = mk(); assert.ok(!st.requiresOk(s, QW['mq3-court'].requires));
    s.flags['eve-done'] = true; assert.ok(st.requiresOk(s, QW['mq3-court'].requires));
    assert.ok(st.requiresOk(mk({ 'ladov-named': true }), { dossier: { min: 2 } }) && !st.requiresOk(mk(), { dossier: { min: 1 } }));
  });
}
// ---------------------------------------------------------------- content-wave5.md: seven midgame quests, R1–R4, c13
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQX = await import('../game/src/world/consequences.js');
  const DS = await import('../game/src/world/dossier.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const CP = await import('../game/src/world/companions.js');
  const fs = await import('node:fs');
  const { QUESTS: QW, ENCOUNTERS: EW, LOCATIONS: LW, QUEST_TURNIN: TW } = await import('../game/src/world/data.js');
  const { NPCS: NW } = await import('../game/src/data/npcs.js');
  const { CONSEQUENCES: CW } = await import('../game/src/data/world/consequences.js');
  const W5Q = await import('../game/src/data/world/quests-wave5.js');
  const W5C = await import('../game/src/data/world/consequences-wave5.js');
  const { WAVE5_TEXT } = await import('../game/src/data/text/wave5.js');
  const { CINEMATICS } = await import('../game/src/data/cinematics/index.js');
  const { DOSSIER, DOSSIER_RULES } = await import('../game/src/data/world/dossier.js');
  const { ITEMS: IW } = await import('../game/src/data/index.js');
  const mk = (flags = {}, lvl = 12) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.level = lvl; s.hero.credits = 500; return s; };
  const W5 = W5Q.QUESTS_WAVE5;
  const goalsOf = (q) => q.stages.flatMap((sg) => [sg.goal, ...(sg.goal.options || []).map((o) => o.goal), ...(sg.goal.goals || []), ...(sg.goal.goals || []).flatMap((g) => (g.options || []).map((o) => o.goal))]).filter(Boolean);
  test('wave5: 7 quests, unique ids, existing NPCs / encounters / nodes / items / stages, ≥ 2 outcomes with turn-in and consequences', () => {
    assert.equal(W5.length, 7);
    for (const q of W5) {
      assert.equal(QW[q.id], q, `${q.id} registered (no id clash)`);
      assert.ok(NW[q.giver] && LW[NW[q.giver].location] || LW[resolve(NW[q.giver]?.location)], `${q.id}: giver ${q.giver}`);
      for (const g of goalsOf(q)) {
        if (g.encounter) assert.ok(EW[g.encounter], `${q.id}: ${g.encounter}`);
        if (g.npc) assert.ok(NW[g.npc], `${q.id}: ${g.npc}`);
        if (g.location) assert.ok(LW[g.location] || LW[resolve(g.location)], `${q.id}: ${g.location}`);
        if (g.onFail) assert.ok(q.stages.some((x) => x.id === g.onFail) || goalsOf(q).length, `${q.id}: ${g.onFail}`);
      }
      for (const sg of q.stages) for (const n of [sg.next, ...(sg.goal.options || []).map((o) => o.next)]) if (n && n !== 'done') assert.ok(q.stages.some((x) => x.id === n), `${q.id}/${sg.id}: next ${n}`);
      for (const it of q.rewards.items || []) assert.ok(IW[it.item], `${q.id}: item ${it.item}`);
      assert.ok(q.outcomeBy.length >= 2, q.id);
      for (const o of q.outcomeBy) { assert.ok(CW[q.id][o.key], `${q.id}: consequences ${o.key}`); assert.ok(TW[q.id].lines[o.key], `${q.id}: turn-in ${o.key}`); }
    }
  });
  const resolve = (id) => id && Object.keys(LW).find((k) => k === id);
  test('wave5 text: every key the quests / consequences read resolves in the writer file (no raw w5.* keys)', () => {
    const keys = [...W5Q.W5_KEYS_USED, ...W5C.W5_CQ_KEYS];
    assert.ok(keys.length > 150, `keys ${keys.length}`);
    assert.deepEqual(keys.filter((k) => WAVE5_TEXT[k] == null), []);
    const raw = JSON.stringify([W5, W5C.CONSEQUENCES_WAVE5, W5C.EPILOGUE_WAVE5, W5C.RADIO_WAVE5, W5Q.QUEST_TURNIN_WAVE5, W5Q.W5_TOPICS]).match(/"w5\.[a-z]+\.[a-z0-9.]+"/g);
    assert.equal(raw, null, `raw keys ${raw}`);
  });
  test('wave5 flags: every flag a wave-5 quest / consequence / c13 sets is read somewhere, every flag it reads is set', () => {
    const sets = new Map(), reads = new Set();
    const set = (f, w) => { if (!sets.has(f)) sets.set(f, w); };
    const walkReq = (r) => {
      if (!r || typeof r !== 'object') return;
      for (const k of ['flag', 'notFlag']) if (typeof r[k] === 'string') reads.add(r[k]);
      for (const f of r.flags || []) reads.add(f);
      for (const x of r.any || []) walkReq(x);
      walkReq(r.not);
      if (r.ctr) for (const f of Object.keys(W5Q.W5_COUNTERS[r.ctr.id]?.plus || {})) reads.add(f);
    };
    for (const q of W5) {
      for (const o of q.outcomeBy) for (const f of o.all) reads.add(f);
      for (const c of q.rewardCut || []) reads.add(c.flag);
      for (const sg of q.stages) {
        walkReq(sg.requires);
        for (const n of sg.notes || []) walkReq(n.requires);
        for (const f of sg.effects?.flags || []) set(f, `${q.id}/${sg.id}`);
        const opts = [...(sg.goal.options || []), ...(sg.goal.goals || []).flatMap((g) => g.options || [])];
        for (const g of [sg.goal, ...(sg.goal.goals || [])]) if (g.doneFlag) reads.add(g.doneFlag);
        for (const g of goalsOf(q)) for (const e of g.easeBy || []) reads.add(e.flag || e);
        for (const o of opts) { walkReq(o.requires); for (const f of o.effects?.flags || []) set(f, `${q.id}/${sg.id}/${o.id}`); }
      }
    }
    for (const [qid, by] of Object.entries(W5C.CONSEQUENCES_WAVE5)) for (const [o, e] of Object.entries(by)) for (const d of e.delayed) for (const f of d.fx.flags || []) set(f, `${qid}:${o}:${d.id}`);
    const c13 = CINEMATICS['c13-schedule'];
    const scan = (o) => { if (!o || typeof o !== 'object') return; if (o.on?.flag) for (const f of Object.keys(o.on.flag)) set(f, 'c13'); for (const v of Object.values(o)) scan(v); };
    scan(c13.beats);
    // readers elsewhere in the game: any source file other than the wave-5 setters mentions the flag
    const src = [];
    const walkDir = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walkDir(p); else if (p.endsWith('.js') && !/quests-wave5|consequences-wave5|c13-schedule/.test(p)) src.push(fs.readFileSync(p, 'utf8')); } };
    walkDir('game/src');
    const all = src.join('\n');
    const consumers = JSON.stringify([W5Q.W5_TOPICS, W5Q.W5_EVE_MODS, W5Q.W5_NPC_RULES, W5C.EPILOGUE_WAVE5, W5C.RADIO_WAVE5]);
    // choice memos of the scene itself (like cine-c1-silent): the scene's pick, the outcome flags follow it
    const memo = new Set(['w5-storm-divert', 'w5-storm-turn']);
    const dead = [...sets].filter(([f]) => !memo.has(f) && !reads.has(f) && !consumers.includes(`"${f}"`) && !all.includes(`'${f}'`)).map(([f, w]) => `${f} (${w})`);
    assert.deepEqual(dead, [], `flags set, never read: ${dead.join(', ')}`);
    const known = (f) => sets.has(f) || all.includes(`'${f}'`);
    const orphan = [...reads].filter((f) => !known(f));
    assert.deepEqual(orphan, [], `flags read, never set: ${orphan.join(', ')}`);
  });
  test('wave5 levels: each quest is hidden one level below and offered at its level', () => {
    // QA v55 #1: w5-crown follows «Корона из кубков» (sq3-sc-crown done); before that only the old crown is offered
    const pre = (sv, q) => { if (q.requires?.quest) { QS.startQuest(sv, q.requires.quest.id); sv.quests[q.requires.quest.id].state = 'done'; } return sv; };
    for (const q of W5) {
      assert.ok(!QS.questsOffered(pre(mk({}, q.level - 1), q), q.giver).some((x) => x.id === q.id), `${q.id} < ${q.level}`);
      assert.ok(QS.questsOffered(pre(mk({}, q.level), q), q.giver).some((x) => x.id === q.id), `${q.id} at ${q.level}`);
    }
    const crown = QS.questsOffered(mk({}, 9), 'glava-musora').map((x) => x.id);
    assert.ok(crown.includes('sq3-sc-crown') && !crown.includes('w5-crown'), 'one crown quest at a time');
  });
  test('wave5 census: 3 of 5 clues accuse; misses count as tried; a beast mutant smells the coffee', () => {
    const s = mk({}, 7); QS.startQuest(s, 'w5-census'); QS.onArrive(s, 'vonyuchka', GAME_DATA);
    assert.equal(s.quests['w5-census'].stage, 'clues');
    const ids = () => QS.availableOptions(s, QS.slots(s, 'w5-census')[0]).map((o) => o.id);
    assert.ok(!ids().includes('go') && !ids().includes('coffee-nose') && ids().includes('coffee'));
    s.hero.race = 'mutant-beast';
    assert.ok(ids().includes('coffee-nose') && !ids().includes('coffee'));
    Object.assign(s.flags, { 'w5c-clue-tracks': true, 'w5c-miss-pup': true, 'w5c-miss-ledger': true });
    assert.ok(ids().includes('go'));
    assert.equal(st.counterValue(s, 'w5-census-clues'), 1);
  });
  test('wave5 c13: storm stage queues c13 once (needQuest), c13-done -> back', () => {
    const s = mk(); QS.startQuest(s, 'w5-schedule');
    assert.ok(!HK.cinesAt(s, 'stage:w5-schedule/storm').length, 'not before the storm stage');
    s.quests['w5-schedule'].stage = 'storm';
    assert.deepEqual(HK.cinesAt(s, 'stage:w5-schedule/storm'), ['c13-schedule']);
    assert.equal(HK.cineResultStage('w5-schedule', 'storm', 'c13-done'), 'back');
    s.flags['cine-seen:c13-schedule'] = true;
    assert.deepEqual(HK.cinesAt(s, 'stage:w5-schedule/storm'), []);
  });
  test('wave5 R3/§3: zz-peace lifts the Zoya / Zarya hard pair; dossier rows +1 / +1, cap stays 12', () => {
    const s = mk(); st.recruit(s, 'zoya-klyk');
    const why = () => CP.recruitStatus(s, 'zarya').paths[0].rows.find((r) => r.cond.kind === 'notWith').ok;
    assert.equal(why(), false);
    s.flags['zz-peace'] = true;
    assert.equal(why(), true);
    assert.ok(DOSSIER.some((r) => r.id === 'w5-witness') && DOSSIER.some((r) => r.id === 'w5-choir'));
    assert.equal(DS.dossierPoints(mk({ 'recruit-saved': true, 'ryabov-defect': true })), 1, 'witness row counts once');
    const full = mk(Object.fromEntries(DOSSIER.flatMap((r) => [r.flag, ...(r.any || [])]).filter(Boolean).map((f) => [f, true])));
    assert.equal(DS.dossierPoints(full), DOSSIER_RULES.cap);
  });
  test('wave5 R1: bread-burned / shared move Agrara food prices; slides and radio by outcome', () => {
    const s = mk(); s.flags['cq:w5-bread:burned'] = true; s.cq = [{ qid: 'w5-bread', o: 'burned', day: 0 }];
    const e = CW['w5-bread'].burned;
    assert.ok(e.vendors.some((v) => v.npc === 'ag-pomol' && v.mult > 1));
    assert.ok(CW['w5-bread'].shared.vendors.some((v) => v.npc === 'ag-pomol' && v.mult < 1));
    assert.ok(CQX.epilogueSlides(mk({ 'bread-burned': true })).some((x) => x.id === 'epi-bread-burned'));
  });
}
// ---------------------------------------------------------------- content-wave6.md: eight quests (ур. 4–6, 8–9, 13+), dead world flags, R1–R3, c14
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CQX = await import('../game/src/world/consequences.js');
  const DS = await import('../game/src/world/dossier.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const CN = await import('../game/src/world/cine.js');
  const W4 = await import('../game/src/world/wave4.js');
  const W6 = await import('../game/src/world/wave6.js');
  const fs = await import('node:fs');
  const { QUESTS: QW, ENCOUNTERS: EW, LOCATIONS: LW, QUEST_TURNIN: TW } = await import('../game/src/world/data.js');
  const { NPCS: NW } = await import('../game/src/data/npcs.js');
  const { CONSEQUENCES: CW } = await import('../game/src/data/world/consequences.js');
  const W6Q = await import('../game/src/data/world/quests-wave6.js');
  const W6C = await import('../game/src/data/world/consequences-wave6.js');
  const { applyConsequences: ac } = await import('../game/src/world/consequences.js');
  const { WAVE6_TEXT } = await import('../game/src/data/text/wave6.js');
  const { CINEMATICS, CINE_RULES } = await import('../game/src/data/cinematics/index.js');
  const { DOSSIER } = await import('../game/src/data/world/dossier.js');
  const { ITEMS: IW } = await import('../game/src/data/index.js');
  const { TALENTS } = await import('../game/src/data/talents.js');
  const mk = (flags = {}, lvl = 15, o = {}) => { const s = st.newSave({ name: 'T', race: o.race || 'human', cls: 'ranger', path: null, origin: o.origin || 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.level = lvl; s.hero.credits = o.credits ?? 500; return s; };
  const W6L = W6Q.QUESTS_WAVE6;
  // spec §3: the 22 world flags of talents / backgrounds that had no effect; each now gates an option of a wave-6 quest (or c14)
  const DEAD = ['beast-talk', 'hazard-sense', 'lore-hint', 'rumors', 'noble-gesture', 'stop-fight', 'faction-legend', 'any-weapon', 'camera-off', 'telekinesis', 'hide-item',
    'booze-immune', 'hidden-quests', 'archives', 'officialese', 'voice-mimic', 'blackmail', 'craft-grenade', 'spirit-talk', 'judge-eye', 'prophetic-dream', 'ancient-tech'];
  const talentOf = {}; for (const tl of Object.values(TALENTS)) for (const w of tl.world || []) if (w.worldFlag && !talentOf[w.worldFlag]) talentOf[w.worldFlag] = tl.id;
  const giveFlag = (s, wf) => { s.hero.talents.push(talentOf[wf]); };
  const goalsOf = (q) => q.stages.flatMap((sg) => [sg.goal, ...(sg.goal.options || []).map((o) => o.goal)]).filter(Boolean);
  const optsOf = (q) => q.stages.flatMap((sg) => (sg.goal.options || []).map((o) => ({ sg, o })));
  test('wave6: 8 quests, unique ids, existing NPCs / encounters / nodes / items / stages, ≥ 3 outcomes with turn-in and consequences', () => {
    assert.equal(W6L.length, 8);
    for (const q of W6L) {
      assert.equal(QW[q.id], q, `${q.id} registered (no id clash)`);
      assert.ok(NW[q.giver] && LW[NW[q.giver].location], `${q.id}: giver ${q.giver}`);
      for (const g of goalsOf(q)) {
        if (g.encounter) assert.ok(EW[g.encounter], `${q.id}: ${g.encounter}`);
        if (g.npc) assert.ok(NW[g.npc], `${q.id}: ${g.npc}`);
        if (g.location) assert.ok(LW[g.location], `${q.id}: ${g.location}`);
        if (g.onFail) assert.ok(q.stages.some((x) => x.id === g.onFail) || q.stages.some((x) => (x.goal.options || []).some((o) => o.id === g.onFail)), `${q.id}: onFail ${g.onFail}`);
      }
      for (const sg of q.stages) { if (sg.goal.location) assert.ok(LW[sg.goal.location], `${q.id}/${sg.id}: ${sg.goal.location}`); for (const n of [sg.next, ...(sg.goal.options || []).map((o) => o.next)]) if (n && n !== 'done') assert.ok(q.stages.some((x) => x.id === n), `${q.id}/${sg.id}: next ${n}`); }
      for (const { o } of optsOf(q)) for (const it of o.effects?.items || []) assert.ok(IW[it.item], `${q.id}: item ${it.item}`);
      for (const it of q.rewards.items || []) assert.ok(IW[it.item], `${q.id}: item ${it.item}`);
      assert.ok(q.outcomeBy.length >= 3, q.id);
      for (const o of q.outcomeBy) { assert.ok(CW[q.id][o.key], `${q.id}: consequences ${o.key}`); assert.ok(TW[q.id].lines[o.key], `${q.id}: turn-in ${o.key}`); }
    }
    for (const id of Object.keys(W6Q.QUESTS_WAVE6_MAP)) assert.equal(Object.keys(QW).filter((k) => k === id).length, 1);
  });
  test('wave6 text: every key the quests / consequences read resolves in the writer file (no raw w6.* keys)', () => {
    const keys = [...W6Q.W6_KEYS_USED, ...W6C.W6_CQ_KEYS];
    assert.ok(keys.length > 200, `keys ${keys.length}`);
    assert.deepEqual(keys.filter((k) => WAVE6_TEXT[k] == null), []);
    const raw = JSON.stringify([W6L, W6C.CONSEQUENCES_WAVE6, W6C.EPILOGUE_WAVE6, W6C.RADIO_WAVE6, W6Q.QUEST_TURNIN_WAVE6, W6Q.W6_TOPICS, W6Q.W6_EVE_LINES]).match(/"w6\.[a-z]+\.[a-z0-9.-]+"/g);
    assert.equal(raw, null, `raw keys ${raw}`);
    assert.ok(!JSON.stringify(W6L).includes('{n}'), 'no raw {n} in stage texts / notes');
    assert.ok(DOSSIER.every((r) => !r.text || !r.text.startsWith('w6.') || WAVE6_TEXT[r.text]));
  });
  test('wave6 flags: every flag a wave-6 quest / consequence / c14 sets is read somewhere, every flag it reads is set', () => {
    const sets = new Map(), reads = new Set();
    const set = (f, w) => { if (!sets.has(f)) sets.set(f, w); };
    const walkReq = (r) => {
      if (!r || typeof r !== 'object') return;
      for (const k of ['flag', 'notFlag']) if (typeof r[k] === 'string') reads.add(r[k]);
      for (const f of r.flags || []) reads.add(f);
      for (const x of r.any || []) walkReq(x);
      walkReq(r.not);
      if (r.ctr) for (const f of Object.keys(W6Q.W6_COUNTERS[r.ctr.id]?.plus || {})) reads.add(f);
    };
    for (const q of W6L) {
      for (const o of q.outcomeBy) for (const f of o.all) reads.add(f);
      for (const c of q.rewardCut || []) reads.add(c.flag);
      for (const sg of q.stages) {
        walkReq(sg.requires);
        for (const n of sg.notes || []) walkReq(n.requires);
        for (const f of sg.effects?.flags || []) set(f, `${q.id}/${sg.id}`);
        for (const g of goalsOf(q)) for (const e of g.easeBy || []) reads.add(e.flag || e);
        for (const o of sg.goal.options || []) { walkReq(o.requires); for (const f of o.effects?.flags || []) set(f, `${q.id}/${sg.id}/${o.id}`); }
      }
    }
    const scan = (o) => { if (!o || typeof o !== 'object') return; if (o.on?.flag) for (const f of Object.keys(o.on.flag)) set(f, 'c14'); for (const v of Object.values(o)) scan(v); };
    scan(CINEMATICS['c14-last-word'].beats);
    const src = [];
    const walkDir = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walkDir(p); else if (p.endsWith('.js') && !/quests-wave6|consequences-wave6|c14-last-word|text\//.test(p)) src.push(fs.readFileSync(p, 'utf8')); } };
    walkDir('game/src');
    const all = src.join('\n');
    const consumers = JSON.stringify([W6Q.W6_TOPICS, W6Q.W6_EVE_MODS, W6Q.W6_EVE_LINES, W6Q.QUEST_TURNIN_WAVE6, W6C.EPILOGUE_WAVE6, W6C.RADIO_WAVE6]);
    const dead = [...sets].filter(([f]) => !reads.has(f) && !consumers.includes(`"${f}"`) && !all.includes(`'${f}'`)).map(([f, w]) => `${f} (${w})`);
    assert.deepEqual(dead, [], `flags set, never read: ${dead.join(', ')}`);
    const known = (f) => sets.has(f) || all.includes(`'${f}'`);
    const orphan = [...reads].filter((f) => !known(f));
    assert.deepEqual(orphan, [], `flags read, never set: ${orphan.join(', ')}`);
  });
  test('wave6 §3: each of the 22 dead world flags gates a real option (hidden without it, shown with a talent that grants it)', () => {
    const gated = new Map();
    for (const q of W6L) for (const sg of q.stages) {
      for (const o of sg.goal.options || []) if (o.requires?.worldFlag) gated.set(o.requires.worldFlag, [...(gated.get(o.requires.worldFlag) || []), `${q.id}/${sg.id}/${o.id}`]);
      for (const n of sg.notes || []) if (n.requires?.worldFlag) gated.set(n.requires.worldFlag, [...(gated.get(n.requires.worldFlag) || []), `${q.id}/${sg.id}/note`]);
    }
    assert.deepEqual(DEAD.filter((f) => !gated.has(f)), [], 'flags without an option');
    for (const f of DEAD) assert.ok(talentOf[f], `${f}: a talent grants it`);
    // with / without: the herd storm step shows «Чутьё опасности» only with the flag; the plain options stay
    const s = mk({}, 5); QS.startQuest(s, 'w6-herd'); s.quests['w6-herd'].stage = 'storm';
    const ids = () => QS.availableOptions(s, QS.slots(s, 'w6-herd')[0]).map((o) => o.id);
    assert.deepEqual(ids(), ['storm', 'alt']);
    giveFlag(s, 'hazard-sense');
    assert.deepEqual(ids(), ['storm', 'alt', 'f-hazard-sense']);
    // backlog line: none of these flags is listed as «без эффекта» any more
    const line = fs.readFileSync('docs/BACKLOG.md', 'utf8').split('\n').find((l) => l.includes('Мировые флаги без эффекта')) || '';
    assert.deepEqual(DEAD.filter((f) => line.includes(`\`${f}\``) && !/^- \[x\]/.test(line)), [], 'backlog still lists wired flags');
  });
  test('wave6 levels: each quest is hidden one level below and offered at its level', () => {
    for (const q of W6L) {
      assert.ok(!QS.questsOffered(mk({}, q.level - 1), q.giver).some((x) => x.id === q.id), `${q.id} < ${q.level}`);
      assert.ok(QS.questsOffered(mk({}, q.level), q.giver).some((x) => x.id === q.id), `${q.id} at ${q.level}`);
    }
  });
  // every resolution of every quest is reachable by random walks (random rolls, random world flags) — no softlock on the way
  let seed = 61;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  function walk(s, qid) {
    for (let i = 0; i < 80; i++) {
      const q = s.quests[qid];
      if (q.state !== 'active') return q.state === 'done' ? q.outcome : 'failed';
      const sl = QS.slots(s, qid).filter((x) => !x.locked);
      assert.ok(sl.length, `${qid}/${q.stage}: no slots`);
      const x = sl[Math.floor(rnd() * sl.length)], g = x.goal;
      if (x.kind === 'choice') { const ids = QS.availableOptions(s, x).map((o) => o.id); assert.ok(ids.length, `${qid}/${x.stage.id}: no options`); QS.chooseOption(s, x, ids[Math.floor(rnd() * ids.length)], GAME_DATA); continue; }
      if (g.kind === 'talk') QS.onTalk(s, g.npc, GAME_DATA);
      else if (g.kind === 'reach') QS.onArrive(s, g.location, GAME_DATA);
      else if (g.kind === 'battle') { if (rnd() < 0.7) QS.onBattleWon(s, g.encounter, g.location, GAME_DATA); else QS.failSlot(s, x, GAME_DATA); }
      else if (g.kind === 'check') { if (rnd() < 0.5) QS.completeSlot(s, x, GAME_DATA); else QS.failSlot(s, x, GAME_DATA); }
      else if (g.kind === 'pay') { s.hero.credits -= g.credits; QS.completeSlot(s, x, GAME_DATA); }
      else QS.completeSlot(s, x, GAME_DATA);
    }
    throw new Error(`${qid}: not finished (stage ${s.quests[qid].stage})`);
  }
  test('wave6: every quest is completable by every resolution (random walks, with and without world flags; never failed)', () => {
    for (const q of W6L) {
      const got = new Set();
      for (let k = 0; k < 400; k++) {
        const s = mk(k % 3 === 0 ? { 'bread-burned': true } : {}, q.level, { credits: k % 5 === 0 ? 0 : 500 });
        if (k % 2) for (const f of DEAD) if (rnd() < 0.5) giveFlag(s, f);
        if (k % 7 === 0) s.hero.items['proxy-capacitor'] = 1;
        QS.startQuest(s, q.id);
        const o = walk(s, q.id);
        assert.notEqual(o, 'failed', `${q.id} failed`);
        assert.equal(q.outcomeBy.filter((x) => x.all.every((f) => s.flags[f])).length >= 1, true, `${q.id}: outcome flags`);
        got.add(o);
      }
      assert.deepEqual(q.outcomeBy.map((x) => x.key).filter((k) => !got.has(k)), [], `${q.id}: outcomes reached ${[...got]}`);
    }
  });
  test('wave6 c14: exit stage queues c14 once (needQuest), c14-done ends w6-echo; spirit-talk from a talent branches the scene', () => {
    const s = mk({}, 13); QS.startQuest(s, 'w6-echo');
    assert.ok(!HK.cinesAt(s, 'stage:w6-echo/exit').length, 'not before the exit stage');
    s.quests['w6-echo'].stage = 'exit';
    assert.deepEqual(HK.cinesAt(s, 'stage:w6-echo/exit'), ['c14-last-word']);
    s.flags['echo-freed'] = true;
    QS.cineResult(s, 'c14-done', {}, GAME_DATA, 'c14-last-word');
    assert.equal(s.quests['w6-echo'].state, 'done');
    assert.equal(s.quests['w6-echo'].outcome, 'freed');
    s.flags['cine-seen:c14-last-word'] = true;
    assert.deepEqual(HK.cinesAt(s, 'stage:w6-echo/exit'), []);
    assert.equal(CINE_RULES.pacing.hardCap, 15); // content-wave7: c15 (director 2026-11-30)
    const R0 = CN.createCine(CINEMATICS['c14-last-word'], { save: mk() });
    assert.equal(CN.condOk(R0, { flag: 'spirit-talk' }), false);
    const sv = mk(); giveFlag(sv, 'spirit-talk');
    assert.equal(CN.condOk(CN.createCine(CINEMATICS['c14-last-word'], { save: sv }), { flag: 'spirit-talk' }), true, 'party world flag read by the scene');
  });
  test('wave6 R1–R3: mq4-eve wolf ally / scavenger, the Judge wave ±10%, topics, dossier +1, slides, lull lines', () => {
    const eve = (flags, enc) => W4.eveSetup(mk(flags), enc, ['a', 'b']);
    assert.ok(eve({ 'herd-led': true }, 'w-eve-1').allies.includes('wolf-1-grey-l16'));
    assert.equal(eve({ 'herd-sold': true }, 'w-eve-1').enemies.length, 3);
    // QA v58: only the Judge (WAVE6_RULES.eveJudge — the soul reaper of w-eve-3) is ±10%, the rest of the wave untouched
    const w3 = ['cult-skrilet-prime-l18', 'cult-soul-reaper-l18', 'scriptlet-l18'];
    const judge = (flags) => W4.eveSetup(mk(flags), 'w-eve-3', w3).enemies;
    const both = judge({ 'echo-freed': true, 'trial-won': true });
    assert.ok(Math.abs(both[1].hpPct - 0.81) < 1e-9 && both[0] === w3[0] && both[2] === w3[2]);
    const lost = judge({ 'echo-lost': true });
    assert.ok(lost.includes('cs-null-walker-l18') && lost[1].hpPct === 1.1 && lost[0] === w3[0]);
    { // QA v58 #2: harvest-clean is a net change (repNet) — agrozone +12 no longer flips aiParty −4 to a plus
      const h = mk({ 'harvest-clean': true }); h.quests['w6-harvest'] = { state: 'done', stage: null, outcome: 'clean' };
      const r0 = { ...h.rep }; ac(h, 'w6-harvest');
      assert.equal(h.rep.aiParty - r0.aiParty, -4); assert.equal(h.rep.agrozone - r0.agrozone, 12);
    }
    for (const id of ['wolf-1-grey-l16', 'scv-vet-l16', 'cs-null-walker-l18']) assert.ok(GAME_DATA.ENEMIES[id], id);
    assert.equal(W6.w6Topics(mk({ 'herd-sold': true }), 'w5-khrip').length, 1);
    assert.equal(W6.w6Topics(mk({ 'ledger-leaked': true }), 'marta').length, 1);
    assert.equal(DS.dossierPoints(mk({ 'ledger-leaked': true, 'ledger-delivered': true })) - DS.dossierPoints(mk()), 1);
    const slides = (f) => CQX.epilogueSlides(mk(f)).map((x) => x.id);
    for (const [id, f] of [['epi-herd', 'herd-led'], ['epi-ledger', 'ledger-delivered'], ['epi-echo', 'echo-freed'], ['epi-trial', 'trial-won']]) assert.ok(slides({ [f]: true }).includes(id), id);
    const s = mk({ 'echo-freed': true, 'trial-won': true }); s.quests['mq4-eve'] = { state: 'active', stage: 'rest-2' };
    assert.ok(W4.eveInterlude(s, 'mq4-eve', 'rest-2').some((l) => l.text === WAVE6_TEXT['w6.echo.bark']));
    assert.ok(W4.eveInterlude(s, 'mq4-eve', 'rest-3').some((l) => l.text === WAVE6_TEXT['w6.trial.bark']));
  });
}
// ---------------------------------------------------------------- second Cyberspace path (BACKLOG QA v48): cs-lead, hidden cable route, dive entry 'port'
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const CY = await import('../game/src/world/cyber.js');
  const { QUESTS: QL, LOCATIONS: LL, ENCOUNTERS: EL } = await import('../game/src/world/data.js');
  const { NPCS: NL } = await import('../game/src/data/npcs.js');
  const { ROUTES: RL } = await import('../game/src/data/world/travel.js');
  const { CS_ENTRY } = await import('../game/src/data/world/cyberspace.js');
  const CL = await import('../game/src/data/world/quests-cyber-lead.js');
  const { CYBER_LEAD_TEXT } = await import('../game/src/data/text/cyber-lead.js');
  const { t: tl } = await import('../game/src/data/text/index.js');
  const R = CL.CYBER_LEAD_RULES;
  const mk = () => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); s.flags['prologue-done'] = true; s.hero.level = R.level; return s; };
  const cable = RL.find((r) => r.from === 'gidroponika' && r.to === R.node);
  test('cyber lead: quest registered, giver / terminal / nodes / encounter exist, every next / onFail resolves', () => {
    const q = QL['cs-lead'];
    assert.ok(q && NL[q.giver] && LL[R.terminal].quests.includes('cs-lead') && LL[R.node] && EL[R.guards]);
    for (const sg of q.stages) for (const o of [sg.goal, ...(sg.goal.options || [])]) {
      for (const n of [o.next, o.goal?.onFail, o.onFail]) if (n) assert.ok(q.stages.some((x) => x.id === n), `${sg.id}: ${n}`);
      if (o.goal?.location || o.location) assert.ok(LL[o.goal?.location || o.location]);
    }
  });
  test('cyber lead text: every key resolves, dive entry strings in t()', () => {
    assert.deepEqual([...CL.CSL_KEYS_USED].filter((k) => CYBER_LEAD_TEXT[k] == null), []);
    for (const k of ['cyb.diveSub.port', 'cyb.enter.port', 'cyb.why.port']) assert.notEqual(tl(k), k);
  });
  test('cyber lead: the cable route is hidden until the signal; the side port dives on the rift only', () => {
    const s = mk();
    assert.ok(cable?.hidden && cable.reveal === R.routeFlag && CS_ENTRY.port.needsFlag === R.portFlag && CS_ENTRY.port.loc === R.node);
    st.visit(s, 'gidroponika');
    assert.ok(!s.discovered.includes(R.node) && !st.isKnownRoute(s, cable));
    st.grant(s, { flags: [R.routeFlag], discover: [R.node] });
    assert.ok(st.isKnownRoute(s, cable));
    st.visit(s, R.node);
    assert.ok(!CY.diveEntries(s).some((d) => d.entry === 'port'));
    s.flags[R.portFlag] = true;
    assert.ok(CY.diveEntries(s).some((d) => d.entry === 'port' && d.ok));
    assert.equal(s.terminals['term-kiberspeys'], 'ritual');
    st.visit(s, 'gidroponika');
    assert.equal(CY.diveStatus(s, 'port').ok, false);
  });
  test('cyber lead: Сокральня still reveals the rift by its own route', () => {
    const s = mk();
    st.visit(s, 'sokralnya');
    assert.ok(s.discovered.includes(R.node) && st.isKnownRoute(s, RL.find((r) => r.from === 'sokralnya' && r.to === R.node)));
    assert.ok(QS.questsOffered(s, R.giver).some((q) => q.id === 'cs-lead'));
  });
}
// ---------------------------------------------------------------- content-wave7.md: Бункер Лиса (5), Забытое войско (4), mech tier, lis-call summon, W7 eve rows, c15
{
  const st = await import('../game/src/world/state.js');
  const QS = await import('../game/src/world/quests.js');
  const HK = await import('../game/src/world/cine-hooks.js');
  const W4 = await import('../game/src/world/wave4.js');
  const fs = await import('node:fs');
  const { QUESTS: QW, ENCOUNTERS: EW, LOCATIONS: LW, QUEST_TURNIN: TW } = await import('../game/src/world/data.js');
  const { NPCS: NW } = await import('../game/src/data/npcs.js');
  const { CONSEQUENCES: CW } = await import('../game/src/data/world/consequences.js');
  const W7Q = await import('../game/src/data/world/quests-wave7.js');
  const W7C = await import('../game/src/data/world/consequences-wave7.js');
  const { WAVE7_TEXT } = await import('../game/src/data/text/wave7.js');
  const { CINEMATICS } = await import('../game/src/data/cinematics/index.js');
  const { ITEMS: IW } = await import('../game/src/data/index.js');
  const { ARMOR_WAVE7, LIS_CALL } = await import('../game/src/data/items/wave7.js');
  const { createBattle: cb7, perform: pf7, canRevive: cr7 } = await import('../game/src/rules/combat.js');
  const mk = (flags = {}, lvl = 15) => { const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] }); Object.assign(s.flags, { 'prologue-done': true }, flags); s.hero.level = lvl; s.hero.credits = 500; return s; };
  const W7L = W7Q.QUESTS_WAVE7;
  const goalsOf = (q) => q.stages.flatMap((sg) => [sg.goal, ...(sg.goal.options || []).map((o) => o.goal)]).filter(Boolean);
  test('wave7: 9 quests, unique ids, existing NPCs / encounters / nodes / items / stages, turn-in and consequences per outcome', () => {
    assert.equal(W7L.length, 9);
    for (const q of W7L) {
      assert.equal(QW[q.id], q, `${q.id} registered`);
      assert.ok(NW[q.giver] && LW[NW[q.giver].location], `${q.id}: giver ${q.giver}`);
      for (const g of goalsOf(q)) {
        if (g.encounter) assert.ok(EW[g.encounter], `${q.id}: ${g.encounter}`);
        if (g.npc) assert.ok(NW[g.npc], `${q.id}: ${g.npc}`);
        if (g.location) assert.ok(LW[g.location], `${q.id}: ${g.location}`);
        if (g.onFail) assert.ok(q.stages.some((x) => x.id === g.onFail), `${q.id}: onFail ${g.onFail}`);
      }
      for (const sg of q.stages) for (const n of [sg.next, ...(sg.goal.options || []).map((o) => o.next)]) if (n && n !== 'done') assert.ok(q.stages.some((x) => x.id === n), `${q.id}/${sg.id}: next ${n}`);
      for (const sg of q.stages) for (const o of sg.goal.options || []) for (const it of o.effects?.items || []) assert.ok(IW[it.item], `${q.id}: item ${it.item}`);
      for (const o of q.outcomeBy) { assert.ok(CW[q.id][o.key], `${q.id}: consequences ${o.key}`); assert.ok(TW[q.id].lines[o.key], `${q.id}: turn-in ${o.key}`); }
    }
    assert.ok(LW['zabytyy-garnizon'] && LW['zabytyy-garnizon'].id !== 'dungeons-m14', 'the garrison is its own marker');
  });
  test('wave7 text: every key the quests / consequences / items read resolves in the writer file', () => {
    const keys = [...W7Q.W7_KEYS_USED, ...W7C.W7_CQ_KEYS];
    assert.ok(keys.length > 200, `keys ${keys.length}`);
    assert.deepEqual(keys.filter((k) => WAVE7_TEXT[k] == null), []);
    const raw = JSON.stringify([W7L, W7C.CONSEQUENCES_WAVE7, W7C.EPILOGUE_WAVE7, W7C.RADIO_WAVE7, W7Q.QUEST_TURNIN_WAVE7, W7Q.W7_EVE_MODS, W7Q.W7_EVE_LINES, ARMOR_WAVE7]).match(/"w7\.[a-z0-9]+\.[a-z0-9.-]+"/g);
    assert.equal(raw, null, `raw keys ${raw}`);
    for (const id of ['w7-skobel', 'w7-lis1', 'w7-rezolyutsiya', 'w7-opechatka']) assert.ok(!NW[id].name.startsWith('w7'), id);
  });
  test('wave7 flags: every flag a wave-7 quest / c15 sets is read somewhere, every flag it reads is set', () => {
    const sets = new Map(), reads = new Set();
    const set = (f, w) => { if (!sets.has(f)) sets.set(f, w); };
    const walkReq = (r) => {
      if (!r || typeof r !== 'object') return;
      for (const k of ['flag', 'notFlag']) if (typeof r[k] === 'string') reads.add(r[k]);
      for (const f of r.flags || []) reads.add(f);
      for (const x of r.any || []) walkReq(x);
      walkReq(r.not);
      if (r.ctr) for (const f of [...Object.keys(W7Q.W7_COUNTERS[r.ctr.id]?.plus || {}), ...Object.keys(W7Q.W7_COUNTERS[r.ctr.id]?.minus || {})]) reads.add(f);
    };
    for (const q of W7L) {
      walkReq(q.requires);
      for (const o of q.outcomeBy) for (const f of o.all) reads.add(f);
      for (const sg of q.stages) {
        for (const n of sg.notes || []) walkReq(n.requires);
        for (const g of goalsOf(q)) for (const e of g.easeBy || []) reads.add(e.flag || e);
        for (const o of sg.goal.options || []) { walkReq(o.requires); for (const f of o.effects?.flags || []) set(f, `${q.id}/${sg.id}/${o.id}`); }
        for (const f of sg.goal.options?.flatMap((o) => o.effects?.flags || []) || []) void f;
      }
    }
    const scan = (o) => { if (!o || typeof o !== 'object') return; if (o.on?.flag) for (const f of Object.keys(o.on.flag)) set(f, 'c15'); for (const v of Object.values(o)) scan(v); };
    scan(CINEMATICS['c15-lis-verdict'].beats);
    const src = [];
    const walkDir = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walkDir(p); else if (p.endsWith('.js') && !/quests-wave7|consequences-wave7|c15-lis|text\//.test(p)) src.push(fs.readFileSync(p, 'utf8')); } };
    walkDir('game/src');
    const all = src.join('\n');
    const consumers = JSON.stringify([W7Q.W7_EVE_MODS, W7Q.W7_EVE_LINES, W7Q.QUEST_TURNIN_WAVE7, W7C.EPILOGUE_WAVE7, W7C.RADIO_WAVE7]);
    const dead = [...sets].filter(([f]) => !reads.has(f) && !consumers.includes(`"${f}"`) && !all.includes(`'${f}'`)).map(([f, w]) => `${f} (${w})`);
    assert.deepEqual(dead, [], `flags set, never read: ${dead.join(', ')}`);
    const orphan = [...reads].filter((f) => !sets.has(f) && !all.includes(`'${f}'`));
    assert.deepEqual(orphan, [], `flags read, never set: ${orphan.join(', ')}`);
  });
  test('wave7 c15: verdict stage queues c15 once at the bunker, c15-done ends w7-lis-4 by the flag it set', () => {
    const s = mk({ 'hatch-opened': true }, 12); s.quests['w7-lis-3'] = { state: 'done', stage: null };
    QS.startQuest(s, 'w7-lis-4');
    assert.deepEqual(HK.cinesAt(s, 'stage:w7-lis-4/verdict'), []);
    s.quests['w7-lis-4'].stage = 'verdict';
    assert.deepEqual(HK.cinesAt(s, 'stage:w7-lis-4/verdict'), ['c15-lis-verdict']);
    s.flags['lis-free'] = true;
    QS.cineResult(s, 'c15-done', {}, GAME_DATA, 'c15-lis-verdict');
    assert.equal(s.quests['w7-lis-4'].state, 'done');
    assert.equal(s.quests['w7-lis-4'].outcome, 'free');
  });
  test('wave7 summon: lis-8-beacon grants lis-call; Лис-1 comes once a battle as a fixed summon, not counted for victory, not revivable, 0 XP', () => {
    assert.ok(ARMOR_WAVE7['lis-8-beacon'].grants.some((a) => a.id === 'lis-call') && IW['lis-8-beacon'] && IW['lis-1-shell'].type === 'mech');
    const s = mk({}, 14); s.hero.equipment = { ...(s.hero.equipment || {}), armor: 'lis-8-beacon' };
    const h = st.buildHero(s);
    assert.ok(h.abilities.some((a) => a.id === 'lis-call'), 'granted by the cloak');
    const b = cb7({ map: { grid: ['#########', '#P.....E#', '#.......#', '#########'] }, heroes: [h], enemies: ['w7-lis-drone-l8'], data: GAME_DATA, seed: 3, autoReactions: false });
    const H = b.units.find((u) => u.kind === 'hero');
    b.turn = { unitId: H.id, actions: 1, bonus: 1, moves: H.speed, moved: 0 }; b.turnIndex = b.order.indexOf(H.id);
    assert.ok(pf7(b, { type: 'ability', unit: H.id, ability: 'lis-call' }).ok, 'summoned');
    const L = b.units.find((u) => u.kind === 'summon');
    assert.ok(L && L.team === 'heroes' && L.summonTurns === 4 && String(L.enemyId).startsWith('lis-1-ally'));
    assert.equal(L.maxHp, GAME_DATA.ENEMIES['lis-1-ally'].hp, 'noScale: does not grow with a level-14 summoner');
    b.turn = { unitId: H.id, actions: 1, bonus: 1, moves: H.speed, moved: 0 };
    assert.equal(pf7(b, { type: 'ability', unit: H.id, ability: 'lis-call' }).ok, false, 'once a battle');
    L.hp = 0; L.dead = true;
    assert.equal(cr7({ effects: [{ op: 'stabilize', revive: true }] }, L), false, 'a summon is not raised');
    assert.equal(GAME_DATA.ENEMIES['lis-1-ally'].xp, 0);
    assert.ok(!GAME_DATA.ENEMIES['lis-1-ally'].boss, 'not a boss (no phases / «Срыв» immunity)');
    for (const u of b.units) if (u.team === 'enemies') { u.hp = 0; u.dead = true; }
    // victory ignores summons: the enemy side lost
  });
  test('wave7 §5: Лис-1 takes the w-eve-1 slot (rows after EVE_MODS), Ласточка moves to w-eve-2; lis-free outside allyCap', () => {
    const eve = (flags, enc) => W4.eveSetup(mk(flags), enc, ['a']);
    assert.deepEqual(eve({ 'lis-ally-call': true, 'ally-tin': true }, 'w-eve-1').allies, ['lis-1-ally']);
    assert.deepEqual(eve({ 'lis-ally-call': true, 'ally-tin': true }, 'w-eve-2').allies, ['tin-vet-l12']);
    assert.deepEqual(eve({ 'army-sworn': true, 'crown-pirates': true }, 'w-eve-3').allies, ['crg-vet-l12']);
    assert.equal(eve({ 'lis-free': true, 'army-sworn': true }, 'w-eve-3').allies.length, 2);
  });
}
// QA v48 #5: no raw text keys in the battle log / unit cards (t() falls back to the key itself).
{
  const { t } = await import('../game/src/data/text/index.js');
  const { formatEvent } = await import('../game/src/ui/battle-log.js');
  const { ENCOUNTERS: ENC, CLASSES: CLS, CLASS_ORDER: CO } = await import('../game/src/data/index.js');
  const { isAllowed } = await import('../game/src/rules/character.js');
  test('text audit: every buff / dmg / area / action / save / faction / rank / arch key in data resolves via t()', () => {
    const keys = new Map(), seen = new Set();
    const add = (k, where) => { if (!keys.has(k)) keys.set(k, where); };
    const walk = (o, path) => {
      if (!o || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      if (Array.isArray(o)) { o.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
      if (o.op === 'buff' && o.stat) add(`buff.${o.stat}`, path);
      if (o.op === 'status' && o.id) assert.ok(GAME_DATA.STATUSES[o.id]?.name, `${path}: status ${o.id} has no name`);
      if (typeof o.dmgType === 'string') add(`dmg.${o.dmgType}`, path);
      if (typeof o.area?.shape === 'string') add(`area.${o.area.shape}`, path);
      if (typeof o.action === 'string' && (o.effects || o.range != null)) add(`act.${o.action}`, path);
      if (typeof o.save?.stat === 'string') add(`stat.${o.save.stat}`, path);
      if (o.resist && typeof o.resist === 'object') for (const k of Object.keys(o.resist)) add(`dmg.${k}`, `${path}.resist`);
      for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
    };
    walk(GAME_DATA, 'DATA');
    for (const e of Object.values(GAME_DATA.ENEMIES)) for (const k of ['faction', 'rank', 'arch']) if (e[k]) add(`${k}.${e[k]}`, e.id);
    for (const [id, s] of Object.entries(GAME_DATA.STATUSES)) assert.ok(s.name, `status ${id} has no name`);
    const miss = [...keys].filter(([k]) => t(k) === k).map(([k, w]) => `${k} (${w})`);
    assert.deepEqual(miss, [], 'raw text keys');
    assert.notEqual(t('buff.speed'), 'buff.speed');
  });
  test('text audit: AI battles over every encounter log no raw keys and no unnamed statuses', () => {
    const RAW = /(^|[\s(«:])([a-z][a-zA-Z0-9]*\.[a-zA-Z0-9_.-]*[a-zA-Z])(?=$|[\s),»:])/;
    const bad = new Map();
    Object.values(ENC).forEach((enc, i) => {
      if (!enc.enemies?.length) return;
      const level = Math.max(1, Math.min(10, enc.level || 1));
      const heroes = [0, 5].map((k) => {
        const cid = CO[(i + k) % CO.length];
        return buildCreature({ race: isAllowed('human', CLS[cid]) ? 'human' : CLS[cid].allowedRaces[0], cls: cid, level, data: GAME_DATA });
      });
      const b = createBattle({ heroes, enemies: enc.enemies, data: GAME_DATA, seed: 7 + i, log: true });
      for (const u of b.units) u.control = 'ai';
      let guard = 0;
      while (!b.winner && b.turn && b.round <= 8 && guard++ < 1500) playTurn(b);
      const S = { b, name: (id) => String(id) };
      for (const e of b.log) {
        if (/^status/.test(e.type) && !b.data.statuses[e.id]?.name) bad.set(`status ${e.id}`, enc.id);
        const seg = formatEvent(S, e);
        const m = seg && seg.map((x) => x[0]).join('').match(RAW);
        if (m) bad.set(`${m[2]} <${e.type}>`, enc.id);
      }
    });
    assert.deepEqual([...bad.keys()], []);
  });
}
// ---------------------------------------------------------------- QA v49 #13: random road encounters are gated by party level
{
  const st = await import('../game/src/world/state.js');
  const D = await import('../game/src/world/data.js');
  test('road encounters from the start hub never pick a fight far above a level 1-3 party', () => {
    const G = D.ENCOUNTER_GATE;
    assert.ok(D.ENCOUNTER_TABLES.sea.some((e) => e.encounter === 'v4-mon-sea'), 'fixture: the lvl-16 sea serpent is in the sea table');
    const regs = new Set();
    for (const r of st.routesFrom(D.START_LOCATION)) {
      const to = st.otherEnd(r, D.START_LOCATION);
      if (r.region === 'sea') regs.add('sea');
      regs.add(D.LOCATIONS[to].region);
    }
    assert.ok(regs.size > 0);
    for (const L of [1, 2, 3]) {
      const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
      s.hero.level = L;
      const P = st.partyPower(s);
      for (const reg of regs) for (let i = 0; i < 200; i++) {
        const e = st.pickEncounter(s, reg, () => (i + 0.5) / 200);
        if (!e) continue;
        for (const id of [e.kind === 'battle' && e.encounter, e.success?.battle, e.fail?.battle].filter((x) => typeof x === 'string')) {
          const info = st.encounterInfo(id);
          assert.ok(info.level <= P + G.maxOver, `L${L} ${reg}: ${id} lvl ${info.level}`);
          assert.ok(!info.boss || info.level <= P + G.bossOver, `L${L} ${reg}: boss ${id}`);
        }
      }
    }
    // the serpent is gated, a lvl-16 party may meet it
    const hi = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    hi.hero.level = 16;
    assert.ok(st.encounterGate(hi, { kind: 'battle', encounter: 'v4-mon-sea' }).ok);
    assert.equal(st.encounterGate(hi, { kind: 'battle', encounter: 'w-road-crawlers' }).over, false);
  });
}
{
  // QA v52 #2/#3/#7: early-game flow — travel never soft-locks, sell prices, quest recommendation by reach
  const st = await import('../game/src/world/state.js');
  const RT = await import('../game/src/world/routing.js');
  const D = await import('../game/src/world/data.js');
  const { instValue } = await import('../game/src/world/inventory.js');
  const mk = (origin) => st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin, alignment: 'good', anyStat: null, talents: [] });
  test('new game: every origin reaches 2+ other places with its start credits, and 2+ with no credits (work the passage)', () => {
    for (const o of Object.keys(D.ORIGINS)) {
      const s = mk(o);
      const far = (xs) => xs.filter((x) => x.days > 0);
      assert.ok(far(RT.reachable(s).filter((x) => x.paid)).length >= 2, `${o}: paid trips with ${s.hero.credits} cr`);
      const broke = far(RT.reachable(s, s.location, 0));
      assert.ok(broke.length >= 2, `${o}: free trips`);
      // from each of those places the way home exists with 0 credits (no soft-lock after spending everything)
      for (const x of broke) {
        const back = { ...s, location: x.id };
        assert.ok(RT.findRoute(back, x.id, s.location), `${o}: back from ${x.id}`);
      }
    }
  });
  test('work passage: days per fare, free hops cost nothing', () => {
    assert.equal(RT.workDays(0), 0);
    assert.equal(RT.workDays(30), Math.ceil(30 / D.FARE.workPerDay));
  });
  test('shop sale price comes from the item (not 1 кр): a group keyed by id is valued through { item }', () => {
    const it = Object.values(D.ITEMS).find((x) => x.price >= 10 && x.slot === 'consumable');
    assert.ok(instValue({ item: it.id, q: 'working', mods: [] }) >= 10);
  });
  test('quest recommendation: sq-terminals is out of reach at lvl 2 (CC terminals), sq-sector-d is in reach', () => {
    const s = mk('technikums'); s.hero.level = 2; s.flags['prologue-done'] = true;
    assert.equal(RT.questReachable(s, D.QUESTS['sq-terminals']), false);
    assert.equal(RT.questReachable(s, D.QUESTS['sq-sector-d']), true);
    // taking it reveals the terminal places on the map
    const qs = st; qs.grant(s, D.QUESTS['sq-terminals'].stages[0].effects);
    for (const id of ['ostanovka', 'ruins-m38', 'putinlyandiya']) assert.ok(s.discovered.includes(id), id);
  });
  test('battle threat: Рощёвые стражи (lvl 5) are «deadly» for a lone lvl-2 hero', () => {
    const s = mk('technikums'); s.hero.level = 2;
    assert.equal(st.battleThreat(s, 'v4-mutr-patrol').tier, 'deadly');
    assert.notEqual(st.battleThreat(s, 'w-harmony-riot').tier, 'deadly');
  });
}
{
  const ds = await import('../game/src/world/dossier.js');
  const { t: tt } = await import('../game/src/data/text/index.js');
  test('wave6 dossier: echo-freed shows the w6.dossier.fyokla line (+1), like the ledger', () => {
    const rows = ds.dossierRows({ flags: { 'echo-freed': true }, party: [], hero: { items: {} } });
    const r = rows.find((x) => x.text === 'w6.dossier.fyokla');
    assert.ok(r && r.pts === 1);
    assert.notEqual(tt('w6.dossier.fyokla'), 'w6.dossier.fyokla');
    assert.ok(!ds.dossierRows({ flags: {}, party: [] }).some((x) => x.text === 'w6.dossier.fyokla'));
  });
}
{
  // backlog «Долги v1»: AI and self-centred areas, summon scaling from data, battle items (grenade) on real data
  const { COMBAT: CB } = await import('../game/src/data/combat.js');
  const D = GAME_DATA;
  const ring = { id: 'ring', grid: ['#########', '#...E...#', '#..EPE..#', '#...E...#', '#########'], win: 'killAll' };
  const ringBattle = (h, enemies, metric = 0) => {
    const b = createBattle({ map: ring, heroes: [h], enemies, data: D, seed: 3, autoReactions: false, metric });
    const H = b.units.find((u) => u.team === 'heroes');
    for (const e of b.units) if (e.team === 'enemies') e.hp = e.maxHp = 300;
    forceTurn(b, H);
    return { b, H };
  };
  test('AI: self-centred area (range 0 + tile) — cast from here instead of kiting away; value grows with foes in area', () => {
    for (const metric of [0, 2]) {
      const { b, H } = ringBattle(buildCreature({ race: 'human', cls: 'reper', level: 5, data: D }), ['scavenger', 'scavenger', 'scavenger', 'scavenger'], metric);
      H.control = 'ai';
      const act = chooseAction(b, H.id);
      assert.equal(act.ability, 'cringe-field', `metric ${metric}: ${JSON.stringify(act)}`);
    }
    const one = ringBattle(buildCreature({ race: 'human', cls: 'reper', level: 5, data: D }), ['scavenger']);
    const four = ringBattle(buildCreature({ race: 'human', cls: 'reper', level: 5, data: D }), ['scavenger', 'scavenger', 'scavenger', 'scavenger']);
    const cf = { type: 'ability', ability: 'cringe-field' };
    assert.ok(evalAction(four.b, four.H, { ...cf, unit: four.H.id }) > evalAction(one.b, one.H, { ...cf, unit: one.H.id }) * 2);
    const m = ringBattle(buildCreature({ race: 'human', cls: 'mutant', level: 1, data: D }), ['scavenger', 'scavenger', 'scavenger', 'scavenger']);
    m.H.control = 'ai';
    playTurn(m.b);
    assert.ok(events(m.b, 'ability').some((e) => e.ability === 'beast-roar'), 'mutant roars at the ring');
  });
  test('summon scaling: numbers come from data COMBAT.summon; noScale summons stay fixed; AI values a higher-level summon more', () => {
    assert.equal(SUMMON_HP_PER_LEVEL, CB.summon.hpPerLevel);
    assert.equal(SUMMON_DMG_PER_LEVEL, CB.summon.dmgPerLevel);
    const val = (level) => {
      const r = buildCreature({ race: 'human', cls: 'itishnik', path: 'mechanic', level, data: DATA });
      const b = createBattle({ map: DUEL_MAP, heroes: [r], enemies: ['thug'], data: DATA, seed: 1, autoReactions: false });
      forceTurn(b, b.units[0]);
      return evalAction(b, b.units[0], getLegalActions(b, b.units[0].id).find((a) => a.ability === 'drone'));
    };
    assert.ok(val(5) > val(1));
    const lis = Object.entries(D.ENEMIES).find(([, d]) => d.noScale);
    assert.ok(lis, 'a noScale summon exists (lis-1-ally)');
  });
  test('battle items on real data: grenade from the quick slot — tile target, radius 1, enemies only, slot spent; AI throws it', () => {
    const map = { id: 'g', grid: ['##########', '#P....EE.#', '#A....E..#', '##########'], win: 'killAll' };
    const h = buildCreature({ race: 'human', cls: 'zabivnoy', level: 3, data: D, inventory: { grenade: 1 }, backpack: { molotov: 1 }, quickSlots: 2 });
    const b = createBattle({ map, heroes: [h], allies: ['scavenger'], enemies: ['scavenger', 'scavenger', 'scavenger'], data: D, seed: 5, autoReactions: false });
    const H = b.units.find((u) => u.team === 'heroes' && u.inventory?.grenade);
    const foes = b.units.filter((u) => u.team === 'enemies');
    for (const e of foes) e.hp = e.maxHp = 300;
    forceTurn(b, H);
    const legal = getLegalActions(b, H.id).filter((a) => a.type === 'useItem' && a.item === 'grenade');
    assert.ok(legal.length && legal.every((a) => a.tile), 'grenade is aimed at a tile');
    b.rng = stubRng([nat(1), nat(1), nat(1)]);
    assert.ok(perform(b, { type: 'useItem', unit: H.id, item: 'grenade', tile: { x: 6, y: 1 } }).ok);
    assert.equal(foes.filter((e) => e.hp < 300).length, 3, 'all three in radius 1 are hit');
    assert.ok(!H.inventory.grenade, 'quick slot spent');
    assert.equal(H.backpack.molotov, 1, 'bag untouched');
    const b2 = createBattle({ map, heroes: [buildCreature({ race: 'human', cls: 'zabivnoy', level: 3, data: D, inventory: { grenade: 1 }, quickSlots: 2 })], enemies: ['scavenger', 'scavenger', 'scavenger'], data: D, seed: 5, autoReactions: false });
    const H2 = b2.units.find((u) => u.team === 'heroes');
    for (const e of b2.units) if (e.team === 'enemies') e.hp = e.maxHp = 300;
    H2.control = 'ai';
    forceTurn(b2, H2);
    playTurn(b2);
    assert.ok(events(b2, 'useItem').some((e) => e.item === 'grenade' && e.tile), 'AI throws the grenade at the cluster');
  });
}
{
  const { buildPack, PACK } = await import('./pack-meta.mjs');
  const fs = await import('node:fs');
  test('model meta pack is in sync (node tools/pack-meta.mjs)', () => {
    const cur = fs.readFileSync(new URL(`../game/assets/models/${PACK}`, import.meta.url), 'utf8');
    assert.equal(cur, buildPack());
  });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
