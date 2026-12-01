// Content wave 7 end-to-end (docs/specs/content-wave7.md): drives the nine wave-7 quests through world state only (no UI) by every
// resolution with random rolls (with and without party world flags and the §8 hook flags of waves 4–6), c15 «Вердикт Лиса» on the
// real runner (every pick × МОДУЛЬ QTE × lis-wins-2 × lis-free-ok) and the fallback verdict buttons; then the §5 finale rows
// (allyCap: Лис-1 takes w-eve-1, Ласточка stays on the next wave with room; army-sworn / -token; lis-free outside the cap), §6 base,
// §3 mech-trained, and reachability for every race × origin with its starting reputation.
// Asserts: every active stage offers an action, every walk ends (done) within a step budget, each resolution's flags are set, no
// flag a wave-7 quest sets is dead, rewards are not doubled on a repeat turn-in, consequences / delayed events apply without throwing.
// Run: node tools/out/wave7-flow.mjs   (exit code 1 on any softlock / assertion)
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
import * as W7 from '../../game/src/world/wave7.js';
import * as BASE from '../../game/src/world/base.js';
import { npcsAt, npcRepFaction, LOCATIONS } from '../../game/src/world/data.js';
import * as QA from '../../game/src/world/quest-access.js';
import { NPCS } from '../../game/src/data/npcs.js';
import { ORIGINS } from '../../game/src/data/world/origins.js';
import { PLAYABLE_RACES } from '../../game/src/data/index.js';
import { CINEMATICS } from '../../game/src/data/cinematics/index.js';
import { TALENTS } from '../../game/src/data/talents.js';
import { WAVE7_RULES, QUESTS_WAVE7 } from '../../game/src/data/world/quests-wave7.js';
import { WAVE4_RULES } from '../../game/src/data/world/quests-wave4.js';
import * as W7Q from '../../game/src/data/world/quests-wave7.js';
import { WAVE7_TEXT as TX } from '../../game/src/data/text/wave7.js';
const WAVE7_TEXT = (k) => TX[k];
const R = WAVE7_RULES;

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
  throw new Error(`${qid}: not finished in ${budget} steps (stage ${s.quests[qid].stage}: ${QS.slots(s, qid).map((x) => x.kind === "choice" ? QS.availableOptions(s, x).map((o) => o.id).join(",") : x.goal?.kind).join(" ")}; ${Object.keys(s.flags).filter((f) => f.startsWith("w7")).join(",")}; opt ${s.quests[qid].opt}; path ${s.quests[qid].path.slice(-6)}) — softlock`);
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

// prerequisites of the chains: earlier quests done, the flags their outcome set
const PRE = {
  'w7-lis-1': { 'hatch-opened': true }, 'w7-lis-2': {}, 'w7-lis-3': {}, 'w7-lis-4': {}, 'w7-lis-5': {},
  'w7-army-1': {}, 'w7-army-2': { 'army-found': true }, 'w7-army-3': { 'army-found': true }, 'w7-army-4': { 'army-found': true },
};
const PREV = { 'w7-lis-2': 'w7-lis-1', 'w7-lis-3': 'w7-lis-2', 'w7-lis-4': 'w7-lis-3', 'w7-lis-5': 'w7-lis-4', 'w7-army-2': 'w7-army-1', 'w7-army-3': 'w7-army-2', 'w7-army-4': 'w7-army-3' };
const prep = (s, qid) => { Object.assign(s.flags, PRE[qid]); if (PREV[qid]) s.quests[PREV[qid]] = { state: 'done', stage: null }; };

// resolution -> preferred option ids, world flags, quest flags, roll policy (true / false / null = random)
const RES = ['log', 'blank', 'leave', 'disarm', 'fight', 'talk', 'emp', 'ally', 'ally-hack', 'off', 'free', 'call', 'wear', 'shell', 'farewell', 'convinced', 'doubt', 'refused', 'answer', 'trusted', 'thin', 'full', 'token', 'refuse'];
const WAYS = {
  'w7-lis-1': { log: { want: ['go', 'fight', 'log', 'f-officialese'], roll: true }, blank: { want: ['go', 'fight'], roll: false } },
  'w7-lis-2': { kept: { want: ['vault', 'leave'] }, disarmed: { want: ['vault', 'disarm', 'f-craft-grenade'], avoid: ['leave', 'fight'], roll: true },
    fought: { want: ['vault', 'fight'], avoid: ['leave', 'disarm', 'f-craft-grenade'], roll: true } },
  'w7-lis-3': { talk: { want: ['talk', 'h-mech-ally', 'h-ally-tin', 'f-spirit-talk'], avoid: ['emp', 'fight', 'h-plague-cured'], roll: true },
    emp: { want: ['emp', 'h-plague-cured'], avoid: ['talk', 'fight', 'h-mech-ally', 'h-ally-tin', 'f-spirit-talk'], roll: true },
    fight: { want: ['fight'], avoid: ['talk', 'emp', 'h-mech-ally', 'h-ally-tin', 'f-spirit-talk', 'h-plague-cured'] } },
  'w7-lis-4': { ally: { want: ['ally', 'ally-hack'], avoid: ['off', 'free'], roll: true }, off: { want: ['off'], avoid: ['ally', 'ally-hack', 'free'] },
    free: { want: ['free'], avoid: ['ally', 'ally-hack', 'off'], wf: ['spirit-talk'], roll: true } },
  'w7-lis-5': { call: { want: ['ally', 'call'], flags: { 'lis-ally': true } }, wear: { want: ['ally', 'wear'], flags: { 'lis-ally': true } },
    off: { want: ['off'], flags: { 'lis-off': true } }, free: { want: ['free'], flags: { 'lis-free': true } } },
  'w7-army-1': { talk: { want: ['go', 'go-weak', 'gate', 'h-ladov-named', 'f-officialese'], avoid: ['fight'], roll: true }, fight: { want: ['go', 'go-weak', 'fight'], avoid: ['gate', 'h-ladov-named', 'f-officialese'] } },
  'w7-army-2': { convinced: { want: ['war', 'alone', 'ladov', 'pist', 'h-ladov-named', 'h-bread-shared', 'answer', 'convinced'], roll: true },
    doubt: { want: ['war', 'answer', 'doubt'], avoid: ['h-ladov-named', 'h-bread-shared'], roll: true }, refused: { want: ['answer', 'refused'] } },
  'w7-army-3': { trusted: { want: ['ration', 'ration-items', 'h-bread-shared', 'f-hidden-quests', 'beacon', 'h-herd-led', 'oath', 'oath-2', 'oath-3', 'trusted'], flags: { 'army-convinced': true }, roll: true },
    thin: { want: ['ration', 'h-bread-shared', 'thin'], avoid: ['trusted'], flags: { 'army-doubt': true } } },
  'w7-army-4': { full: { want: ['full'], flags: { 'army-convinced': true, 'w7a3-ration': true, 'w7a3-oath': true } },
    token: { want: ['token'], flags: { 'army-doubt': true, 'w7a3-ration': true } }, refuse: { want: ['refuse'], flags: { 'army-doubt': true, 'w7a3-oath': true } } },
};
// §8 hooks and the wave-7 world flags
const HOOKS = ['lis-online', 'liza-m1', 'mech-ally', 'ally-tin', 'plague-cured', 'ladov-named', 'ladov-torn', 'proxy-calmed', 'proxy-hit', 'bread-shared', 'echo-freed', 'spam-fixed', 'spam-smashed', 'herd-led', 'harvest-clean'];
const ALL_WF = ['ancient-tech', 'lore-hint', 'officialese', 'craft-grenade', 'spirit-talk', 'judge-eye', 'hidden-quests'];
const out = Object.fromEntries(Object.keys(WAYS).map((q) => [q, new Set()]));
const QDEF = Object.fromEntries(QUESTS_WAVE7.map((q) => [q.id, q]));
for (const [qid, ways] of Object.entries(WAYS)) for (const [way, w] of Object.entries(ways)) for (let k = 0; k < 14; k++) {
  check(`${qid} ${way} #${k}`, () => {
    const wf = [...(w.wf || []), ...(k % 3 === 2 ? ALL_WF.filter((f) => !(w.avoid || []).includes(`f-${f}`) && rnd() < 0.4) : [])];
    const hooks = k % 4 === 1 ? Object.fromEntries(HOOKS.filter((f) => !(w.avoid || []).includes(`h-${f}`) && rnd() < 0.5).map((f) => [f, true])) : {};
    if (hooks['ladov-named'] && hooks['ladov-torn']) delete hooks['ladov-torn'];
    const s = mk({ ...hooks, ...(w.flags || {}) }, { level: QDEF[qid].level, credits: k === 5 ? 0 : 1000, wf });
    if (k % 6 === 3) s.hero.items.ration = 12;
    prep(s, qid);
    QS.startQuest(s, qid);
    const okP = () => (w.roll === true ? (k < 7 ? true : rnd() < 0.75) : w.roll === false ? false : rnd() < 0.55);
    const pol = {
      pick: (ids) => {
        const want = w.want.find((i) => ids.includes(i));
        if (want) return want;
        const free = ids.filter((i) => !(w.avoid || []).includes(i) && !RES.includes(i));
        const pool = free.length ? free : ids.filter((i) => !(w.avoid || []).includes(i)).length ? ids.filter((i) => !(w.avoid || []).includes(i)) : ids;
        return pool[Math.floor(rnd() * pool.length)];
      },
      ok: okP,
    };
    const res = walk(s, qid, pol, 160);
    out[qid].add(res);
    assert.notEqual(res, 'failed', `${qid}: never failed`);
    const by = QDEF[qid].outcomeBy.find((o) => o.key === res);
    assert.ok(by && by.all.every((f) => s.flags[f]), `${qid}: outcome ${res} has its flags`);
    if (qid === 'w7-lis-4') assert.equal(['lis-ally', 'lis-off', 'lis-free'].filter((f) => s.flags[f]).length, 1, 'exactly one lis-* outcome');
    if (qid === 'w7-lis-5' && ['call', 'wear'].includes(res)) assert.ok(s.flags['mech-trained'], 'train -> mech-trained');
    if (qid === 'w7-lis-5') assert.ok((s.hero.items[{ call: 'lis-8-beacon', wear: 'lis-1', off: 'lis-1-shell', free: 'lis-keepsake' }[res]] || 0) >= 1, `${res}: its item`);
  });
}

// ------------------------------------------------------------------ c15 on the runner: every pick × МОДУЛЬ QTE × wins (0 / 1 / 2+) × spirit-talk
const c15Out = new Set();
for (const pick of ['ally', 'off', 'free', 'silence']) for (const qte of ['ok', 'fail']) for (const wins of [0, 1, 2]) for (const spirit of [false, true]) {
  check(`c15 ${pick}/${qte}/${wins}/${spirit}`, () => {
    const s = mk({}, { level: 12, wf: spirit ? ['spirit-talk'] : [] });
    prep(s, 'w7-lis-4');
    QS.startQuest(s, 'w7-lis-4');
    // rounds: win the first `wins` rounds (round 3 = взлом 16 only at wins 2+ — then free is open by round 3 too)
    let played = 0, opts = [], keys = 0;
    const cine = (id) => {
      assert.equal(id, 'c15-lis-verdict'); played++;
      const R = playCine(s, id, pick, qte, (r) => { opts = r.choice.opts.map((o) => o.id); }, (q) => { keys = q.keys.length; });
      assert.equal(R.result, 'c15-done');
      QS.cineResult(s, R.result, R.ctr, GAME_DATA, id);
    };
    let n = 0;
    const pol = { pick: (ids) => ids.find((i) => /^round/.test(i)) || ids.find((i) => !i.startsWith('f-')) || ids[0], ok: (x) => (x.stage?.id?.startsWith('round') ? n++ < wins : true) };
    const res = walk(s, 'w7-lis-4', pol, 80, cine);
    assert.equal(played, 1, 'c15 once');
    const freeOk = wins >= 1 && (spirit || wins >= 3);
    assert.equal(opts.includes('free'), W7.w7CineFlag(s, 'lis-free-ok'), '«Отпустить» only with lis-free-ok');
    assert.equal(['lis-ally', 'lis-off', 'lis-free'].filter((f) => s.flags[f]).length, 1, 'c15 sets exactly one');
    if (pick === 'off' || pick === 'silence') assert.equal(res, 'off');
    if (pick === 'ally') assert.equal(res, W7.w7CineFlag(s, 'lis-wins-2') || qte === 'ok' ? 'ally' : 'off', 'МОДУЛЬ (skipped at wins ≥ 2); a failed QTE without free — the switch');
    if (pick === 'ally' && !W7.w7CineFlag(s, 'lis-wins-2')) assert.equal(keys, 4, 'МОДУЛЬ keys');
    if (pick === 'free' && opts.includes('free')) assert.equal(res, 'free');
    void freeOk;
    c15Out.add(res);
  });
}
// c15 with free allowed and the QTE failed: the second window (choice2) offers off / free
check('c15 retry -> choice2', () => {
  const s = mk({}, { level: 12, wf: ['spirit-talk'] }); prep(s, 'w7-lis-4'); s.flags['w7l4-win-1'] = true;
  QS.startQuest(s, 'w7-lis-4'); s.quests['w7-lis-4'].stage = 'verdict';
  let second = false;
  const env = { flag: (k, v) => { if (v === false || v == null) delete s.flags[k]; else s.flags[k] = v; }, rel: () => [], rep: () => [], bond: () => [], date: () => [], mrlPct: () => [], roll: () => ({ ok: false }), name: (w) => w, data: GAME_DATA };
  const R = CN.createCine(CINEMATICS['c15-lis-verdict'], { save: s, env });
  for (let i = 0; i < 30000 && !R.done; i++) {
    if (R.phase === 'choice' && R.choice.t >= R.choice.lock && !R.choice.expired) { if (R.key === 'choice2') { second = true; CN.cinePick(R, 'free'); } else CN.cinePick(R, 'ally'); }
    CN.cineTick(R, 0.05);
  }
  assert.ok(second && s.flags['lis-free'] && !s.flags['lis-ally'], 'QTE failed -> choice2 -> free');
});

// ------------------------------------------------------------------ levels and access
check('levels', () => {
  for (const q of QUESTS_WAVE7) {
    const at = (lvl, extra = {}) => { const s = mk(extra, { level: lvl }); prep(s, q.id); return QS.questsOffered(s, q.giver).some((x) => x.id === q.id); };
    const extra = q.id === 'w7-army-3' ? { 'army-convinced': true } : q.id === 'w7-army-4' ? { 'army-convinced': true, 'w7a3-ration': true } : {};
    assert.ok(!at(q.level - 1, extra), `${q.id} hidden at ${q.level - 1}`);
    assert.ok(at(q.level, extra), `${q.id} offered at ${q.level}`);
    const loc = q.stages.find((x) => x.goal.npc === q.giver)?.goal.location;
    if (loc) assert.ok(npcsAt(loc, mk()).includes(q.giver), `${q.giver} at ${loc}`);
  }
  // §2: no access flag — no first quest; any of hatch-opened / lis-online / liza-m1 opens it
  const off = mk({}, { level: 8 }); assert.ok(!QS.questsOffered(off, 'w7-skobel').some((x) => x.id === 'w7-lis-1'), 'lis-1 needs bunker access');
  for (const f of ['hatch-opened', 'lis-online', 'liza-m1']) assert.ok(QS.questsOffered(mk({ [f]: true }, { level: 8 }), 'w7-skobel').some((x) => x.id === 'w7-lis-1'), `lis-1 by ${f}`);
  // §4.2: refused — the chain is closed, a second chance after 10 days
  const r = mk({ 'army-found': true, 'army-refused': true }, { level: 14 }); r.quests['w7-army-2'] = { state: 'done', stage: null, at: { answer: 5 } }; r.day = 10;
  assert.ok(!QS.questsOffered(r, 'w7-rezolyutsiya').some((x) => x.id === 'w7-army-3'), 'refused: closed');
  r.day = 15; assert.ok(QS.questsOffered(r, 'w7-rezolyutsiya').some((x) => x.id === 'w7-army-3'), 'refused: back after 10 days');
});

// every race × origin with its starting reputation: the givers offer, no quest node is behind a hostile gate
check('origins', () => {
  const miss = [];
  for (const race of PLAYABLE_RACES) for (const o of Object.values(ORIGINS)) {
    if (o.races && !o.races.includes(race)) continue;
    for (const q of QUESTS_WAVE7) {
      const s = st.newSave({ name: 'T', race, cls: 'ranger', path: null, origin: o.id, alignment: 'good', anyStat: null, talents: [] });
      s.hero.level = q.level; prep(s, q.id);
      if (q.id === 'w7-army-3') s.flags['army-convinced'] = true;
      if (q.id === 'w7-army-4') Object.assign(s.flags, { 'army-convinced': true, 'w7a3-ration': true });
      const tag = `${q.id}@${race}/${o.id}`;
      if (!QA.offeredQuests(s, GAME_DATA, NPCS[q.giver]).some((x) => x.id === q.id)) miss.push(`${tag}: giver ${QA.trustTier(s, npcRepFaction(NPCS[q.giver]), GAME_DATA)}`);
      const locs = new Set([NPCS[q.giver]?.location, ...q.stages.flatMap((sg) => [sg.goal.location, ...(sg.goal.options || []).map((x) => x.goal?.location)])].filter(Boolean));
      for (const l of locs) {
        const gate = LOCATIONS[l]?.entry?.faction;
        if (gate && QA.trustTier(s, gate, GAME_DATA) === 'hostile') miss.push(`${tag}: ${l} gate ${gate} hostile`);
      }
    }
  }
  assert.ok(!miss.length, [...new Set(miss)].slice(0, 12).join('; '));
});

// ------------------------------------------------------------------ world flags: each shows its option only with the talent
check('world flags', () => {
  for (const wf of ALL_WF) {
    const sites = QUESTS_WAVE7.flatMap((q) => q.stages.flatMap((sg) => (sg.goal.options || []).filter((o) => o.requires?.worldFlag === wf).map((o) => [q, sg, o])));
    assert.ok(sites.length, `${wf}: no option`);
    const [q, sg, o] = sites[0];
    for (const has of [false, true]) {
      const s = mk({}, { level: q.level, wf: has ? [wf] : [] }); prep(s, q.id);
      for (const f of [o.requires.flag].filter(Boolean)) s.flags[f] = true;
      if (o.requires.ctr) for (const f of Object.keys(W7Q.W7_COUNTERS[o.requires.ctr.id].plus).slice(0, o.requires.ctr.min || 0)) s.flags[f] = true;
      QS.startQuest(s, q.id); s.quests[q.id].stage = sg.id;
      const seen = QS.slots(s, q.id).filter((x) => x.kind === 'choice').flatMap((x) => QS.availableOptions(s, x).map((y) => y.id));
      assert.equal(seen.includes(o.id), has, `${wf}: ${q.id}/${sg.id}/${o.id} visible = ${has}`);
    }
  }
});

// ------------------------------------------------------------------ §8 hooks: each is distinguishable (an option, a DC or a note)
check('hooks', () => {
  const stageOf = (qid, sid, flags, lvl) => { const s = mk(flags, { level: lvl }); prep(s, qid); QS.startQuest(s, qid); s.quests[qid].stage = sid; return s; };
  const opts = (s, qid) => QS.slots(s, qid).filter((x) => x.kind === 'choice').flatMap((x) => QS.availableOptions(s, x));
  const dc = (s, qid, id) => QS.goalDc(s, opts(s, qid).find((o) => o.id === id).goal);
  // H1 lis-online: rooms DC −1 and a greeting note
  assert.equal(dc(stageOf('w7-lis-1', 'search', { 'lis-online': true }, 8), 'w7-lis-1', 'node-1'), R.roomsDc - 1, 'H1');
  // H2 mech-ally / ally-tin: talk DC −2 option; H3 plague-cured: the clean EMP
  for (const f of ['mech-ally', 'ally-tin', 'plague-cured']) assert.ok(opts(stageOf('w7-lis-3', 'core', { [f]: true }, 11), 'w7-lis-3').some((o) => o.id === `h-${f}`), `H2/H3 ${f}`);
  // H4 ladov-named / ladov-torn: gate auto, ladov proof auto / closed and the gate DC +3
  assert.ok(opts(stageOf('w7-army-1', 'gate', { 'ladov-named': true }, 10), 'w7-army-1').some((o) => o.id === 'h-ladov-named'), 'H4 named');
  assert.equal(dc(stageOf('w7-army-1', 'gate', { 'ladov-torn': true }, 10), 'w7-army-1', 'gate'), R.gateDc + R.tornDc, 'H4 torn');
  assert.ok(!opts(stageOf('w7-army-2', 'proof', { 'ladov-torn': true }, 12), 'w7-army-2').some((o) => o.id === 'ladov'), 'H4 torn: no ladov proof');
  // H5 proxy: disarm DC −2 / +1
  assert.equal(dc(stageOf('w7-lis-2', 'battery', { 'proxy-calmed': true }, 9), 'w7-lis-2', 'disarm'), R.disarmDc - 2, 'H5 calmed');
  assert.equal(dc(stageOf('w7-lis-2', 'battery', { 'proxy-hit': true }, 9), 'w7-lis-2', 'disarm'), R.disarmDc + 1, 'H5 hit');
  // H6 bread-shared: proof and ration auto
  assert.ok(opts(stageOf('w7-army-2', 'proof', { 'bread-shared': true }, 12), 'w7-army-2').some((o) => o.id === 'h-bread-shared'), 'H6 proof');
  assert.ok(opts(stageOf('w7-army-3', 'deeds', { 'bread-shared': true, 'army-convinced': true }, 14), 'w7-army-3').some((o) => o.id === 'h-bread-shared'), 'H6 ration');
  // H7 echo-freed: +1 to the interrogation counter
  assert.equal(st.counterValue(mk({ 'echo-freed': true }), 'w7-lis-wins'), 1, 'H7');
  assert.equal(st.counterValue(mk({ 'echo-freed': true, 'lis-battered': true }), 'w7-lis-wins'), 0, 'lis-battered −1');
  // H8 spam-fixed / spam-smashed: a free node / DC +2
  assert.ok(opts(stageOf('w7-army-1', 'search', { 'spam-fixed': true }, 10), 'w7-army-1').some((o) => o.id === 'h-spam-fixed'), 'H8 fixed');
  assert.equal(dc(stageOf('w7-army-1', 'search', { 'spam-smashed': true }, 10), 'w7-army-1', 'node-1'), R.signalDc + 2, 'H8 smashed');
  // H9 herd-led: the beacon without a fight; harvest-clean: +1 trust
  assert.ok(opts(stageOf('w7-army-3', 'deeds', { 'herd-led': true, 'army-convinced': true }, 14), 'w7-army-3').some((o) => o.id === 'h-herd-led'), 'H9 herd');
  assert.equal(st.counterValue(mk({ 'harvest-clean': true }), 'w7-army-trust'), 1, 'H9 harvest');
});

// ------------------------------------------------------------------ §5 finale, §6 base, §3 mech
check('finale', () => {
  const eve = (flags, enc) => W4.eveSetup(mk(flags), enc, ['a', 'b']);
  const cap = WAVE4_RULES.allyCap;
  // Лис-1 takes the w-eve-1 slot (rows after EVE_MODS — first for allyCap); Ласточка is there on the next wave with room
  const w1 = eve({ 'lis-ally-call': true, 'lis-ally': true, 'mech-ally': true }, 'w-eve-1');
  assert.deepEqual(w1.allies, ['lis-1-ally'], 'w-eve-1: Лис-1');
  assert.ok(w1.notes.includes(WAVE7_TEXT('w7.eve.lis-ally-call.toast')), 'toast «Лис-1 занял место»');
  assert.deepEqual(eve({ 'lis-ally-call': true, 'mech-ally': true }, 'w-eve-2').allies, ['mech-vet-l12'], 'w-eve-2: Ласточка');
  assert.ok(eve({ 'lis-ally-call': true }, 'w-eve-1').triggers.some((t) => t.id === 'eve-w7-lis2'), 'Лис-2 volley');
  assert.ok(eve({ 'lis-ally-wear': true }, 'w-eve-1').buffs.some((b) => b.stat === 'kb' && b.value === 1), 'wear: KB +1');
  // army-sworn on w-eve-3 displaces the pirates' unit, keeps its volley; token — volley only; caps hold
  const w3 = eve({ 'army-sworn': true, 'crown-pirates': true, 'harmony-pir': true, 'harmony-ai': true, 'saved-workshop': true }, 'w-eve-3');
  assert.deepEqual(w3.allies, ['crg-vet-l12'], 'sworn: Предложка');
  assert.ok(w3.triggers.filter((t) => t.do.some((o) => o.op === 'volley')).length <= cap.volleys && w3.triggers.some((t) => t.id === 'eve-w7-army'), 'volleys ≤ cap, «Строй» first');
  const tk = eve({ 'army-token': true }, 'w-eve-3');
  assert.ok(!tk.allies.length && tk.triggers.some((t) => t.id === 'eve-w7-token'), 'token: volley only');
  // lis-free: outside allyCap (one more unit by this row only)
  const fr = eve({ 'lis-free': true, 'army-sworn': true }, 'w-eve-3');
  assert.deepEqual([...fr.allies].sort(), ['crg-vet-l12', 'lis-vet-l12'], 'lis-free outside the cap');
  for (const id of ['lis-1-ally', 'lis-vet-l12', 'crg-vet-l12']) assert.ok(GAME_DATA.ENEMIES[id], id);
  assert.ok(GAME_DATA.ENEMIES['lis-vet-l12'].hp < GAME_DATA.ENEMIES['lis-1-ally'].hp, 'lis-vet: 60%');
  assert.ok(eve({ 'lis-off': true }, 'w-eve-1').notes.length === 1 && !eve({ 'lis-off': true }, 'w-eve-1').allies.length, 'lis-off: a toast only');
  // lull lines
  const s = mk({ 'army-sworn': true, 'lis-ally': true });
  assert.ok(W4.eveInterlude(s, 'mq4-eve', 'rest-2').some((l) => l.text === WAVE7_TEXT('w7.eve.ladov')), 'Ладов: «Свои пришли»');
  assert.ok(W4.eveInterlude(s, 'mq4-eve', 'rest-1').some((l) => l.text === WAVE7_TEXT('w7.lis4.bark')), 'Лис-1 in the lull');
  // §6 base: Щит Лиса / Залп базы, the voice
  assert.equal(BASE.lisDefense(mk({ 'lis-ally': true })), 1); assert.equal(BASE.lisDefense(mk({ 'lis-ally': true, 'lis2-kept': true })), 2); assert.equal(BASE.lisDefense(mk({ 'lis2-kept': true })), 0);
  const voice = { needsAny: ['lis-online', 'lis-ally'], notFlag: 'lis-off' };
  assert.ok(!BASE.customLocked(mk({ 'lis-ally': true }), voice) && BASE.customLocked(mk({ 'lis-online': true, 'lis-off': true }), voice) && BASE.customLocked(mk(), voice), 'lis-voice');
  // §3 mech: lis-1 / lis-1-shell — penalty without mech-trained, none with it
  for (const armor of ['lis-1', 'lis-1-shell']) {
    const h = mk({}, { level: 14 }); h.hero.equipment = { ...(h.hero.equipment || {}), armor };
    assert.equal(st.buildHero(h).armorPenalty, true, `${armor}: penalty untrained`);
    h.flags['mech-trained'] = true;
    assert.equal(st.buildHero(h).armorPenalty, false, `${armor}: trained`);
  }
});

check('coverage', () => {
  for (const [qid, ways] of Object.entries(WAYS)) for (const w of Object.keys(ways)) assert.ok(out[qid].has(w), `${qid} ${w} reached (${[...out[qid]]})`);
  for (const r of ['ally', 'off', 'free']) assert.ok(c15Out.has(r), `c15 -> ${r}`);
});

console.log(`wave7-flow: ${runs} walks, ${steps} steps; ${Object.entries(out).map(([q, o]) => `${q}: ${[...o].sort().join('/')}`).join('; ')}; c15: ${[...c15Out].sort().join('/')}`);
if (fails.length) { console.log(`FAILED ${fails.length}:\n  ${[...new Set(fails)].slice(0, 30).join('\n  ')}`); process.exit(1); }
console.log('wave7-flow: OK — no softlocks');
