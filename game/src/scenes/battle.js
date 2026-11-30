// Battle scene: grid battle on top of the rules engine (game/src/rules/). Logic, input and AI pacing live here;
// drawing is in ui/battle-view.js, event formatting/sounds in ui/battle-log.js.
//
// createBattleScene(opts) -> scene
//   opts: { hero: { race, cls, path, name }, map?, enemies?, allies?, seed?, title, intro?, hint?,
//           winText?, defeatLines?: [{who,text}], barks?: { [enemyId]: key }, onEvent?(S, e),
//           onWin(game, S), onExit(game), objectives?: {goal, chests, retreat, exitLock} (rules/objectives.js),
//           onRetreatExit?(game, S) — the whole party left through exits 'D',
//           rivals?, partyLose? — skirmishes.md: third team 'rivals' (hostile to all), defeat when the party is down }
// Events from the engine are queued and replayed one by one: a 'move' blocks the queue until the
// walk animation ends, so popups / sounds / log lines appear in order and at the right place.
import { t } from '../data/text/index.js';
import { buildCreature, buildEnemy } from '../rules/character.js';
import { gadgetFor } from '../data/gadgets.js';
import * as combat from '../rules/combat.js';
import {
  createBattle, getLegalActions, perform, endTurn, isAiTurn, currentUnit, getReachable,
  abilityUsable, abilityRange, abilityTargets, attackOdds, saveFailChance, weaponAttackBonus,
  spellAttackBonus, getDc, weaponRange, isStanding, weaponDamageBonus, damageMultiplier,
} from '../rules/combat.js';
import { chebyshev, lineOfSight, walkLine, T_WALL } from '../rules/grid.js';
import { chooseAction } from '../rules/ai.js';
import { play, setBiome } from '../audio/sfx.js';
import { combatMetric, gfxPrefs } from '../gfx/settings.js';
import { CELL_M, dispPos, navPath, budgetM, posM } from '../rules/metric.js';
import { METRIC } from '../data/combat.js';
import { ambBiome, stepSurface } from '../ui/field-view.js';
import { formatEvent, eventSound, teamColor, PHASE_ID } from '../ui/battle-log.js';
import { createScroll, updateScroll } from '../ui/scroll.js';
import { ITEMS } from '../data/index.js';
import { PACE } from '../data/combat.js';
import { intentOf } from '../rules/archetypes.js';
import { coverBonus, terrainHit } from '../rules/terrain.js';
import { parseDice } from '../rules/dice.js';
import { createPin, pinUnit, updatePin } from '../ui/unit-pin.js';
import { openContextMenu, updateContextMenu, closeContextMenu } from '../ui/context-menu.js';
import { ctxItems } from '../world/roam-ctx.js';
import { codexLevel, enemyKey } from '../world/codex.js';
import { hitButton, inRect, C, LINE } from '../ui/draw.js';
import { layoutBattle, renderBattle, isHiddenFoe } from '../ui/battle-view.js';
import { pickBattle, cameraInput3d } from '../gfx/scene3d.js';
import { animEvent3d } from '../gfx/anim.js';
import { createJuice, juiceEvent, juiceTick, damagePop } from '../ui/juice.js';
import { JUICE } from '../data/juice.js';
import { objectiveStripBottom } from '../ui/battle-objectives.js';
import { line as storyLine } from '../data/text/prologue.js';
import { skillCheck } from '../rules/skills.js';
import { SKILL_RULES } from '../data/world/skill-rules.js';
import { TRICKS2, trick2, listens } from '../world/skill-uses.js';
import { interactions, retreatWhy } from '../rules/objectives.js';
import { fogHiddenIds } from '../world/battlefields.js';
import { BATTLE_SKILL_TRICKS } from '../data/world/node-skill-actions.js';
import { createTutorial, tutorialEvent, tutorialTick, noteHit, tickStatusOf, defeatTip, quickLine } from '../ui/battle-tutorial.js';
import { frameCamera } from '../gfx/camera.js';

/** v7: quick slots on 1–6, abilities on letters (inventory-mods.md §2). */
const QUICK_KEYS = 6;
const ABILITY_KEYS = ['Q', 'W', 'E', 'R', 'Y', 'U', 'O', 'P'];

// combat rework §5: pace of AI turns from data (PACE); F — ×2, Enter — skip to the player's turn
const AI_STEP = PACE.aiStep; // s between AI actions
const AI_TURN_GAP = PACE.turnGap; // s before an AI unit starts acting
const WALK_SPEED = PACE.walk; // tiles per second
const loadFast = () => { try { return globalThis.localStorage?.getItem(PACE.storageKey) === '1'; } catch { return false; } };
const saveFast = (on) => { try { globalThis.localStorage?.setItem(PACE.storageKey, on ? '1' : '0'); } catch { /* private mode */ } };
const MAX_LOG = 3000; // the whole battle (scrolled in the log panel)
const ACT_POP_T = 1.2; // seconds an action name hangs over the unit
const MAX_AI_STEPS = 16;
const EMO_HOLD = 1.5; // s a battle portrait keeps an event emotion (portraits v2), then back to neutral

/** Remove items failing keep() in place (no new array per frame). */
function compact(arr, keep) {
  let n = 0;
  for (let i = 0; i < arr.length; i++) if (keep(arr[i])) arr[n++] = arr[i];
  arr.length = n;
}

/** Pseudo-ability of an area weapon (v3.1 weapon.area): targeting and zone preview reuse the ability path. */
const AREA_KEY = 'weapon:area';
function weaponAreaAbility(u) {
  const w = u.weapon;
  return { id: AREA_KEY, name: w.name, action: 'action', cost: 0, range: w.range || 1, target: 'tile', area: w.area,
    roll: 'save', save: w.area?.save || 'dex', onSave: 'half', effects: [{ op: 'damage', dice: w.dice, dmgType: w.dmgType }], desc: '' };
}

// Melee or ranged attack for previews: engine export when available (v1.2), else by weapon / ability range.
function meleeAttack(b, u, action) {
  if (typeof combat.isMeleeAttack === 'function') return combat.isMeleeAttack(b, u, action);
  if (action.type === 'attack') return weaponRange(u) <= 1;
  const a = u.abilities.find((x) => x.id === action.ability);
  if (!a) return true;
  if ((a.effects || []).some((e) => e.op === 'weapon')) return weaponRange(u) <= 1;
  return abilityRange(u, a) <= 1;
}

/** melee-aoe aiming mode of an ability: 'dir' (cone / line on a tile), 'leap' (jump + area), else null. */
function aimKind(a) {
  if (!a || a.target !== 'tile' || !a.area) return null;
  if (combat.isLeapArea(a)) return 'leap';
  return a.area.shape === 'cone' || a.area.shape === 'line' ? 'dir' : null;
}

/** Same rule as the engine's inArea (combat.js): radius with LOS from the centre, cone with LOS from the caster,
 *  line by Bresenham from the caster stopping at walls. */
function tileInArea(b, u, a, center, x, y) {
  const size = a.area.size || 1;
  if (a.area.shape === 'radius') return chebyshev(center.x, center.y, x, y) <= size && lineOfSight(b.grid, center.x, center.y, x, y);
  const vx = center.x - u.x, vy = center.y - u.y;
  if (!vx && !vy) return false;
  const tx = x - u.x, ty = y - u.y;
  const d = Math.max(Math.abs(tx), Math.abs(ty));
  if (d < 1 || d > size) return false;
  if (a.area.shape === 'cone') {
    const cos = (vx * tx + vy * ty) / (Math.hypot(vx, vy) * Math.hypot(tx, ty));
    return cos >= 0.7 && lineOfSight(b.grid, u.x, u.y, x, y);
  }
  const k = size / Math.max(Math.abs(vx), Math.abs(vy));
  const ex = u.x + Math.round(vx * k), ey = u.y + Math.round(vy * k);
  let hit = false, blocked = false;
  const g = b.grid;
  walkLine(u.x, u.y, ex, ey, (px, py) => {
    if (px < 0 || py < 0 || px >= g.w || py >= g.h || g.tiles[py * g.w + px] === T_WALL) { blocked = true; return true; }
    if (px === x && py === y) { hit = true; return true; }
    return false;
  });
  if (!hit && !blocked && x === ex && y === ey) hit = true;
  return hit;
}

const REASONS = {
  energy: 'battle.noEnr', uses: 'battle.uses', action: 'battle.noAction', silence: 'battle.silence',
  disarm: 'battle.disarm', turn: 'battle.notTurn', down: 'battle.down', noTargets: 'battle.noTargets',
  jam: 'battle.jammed', bonus: 'battle.noBonus',
};
/** combat rework §6.2: why «Отступить» is off (rules/objectives.js retreatWhy). */
const RETREAT_WHY = { locked: 'obj.exitLocked', notOnExit: 'obj.notOnExit', turn: 'battle.notTurn', action: 'battle.noAction', noExit: 'obj.notOnExit' };

/** A level-1-style hero spec (create / save format) → battle creature (same build as a single-hero battle). */
export function buildHeroUnit(game, h, id = 'hero') {
  // QA v48 #2: a plain {itemId: n} belt (prologue: the starter kit) lands in the quick slots
  const inventory = h.inventory && typeof h.inventory === 'object' && !Array.isArray(h.inventory) ? h.inventory : undefined;
  const base = { race: h.race, cls: h.cls, path: h.path, name: h.name, data: game.data, id, anyStat: h.anyStat || undefined, talents: h.talents || [], gadget: gadgetFor(h.cls)?.id, inventory };
  // v3 flexible build (prologue hero): stats, skills, proficiencies, phobias, chosen gear
  const flex = { stats: h.stats || undefined, skills: h.skills || undefined, proficiencies: h.proficiencies || undefined, phobia: h.phobia || undefined, equipment: h.equipment || undefined };
  let u;
  try { u = buildCreature({ ...base, ...flex }); } catch { u = buildCreature(base); }
  u.look = h.look || null; u.avatar = h.avatar || null; u.hide = h.hide || null;
  return u;
}

export function createBattleScene(opts) {
  const S = { opts };
  let seed = opts.seed ?? ((Math.random() * 1e9) | 0);
  // multiplayer.md: co-op hooks (net/coop-battle.js). Host — authority: applies every command and broadcasts it;
  // guest — sends intents and replays the host's commands (S.applyCmd). null — single player, as before.
  const net = opts.net || null;
  S.net = net;

  function start(game) {
    let heroes;
    if (opts.heroes) heroes = typeof opts.heroes === 'function' ? opts.heroes(game) : opts.heroes;
    else heroes = [buildHeroUnit(game, opts.hero)];
    S.queue = [];
    let enemies = opts.enemies;
    // ambush (world.md §2): enemies get +5 initiative; v4: enemyInit (failed talks, skills.md N3) and heroInit (Military, N6)
    const eInit = (opts.ambush ? 5 : 0) + (opts.enemyInit || 0);
    // skirmishes.md: { enemy, hpPct?, mrlPct? } elements keep their wrapper (combat.js spawn reads the fields)
    const boost = (list, pre, team) => list && list.map((e, i) => {
      const w = e && typeof e === 'object' && typeof e.enemy === 'string' ? e : null;
      const u = buildEnemy(w ? w.enemy : e, { data: game.data, id: `${pre}${i + 1}`, team });
      u.initBonus += eInit;
      if (w) { u.hpPct = w.hpPct; u.mrlPct = w.mrlPct; }
      return u;
    });
    let rivals = opts.rivals || null;
    if (eInit && enemies) { enemies = boost(enemies, 'e', 'enemies'); rivals = boost(rivals, 'r', 'rivals'); }
    if (opts.heroInit) for (const u of heroes) u.initBonus = (u.initBonus || 0) + opts.heroInit;
    S.b = createBattle({
      map: typeof opts.map === 'function' ? opts.map(seed) : opts.map, heroes, enemies, allies: opts.allies, data: game.data, seed,
      rivals, partyLose: !!opts.partyLose, // skirmishes.md: the third side (team 'rivals'), lose when the party is down
      onEvent: (e) => S.queue.push(e),
      objectives: opts.objectives || null, // combat rework §6: optional objective, chests, exits
      triggers: opts.triggers || null, // content-wave4.md §2: extra battle triggers (barge volley, hub terminal)
      metric: opts.metric ?? combatMetric(), // metric-combat.md stage 1 (settings «Бой: по клеткам» -> 0)
    });
    const b = S.b;
    // controls-divinity.md §3: a sneak attack from behind on the free map — the enemies lose their first turn
    if (opts.surprise) for (const u of b.units) if (u.team === 'enemies' && !u.dead) combat.applyStatus(b, u, 'stun', 1, null);
    // content-wave3.md: an encounter hindrance (`hindrance` {stat, value, turns}) — party buffs before the first turn («Осанка» −1 КБ)
    for (const h of opts.heroBuffs || []) for (const u of b.units) if (u.team === 'heroes' && !u.dead) u.buffs.push({ stat: h.stat, value: h.value, turns: h.turns ?? 1, fresh: false, source: null });
    setBiome(ambBiome(b.map), { night: b.map.tod === 'night', weather: b.map.weather });
    S.hoverPath = null; // metric: {pts, len, cost, ok: 'move'|'dash'|'no', to}
    S.xray = false; // «Обзор»: X held / toggled
    S.heroId = net?.myId || heroes[0].id; // the player-controlled unit whose turn it is (party: switches every turn)
    S.pending = false; // co-op guest: an intent is on its way to the host
    S.mainId = heroes[0].id;
    S.partySize = heroes.length;
    // display names: duplicates get a number
    const count = {};
    for (const u of b.units) count[u.name] = (count[u.name] || 0) + 1;
    const seen = {};
    S.names = {};
    for (const u of b.units) {
      seen[u.name] = (seen[u.name] || 0) + 1;
      S.names[u.id] = count[u.name] > 1 ? `${u.name} ${seen[u.name]}` : u.name;
    }
    S.name = (id) => S.names[id] || b.byId[id]?.name || '—';
    S.disp = {};
    b.units.forEach((u, i) => addDisp(u, i));
    S.popups = [];
    S.actPops = []; // action / ability / item names over the acting unit
    S.logScroll = createScroll();
    S.bubbles = [];
    S.log = [];
    S.sel = null; // { kind: 'attack' } | { kind: 'ability', a }
    S.aiTimer = AI_TURN_GAP;
    S.fast = loadFast();
    S.skip = false;
    S.juice = createJuice(); // premium-look: hit-stop, shake, accent (view only)
    S.intents = {};
    S.pin = createPin();
    S.aiSteps = 0;
    S.aiUnit = null;
    S.result = null;
    S.resultTimer = 0;
    S.banner = !!(opts.intro || opts.hint);
    S.message = null; // { text, t }
    S.hover = { cell: null, button: null };
    S.lastTeam = null;
    S.time = 0;
    S.vtime = 0; // display clock: 3D animations / camera (frozen by hit-stop, slowed by the accent)
    S.dirty = true;
    S.flags = {};
    S.tricksUsed = {};
    // QA v48 #3: tutorial hints (opts.tutorial — a `seen` object kept across retries), defeat tip bookkeeping
    S.tut = opts.tutorial ? createTutorial(opts.tutorial) : null;
    S.lastHit = null; S.lastTick = null; S.defeatTip = null;
    layoutBattle(game, S);
    refresh();
  }

  function addDisp(u, i = Object.keys(S.disp).length) {
    const p0 = dispPos(u);
    S.disp[u.id] = { x: p0.x, y: p0.y, path: [], walk: 0, flash: 0, fade: 0, gone: false, phase: (i * 0.37) % 1, hp: u.hp, mrl: u.mrl, down: u.down, drift: 0 };
    return S.disp[u.id];
  }
  const dispOf = (u) => S.disp[u.id] || addDisp(u);
  S.dispOf = dispOf;

  // ---------------------------------------------------------------- derived state (rebuilt when dirty)
  /** battlefields.md §4: enemies out of sight in fog / night / rain (isHiddenFoe reads u.fogHidden). */
  function vision() {
    const hid = fogHiddenIds(S.b);
    for (const u of S.b.units) u.fogHidden = hid.has(u.id);
  }

  function refresh() {
    S.dirty = false;
    const b = S.b;
    vision();
    const cu = currentUnit(b);
    if (cu && !b.winner && cu.team === 'heroes' && cu.kind === 'hero' && !isAiTurn(b) && isStanding(cu)) S.heroId = cu.id;
    S.playerTurn = !!cu && !b.winner && cu.id === S.heroId && !isAiTurn(b) && (!net || (net.mine(cu) && !S.pending));
    const hero = b.byId[S.heroId];
    S.reach = null;
    S.attackTargets = new Set();
    S.burstTargets = new Set();
    S.throwTargets = new Set();
    S.specs = {};
    S.endStatuses = [];
    S.smashTiles = new Set();
    if (S.playerTurn) {
      if (b.turn.move > 0) S.reach = getReachable(b, S.heroId); // metric: cells kept for old hooks, not drawn
      for (const act of getLegalActions(b, S.heroId, { noMoves: true })) {
        if (act.target && isHiddenFoe(b.byId[act.target])) continue;
        if (act.type === 'endStatus') { S.endStatuses.push(act.status); continue; }
        if (act.type === 'smash') { S.smashTiles.add(act.tile.y * b.grid.w + act.tile.x); continue; }
        if (act.type === 'attack') {
          // v3.1 area weapons: attack a tile / unit as an area (preview like a grenade)
          if (hero.weapon?.area) (S.specs[AREA_KEY] || (S.specs[AREA_KEY] = [])).push(act);
          if (act.target) S.attackTargets.add(act.target);
        } else if (act.type === 'throw') S.throwTargets.add(act.target);
        else if (act.type === 'burst') S.burstTargets.add(act.target);
        else if (act.type === 'useItem') (S.specs[`item:${act.item}`] || (S.specs[`item:${act.item}`] = [])).push(act);
        else if (act.type === 'ability') (S.specs[act.ability] || (S.specs[act.ability] = [])).push(act);
      }
    }
    // action buttons
    const btns = [];
    const bt = b.turn;
    const reasonOf = (r) => (r ? (r === 'turn' && net ? net.waitText(currentUnit(b)) : t(REASONS[r] || 'battle.notAllowedHere')) : null);
    let r = !S.playerTurn ? 'turn' : bt.actions <= 0 ? 'action' : hero.noAttack || !hero.weapon ? 'disarm' : hero.weaponJam ? 'jam' : S.attackTargets.size || (S.specs[AREA_KEY] || []).length ? null : 'noTargets';
    btns.push({ id: 'attack', label: t('battle.attack'), sub: hero.weapon ? `${hero.weapon.dice}${hero.weapon.range > 1 ? ` ↔${hero.weapon.range}` : ''}` : '', key: 'A', disabled: !!r, reason: reasonOf(r), selected: S.sel?.kind === 'attack' });
    let n = 0;
    for (const a of hero.abilities) {
      if (a.action === 'reaction') continue;
      n++;
      let why = S.playerTurn ? abilityUsable(b, hero, a, false) : 'turn';
      if (why === 'action' && a.action === 'bonus') why = 'bonus';
      if (!why && !(S.specs[a.id] || []).length) why = 'noTargets';
      const parts = [a.cost ? `${a.cost} ${t('battle.cost')}` : t('battle.free')];
      if (a.recharge) parts.push(`${Math.max(0, a.usesPerBattle - (hero.uses?.[a.id] || 0))}/${a.usesPerRest ?? a.usesPerBattle} ${t('rest.perRest')}`); // rest: «за отдых»
      else if (a.usesPerBattle) parts.push(`${a.usesPerBattle - (hero.uses?.[a.id] || 0)}/${a.usesPerBattle}`);
      btns.push({
        id: `ab:${a.id}`, a, label: a.name, sub: parts.join(' · '), subColor: a.cost ? C.b : undefined,
        key: ABILITY_KEYS[n - 1] || '', disabled: !!why, reason: why === 'bonus' ? t('battle.noBonus') : reasonOf(why),
        selected: S.sel?.kind === 'ability' && S.sel.a.id === a.id,
      });
    }
    // v3: «Очередь» (weapon rof > 1) and belt items (unit.inventory → useItem)
    if ((hero.weapon?.rof || 1) > 1) {
      r = !S.playerTurn ? 'turn' : bt.actions <= 0 ? 'action' : hero.noAttack ? 'disarm' : S.burstTargets.size ? null : 'noTargets';
      btns.push({ id: 'burst', label: t('battle.burst'), sub: `×${hero.weapon.rof}${hero.weapon.recoil ? ` · ${t('item.recoil')} ${hero.weapon.recoil}` : ''}`, key: 'B', disabled: !!r, reason: reasonOf(r), selected: S.sel?.kind === 'attack' && !!S.sel.burst });
    }
    const belt = Object.entries(hero.inventory || {}).filter(([id, n]) => n > 0 && combat.isBattleItem(S.b.data.items[id]));
    if (belt.length) {
      const any = belt.some(([id]) => (S.specs[`item:${id}`] || []).length);
      r = !S.playerTurn ? 'turn' : any ? null : bt.actions <= 0 && bt.bonus <= 0 ? 'action' : 'noTargets';
      btns.push({ id: 'items', label: t('battle.items'), sub: `${belt.reduce((s2, [, n]) => s2 + n, 0)} ${t('battle.itemsPcs')}`, key: 'I', disabled: !!r, reason: reasonOf(r), selected: !!S.sel?.item });
    }
    if (hero.weapon?.thrown) {
      r = !S.playerTurn ? 'turn' : bt.actions <= 0 ? 'action' : S.throwTargets.size ? null : 'noTargets';
      btns.push({ id: 'throw', label: t('battle.throw'), sub: `↔${hero.weapon.thrown} · ${t('battle.throwSub')}`, key: 'T', disabled: !!r, reason: reasonOf(r), selected: !!S.sel?.throw });
    }
    // v4 (skills.md N6): skill tricks — a bonus action, once per battle per skill per unit (world battles: opts.tricks)
    if (opts.tricks) {
      r = !S.playerTurn ? 'turn' : bt.bonus <= 0 ? 'bonus' : null;
      btns.push({ id: 'trick', label: t('trick.button'), sub: t('act.bonus'), key: 'K', disabled: !!r, reason: r === 'bonus' ? t('trick.noBonus') : reasonOf(r) });
    }
    // Stage B: end a status by an action / bonus action (put out fire, wipe off oil, catch breath…)
    for (const sid of S.endStatuses) {
      const sd = b.data.statuses[sid];
      btns.push({ id: `end:${sid}`, endStatus: sid, label: `${t('battle.endStatusBtn')}: ${sd?.name || sid}`, sub: t(sd?.endActionKind === 'bonus' ? 'act.bonus' : 'act.action'), disabled: false });
    }
    r = !S.playerTurn ? 'turn' : bt.actions <= 0 ? 'action' : null;
    btns.push({ id: 'dash', label: t('battle.dash'), sub: t('act.action'), disabled: !!r, reason: reasonOf(r) });
    r = !S.playerTurn ? 'turn' : bt.bonus <= 0 || bt.disengaged ? 'bonus' : null;
    btns.push({ id: 'disengage', label: t('battle.disengage'), sub: t('act.bonus'), disabled: !!r, reason: r === 'bonus' ? t('battle.noBonus') : reasonOf(r) });
    // combat rework §6: props next to the hero (free a captive / hack a terminal / open a chest), retreat via exits 'D'
    S.interacts = S.playerTurn ? interactions(b, hero) : [];
    S.interacts.forEach((it, i) => btns.push({ id: 'interact', tile: { x: it.x, y: it.y }, label: t(`obj.act.${it.kind}`), sub: t(it.cost === 'bonus' ? 'act.bonus' : 'act.action'),
      key: i === 0 ? 'G' : '', disabled: !!it.why, reason: it.why ? t(REASONS[it.why] || 'battle.notAllowedHere') : null }));
    if (b.objectives?.exits.length) {
      const why = retreatWhy(b, hero);
      btns.push({ id: 'exitRetreat', label: t('obj.retreatBtn'), sub: why ? t(RETREAT_WHY[why] || 'battle.notAllowedHere') : t('act.action'), key: 'D', disabled: !!why, reason: why ? t(RETREAT_WHY[why] || 'battle.notAllowedHere') : null });
    }
    if (opts.onRetreat) btns.push({ id: 'retreat', label: t('battle.retreat'), sub: t('battle.retreatSub'), disabled: !S.playerTurn });
    btns.push({ id: 'endTurn', label: t('battle.endTurn'), sub: t('battle.endTurnKey'), disabled: !S.playerTurn, reason: S.playerTurn ? null : reasonOf('turn') });
    S.buttons = btns;
    buildQuick(hero); // positioned by layoutBattle.buttons (right of the log)
    layoutBattle.buttons(S);
    // target cells for the current selection
    S.targetCells = null;
    if (S.sel && S.playerTurn) {
      const cells = new Map();
      if (S.sel.kind === 'attack') {
        for (const id of S.sel.burst ? S.burstTargets : S.sel.throw ? S.throwTargets : S.attackTargets) { const u = b.byId[id]; cells.set(u.y * b.grid.w + u.x, { target: id }); }
        // combat rework §3.2: plain attack mode also targets destructible objects in reach
        if (!S.sel.burst && !S.sel.throw) for (const idx of S.smashTiles) cells.set(idx, { smash: { x: idx % b.grid.w, y: (idx / b.grid.w) | 0 } });
      } else {
        for (const act of S.specs[S.sel.a.id] || []) {
          if (act.target) { const u = b.byId[act.target]; cells.set(u.y * b.grid.w + u.x, { target: act.target }); }
          else if (act.tile) cells.set(act.tile.y * b.grid.w + act.tile.x, { tile: act.tile });
        }
        // melee-aoe: cones / lines aim at any tile in range, leaps land on any valid free tile (not only next to foes)
        const a = S.sel.a;
        const kind = !S.sel.item && !S.sel.weaponArea ? aimKind(a) : null;
        if (kind && (S.specs[a.id] || []).length) {
          const r = abilityRange(hero, a);
          for (let y = hero.y - r; y <= hero.y + r; y++) for (let x = hero.x - r; x <= hero.x + r; x++) {
            if ((x === hero.x && y === hero.y) || x < 0 || y < 0 || x >= b.grid.w || y >= b.grid.h) continue;
            const idx = y * b.grid.w + x;
            if (combat.targetValid(b, hero, a, { x, y })) cells.set(idx, { tile: { x, y }, [kind]: true });
            else if (cells.has(idx) && kind === 'leap') cells.delete(idx);
          }
        }
      }
      S.targetCells = cells;
    } else if (S.sel) S.sel = null;
    // combat rework §5: intent icons — forecast at the player's turn, kept while enemies act
    if (S.playerTurn) {
      S.intents = {};
      for (const u of b.units) if (u.team !== 'heroes' && isStanding(u) && !isHiddenFoe(u)) S.intents[u.id] = intentOf(b, u);
    }
  }

  /** v7 (inventory-mods.md §2): quick slots 1–6 over the map's bottom-left corner + «Порыться в рюкзаке». */
  function buildQuick(hero) {
    const b = S.b;
    const items = b.data.items;
    // QA v52 #1: slots keep their place for the whole battle — a used-up item leaves its slot empty instead of
    // shifting the next item onto its key (key 1 = medkit turned into key 1 = grenade after the last medkit)
    const have = (id) => (hero.inventory?.[id] || 0) > 0;
    const QO = S.quickOrder || (S.quickOrder = {}), order = QO[hero.id] || (QO[hero.id] = []); // per party member
    for (const id of Object.keys(hero.inventory || {})) {
      if (!have(id) || !combat.isBattleItem(items[id]) || order.includes(id)) continue;
      const free = order.findIndex((x) => !x || !have(x));
      if (free >= 0) order[free] = id; else order.push(id);
    }
    const qItems = order.map((id) => (id && have(id) ? id : null));
    const qn = Math.min(QUICK_KEYS, hero.quickSlots ?? Math.max(2, qItems.length));
    const out = [];
    for (let i = 0; i < qn; i++) {
      const id = qItems[i] || null;
      const it = id && items[id];
      const why = !S.playerTurn ? 'turn' : id ? combat.itemUsable(b, hero, id) : null;
      const none = id && !why && !(S.specs[`item:${id}`] || []).length;
      // QA v48 #2: the hover card says what the item does (abilityCard reads a.desc)
      out.push({ id: `q:${i}`, quick: id, n: id ? hero.inventory[id] : 0, label: it ? it.name : '', key: String(i + 1),
        a: it ? { ...combat.itemAbility(it), desc: quickLine(it) } : null,
        w: 46, h: 44, disabled: !id || !!why || none, reason: !id ? t('inv.quickEmpty') : why ? t(REASONS[why] || 'battle.notAllowedHere') : none ? t('battle.noTargets') : null,
        selected: !!id && S.sel?.item === id });
    }
    const bp = Object.entries(hero.backpack || {}).filter(([id, n]) => n > 0 && items[id]);
    if (bp.length) {
      const r = !S.playerTurn ? 'turn' : b.turn.actions <= 0 ? 'action' : null;
      out.push({ id: 'rummage', label: t('inv.rummageBtn'), sub: t('act.action'), w: 150, h: 40, font: 'bold 14px monospace', disabled: !!r, reason: r ? t(REASONS[r] || 'battle.notAllowedHere') : null });
    }
    S.quickBtns = out;
  }

  /** Use the item of a quick slot: untargeted — at once, else target like an ability (grenades: area preview). */
  function useQuick(id) {
    const b = S.b;
    const it = b.data.items[id];
    const specs = S.specs[`item:${id}`] || [];
    if (S.sel?.item === id) { S.sel = null; return; }
    if (specs.length === 1 && !specs[0].target && !specs[0].tile) doAction({ type: 'useItem', item: id });
    else S.sel = { kind: 'ability', a: combat.itemAbility(it), item: id };
  }

  /** «Порыться в рюкзаке»: a full action — one item from the backpack into a quick slot (no free slot — swap). */
  function openRummage() {
    const game = S.game;
    const b = S.b;
    const hero = b.byId[S.heroId];
    const items = b.data.items;
    const used = Object.keys(hero.inventory).filter((k) => hero.inventory[k] > 0);
    const full = hero.quickSlots != null && used.length >= hero.quickSlots;
    const bp = Object.entries(hero.backpack || {}).filter(([id, n]) => n > 0 && items[id]);
    game.openModal({
      title: t('inv.rummageTitle'), width: 720, lines: [{ text: t('inv.rummageHint'), color: '4' }],
      options: [...bp.map(([id, n]) => ({ label: `${items[id].name} ×${n}`, sub: items[id].desc || '',
        run: (g) => {
          if (!full || used.includes(id)) { doAction({ type: 'rummage', item: id }); return; }
          g.openModal({ title: t('inv.rummageSwap'), lines: [],
            options: [...used.map((sw) => ({ label: `${items[sw].name} ×${hero.inventory[sw]}`, run: () => doAction({ type: 'rummage', item: id, swap: sw }) })), { label: t('loc.close'), run: () => {} }] });
        } })), { label: t('loc.close'), run: () => {} }],
    });
  }

  // ---------------------------------------------------------------- previews for the UI
  /** combat rework §5 card: weapon damage range (crit max), cover KB, height and flank modifiers. */
  function terrainOdds(b, u, tgt, melee, isWeapon) {
    const out = { cover: 0, coverLevel: 0, elev: 0, flank: 0, dmg: null };
    const arc = isWeapon && !melee && u.weapon?.arc;
    if (!arc) { const cv = coverBonus(b, u.x, u.y, tgt.x, tgt.y, melee); out.cover = cv.kb; out.coverLevel = cv.level; }
    const th = terrainHit(b, u, tgt, melee);
    out.elev = th.elev; out.flank = th.flank;
    if (isWeapon && u.weapon) {
      const p = parseDice(u.weapon.dice);
      const lo = p.terms.reduce((s2, x) => s2 + x.n * x.sign, 0) + p.bonus, hi = p.terms.reduce((s2, x) => s2 + x.n * x.sides * x.sign, 0) + p.bonus;
      const bonus = weaponDamageBonus(b, u, tgt);
      const { mult } = damageMultiplier(b, tgt, u.weapon.dmgType);
      const f = (v) => Math.max(0, Math.floor(v * mult));
      out.dmg = [f(lo + bonus), f(hi + bonus), f(2 * hi - p.bonus + bonus)];
    }
    return out;
  }

  /** Hit / save chance of the current selection (or base attack) against a unit. */
  S.odds = (tgt, sel = S.sel) => {
    const b = S.b;
    const u = b.byId[S.heroId];
    if (!tgt || tgt.team === u.team) return null;
    if (!sel || sel.kind === 'attack') {
      const melee = meleeAttack(b, u, { type: 'attack', unit: u.id, target: tgt.id });
      const o = attackOdds(b, u, tgt, weaponAttackBonus(b, u), melee, true);
      return { kind: 'hit', chance: o.chance, crit: o.critChance, mode: o.mode, ...terrainOdds(b, u, tgt, melee, true) };
    }
    const a = sel.a;
    if (a.roll === 'attack') {
      const melee = meleeAttack(b, u, { type: 'ability', unit: u.id, ability: a.id, target: tgt.id });
      const wop = (a.effects || []).find((e) => e.op === 'weapon');
      const o = wop
        ? attackOdds(b, u, tgt, weaponAttackBonus(b, u) + (wop.hit || 0), melee, true)
        : attackOdds(b, u, tgt, spellAttackBonus(b, u, a), melee, false);
      return { kind: 'hit', chance: o.chance, crit: o.critChance, mode: o.mode, ...terrainOdds(b, u, tgt, melee, !!wop) };
    }
    if (a.roll === 'save' && a.save) return { kind: 'save', chance: saveFailChance(b, tgt, a.save, getDc(b, u, a)), dc: getDc(b, u, a), stat: a.save };
    return null;
  };

  /** Area tiles and affected units for ability a with a target spec. */
  S.areaPreview = (a, act) => {
    const b = S.b;
    const u = b.byId[S.heroId];
    const spec = act && act.target ? { unit: act.target } : act && act.tile ? { x: act.tile.x, y: act.tile.y, ...(act.tile.px != null ? { px: act.tile.px, py: act.tile.py } : {}) } : {};
    const units = abilityTargets(b, u, a, spec);
    const tiles = [];
    if (a.area) {
      const selfC = a.target === 'self' || (abilityRange(u, a) === 0 && !act?.target && !act?.tile);
      const c = selfC ? u : spec.unit ? b.byId[spec.unit] : { x: spec.x, y: spec.y };
      const R = a.area.size || 1;
      const ox = a.area.shape === 'radius' ? c.x : u.x, oy = a.area.shape === 'radius' ? c.y : u.y;
      const g = b.grid;
      for (let y = Math.max(0, oy - R); y <= Math.min(g.h - 1, oy + R); y++) {
        for (let x = Math.max(0, ox - R); x <= Math.min(g.w - 1, ox + R); x++) {
          if (g.tiles[y * g.w + x] !== T_WALL && tileInArea(b, u, a, c, x, y)) tiles.push(y * g.w + x);
        }
      }
    }
    return { tiles, units };
  };

  // ---------------------------------------------------------------- actions
  /**
   * Every change of the battle goes through a command (co-op: replayed on all clients in the host's order):
   * { k: 'act', a: action } — perform; { k: 'end' } — endTurn; { k: 'trick', sk, u, x }; { k: 'ai', force } — one AI step.
   */
  function applyCmd(cmd) {
    const b = S.b;
    let res = { ok: true };
    if (cmd.k === 'act') res = perform(b, cmd.a);
    else if (cmd.k === 'end') endTurn(b);
    else if (cmd.k === 'trick') {
      const u = b.byId[cmd.u], x = b.byId[cmd.x];
      if (u && x && b.turn?.unitId === u.id && b.turn.bonus > 0) trickApply(cmd.sk, u, x); else res = { ok: false, error: 'trick' };
    } else if (cmd.k === 'ai') res = aiApply(cmd.force);
    else res = { ok: false, error: 'cmd' };
    S.dirty = true;
    return res;
  }
  S.applyCmd = applyCmd;
  /** Local command: single player / host — apply (host broadcasts); guest — send the intent and wait. */
  function run(cmd) {
    if (net && !net.host) {
      if (S.pending) return { ok: false, error: 'pending' };
      S.pending = true;
      S.sel = null;
      S.dirty = true;
      net.intent(cmd);
      return { ok: true, remote: true };
    }
    const res = applyCmd(cmd);
    if (net && res.ok) net.applied(cmd);
    return res;
  }
  S.run = run;

  function doAction(action) {
    const res = run({ k: 'act', a: action });
    if (!res.ok) {
      const key = res.error === 'fear' ? 'battle.noFear' : res.error === 'outOfRange' ? 'battle.outOfRange' : 'battle.notAllowedHere';
      say(t(key));
      return false;
    }
    S.sel = null;
    S.dirty = true;
    return true;
  }
  const say = (text) => { S.message = { text, t: 2.2 }; };

  function selectButton(btn) {
    const game = S.game;
    if (!btn || btn.disabled) { if (btn?.reason) say(btn.reason); return; }
    play('uiClick');
    const b = S.b;
    switch (btn.id) {
      case 'attack': {
        const hero = b.byId[S.heroId];
        if (hero.weapon?.area) S.sel = S.sel?.weaponArea ? null : { kind: 'ability', a: weaponAreaAbility(hero), weaponArea: true };
        else S.sel = S.sel?.kind === 'attack' && !S.sel.burst && !S.sel.throw ? null : { kind: 'attack' };
        break;
      }
      case 'throw': S.sel = S.sel?.throw ? null : { kind: 'attack', throw: true }; break;
      case 'burst': S.sel = S.sel?.burst ? null : { kind: 'attack', burst: true }; break;
      case 'items': openItems(); return;
      case 'rummage': openRummage(); return;
      case 'trick': openTricks(); return;
      case 'dash': doAction({ type: 'dash' }); break;
      case 'disengage': doAction({ type: 'disengage' }); break;
      case 'endTurn': S.sel = null; run({ k: 'act', a: { type: 'endTurn' } }); break;
      case 'retreat': opts.onRetreat(game, S); return;
      case 'interact': doAction({ type: 'interact', tile: btn.tile }); break;
      case 'exitRetreat': confirmRetreat(); return;
      default: {
        if (btn.quick) { useQuick(btn.quick); break; }
        if (btn.endStatus) { doAction({ type: 'endStatus', status: btn.endStatus }); break; }
        const a = btn.a;
        if (S.sel?.kind === 'ability' && S.sel.a.id === a.id) { S.sel = null; break; }
        const specs = S.specs[a.id] || [];
        // untargeted (self / aura) abilities fire right away
        if (specs.length === 1 && !specs[0].target && !specs[0].tile) doAction({ type: 'ability', ability: a.id });
        else S.sel = { kind: 'ability', a };
      }
    }
    S.dirty = true;
  }

  /** combat rework §6.2: leave the battle from an exit tile; the last one standing — confirm the price. */
  function confirmRetreat() {
    const b = S.b;
    const others = b.units.some((u) => u.team === 'heroes' && u.kind !== 'summon' && u.id !== S.heroId && isStanding(u));
    if (others) { doAction({ type: 'retreat' }); S.dirty = true; return; }
    const RT = b.data.combat?.retreat || {};
    S.game.openModal({ title: t('obj.retreatTitle'), lines: [{ text: t('obj.retreatCost').replace('{xp}', Math.round((RT.xpMul ?? 0.25) * 100)).replace('{d}', RT.days ?? 1), color: 'a' }],
      options: [{ label: t('obj.retreatBtn'), run: () => { doAction({ type: 'retreat' }); S.dirty = true; } }, { label: t('loc.close'), run: () => {} }] });
  }

  /** Targets of a skill trick for unit u. */
  function trickTargets(skill, u) {
    const b = S.b;
    const foes = b.units.filter((x) => x.team !== u.team && x.team !== 'allies' && combat.isAlive(x) && !isHiddenFoe(x));
    const friends = b.units.filter((x) => (x.team === u.team || x.team === 'allies') && !x.dead && !x.removed);
    const adj = (x) => chebyshev(u.x, u.y, x.x, x.y) <= 1;
    switch (skill) {
      case 'analysis': case 'biology': return foes;
      case 'hacking': return foes.filter((x) => (x.tags || []).includes(SKILL_RULES.tricks.hacking.onlyTag));
      case 'tech': return friends.filter((x) => x.shield?.mech);
      case 'medicine': return friends.filter((x) => x.down && x !== u && adj(x));
      case 'athletics': return foes.filter(adj);
      case 'stealth': return b.round <= SKILL_RULES.tricks.stealth.round ? [u] : [];
      case 'acrobatics': return combat.hasSafePassage(b, u) ? [] : [u];
      // world-consequences.md ч.5 (SKILL_USES2 battle tricks)
      case 'endurance': return [u];
      case 'meditation': return [u];
      case 'judge': return foes.filter((x) => /skrilet|soul|ghost/.test(x.baseId || x.id) || (x.tags || []).includes('soul'));
      case 'lockpicking': { const ids = trick2('lockpicking').fx.cleanse; return friends.filter((x) => adj(x) && x.statuses.some((st) => ids.includes(st.id))); }
      default: { // skills-v3.md: BATTLE_SKILL_TRICKS
        const bt = battleTrick(skill);
        if (!bt) return [];
        const lvlOk = (x) => bt.maxLevelDelta == null || (x.level || 1) <= (u.level || 1) + bt.maxLevelDelta;
        if (bt.target === 'foe') return foes.filter(lvlOk);
        if (bt.target === 'foeNoDeaf') return foes.filter((x) => lvlOk(x) && listens(String(x.enemyId || '').split('^')[0]));
        if (bt.target === 'foeHidden') return b.units.filter((x) => x.team !== 'heroes' && combat.isAlive(x) && isHiddenFoe(x));
        if (bt.target === 'ally') return friends.filter((x) => !x.down && (!bt.op.cleanse || x.statuses.some((st) => bt.op.cleanse.includes(st.id))));
        if (bt.target === 'self') return [u];
        return [];
      }
    }
  }

  /** N6: skill tricks of the current unit — pick a skill, then a target, roll d20 + skill vs DC 12 + target level / 2. */
  function openTricks() {
    const game = S.game;
    const b = S.b;
    const u = b.byId[S.heroId];
    const used = (S.tricksUsed[u.id] = S.tricksUsed[u.id] || []);
    const skills = [...new Set([...Object.keys(SKILL_RULES.tricks).filter((k) => k !== 'dc'), ...Object.keys(TRICKS2), ...BATTLE_SKILL_TRICKS.map((x) => x.skill)])];
    game.openModal({
      title: t('trick.title'), width: 900,
      options: [...skills.map((sk) => {
        const tg = trickTargets(sk, u);
        const why = used.includes(sk) ? t('trick.used') : !tg.length ? (sk === 'stealth' ? t('trick.firstRound') : battleTrick(sk)?.target === 'foeHidden' ? t('trick.noHidden') : t('trick.noTargets')) : null;
        return { label: `${t(`skill.${sk}`)}: ${t(`trick.${sk}`)}`, sub: why || '', disabled: !!why,
          run: (g) => {
            if (tg.length === 1) return doTrick(sk, u, tg[0]);
            g.openModal({ title: `${t(`skill.${sk}`)} — ${t('trick.pickTarget')}`, options: [...tg.map((x) => ({ label: S.name(x.id), sub: `${t('battle.dc')} ${trickDc(sk, x)}`, run: () => doTrick(sk, u, x) })), { label: t('loc.close'), run: () => {} }] });
          } };
      }), { label: t('loc.close'), run: () => {} }],
    });
  }
  const battleTrick = (sk) => (SKILL_RULES.tricks[sk] || TRICKS2[sk] ? null : BATTLE_SKILL_TRICKS.find((x) => x.skill === sk) || null);
  const trickDc = (sk, x) => (SKILL_RULES.tricks[sk] ? SKILL_RULES.tricks.dc : trick2(sk)?.dc ?? battleTrick(sk)?.dc ?? SKILL_RULES.tricks.dc) + (x.team !== 'heroes' ? Math.floor((x.level || 0) / 2) : 0);

  function doTrick(sk, u, x) {
    if (S.b.turn.bonus <= 0 || S.b.turn.unitId !== u.id) return;
    run({ k: 'trick', sk, u: u.id, x: x.id });
  }

  function trickApply(sk, u, x) {
    const b = S.b;
    const T = SKILL_RULES.tricks;
    b.turn.bonus -= 1;
    S.tricksUsed[u.id].push(sk);
    const dc = trickDc(sk, x);
    let r;
    try { r = skillCheck(u, sk, dc, { data: S.game.data, rng: b.rng }); } catch { r = { success: false, total: 0, natural: 1 }; }
    pushLog([[`${S.name(u.id)} · ${t(`skill.${sk}`)}: d20[${r.natural}] = ${r.total} ${t('battle.vs')} ${t('battle.dc')} ${dc} — `, C['5']], [t(r.success ? 'trick.ok' : 'trick.fail'), r.success ? C.j : C.c]]);
    play(r.success ? 'buff' : 'miss');
    if (r.success) {
      if (sk === 'analysis') combat.applyOp(b, u, x, { op: 'mark', id: T.analysis.status, value: T.analysis.value, turns: T.analysis.turns });
      else if (sk === 'hacking') combat.applyStatus(b, x, T.hacking.status, T.hacking.turns, u);
      else if (sk === 'tech') { x.shield.value += T.tech.shield; pushLog([[`${S.name(x.id)}: +${T.tech.shield} ${t('trick.tech')}`, C.j]]); }
      else if (sk === 'medicine') combat.applyOp(b, u, x, { op: 'stabilize' });
      else if (sk === 'athletics') combat.applyOp(b, u, x, { op: 'push', tiles: T.athletics.push });
      else if (sk === 'stealth') combat.applyStatus(b, u, T.stealth.status, T.stealth.turns, u);
      else if (sk === 'acrobatics') {
        if (combat.grantSafePassage(b, u)) pushLog([[t('trick.safe'), C.j]]);
        const kb = trick2('acrobatics')?.fx.kb; if (kb) combat.applyOp(b, u, u, { op: 'buff', stat: 'kb', value: kb, turns: 1 });
      } else if (sk === 'endurance') {
        const m = /(\d+)\+L\/(\d+)/.exec(trick2('endurance').fx.tempHp) || [0, 2, 2];
        combat.applyOp(b, u, u, { op: 'shield', value: +m[1] + Math.floor((u.level || 1) / +m[2]) });
      } else if (sk === 'meditation') combat.applyOp(b, u, u, { op: 'cleanse', ids: trick2('meditation').fx.cleanse });
      else if (sk === 'lockpicking') combat.applyOp(b, u, x, { op: 'cleanse', ids: trick2('lockpicking').fx.cleanse });
      else if (sk === 'judge') {
        const buff = x.statuses.find((st) => b.data.statuses?.[st.id]?.kind === 'buff');
        if (buff) combat.removeStatus(b, x, buff.id);
        combat.dealDamage(b, u, x, trick2('judge').fx.mrlDmg, 'psychic');
      }
      else if (battleTrick(sk)) { // skills-v3.md: status / cleanse / reveal
        const op = battleTrick(sk).op;
        if (op.reveal) combat.applyOp(b, u, x, { op: 'reveal', turns: op.turns || 1 });
        if (op.status) combat.applyStatus(b, x, op.status, op.turns || 1, u);
        if (op.cleanse) combat.applyOp(b, u, x, { op: 'cleanse', ids: op.cleanse });
        vision();
      } else if (sk === 'biology') {
        const res = Object.entries(x.resist || {}).filter(([, v]) => v).map(([k, v]) => `${t(`dmg.${k}`)} — ${t(`trick.r.${v}`)}`);
        const imm = (x.immuneStatus || []).map((id) => S.b.data.statuses?.[id]?.name || id);
        say(`${S.name(x.id)}: ${[res.length ? `${t('trick.resists')}: ${res.join(', ')}` : '', imm.length ? `${t('trick.immune')}: ${imm.join(', ')}` : ''].filter(Boolean).join(' · ') || t('trick.nothing')}`);
        pushLog([[S.message.text, C.a]]);
      }
    }
    S.dirty = true;
  }

  /** Belt items: pick one in a modal → target like an ability (grenade: area preview, trap: a tile next to you). */
  function openItems() {
    const game = S.game;
    const b = S.b;
    const hero = b.byId[S.heroId];
    const items = b.data.items;
    const list = Object.entries(hero.inventory || {}).filter(([id, n]) => n > 0 && combat.isBattleItem(items[id]));
    game.openModal({
      title: t('battle.itemsTitle'), width: 760,
      lines: list.length ? [] : [{ text: t('battle.noItems'), color: '4' }],
      options: [...list.map(([id, n]) => {
        const it = items[id];
        const specs = S.specs[`item:${id}`] || [];
        const why = combat.itemUsable(b, hero, id);
        const kind = it.trap ? t('battle.trap') : t(`act.${it.action || 'action'}`);
        return { label: `${it.name} ×${n}`, sub: `${kind} · ${it.desc || it.battle?.desc || ''}`, disabled: !!why || !specs.length,
          run: () => {
            const a = combat.itemAbility(it);
            if (specs.length === 1 && !specs[0].target && !specs[0].tile) doAction({ type: 'useItem', item: id });
            else { S.sel = { kind: 'ability', a, item: id }; S.dirty = true; }
          } };
      }), { label: t('loc.close'), run: () => {} }],
    });
  }

  /**
   * Target under the cursor: the cell itself, or for cones / lines the farthest valid tile in range along the
   * hero → cursor direction (aiming from anywhere on the map).
   */
  S.targetAt = (cell) => {
    const b = S.b;
    if (!cell || !S.targetCells) return null;
    const tc = S.targetCells.get(cell.y * b.grid.w + cell.x);
    // metric stage 2: cones / lines point at the exact cursor point (tile spec px / py)
    const aimAt = (hit) => (hit && hit.dir && (b.metric || 0) >= 2 && S.hover.pt ? { ...hit, tile: { ...hit.tile, px: S.hover.pt.px, py: S.hover.pt.py } } : hit);
    if (tc || S.sel?.kind !== 'ability' || S.sel.item || S.sel.weaponArea || aimKind(S.sel.a) !== 'dir') return aimAt(tc) || null;
    const u = b.byId[S.heroId];
    const vx = cell.x - u.x, vy = cell.y - u.y;
    const d = Math.max(Math.abs(vx), Math.abs(vy));
    if (!d) return null;
    for (let k = Math.min(d, abilityRange(u, S.sel.a)); k >= 1; k--) {
      const x = u.x + Math.round((vx * k) / d), y = u.y + Math.round((vy * k) / d);
      const hit = S.targetCells.get(y * b.grid.w + x);
      if (hit) return aimAt(hit);
    }
    return null;
  };

  function clickCell(cx, cy) {
    const b = S.b;
    const idx = cy * b.grid.w + cx;
    if (S.sel) {
      const tc = S.targetAt({ x: cx, y: cy });
      if (!tc) { S.sel = null; S.dirty = true; return; }
      if (tc.smash) doAction({ type: 'smash', tile: tc.smash });
      else if (S.sel.kind === 'attack') doAction({ type: S.sel.burst ? 'burst' : S.sel.throw ? 'throw' : 'attack', target: tc.target });
      else if (S.sel.weaponArea) doAction({ type: 'attack', ...(tc.target ? { target: tc.target } : { tile: tc.tile }) });
      else if (S.sel.item) doAction({ type: 'useItem', item: S.sel.item, ...(tc.target ? { target: tc.target } : { tile: tc.tile }) });
      else doAction({ type: 'ability', ability: S.sel.a.id, ...(tc.target ? { target: tc.target } : { tile: tc.tile }) });
      return;
    }
    const occ = b.units.find((u) => !u.dead && !u.removed && u.x === cx && u.y === cy && !isHiddenFoe(u) && S.attackTargets.has(u.id));
    if (occ) { doAction({ type: 'attack', target: occ.id }); return; }
    const prop = (S.interacts || []).find((it) => it.x === cx && it.y === cy && !it.why);
    if (prop) { doAction({ type: 'interact', tile: { x: cx, y: cy } }); return; }
    if (b.metric) { metricClick(); return; }
    if (S.reach && S.reach.dist[idx] > 0) doAction({ type: 'move', to: { x: cx, y: cy } });
  }

  // ---------------------------------------------------------------- metric movement (metric-combat.md stage 1)
  /** Hover line: path to the point under the cursor, its length / cost and the budget colour. Cached per point. */
  function updateHoverPath() {
    const b = S.b, pt = S.hover.pt, hero = b.byId[S.heroId];
    const cell = S.hover.cell;
    const onUnit = cell && b.units.some((u) => !u.dead && !u.removed && u.x === cell.x && u.y === cell.y && !isHiddenFoe(u));
    if (!b.metric || !pt || !S.playerTurn || S.sel || S.queue.length || busy() || !hero || onUnit || S.hover.button) { S.hoverPath = null; return; }
    const key = `${Math.round(pt.px * 20)},${Math.round(pt.py * 20)},${b.occVersion},${b.turn.move},${b.gridVersion || 0},${b.turn.actions}`;
    if (S.hoverPath && S.hoverPath.key === key) return;
    const np = navPath(b, hero, pt.px, pt.py);
    const have = budgetM(b), dash = b.turn.actions > 0 ? combat.getSpeed(b, hero) * CELL_M : 0;
    if (!np) { const s = posM(hero); S.hoverPath = { key, pts: [s, { px: pt.px, py: pt.py }], len: Math.hypot(pt.px - s.px, pt.py - s.py), cost: null, ok: 'no', to: null, have }; return; }
    const ok = np.len <= 0 ? 'no' : np.cost <= have + 1e-6 ? 'move' : np.cost <= have + dash + 1e-6 ? 'dash' : 'no';
    S.hoverPath = { key, ...np, ok, have };
  }
  function metricClick() {
    const hp = S.hoverPath;
    if (!hp) return;
    if (hp.ok === 'move') doAction({ type: 'move', to: { px: hp.to.px, py: hp.to.py } });
    else if (hp.ok === 'dash') say(t('battle.needDash'));
    else play('error');
  }

  // ---------------------------------------------------------------- event replay
  function busy() {
    for (const id in S.disp) if (S.disp[id].path.length) return true;
    return false;
  }
  /** Nothing to animate: the next remote command can be applied (co-op guest pacing). */
  S.idle = () => !S.queue.length && !busy();
  /** After a full state restore (co-op desync): display follows the new state. */
  S.resync = () => {
    S.queue.length = 0;
    for (const u of S.b.units) { const d = dispOf(u); d.path.length = 0; const p = dispPos(u); d.x = p.x; d.y = p.y; d.hp = u.hp; d.mrl = u.mrl; d.down = u.down; d.gone = !!(u.dead && u.kind !== 'hero'); }
    S.sel = null; S.pending = false; S.dirty = true;
  };

  function pushLog(segs) {
    if (!segs) return;
    S.log.push(segs);
    if (S.log.length > MAX_LOG) S.log.shift();
  }

  function popup(u, text, color, kind = 'text') {
    const d = dispOf(u);
    let stack = 0;
    for (const p of S.popups) if (p.id === u.id && p.t < 0.3) stack++;
    S.popups.push({ id: u.id, x: d.x, y: d.y, text, color, kind, t: -stack * JUICE.pop.stack });
  }

  /** Name of the used action over the unit (team colour, ~1 s). Weapon attacks inside an ability are not repeated. */
  function actPop(u, label) {
    if (!u || !label || isHiddenFoe(u)) return;
    compact(S.actPops, (x) => x.id !== u.id);
    S.actPops.push({ id: u.id, text: label, color: teamColor(u), t: 0 });
    S.lastActPop = { id: u.id, time: S.time };
  }

  /** Stage B: combination name over a tile («Электролужа!», «Пожар!», «Взрыв газа!»). */
  function tilePop(x, y, label, color) {
    const id = `tile:${x},${y}`;
    compact(S.actPops, (p) => p.id !== id);
    S.actPops.push({ id, tx: x, ty: y, text: label, color, t: 0 });
  }

  function bubble(u, text, portrait = false) {
    compact(S.bubbles, (x) => x.id !== u.id);
    S.bubbles.push({ id: u.id, text, t: 0, portrait });
  }

  /** Portraits v2: an event emotion on a unit's battle portrait for EMO_HOLD seconds. */
  function emote(u, emo) {
    if (!u) return;
    const d = dispOf(u);
    d.emo = emo; d.emoT = EMO_HOLD;
  }
  const pick2 = (a, b2) => (Math.random() < 0.5 ? a : b2);

  function storyBubble(u, key) {
    const lines = storyLine(key, opts.race || opts.hero?.race);
    if (!lines || !lines.length) return;
    const l = lines[(Math.random() * lines.length) | 0];
    bubble(u, l.text, true);
  }
  S.storyBubble = storyBubble;
  S.pushLog = pushLog;

  function handleEvent(e) {
    const b = S.b;
    const T = e.target ? b.byId[e.target] : null;
    const A = e.actor ? b.byId[e.actor] : null;
    if (e.type !== 'move' && e.type !== 'turnEnd' && e.type !== 'battleStart' && e.type !== 'initiative') {
      const segs = formatEvent(S, e);
      // QA v48 #6: a DoT tick names its status in the log line («−3 ЗДР (огонь) — Горение»)
      const ts = tickStatusOf(S, e);
      if (segs && ts && b.data.statuses[ts]) segs.push([` — ${b.data.statuses[ts].name}`, C.a]);
      pushLog(segs);
    }
    noteHit(S, e);
    tutorialEvent(S.tut, S, e);
    eventSound(S, e);
    switch (e.type) {
      case 'move': {
        const d = dispOf(A);
        if (e.pts) for (const p of e.pts.slice(1)) d.path.push({ x: p.px / CELL_M - 0.5, y: p.py / CELL_M - 0.5, m: 1 });
        else d.path.push(...e.path);
        d.walker = A;
        break;
      }
      case 'push': case 'teleport': {
        const u = e.type === 'push' ? T : A;
        if (u) dispOf(u).path.push({ ...e.to });
        break;
      }
      case 'attack':
        if (A && !(S.lastActPop?.id === A.id && S.lastActPop.time === S.time)) actPop(A, A.weapon?.name || t('battle.attack'));
        if (!e.hit && T) popup(T, t('battle.miss'), C[JUICE.color.miss], 'miss');
        break;
      case 'ability': actPop(A, e.name); break;
      case 'useItem': actPop(A, ITEMS[e.item]?.name || e.item); break;
      case 'burst': actPop(A, t('battle.burst')); break;
      case 'throw': actPop(A, `${t('battle.throwPop')}: ${ITEMS[e.item]?.name || A?.weapon?.name || ''}`); break;
      case 'weaponArea': actPop(A, A?.weapon?.name); break;
      case 'opportunity': actPop(A, t('battle.opportunityPop')); break;
      case 'trapPlaced': actPop(A, ITEMS[e.item]?.name || e.item); break;
      case 'surfaceCombo': tilePop(e.x, e.y, t(`combo.${e.result}`), C[S.b.data.surfaces?.[e.result === 'explosion' || e.result === 'blaze' ? 'fire' : e.b]?.color] || C.a); break;
      case 'glitchFail': actPop(A, t('battle.glitchFail')); break;
      // combat rework: objects, falls, phases, flight
      case 'objectHit': tilePop(e.x, e.y, `−${e.amount}`, C.c); break;
      case 'objectBreak': tilePop(e.x, e.y, t(`obj.${e.kind}`), C.a); break;
      case 'smash': actPop(A, t(`obj.${e.kind}`)); if (!e.hit) tilePop(e.x, e.y, t('battle.miss'), C['4']); break;
      case 'fall': if (T) popup(T, t('log.fall'), C.c); break;
      case 'geoCollapse': tilePop(e.x, e.y, t('log.collapse'), C.c); break;
      case 'phase': if (A) popup(A, t('log.phase').replace('{n}', e.n), C.c); break;
      case 'flee': if (T) { const d = dispOf(T); d.fade = 1; d.drift = 1; popup(T, t('log.flee'), C['4']); } break;
      case 'rage': if (A) popup(A, t('log.rage'), C.c); break;
      // combat rework §6: objectives, chests, retreat, junk weapon jam
      case 'objective':
        if (e.state === 'done' || e.state === 'fail' || e.state === 'warn') { say(`${t(`obj.${e.id}.name`)}: ${t(`obj.state.${e.state}`)}`); }
        break;
      case 'objFree': tilePop(e.x, e.y, t('obj.freed'), C.j); break;
      case 'objHack': tilePop(e.x, e.y, e.success ? `${e.progress}/${e.need}` : t('battle.miss'), e.success ? C.j : C['4']); break;
      case 'chestOpen': tilePop(e.x, e.y, e.success ? t('obj.chestOpened') : t('battle.miss'), e.success ? C.b : C['4']); break;
      case 'chestTrap': tilePop(e.x, e.y, t('obj.trap'), C.c); break;
      case 'retreat': if (A) { const d = dispOf(A); d.fade = 1; popup(A, t('obj.retreated'), C.j); } break;
      case 'jam': if (A) popup(A, t('battle.jammed'), C.c); break;
      case 'damage': {
        if (!T) break;
        const d = dispOf(T);
        d[e.resource] = e.value;
        if (e.amount > 0) { d.flash = 0.12; d.flashF = JUICE.flashFrames; d.hurtAt = typeof performance !== 'undefined' ? performance.now() : 0; }
        for (const p of damagePop(e)) popup(T, p.text, p.color, p.kind); // juice: colour by damage type, crit / block
        if (e.amount > 0) emote(T, e.resource === 'mrl' || d.hp < T.maxHp * 0.4 ? 'scared' : 'angry');
        if (e.crit && A && A !== T) emote(A, pick2('smug', 'happy'));
        break;
      }
      case 'heal': if (T) { dispOf(T)[e.resource] = e.value; for (const p of damagePop(e)) popup(T, p.text, p.color, p.kind); emote(T, 'happy'); } break;
      case 'shield': if (T && !e.kept) for (const p of damagePop(e)) popup(T, p.text, p.color, p.kind); break;
      case 'nadlom': if (T) popup(T, t('state.strain'), C.n); break;
      case 'breakdown':
        if (T) {
          if (e.value != null) dispOf(T).hp = e.value;
          popup(T, t('state.breakdown'), C.n);
          emote(T, pick2('cringe', 'scared'));
        }
        break;
      case 'broken': if (T) { const d = dispOf(T); d.fade = 1; d.drift = 1; popup(T, t('battle.broken'), C.n); } break;
      case 'down': if (T) { dispOf(T).down = true; popup(T, t('state.unconscious'), C.c); } break;
      case 'stabilize': if (T) { const d = dispOf(T); d.down = false; d.hp = e.value; } break;
      case 'death': if (T) { const d = dispOf(T); d.fade = 1; d.down = false; } break;
      case 'unsummon': if (T) dispOf(T).fade = 1; break;
      case 'summon': if (T) { const d = addDisp(T); d.x = e.x; d.y = e.y; } break;
      case 'triggerLog': if (A && e.bark) bubble(A, e.bark, true); if (A && e.phase) emote(A, 'angry'); break; // balance-finale.md boss phase
      case 'trigger': { // balance-finale.md: a boss phase — a toast «Фаза N: …»
        const m = PHASE_ID.exec(e.id || ''), name = m && t(`phase.${e.id}`);
        if (name && name !== `phase.${e.id}`) S.game?.toast?.(t('phase.toast').replace('{n}', m[1]).replace('{name}', name), 'c');
        break;
      }
      case 'status': if (T && b.data.statuses[e.id]) popup(T, b.data.statuses[e.id].name, b.data.statuses[e.id].kind === 'buff' ? C.j : C.a); break;
      case 'turnStart': {
        if (A && A.kind === 'hero' && A.team === 'heroes' && A.control !== 'ai') frameTurn(A);
        const bk = A && opts.barks ? opts.barks[String(A.enemyId || '').split('^')[0]] : null;
        if (A && A.team !== 'heroes' && bk && Math.random() < 0.35) storyBubble(A, bk);
        break;
      }
      default: break;
    }
    juiceEvent(S.juice, e, b, gfxPrefs().reduceMotion); // hit-stop / shake / camera accent (view only)
    if (S.v3) animEvent3d(S, e); // 3D view: unit animations, projectiles (read-only)
    opts.onEvent?.(S, e);
    S.dirty = true;
  }

  /** QA v48 #5: at the hero's turn start the 3D camera frames the hero and the nearest standing foe. */
  function frameTurn(hero) {
    const cam = S.v3?.cam;
    if (!cam || S.net) return;
    let best = null, bd = Infinity;
    for (const u of S.b.units) {
      if (u.team === 'heroes' || u.team === 'allies' || !isStanding(u) || isHiddenFoe(u)) continue;
      const d = chebyshev(hero.x, hero.y, u.x, u.y);
      if (d < bd) { bd = d; best = u; }
    }
    if (best) frameCamera(cam, { x: hero.x + 0.5, z: hero.y + 0.5 }, { x: best.x + 0.5, z: best.y + 0.5 });
  }

  function processQueue() {
    while (S.queue.length && !busy()) handleEvent(S.queue.shift());
  }

  function syncDisp() {
    for (const u of S.b.units) {
      const d = dispOf(u);
      if (d.path.length) continue;
      d.hp = u.hp; d.mrl = u.mrl; d.down = u.down;
      if (!u.dead && !u.removed) { const p = dispPos(u); d.x = p.x; d.y = p.y; }
    }
  }

  function animate(dt) {
    for (const id in S.disp) {
      const d = S.disp[id];
      if (d.flash > 0) d.flash -= dt;
      if (d.emoT > 0 && (d.emoT -= dt) <= 0) d.emo = null;
      if (d.fade > 0) { d.fade -= dt * 1.4; if (d.fade <= 0) d.gone = true; }
      if (!d.path.length) continue;
      const p = d.path[0];
      const dx = p.x - d.x, dy = p.y - d.y;
      const dist = Math.hypot(dx, dy);
      const stepLen = WALK_SPEED * dt;
      // footsteps by surface: every METRIC.stepM metres on metric paths, else once per cell
      const moved = Math.min(dist, stepLen);
      if (p.m) { d.walk += moved * CELL_M; if (d.walk >= METRIC.stepM) { d.walk -= METRIC.stepM; footstep(d); } }
      if (dist <= stepLen) { d.x = p.x; d.y = p.y; d.path.shift(); if (!p.m) footstep(d); if (!d.path.length) d.walk = 0; }
      else { d.x += (dx / dist) * stepLen; d.y += (dy / dist) * stepLen; }
    }
    for (const p of S.actPops) p.t += dt;
    compact(S.actPops, (p) => p.t < ACT_POP_T);
    for (const p of S.popups) p.t += dt;
    compact(S.popups, (p) => p.t < 1.1);
    for (const x of S.bubbles) x.t += dt;
    compact(S.bubbles, (x) => x.t < 3.2);
    if (S.message && (S.message.t -= dt) <= 0) S.message = null;
  }

  function footstep(d) {
    const u = d.walker;
    play('step', { surface: stepSurface(S.b.map, Math.round(d.x), Math.round(d.y)), heavy: !!u && (u.armorType === 'heavy' || u.armorType === 'mech' || u.boss) });
  }

  // ---------------------------------------------------------------- AI pacing
  function aiStep() {
    const b = S.b;
    const u = currentUnit(b);
    if (!u) return;
    if (S.aiUnit !== b.turn) { S.aiUnit = b.turn; S.aiSteps = 0; }
    const force = S.aiSteps >= MAX_AI_STEPS;
    S.aiSteps++;
    const res = run({ k: 'ai', force });
    S.aiTimer = res.timer ?? AI_TURN_GAP;
    S.dirty = true;
  }

  /** One AI step of the current unit (chooseAction mutates turn counters and uses b.rng — replayed as a whole). */
  function aiApply(force) {
    const b = S.b;
    const u = currentUnit(b);
    if (!u) return { ok: true, timer: AI_TURN_GAP };
    const act = force ? { type: 'endTurn' } : chooseAction(b, u.id);
    if (!act || act.type === 'endTurn') { endTurn(b); return { ok: true, timer: AI_TURN_GAP }; }
    const res = perform(b, act);
    if (!res.ok) { endTurn(b); return { ok: true, timer: AI_TURN_GAP }; }
    return { ok: true, timer: act.type === 'move' || act.type === 'disengage' ? PACE.moveStep : AI_STEP };
  }

  // ---------------------------------------------------------------- input
  /** RMB menu over a battle unit: attack (enemy, our turn, in reach), pin the card, inspect (codex line). */
  function unitMenu(game, u, locked, m) {
    const foe = u.team !== 'heroes' && u.team !== 'allies';
    const canAttack = foe && !locked && !!S.attackTargets?.has(u.id);
    openContextMenu(game, { x: m.x, y: m.y, title: S.name(u.id), target: u.id,
      items: ctxItems('unit', { foe, canAttack, pinned: S.pin.id === u.id }),
      onPick: (g, id) => {
        if (id === 'attack') { if (S.playerTurn && !S.queue.length && !busy() && !u.dead) doAction({ type: 'attack', target: u.id }); }
        else if (id === 'pin') pinUnit(S, u);
        else if (id === 'inspect') {
          if (S.pin.id !== u.id) pinUnit(S, u);
          if (u.enemyId) g.toast(`${S.name(u.id)} · ${t(`ctx.codex${codexLevel(g.save || {}, enemyKey(u.enemyId))}`)}`, '4');
        }
      } });
  }
  function handleInput(game) {
    const inp = game.input;
    const m = inp.mouse;
    S.hover.button = null;
    S.hover.cell = null;
    S.hover.pt = null;
    if (S.result || S.banner) closeContextMenu(game); // the battle moved on — the menu is stale
    // «Обзор»: X-ray — hold X (or toggle in the settings)
    if (gfxPrefs().xray === 'toggle') { if (inp.wasPressed('KeyX')) S.xray = !S.xray; } else S.xray = inp.isDown('KeyX');
    if (S.result) {
      const btn = hitButton(S.resultButtons, m);
      S.hover.button = btn;
      if (m.clicked && btn) resultAction(game, btn.id);
      else if (inp.wasPressed('Enter') || inp.wasPressed('Space')) resultAction(game, S.resultButtons[0].id);
      return;
    }
    if (S.banner) {
      cameraInput3d(game, S, { keysOnly: true }); // [ ] / wheel / arrows are not lost under the turn banner
      if (m.clicked || inp.wasPressed('Space') || inp.wasPressed('Enter') || inp.wasPressed('Escape')) { S.banner = false; play('uiClick'); }
      return;
    }
    if (updateContextMenu(game)) return; // controls-divinity.md §6: the RMB menu takes the step's clicks / Esc
    const L = S.L;
    // 3d.md: camera buttons / [ ] / wheel; a click on a camera button is not a map click
    if (cameraInput3d(game, S) && m.clicked) return;
    if (S.v3) {
      if (inRect(L.area, m.x, m.y) && !S.camHover) {
        const pk = pickBattle(S, m.x, m.y);
        S.hover.cell = pk ? { x: pk.x, y: pk.y } : null;
        if (pk && pk.fx != null) S.hover.pt = { px: pk.fx * CELL_M, py: pk.fz * CELL_M };
      }
    } else if (inRect(L.map, m.x, m.y)) {
      const fx = (m.x - L.mapX) / L.cell, fy = (m.y - L.mapY) / L.cell;
      const cx = Math.floor(fx), cy = Math.floor(fy);
      if (cx >= 0 && cy >= 0 && cx < S.b.grid.w && cy < S.b.grid.h) { S.hover.cell = { x: cx, y: cy }; S.hover.pt = { px: fx * CELL_M, py: fy * CELL_M }; }
    }
    S.hover.button = hitButton(S.buttons, m) || hitButton(S.quickBtns || [], m);
    updateHoverPath();
    // battle log: wheel + slider, sticks to the newest line while scrolled to the end
    const logUsed = updateScroll(S.logScroll, L.log, S.log.length * LINE + 8, m, { step: LINE * 3, follow: true });
    if (logUsed) return;
    const locked = !S.playerTurn || S.queue.length || busy();
    // combat rework §5: F (or Space while enemies act) — ×2 speed of AI turns; Enter while enemies act — skip to our turn
    if (inp.wasPressed('KeyF') || (!S.playerTurn && inp.wasPressed('Space'))) { S.fast = !S.fast; saveFast(S.fast); }
    if (!S.playerTurn && S.b.turn && !S.b.winner && inp.wasPressed('Enter')) S.skip = true;
    // pinned unit card: RMB / Tab over a unit — pin (again — unpin), Esc / × — unpin; scroll inside
    if (updatePin(S, m, inp)) return;
    const hcU = S.hover.cell ? S.b.units.find((u) => !u.dead && !u.removed && u.x === S.hover.cell.x && u.y === S.hover.cell.y && !isHiddenFoe(u)) : null;
    // controls-divinity.md §6: Tab pins as before; RMB on a unit (no targeting) — menu «Атаковать / Закрепить / Осмотреть»
    if (inp.wasPressed('Tab')) pinUnit(S, hcU);
    else if (m.rightClicked && !S.sel && hcU) { unitMenu(game, hcU, locked, m); return; }
    if (inp.wasPressed('Escape') || m.rightClicked) {
      if (S.sel) { S.sel = null; S.dirty = true; }
      else if (inp.wasPressed('Escape') && S.pin.id) pinUnit(S, null);
    }
    if (locked) return;
    if (m.clicked) {
      if (S.hover.button) selectButton(S.hover.button);
      else if (S.hover.cell) clickCell(S.hover.cell.x, S.hover.cell.y);
    }
    // v7: 1–6 — quick slots; abilities — Q W E R Y U O P
    for (let i = 1; i <= QUICK_KEYS; i++) {
      if (inp.wasPressed(`Digit${i}`) || inp.wasPressed(`Numpad${i}`)) selectButton((S.quickBtns || []).find((x) => x.key === String(i)));
    }
    for (const k of ABILITY_KEYS) if (inp.wasPressed(`Key${k}`)) selectButton(S.buttons.find((x) => x.key === k));
    if (inp.wasPressed('KeyA')) selectButton(S.buttons[0]);
    if (inp.wasPressed('KeyT')) selectButton(S.buttons.find((x) => x.id === 'throw'));
    if (inp.wasPressed('KeyB')) selectButton(S.buttons.find((x) => x.id === 'burst'));
    if (inp.wasPressed('KeyI')) selectButton(S.buttons.find((x) => x.id === 'items'));
    if (inp.wasPressed('KeyK')) selectButton(S.buttons.find((x) => x.id === 'trick'));
    if (inp.wasPressed('KeyG')) selectButton(S.buttons.find((x) => x.id === 'interact'));
    if (inp.wasPressed('KeyD')) selectButton(S.buttons.find((x) => x.id === 'exitRetreat'));
    if (inp.wasPressed('Space') || inp.wasPressed('Enter')) selectButton(S.buttons.find((x) => x.id === 'endTurn'));
  }

  function resultAction(game, id) {
    play('uiClick');
    if (id === 'next') opts.onWin(game, S);
    else if (id === 'lose') opts.onLose(game, S);
    else if (id === 'retry' && !net) { seed = (seed + 7919) | 0; start(game); }
    else if (id === 'menu') opts.onExit(game);
  }

  // ---------------------------------------------------------------- scene
  return {
    id: 'battle',
    S,
    enter(game) { start(game); },
    resize(game) { layoutBattle(game, S); S.dirty = true; },
    update(game, dt) {
      S.time += dt;
      S.game = game;
      const aiRun = !!S.b.turn && !S.b.winner && !S.playerTurn;
      if (!aiRun) S.skip = false;
      const k = aiRun ? (S.skip ? PACE.skipMul : S.fast ? PACE.fastMul : 1) : 1;
      const jk = juiceTick(S.juice, dt); // 0 during hit-stop, < 1 in the accent's slow motion: the view only
      S.vtime += dt * jk;
      for (const id in S.disp) if (S.disp[id].flashF > 0) S.disp[id].flashF--;
      animate(dt * k * jk);
      processQueue();
      vision();
      if (S.dirty) refresh();
      handleInput(game);
      if (S.dirty) refresh();
      tutorialTick(S.tut, S, dt);
      const b = S.b;
      if (S.queue.length || busy()) return;
      syncDisp();
      if (b.winner === 'retreat') { // combat rework §6.2: the whole party left through the exits
        if (!S.result && !S.retreatDone && (S.resultTimer += dt) > 0.7) {
          S.retreatDone = true;
          if (opts.onRetreatExit) opts.onRetreatExit(game, S);
          else { S.result = 'lose'; layoutBattle.result(game, S); }
        }
        return;
      }
      if (b.winner) {
        if (!S.result && (S.resultTimer += dt) > 0.7) {
          S.result = b.winner === 'heroes' ? 'win' : 'lose';
          if (S.result === 'lose' && opts.defeatTips) S.defeatTip = defeatTip(S); // QA v48 #1
          layoutBattle.result(game, S);
        }
        return;
      }
      if (S.banner) return;
      if (net && !net.host) return; // co-op guest: every change comes from the host
      if (isAiTurn(b) || net?.auto(currentUnit(b))) {
        S.aiTimer -= dt * k;
        if (S.aiTimer <= 0) aiStep();
      } else if (!b.turn) {
        // no one can act and no winner: close the battle as a defeat
        S.result = 'lose';
        layoutBattle.result(game, S);
      } else {
        const cu = currentUnit(b);
        // hero fell during own turn (e.g. opportunity attack) or a non-hero player-side unit: pass the turn
        if (!cu || cu.id !== S.heroId || !isStanding(cu)) {
          S.sel = null;
          run({ k: 'end' });
          S.dirty = true;
        } else net?.tick(cu, dt); // co-op host: turn timer of a remote player

      }
    },
    render(game) { renderBattle(game, S); },
    // toasts under the top bar, over the map (not over the side panel or the result / banner text)
    // QA v15 M2: toasts start below the «Цели боя» strip when it is shown above the map
    toastAnchor() { return S.L ? { x: S.L.area.x + S.L.area.w / 2, y: Math.max(S.L.area.y + 8, (objectiveStripBottom(S) ?? 0) + 6), dir: 1 } : null; },
  };
}
