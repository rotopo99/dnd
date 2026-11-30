// Reputation helpers for the UI over data/world/origins.js (world.md §3): tiers, names, spread with change list.
import { FACTIONS } from '../data/factions.js';
import { t } from '../data/text/index.js';
import { EXTRA_FACTIONS } from '../data/npcs.js';
import { REP_FACTIONS, REP_TIERS, repTier as tierOf, spreadRep, startingRep as start, PROLOGUE_REP, ORIGINS, REP_MIN, REP_MAX } from '../data/world/origins.js';
import { FACTION_ALIAS } from './data.js';
import { NEUTRAL_RULES } from '../data/talents-neutral.js';

// world-consequences.md ч.4: neutral talents of the hero change how reputation moves
const heroHas = (save, id) => (save.hero?.talents || []).includes(id);

export const FACTION_IDS = REP_FACTIONS;
export const TIERS = ['hostile', 'suspicious', 'neutral', 'friendly', 'ally'];
export const TIER_NAMES = Object.fromEntries(REP_TIERS.map((x) => [x.id, x.name]));
export const TIER_MIN = Object.fromEntries(REP_TIERS.map((x) => [x.id, x.min]));
export const normFaction = (id) => FACTION_ALIAS[id] || id;
export const factionName = (id) => FACTIONS[id]?.name || (t(`faction.${id}`) !== `faction.${id}` ? t(`faction.${id}`) : null) || EXTRA_FACTIONS[id]?.name || id;
export const repTier = (v) => tierOf(v ?? 0);
export const tierAtLeast = (tier, min) => TIERS.indexOf(tier) >= TIERS.indexOf(min);

/** Change reputation (with one-step spread). Returns [{ faction, delta }] — the source first. */
export function applyRep(save, faction, delta) {
  faction = normFaction(faction);
  if (!delta || !FACTION_IDS.includes(faction)) return [];
  // «Срединный путь» (rep-damp): every change ×repDamp, rounded towards zero
  if (heroHas(save, 'middle-way')) delta = Math.trunc(delta * NEUTRAL_RULES.repDamp);
  if (!delta) return [];
  const before = { ...save.rep };
  spreadRep(save.rep, faction, delta);
  // «Двое хозяев» (double-dealer): a gain does not drag rivals down
  if (delta > 0 && heroHas(save, 'two-masters')) for (const f of FACTION_IDS) if (f !== faction && (save.rep[f] || 0) < (before[f] || 0)) save.rep[f] = before[f];
  const out = [];
  for (const f of FACTION_IDS) {
    const d = (save.rep[f] || 0) - (before[f] || 0);
    if (d) out.push({ faction: f, delta: d });
  }
  out.sort((a, b) => (a.faction === faction ? -1 : b.faction === faction ? 1 : 0));
  return out;
}

/**
 * Several rep changes of one outcome as a net result (consequences `repNet: true`, QA v58): every row spreads as usual,
 * then each listed faction is set to its own (damped) delta, so an ally's spread does not flip it (agrozone +12 used to
 * turn aiParty −4 into +2). → one merged change list (listed factions first).
 */
export function applyRepNet(save, rep) {
  const rows = Object.entries(rep || {}).map(([f, d]) => [normFaction(f), d]).filter(([f, d]) => d && FACTION_IDS.includes(f));
  if (!rows.length) return [];
  const before = { ...save.rep };
  for (const [f, d] of rows) applyRep(save, f, d);
  for (const [f, d] of rows) {
    const probe = { ...save, rep: {} }; // damping / clamp as applyRep, without the spread of the other rows
    applyRep(probe, f, d);
    save.rep[f] = Math.max(REP_MIN, Math.min(REP_MAX, (before[f] || 0) + (probe.rep[f] || 0)));
  }
  const listed = rows.map(([f]) => f);
  return FACTION_IDS.map((f) => ({ faction: f, delta: (save.rep[f] || 0) - (before[f] || 0) })).filter((c) => c.delta)
    .sort((a, b) => ((listed.indexOf(a.faction) + 1) || 99) - ((listed.indexOf(b.faction) + 1) || 99));
}

/** Starting reputation after the prologue (race → origin → override → prologue result). */
export const startingRep = (race, origin, prologue = true) => start(race, origin, { prologue });
export { PROLOGUE_REP };

/**
 * Factions the player has met (save.met): visiting a node of the faction, talking to its NPC or fighting it.
 * Until then the reputation screen shows «???». Old saves without `met` — see save.js normalizeSave.
 */
export function meetFaction(save, faction) {
  const f = normFaction(faction);
  if (!f || !FACTION_IDS.includes(f)) return false;
  if (!Array.isArray(save.met)) save.met = [];
  if (save.met.includes(f)) return false;
  save.met.push(f);
  return true;
}
export const isMet = (save, faction) => !Array.isArray(save?.met) || save.met.includes(normFaction(faction));
/** Factions known from the start: met in the prologue + the origin faction. */
export const startMet = (origin) => [...new Set([...Object.keys(PROLOGUE_REP), ORIGINS[origin]?.faction].filter((f) => f && FACTION_IDS.includes(f)))];
