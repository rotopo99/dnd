// Content wave 6 end-to-end (docs/specs/content-wave6.md): drives the eight wave-6 quests through world state only (no UI)
// by every resolution with random rolls (with and without party world flags from talents), w6-echo with every c14 pick × QTE ×
// spirit-talk (on the real runner) and the fallback exit choice; then the reactive flags R1–R3 (mq4-eve setup, topics, dossier,
// epilogue, lull lines) and the §3 world flags (each one shows an option only with its talent).
// Asserts: every active stage offers an action, every walk ends (done) within a step budget, each resolution's flags are set,
// rewards are not doubled on a repeat turn-in, consequences and delayed events apply without throwing.
// Run: node tools/out/wave6-flow.mjs   (exit code 1 on any softlock / assertion)
import assert from 'node:assert/strict';
import { GAME_DATA } from '../../game/src/data/index.js';
import * as st from '../../game/src/world/state.js';
import * as QS from '../../game/src/world/quests.js';
import * as CQ from '../../game/src/world/consequences.js';
import * as DL from '../../game/src/world/delayed.js';
import * as CN from '../../game/src/world/cine.js';
import * as HK from '../../game/src/world/cine-hooks.js';
import * as DS from '../../game/src/world/dossier.js';
import * as W4 from '../../game/src/world/wave4.js';
import * as W6 from '../../game/src/world/wave6.js';
import { npcsAt, npcRepFaction, LOCATIONS } from '../../game/src/world/data.js';
import * as QA from '../../game/src/world/quest-access.js';
import { NPCS } from '../../game/src/data/npcs.js';
import { ORIGINS } from '../../game/src/data/world/origins.js';
import { PLAYABLE_RACES } from '../../game/src/data/index.js';
import { CINEMATICS } from '../../game/src/data/cinematics/index.js';
import { TALENTS } from '../../game/src/data/talents.js';
import { WAVE6_RULES, QUESTS_WAVE6 } from '../../game/src/data/world/quests-wave6.js';

let seed = 23;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const talentOf = {}; for (const tl of Object.values(TALENTS)) for (const w of tl.world || []) if (w.worldFlag && !talentOf[w.worldFlag]) talentOf[w.worldFlag] = tl.id;
const mk = (flags = {}, o = {}) => {
  const s = st.newSave({ name: 'T', race: o.race || 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  Object.assign(s.flags, { 'prologue-done': true, 'act1-done': true }, flags);
  s.hero.credits = o.credits ?? 1000;
  s.hero.level = o.level ?? 15;
  for (const wf of o.wf || []) s.hero.talents.push(talentOf[wf]);
  return s;
};
let runs = 0, steps = 0;
const fails = [];
const check = (name, fn) => { try { fn(); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); } };

/** One action on the quest: a random actionable slot, resolved by `pol` ({ pick(ids, slot) -> id, ok(slot) -> bool }). */
function act(s, qid, pol) {
  const sl = QS.slots(s, qid).filter((x) => !x.locked || x.gate);
  assert.ok(sl.length, `${qid}/${s.quests[qid].stage}: no slots (softlock)`);
  const x = sl[Math.floor(rnd() * sl.length)], g = x.goal;
  if (x.kind === 'choice') {
    const ids = QS.availableOptions(s, x).map((o) => o.id);
    assert.ok(ids.length, `${qid}/${x.stage.id}: choice without available options (softlock)`);
    return QS.chooseOption(s, x, pol.pick(ids, x), GAME_DATA);
  }
  if (g.kind === 'talk') return QS.onTalk(s, g.npc, GAME_DATA);
  if (g.kind === 'reach') return QS.onArrive(s, g.location, GAME_DATA);
  if (g.kind === 'battle') return pol.ok(x) ? QS.onBattleWon(s, g.encounter, g.location, GAME_DATA) : QS.failSlot(s, x, GAME_DATA);
  if (['check', 'challenge'].includes(g.kind)) return pol.ok(x) ? QS.completeSlot(s, x, GAME_DATA) : QS.failSlot(s, x, GAME_DATA);
  if (g.kind === 'pay') { assert.ok(s.hero.credits >= g.credits, `${qid}: pay ${g.credits} offered without credits`); s.hero.credits -= g.credits; }
  return QS.completeSlot(s, x, GAME_DATA);
}

/** Walk the quest until it ends; plays queued scenes with `cine(id)`; returns the outcome. */
function walk(s, qid, pol, budget = 120, cine = null) {
  runs++;
  for (let i = 0; i < budget; i++) {
    const q = s.quests[qid];
    if (cine) for (let id = HK.takeCineQueue(s); id; id = HK.takeCineQueue(s)) cine(id);
    else s.cine && (s.cine.queue = []);
    if (q.state !== 'active') {
      const xp0 = s.hero.xp;
      if (q.turnin) QS.claimTurnin(s, qid, GAME_DATA);
      const xp1 = s.hero.xp;
      if (q.turnin) { QS.claimTurnin(s, qid, GAME_DATA); assert.equal(s.hero.xp, xp1, `${qid}: a repeat turn-in pays nothing`); }
      assert.ok(xp1 >= xp0);
      CQ.applyConsequences(s, qid);
      CQ.applyConsequences(s, qid); // twice — still once
      for (let d = 0; d < 14; d++) { s.day += 1; DL.delayedTick(s, GAME_DATA); }
      return q.state === 'done' ? q.outcome || 'done' : q.state;
    }
    act(s, qid, pol);
    steps++;
  }
  throw new Error(`${qid}: not finished in ${budget} steps (stage ${s.quests[qid].stage}) — softlock`);
}

/** Play a cinematic on the runner with fixed picks / QTE result; world env writes flags; returns R. */
function playCine(s, id, pick, qte, onChoice, onQte) {
  const env = { flag: (k, v) => { if (v === false || v == null) delete s.flags[k]; else s.flags[k] = v; },
    rel: () => [], rep: () => [], bond: () => [], date: () => [], mrlPct: () => [],
    roll: (sk, dc) => ({ ok: rnd() < 0.5, total: 10, skill: sk[0], dc }), name: (w) => w, data: GAME_DATA };
  const R = CN.createCine(CINEMATICS[id], { save: s, env });
  for (let i = 0; i < 30000 && !R.done; i++) {
    if (R.phase === 'choice' && onChoice) { onChoice(R); onChoice = null; }
    if (R.phase === 'qte' && onQte) { onQte(R.qte); onQte = null; }
    if (R.phase === 'choice' && R.choice.t >= R.choice.lock && !R.choice.expired && pick !== 'silence') {
      const ids = R.choice.opts.map((o) => o.id);
      if (ids.includes(pick)) CN.cinePick(R, pick);
    }
    if (R.phase === 'qte' && !R.qte.res && qte === 'ok') {
      const q = R.qte;
      if (q.kind === 'hold') CN.cineHold(R, true); else if (q.kind === 'seq') CN.cineKey(R, q.keys[q.idx]); else CN.cineKey(R, q.keys[0]);
    }
    CN.cineTick(R, 0.05);
  }
  assert.ok(R.done && R.result && R.result !== 'error', `${id}: ended (${R.result})`);
  return R;
}

// resolution -> [option ids to prefer], world flags to give, roll policy (true / false / null = random)
const WAYS = {
  'w6-herd': { led: { want: ['led'], roll: true }, culled: { want: ['culled'] }, sold: { want: ['sold'] } },
  'w6-honor': {
    acquit: { want: ['defend', 'acquit'], avoid: ['duel', 'f-any-weapon'], roll: true },
    exile: { want: ['accuse', 'exile'], roll: true },
    'duel-won': { want: ['defend', 'duel', 'f-any-weapon'], wf: ['any-weapon'], roll: true },
    'duel-lost': { want: ['defend', 'duel'], roll: false },
  },
  'w6-harvest': { clean: { want: ['clean'], roll: true }, loud: { want: [], roll: false }, sold: { want: ['sold', 'sold-dear'], roll: true } },
  'w6-ledger': { delivered: { want: ['delivered'] }, burned: { want: ['burned'] }, leaked: { want: ['leaked'], avoid: ['delivered', 'burned'], roll: true },
    copy: { want: ['f-blackmail', 'f-voice-mimic', 'copy'], wf: ['blackmail', 'voice-mimic'] } },
  'w6-spam': { fixed: { want: ['fixed', 'f-officialese'], avoid: ['smashed', 'kept', 'f-craft-grenade'], roll: true }, smashed: { want: ['smashed', 'f-craft-grenade'] }, kept: { want: ['kept'] } },
  'w6-echo': { freed: { want: ['freed'], roll: true }, 'freed-stay': { want: ['stay'], roll: true }, ended: { want: ['ended'], roll: true }, lost: { want: [], avoid: ['f-spirit-talk'], roll: false } },
  'w6-trial': { won: { want: ['won'], roll: true }, bargain: { want: ['bargain'], avoid: ['f-blackmail', 'f-spirit-talk', 'f-noble-gesture'], roll: false, end: true }, lost: { want: ['lost'], avoid: ['f-blackmail', 'f-spirit-talk', 'f-noble-gesture'], roll: false } },
  'w6-ice': { done: { want: ['buy', 'on', 'done', 'done-have'], avoid: ['camp'], roll: true }, lost: { want: ['on', 'lost'], avoid: ['camp', 'f-hazard-sense', 'f-craft-grenade'], roll: false }, camp: { want: ['camp'] } },
};
const ALL_WF = ['beast-talk', 'hazard-sense', 'lore-hint', 'rumors', 'noble-gesture', 'stop-fight', 'faction-legend', 'any-weapon', 'camera-off', 'telekinesis', 'hide-item',
  'booze-immune', 'hidden-quests', 'archives', 'officialese', 'voice-mimic', 'blackmail', 'craft-grenade', 'spirit-talk', 'judge-eye', 'prophetic-dream', 'ancient-tech'];
const out = Object.fromEntries(Object.keys(WAYS).map((q) => [q, new Set()]));
const QDEF = Object.fromEntries(QUESTS_WAVE6.map((q) => [q.id, q]));
for (const [qid, ways] of Object.entries(WAYS)) for (const [way, w] of Object.entries(ways)) for (let k = 0; k < 14; k++) {
  check(`${qid} ${way} #${k}`, () => {
    const wf = [...(w.wf || []), ...(k % 3 === 2 ? ALL_WF.filter((f) => !(w.avoid || []).includes(`f-${f}`) && rnd() < 0.4) : [])];
    const s = mk({ ...(k % 4 === 1 ? { 'bread-burned': true } : {}), ...(k % 5 === 4 ? { 'echo-freed': true, 'ledger-leaked': true } : {}) },
      { level: QDEF[qid].level, credits: k === 5 ? 0 : 1000, wf });
    if (qid === 'w6-trial') for (const f of ['echo-freed', 'ledger-leaked']) if (way !== 'won') delete s.flags[f];
    if (k % 6 === 3) s.hero.items['proxy-capacitor'] = 1;
    QS.startQuest(s, qid);
    const okP = () => (w.roll === true ? (k < 7 ? true : rnd() < 0.75) : w.roll === false ? false : rnd() < 0.55);
    const pol = {
      pick: (ids, x) => {
        // honor bargain: the bargain check itself must pass
        const want = w.want.find((i) => ids.includes(i));
        if (want) return want;
        const free = ids.filter((i) => !(w.avoid || []).includes(i) && !Object.values(ways).some((o) => o !== w && o.want.includes(i) && !w.want.includes(i) && ['led', 'culled', 'sold', 'sold-dear', 'acquit', 'exile', 'clean', 'delivered', 'burned', 'leaked', 'copy', 'fixed', 'smashed', 'kept', 'freed', 'stay', 'ended', 'won', 'bargain', 'lost', 'done', 'done-have', 'camp'].includes(i)));
        const pool = free.length ? free : ids;
        return pool[Math.floor(rnd() * pool.length)];
      },
      ok: (x) => (qid === 'w6-trial' && way === 'bargain' && x.option?.id === 'bargain' ? true : okP(x)),
    };
    const res = walk(s, qid, pol);
    out[qid].add(res);
    assert.notEqual(res, 'failed', `${qid}: never failed`);
    const by = QDEF[qid].outcomeBy.find((o) => o.key === res);
    assert.ok(by && by.all.every((f) => s.flags[f]), `${qid}: outcome ${res} has its flags`);
    if (qid === 'w6-ice' && res === 'done') assert.ok((s.hero.items['proxy-capacitor'] || 0) >= 1, 'ice-done: the capacitor (or kept)');
  });
}

// ------------------------------------------------------------------ c14 on the runner: every pick × QTE × spirit-talk (world flag)
const c14Out = new Set();
// weak: the sever roll failed (QA v58 #1) — c14 still plays, as echo-weak: no «stay», QTE НИТЬ of 5 keys
for (const pick of ['pull', 'cut', 'stay', 'silence']) for (const qte of ['ok', 'fail']) for (const spirit of [false, true]) for (const weak of [false, true]) {
  check(`c14 ${pick}/${qte}/${spirit}/${weak ? 'weak' : 'sever'}`, () => {
    const s = mk({}, { level: 13, wf: spirit ? ['spirit-talk', 'judge-eye'] : ['judge-eye'] });
    QS.startQuest(s, 'w6-echo');
    let played = 0, visited = [], opts = [], keys = 0;
    const cine = (id) => {
      assert.equal(id, 'c14-last-word'); played++;
      assert.equal(!!s.flags['echo-weak'], weak, 'echo-weak only after a failed sever');
      const R = playCine(s, id, pick, qte, (r) => { opts = r.choice.opts.map((o) => o.id); }, (q) => { keys = q.keys.length; });
      visited = R.visited ? [...R.visited] : [];
      assert.equal(R.result, 'c14-done');
      QS.cineResult(s, R.result, R.ctr, GAME_DATA, id);
    };
    const pol = { pick: (ids) => (ids.includes('f-judge-eye') ? 'f-judge-eye' : ids.includes('f-spirit-talk') ? 'f-spirit-talk' : ids[0]), ok: (x) => !(weak && x.stage?.id === 'sever') };
    const res = walk(s, 'w6-echo', pol, 120, cine);
    assert.equal(played, 1, 'c14 once (a failed sever roll never skips it)');
    assert.equal(opts.includes('stay'), !weak, 'echo-weak hides «stay»');
    if (pick === 'pull') assert.equal(keys, weak ? 5 : 4, 'НИТЬ keys');
    if (weak && pick === 'stay') { assert.equal(res, 'ended', 'no stay when weak: silence'); c14Out.add(res); return; }
    if (visited.length) assert.equal(visited.includes('talk-spirit'), spirit, 'spirit-talk lines by the world flag');
    if (pick === 'cut' || pick === 'silence') assert.equal(res, 'ended', 'cut / silence = echo-ended');
    if (pick === 'stay') assert.equal(res, 'freed-stay');
    if (pick === 'pull') assert.equal(res, qte === 'ok' ? 'freed' : 'lost', 'НИТЬ');
    c14Out.add(res);
  });
}

// ------------------------------------------------------------------ levels: not offered below, offered at the level; givers stand at their nodes
check('levels', () => {
  for (const q of QUESTS_WAVE6) {
    assert.ok(!QS.questsOffered(mk({}, { level: q.level - 1 }), q.giver).some((x) => x.id === q.id), `${q.id} hidden at ${q.level - 1}`);
    assert.ok(QS.questsOffered(mk({}, { level: q.level }), q.giver).some((x) => x.id === q.id), `${q.id} offered at ${q.level}`);
    const at = GAME_DATA && q.stages.find((x) => x.goal.npc === q.giver)?.goal.location;
    if (at) assert.ok(npcsAt(at, mk()).includes(q.giver), `${q.giver} at ${at}`);
  }
});

// ------------------------------------------------------------------ QA v58 #5: starting rep of every race × origin — the giver offers the quest,
// no node of the quest is behind a hostile entry gate; Киберспейс / Экспедиция (echo, trial, ice) have no faction at all
check('origins', () => {
  const free = new Set(['w6-echo', 'w6-trial', 'w6-ice']);
  // by design: the Party capital — hostile mutants get in by fight / sneak / disguise (location.js gateCheck); the quest is public
  const designed = { 'w6-ledger': 'putinlyandiya' };
  const miss = [];
  for (const race of PLAYABLE_RACES) for (const o of Object.values(ORIGINS)) {
    if (o.races && !o.races.includes(race)) continue;
    const s = st.newSave({ name: 'T', race, cls: 'ranger', path: null, origin: o.id, alignment: 'good', anyStat: null, talents: [] });
    for (const q of QUESTS_WAVE6) {
      s.hero.level = q.level;
      const tag = `${q.id}@${race}/${o.id}`;
      if (!QA.offeredQuests(s, GAME_DATA, NPCS[q.giver]).some((x) => x.id === q.id)) miss.push(`${tag}: giver ${QA.trustTier(s, npcRepFaction(NPCS[q.giver]), GAME_DATA)}`);
      const locs = new Set([NPCS[q.giver]?.location, ...q.stages.flatMap((sg) => [sg.goal.location, ...(sg.goal.options || []).map((x) => x.goal?.location)])].filter(Boolean));
      for (const l of locs) {
        const gate = LOCATIONS[l]?.entry?.faction;
        if (gate && designed[q.id] !== l && QA.trustTier(s, gate, GAME_DATA) === 'hostile') miss.push(`${tag}: ${l} gate ${gate} hostile`);
        if (free.has(q.id) && (gate || st.locFaction(l))) miss.push(`${tag}: ${l} has faction ${gate || st.locFaction(l)}`);
      }
    }
  }
  assert.ok(!miss.length, [...new Set(miss)].slice(0, 12).join('; '));
});

// ------------------------------------------------------------------ §3: each world flag shows its option only with the talent
check('world flags', () => {
  for (const wf of ALL_WF) {
    const sites = QUESTS_WAVE6.flatMap((q) => q.stages.flatMap((sg) => [...(sg.goal.options || []).filter((o) => o.requires?.worldFlag === wf).map(() => [q, sg, 'opt']),
      ...(sg.notes || []).filter((n) => n.requires?.worldFlag === wf).map(() => [q, sg, 'note'])]));
    assert.ok(sites.length, `${wf}: no option`);
    const [q, sg, kind] = sites[0];
    for (const has of [false, true]) {
      const s = mk({}, { level: q.level, wf: has ? [wf] : [] });
      QS.startQuest(s, q.id); s.quests[q.id].stage = sg.id;
      if (kind === 'note') { assert.equal(QS.stageNotes(s, sg).some((n) => n.text.startsWith('✦')), has, `${wf}: note`); continue; }
      const seen = QS.slots(s, q.id).filter((x) => x.kind === 'choice').flatMap((x) => QS.availableOptions(s, x).map((o) => o.id));
      // options gated by a second condition (w6h-defend, notFlag) — give the plain flag state the option needs
      const o = sg.goal.options.find((x) => x.requires?.worldFlag === wf);
      if (has && !seen.includes(o.id)) { for (const f of [o.requires.flag].filter(Boolean)) s.flags[f] = true; }
      const seen2 = QS.slots(s, q.id).filter((x) => x.kind === 'choice').flatMap((x) => QS.availableOptions(s, x).map((y) => y.id));
      assert.equal(seen2.includes(o.id), has, `${wf}: ${q.id}/${sg.id}/${o.id} visible = ${has}`);
    }
  }
});

// ------------------------------------------------------------------ R1–R3 readers
check('reactive', () => {
  const eve = (flags, enc) => W4.eveSetup(mk(flags), enc, ['a', 'b']);
  assert.ok(eve({ 'herd-led': true }, 'w-eve-1').allies.includes('wolf-1-grey-l16'), 'R1 herd-led: a wolf on the wall');
  assert.equal(eve({ 'herd-sold': true }, 'w-eve-1').enemies.length, 3, 'R1 herd-sold: a scavenger');
  { // R3: only the Judge (WAVE6_RULES.eveJudge) is weaker / stronger, the rest of the wave untouched (QA v58)
    const w3 = ['cult-skrilet-prime-l18', 'cult-soul-reaper-l18', 'scriptlet-l18'];
    const hp = (flags) => W4.eveSetup(mk(flags), 'w-eve-3', w3).enemies.slice(0, 3).map((e) => (typeof e === 'string' ? 1 : e.hpPct));
    assert.deepEqual(hp({ 'echo-freed': true }), [1, WAVE6_RULES.eveHpPct, 1], 'R3 echo-freed: Judge −10%');
    assert.deepEqual(hp({ 'echo-lost': true }), [1, WAVE6_RULES.eveLostHpPct, 1], 'R3 echo-lost: Judge +10%');
  }
  assert.ok(eve({ 'echo-lost': true }, 'w-eve-3').enemies.includes('cs-null-walker-l18'), 'R3 echo-lost: the skrilet guard');
  assert.equal(DS.dossierPoints(mk({ 'ledger-leaked': true })), DS.dossierPoints(mk()) + 1, 'R2: dossier +1');
  assert.ok(W6.w6Topics(mk({ 'herd-led': true }), 'w5-khrip').length === 1 && W6.w6Topics(mk({ 'ledger-burned': true }), 'marta').length === 1, 'R1/R2 topics');
  const slides = (f) => CQ.epilogueSlides(mk(f)).map((x) => x.id);
  for (const [id, f] of [['epi-herd', 'herd-led'], ['epi-ledger', 'ledger-leaked'], ['epi-echo', 'echo-freed'], ['epi-trial', 'trial-won']]) assert.ok(slides({ [f]: true }).includes(id), `slide ${id}`);
  const s = mk({ 'echo-lost': true }); s.quests['mq4-eve'] = { state: 'active', stage: 'rest-2' };
  assert.ok(W4.eveInterlude(s, 'mq4-eve', 'rest-2').some((l) => /Присоединяйся/.test(l.text)), 'R3: the skrilet line');
});

check('coverage', () => {
  for (const [qid, ways] of Object.entries(WAYS)) for (const w of Object.keys(ways)) assert.ok(out[qid].has(w), `${qid} ${w} reached (${[...out[qid]]})`);
  for (const r of ['freed', 'freed-stay', 'ended', 'lost']) assert.ok(c14Out.has(r), `c14 -> ${r}`);
});

console.log(`wave6-flow: ${runs} walks, ${steps} steps; ${Object.entries(out).map(([q, o]) => `${q}: ${[...o].sort().join('/')}`).join('; ')}; c14: ${[...c14Out].sort().join('/')}`);
if (fails.length) { console.log(`FAILED ${fails.length}:\n  ${[...new Set(fails)].slice(0, 30).join('\n  ')}`); process.exit(1); }
console.log('wave6-flow: OK — no softlocks');
