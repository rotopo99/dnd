// Quest consequences for the world (docs/specs/world-consequences.md, part 1). Data — data/world/consequences.js.
// At a quest's reward (quests.js `reward`: direct, claimTurnin, radio) `applyConsequences` sets the flag
// `cq:<qid>:<outcome>` and appends { qid, o, day } to save.cq (once per quest, a repeat does nothing). Only `rep` is
// applied at once; everything else is derived from save.cq on the fly (old saves / data edits stay consistent):
//   vendorMods (prices ×mult 0.7–1.5, add/remove stock, closed), npcs (data.js npcPlacement), access (closedLoc),
//   nodeMarks (description + map glyph, the latest entry for a node wins), worldRumors, consequenceLog, epilogue.
// content-wave1.md: `deeds` [tag] — state.deed at once; `delayed` — queued (world/delayed.js); `services` { loc: { add, remove } }
//   and `priceZone` { locs, mult } — derived (nodeServices, priceZoneMult); lore notes `cq:<qid>:<outcome>` are queued.
import { CONSEQUENCES, CQ_FLAG, EPILOGUE, COURT_MOD_WHEN } from '../data/world/consequences.js';
import { NPCS } from '../data/npcs.js';
import { LOCATIONS, resolveLocation, ROUTES, QUESTS } from './data.js';
import { applyRep, applyRepNet, factionName } from './reputation.js';
import { journal, tf, repToasts, deed } from './state.js';
import { romanceEpilogue } from './romance.js';
import { scheduleDelayed } from './delayed.js';
import { findsAt } from './lore.js';
import { cineQueuePoint } from './cine-hooks.js';
import { dossierPoints } from './dossier.js';
import { partnerOf } from './romance.js';
import { normFaction } from './reputation.js';
import { COMPANIONS, COMPANION_RULES } from '../data/companions.js';
import { EPI_FACTIONS, EPI_FACTION_RULES, EPI_COMPANIONS, EPI_COMPANION_TIERS, EPI_COMPANION_RULES, EPI_HUB_STAND, EPI_EVENT, EPI_FINAL_REPLACES } from '../data/world/consequences-wave4.js';

export { CQ_FLAG };
export const EPI_MAX = 12;           // spec: no more than 12 slides by prio (intro and outro always)
export const EPI_MAX_FINAL = 18;     // content-wave4.md §4: after the finale (game-complete) — up to 18
export const CQ_TOASTS = 3;          // spec: max 3 toast lines per quest
export const VENDOR_MULT = [0.7, 1.5];
export const FINAL_FLAG = 'game-complete'; // mq3-court rewards — the finale opens the epilogue

const npcName = (id) => NPCS[id]?.name || id;
const locName = (id) => LOCATIONS[resolveLocation(id)]?.name || id;

/** Outcome key of a finished quest for CONSEQUENCES: st.outcome if it has an entry, else the latest path id that is a key. */
export function cqOutcome(save, qid) {
  const c = CONSEQUENCES[qid];
  const st = save.quests?.[qid];
  if (!c || !st) return 'default';
  if (st.outcome && c[st.outcome]) return st.outcome;
  const keys = Object.keys(c).filter((k) => k !== 'default');
  const hist = [...(st.path || []), st.opt, st.stage].filter(Boolean);
  for (let i = hist.length - 1; i >= 0; i--) {
    const k = keys.find((x) => x === hist[i] || `end-${x}` === hist[i]);
    if (k) return k;
  }
  return 'default';
}

/**
 * A dispute of two sides (talent «Холодная голова», flag cool-head): different outcomes of the quest favour different
 * factions (the top positive rep of each CONSEQUENCES outcome differs). → bool.
 */
export function isDispute(qid) {
  const c = CONSEQUENCES[qid];
  if (!c) return false;
  const fav = new Set();
  for (const e of Object.values(c)) {
    const top = Object.entries(e?.rep || {}).filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1])[0];
    if (top) fav.add(top[0]);
  }
  return fav.size >= 2;
}

export const cqApplied = (save, qid) => (save.cq || []).some((c) => c.qid === qid);
const entries = (save) => (save?.cq || []).map((c) => ({ ...c, e: CONSEQUENCES[c.qid]?.[c.o] || CONSEQUENCES[c.qid]?.default })).filter((c) => c.e);

/** Short lines of one consequence entry (toasts and journal). */
export function cqLines(e) {
  const out = [];
  for (const n of e.nodes || []) out.push(tf('cq.node', { loc: locName(n.loc) }));
  for (const v of e.vendors || []) {
    if (v.close) out.push(tf('cq.vendorClose', { npc: npcName(v.npc) }));
    else if (v.mult && v.mult !== 1) out.push(tf(v.mult > 1 ? 'cq.vendorUp' : 'cq.vendorDown', { npc: npcName(v.npc) }));
    if (!v.close && v.add?.length) out.push(tf('cq.vendorAdd', { npc: npcName(v.npc) }));
    if (!v.close && v.remove?.length) out.push(tf('cq.vendorRemove', { npc: npcName(v.npc) }));
  }
  for (const a of e.npcs?.appear || []) out.push(tf('cq.appear', { npc: npcName(a.npc), loc: locName(a.at) }));
  for (const n of e.npcs?.vanish || []) out.push(tf('cq.vanish', { npc: npcName(n) }));
  for (const a of e.npcs?.move || []) out.push(tf('cq.move', { npc: npcName(a.npc), loc: locName(a.to) }));
  for (const l of e.access?.close || []) out.push(tf('cq.close', { loc: locName(l) }));
  for (const l of e.access?.open || []) out.push(tf('cq.open', { loc: locName(l) }));
  if (e.rumors?.length) out.push(tf('cq.rumor'));
  return out;
}

/**
 * Apply a finished quest's consequences once. → toasts (rep changes + «Мир изменился: …», max CQ_TOASTS) and journal
 * entries. Final quest (flag game-complete) → save.pendingEpilogue (the location scene opens the epilogue).
 */
export function applyConsequences(save, qid) {
  const c = CONSEQUENCES[qid];
  if (!c || cqApplied(save, qid)) return [];
  const o = cqOutcome(save, qid);
  const e = c[o] || c.default;
  if (!e) return [];
  save.flags[CQ_FLAG(qid, o)] = true;
  save.cq = [...(save.cq || []), { qid, o, day: save.day }];
  const out = [];
  if (e.repNet) out.push(...repToasts(applyRepNet(save, e.rep)));
  else for (const [f, d] of Object.entries(e.rep || {})) if (d) out.push(...repToasts(applyRep(save, f, d)));
  for (const tag of e.deeds || []) out.push(...deed(save, tag));
  // content-wave2.md §2 w2-cold: e.talents — extra talent picks for the hero (Repa's «voice»: +1 slot)
  if (e.talents > 0 && save.hero) { save.hero.pendingTalents = (save.hero.pendingTalents || 0) + e.talents; out.push({ text: tf('cq.talent', { n: e.talents }), color: 'h' }); }
  scheduleDelayed(save, qid, o, e);
  findsAt(save, `cq:${qid}:${o}`);
  // access.open: the place and its hidden routes become known (as state.openHidden)
  for (const raw of e.access?.open || []) {
    const id = resolveLocation(raw);
    if (!LOCATIONS[id]) continue;
    if (!save.discovered.includes(id)) save.discovered.push(id);
    for (const r of ROUTES) if ((r.from === id || r.to === id) && r.hidden) save.flags[`route:${r.from}:${r.to}`] = true;
  }
  const modEntries = courtMods(save, qid, o, out);
  const lines = [e, ...modEntries].flatMap(cqLines);
  const name = QUESTS[qid]?.name || qid;
  for (const l of lines) journal(save, tf('cq.journal', { name, text: l }));
  for (const l of lines.slice(0, CQ_TOASTS)) out.push({ text: tf('cq.toast', { text: l }), color: 'h' });
  return out;
}

/** content-wave2.md §1.3: finale modifiers of the court by c4/c6 flags — extra entries { qid, o: 'mod:<id>' } (each once). */
function courtMods(save, qid, o, out) {
  const c = CONSEQUENCES[qid];
  const mods = qid === 'mq3-court' ? COURT_MOD_WHEN.filter((m) => m.all.every((f) => save.flags[f]) && (!m.outcome || m.outcome === o)) : [];
  if (mods.some((m) => m.id === 'lox9-grave')) save.flags['lox9-via-leaflet'] = true;
  const modEntries = [];
  for (const m of mods) {
    const k = `mod:${m.id}`, me = c[k];
    if (!me || save.flags[CQ_FLAG(qid, k)]) continue;
    save.flags[CQ_FLAG(qid, k)] = true;
    save.cq.push({ qid, o: k, day: save.day });
    for (const [f, d] of Object.entries(me.rep || {})) if (d) out.push(...repToasts(applyRep(save, f, d)));
    scheduleDelayed(save, qid, k, me);
    modEntries.push(me);
  }
  return modEntries;
}

/**
 * Late court modifiers: a flag set after the consequences were applied (content-wave4.md §3 — c12 QTE «Удержать створку»
 * failed → door-halfsealed after the verdict). Applies the not yet applied mods of the recorded outcome. → toasts.
 */
export function lateCourtMods(save, qid = 'mq3-court') {
  if (!cqApplied(save, qid)) return [];
  const o = (save.cq || []).find((x) => x.qid === qid && !String(x.o).startsWith('mod:'))?.o;
  if (!o) return [];
  const out = [];
  const lines = courtMods(save, qid, o, out).flatMap(cqLines);
  const name = QUESTS[qid]?.name || qid;
  for (const l of lines) journal(save, tf('cq.journal', { name, text: l }));
  for (const l of lines.slice(0, CQ_TOASTS)) out.push({ text: tf('cq.toast', { text: l }), color: 'h' });
  return out;
}

/** Quest finale reached → the epilogue waits for the location scene. */
export function markFinale(save) {
  if (!save.flags[FINAL_FLAG] || save.flags['epilogue-seen']) return;
  save.pendingEpilogue = true;
  cineQueuePoint(save, 'final:mq3-court'); // content-wave4.md §3: c12 «Приговор» plays before the epilogue (location.js)
}

/** Vendor changes: { mult (clamped), add: [itemId], remove: Set, closed }. */
export function vendorMods(save, npcId) {
  let mult = 1, closed = false;
  const add = [], remove = new Set();
  for (const { e } of entries(save)) for (const v of e.vendors || []) {
    if (v.npc !== npcId) continue;
    if (v.mult) mult *= v.mult;
    for (const id of v.add || []) { if (!add.includes(id)) add.push(id); remove.delete(id); }
    for (const id of v.remove || []) remove.add(id);
    if (v.close) closed = true;
  }
  if (save?.npcs?.[npcId]?.dead || save?.npcs?.[npcId]?.shopClosed) closed = true;
  return { mult: Math.max(VENDOR_MULT[0], Math.min(VENDOR_MULT[1], mult)), add, remove, closed };
}
export const shopClosed = (save, npcId) => vendorMods(save, npcId).closed;

/** Services of a node now: LOCATIONS[id].services + consequence `services[loc].add` − `remove` (in save.cq order). */
export function nodeServices(save, raw) {
  const id = resolveLocation(raw);
  const list = [...(LOCATIONS[id]?.services || [])];
  for (const { e } of entries(save)) for (const [l, ch] of Object.entries(e.services || {})) {
    if (resolveLocation(l) !== id) continue;
    for (const x of ch.add || []) if (!list.includes(x)) list.push(x);
    for (const x of ch.remove || []) { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); }
  }
  return list;
}

/** Price multiplier of every shop on a node (consequence `priceZone`), clamped to VENDOR_MULT. */
export function priceZoneMult(save, raw) {
  const id = resolveLocation(raw);
  let m = 1;
  for (const { e } of entries(save)) if (e.priceZone && (e.priceZone.locs || []).some((l) => resolveLocation(l) === id)) m *= e.priceZone.mult || 1;
  return Math.max(VENDOR_MULT[0], Math.min(VENDOR_MULT[1], m));
}

/** Access state of a place: 'closed' | 'open' | null (no change); the latest consequence wins. */
export function accessOf(save, raw) {
  const id = resolveLocation(raw);
  let st = null;
  for (const { e } of entries(save)) {
    if ((e.access?.open || []).some((l) => resolveLocation(l) === id)) st = 'open';
    if ((e.access?.close || []).some((l) => resolveLocation(l) === id)) st = 'closed';
  }
  return st;
}
export const closedLoc = (save, raw) => accessOf(save, raw) === 'closed';

/**
 * Node marks: { descs: [string] (all, oldest first), glyph, tone } of the latest entry; null — unchanged.
 * A node entry with `until: [flag]` is hidden once any of the flags stands; a later entry with `glyph: null` removes the icon.
 */
export function nodeMark(save, raw) {
  const id = resolveLocation(raw);
  let m = null;
  for (const { e } of entries(save)) for (const n of e.nodes || []) {
    if (resolveLocation(n.loc) !== id) continue;
    if ((n.until || []).some((f) => save.flags?.[f])) continue; // an antagonist flag hides the mark
    m = m || { descs: [] };
    m.descs.push(n.desc);
    m.glyph = n.glyph; m.tone = n.tone;
  }
  return m;
}
export const TONE_COLOR = { good: 'j', bad: 'c', warn: 'a' };

/** Rumors of the world while their flags stand. */
export function worldRumors(save) {
  return entries(save).flatMap(({ e }) => e.rumors || []);
}

/** Journal section «Последствия»: [{ qid, name, day, lines }], newest first. */
export function consequenceLog(save) {
  return entries(save).map(({ qid, day, e }) => ({ qid, name: QUESTS[qid]?.name || qid, day, lines: cqDetail(e) })).reverse();
}
/** Journal lines of an entry (QA v9 B11): what the places look like now, the reputation shifts, then the short lines. */
export function cqDetail(e) {
  const out = (e.nodes || []).map((n) => n.desc).filter(Boolean);
  for (const [f, d] of Object.entries(e.rep || {})) if (d) out.push(tf('cq.rep', { faction: factionName(f), d: `${d > 0 ? '+' : ''}${d}` }));
  return [...out, ...cqLines(e).filter((l) => !(e.nodes || []).some((n) => l === tf('cq.node', { loc: locName(n.loc) })))];
}

/** Epilogue slides by flags: when.all / any / not; ≤ EPI_MAX by prio, shown by order; intro and outro always.
 *  content-wave4.md §4: after the finale (game-complete) — finalSlides (≤ 18, Fallout-style blocks). */
export function epilogueSlides(save, max = save?.flags?.[FINAL_FLAG] ? EPI_MAX_FINAL : EPI_MAX) {
  if (save?.flags?.[FINAL_FLAG] && EPILOGUE.some((s) => s.final)) return finalSlides(save, max);
  const ok = slideOk(save);
  const fixed = EPILOGUE.filter((s) => s.id === 'epi-intro' || s.id === 'epi-outro');
  const pool = EPILOGUE.filter((s) => !fixed.includes(s) && !s.final && ok(s.when)).sort((a, b) => b.prio - a.prio).slice(0, Math.max(0, max - fixed.length));
  const list = [...fixed, ...pool].sort((a, b) => a.order - b.order);
  return withRomance(save, list);
}

const slideOk = (save) => {
  const f = save?.flags || {};
  return (w = {}) => (!w.all || w.all.every((x) => f[x])) && (!w.any || w.any.some((x) => f[x])) && (!w.not || !w.not.some((x) => f[x]))
    && (!w.rel || Object.entries(w.rel).every(([n, v]) => (save.cine?.rel?.[n] || 0) >= v)) // content-wave3.md: liza-keys at rel 5
    && (w.dossier == null || Math.max(save.dossier || 0, dossierPoints(save)) >= w.dossier); // content-wave4.md: «Дело без изъяна»
};
// romance.md: the partner's 3 slides (together / parted / tragedy, with music) right before the outro
function withRomance(save, list) {
  const rom = romanceEpilogue(save)?.slides || [];
  if (rom.length) { const k = list.findIndex((s) => s.id === 'epi-outro'); list.splice(k < 0 ? list.length : k, 0, ...rom); }
  return list;
}
const finFlag = (f, c) => (c.flag ? f[c.flag] : (c.any || []).some((x) => f[x]));

/** content-wave4.md §4: faction slides — |rep| ≥ 30 (good / bad) or tied to the ending (byFin), by |rep|, ≤ max. */
export function factionSlides(save, max = EPI_FACTION_RULES.max) {
  const f = save?.flags || {}, out = [];
  for (const [id, d] of Object.entries(EPI_FACTIONS)) {
    const rep = save?.rep?.[normFaction(id)] || 0;
    const fin = (d.byFin || []).find((c) => finFlag(f, c));
    const text = fin?.text || (rep >= EPI_FACTION_RULES.min ? d.good : rep <= -EPI_FACTION_RULES.min ? d.bad : null);
    if (text) out.push({ id: `epi-f-${id}`, order: EPI_FACTION_RULES.order, prio: 50, title: d.name || factionName(id), text, w: (fin ? 1000 : 0) + Math.abs(rep) });
  }
  return out.sort((a, b) => b.w - a.w).slice(0, max).map(({ w, ...x }) => x);
}

/** content-wave4.md §4: companion slides — the party at the finale + the romance partner, by loyalty, ≤ max. */
export function companionSlides(save, max = EPI_COMPANION_RULES.max) {
  const f = save?.flags || {};
  const ids = (save?.party || []).filter((p) => ['active', 'waiting'].includes(p.state)).map((p) => p.npc);
  const pt = partnerOf(save);
  if (pt && COMPANIONS[pt] && !ids.includes(pt)) ids.push(pt);
  const loy = (id) => save.party.find((p) => p.npc === id)?.approval || 0;
  const bands = COMPANION_RULES.loyalty.bands;
  return ids.filter((id) => COMPANIONS[id]).sort((a, b) => loy(b) - loy(a)).slice(0, max).map((id) => {
    const name = npcName(id), tier = (bands.find((b) => loy(id) >= b.min) || bands.at(-1)).id;
    const per = EPI_COMPANIONS[id] || {};
    const text = f[`eve-hub-${id}`] ? EPI_HUB_STAND
      : (per.byFin || []).find((c) => finFlag(f, c))?.text || (tier === 'devoted' && per.devoted) || EPI_COMPANION_TIERS[tier === 'leaving' ? 'cold' : tier];
    return { id: `epi-c-${id}`, order: EPI_COMPANION_RULES.order, prio: 50, title: name, text: text.replace('{name}', name) };
  });
}

function finalSlides(save, max) {
  const ok = slideOk(save);
  const intro = EPILOGUE.find((s) => s.id === 'epi-intro'), outro = EPILOGUE.find((s) => s.id === 'epi-outro');
  const fin = EPILOGUE.filter((s) => s.final && ok(s.when)).sort((a, b) => a.order - b.order);
  let room = Math.max(0, max - 2 - fin.length);
  const comps = companionSlides(save).slice(0, room); room -= comps.length;
  const facs = factionSlides(save).slice(0, room); room -= facs.length;
  const events = EPI_EVENT.filter((e) => ok(e.when)).slice(0, Math.max(0, room - 2)).map((e) => ({ ...e, order: EPI_COMPANION_RULES.order + 5, prio: 40 }));
  room -= events.length;
  // the old ending slides give way to the wave-4 ones (old saves without fin-* keep them); they lead the world block
  const old = (s) => EPI_FINAL_REPLACES.includes(s.id);
  const world = EPILOGUE.filter((s) => s !== intro && s !== outro && !s.final && !(fin.length && old(s)) && ok(s.when))
    .sort((a, b) => (old(b) - old(a)) || b.prio - a.prio).slice(0, Math.min(4, room)).sort((a, b) => a.order - b.order);
  return withRomance(save, [intro, ...world, ...facs, ...comps, ...events, ...fin, outro].filter(Boolean));
}
