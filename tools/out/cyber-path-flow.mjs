// Second Cyberspace path end-to-end (BACKLOG QA v48: «Киберспейс открывается только через Сокральню»): world state only, no UI.
// cs-lead «Шум в несущей» (data/world/quests-cyber-lead.js) by every option with random rolls and with / without credits:
//   offered by Сера and the Reactor terminal from its level; listen → kiberspeys discovered + hidden «Кабельная тропа»
//   gidroponika → kiberspeys known; port → flag cs-side-port; the dive entry 'port' works on the rift only (world/cyber.js).
// Also: the Сокральня path still discovers the rift and its route; the cult terminal stays 'ritual' with its guards.
// Run: node tools/out/cyber-path-flow.mjs   (exit code 1 on any softlock / assertion)
import assert from 'node:assert/strict';
import { GAME_DATA } from '../../game/src/data/index.js';
import * as st from '../../game/src/world/state.js';
import * as QS from '../../game/src/world/quests.js';
import * as CY from '../../game/src/world/cyber.js';
import { LOCATIONS, QUESTS } from '../../game/src/world/data.js';
import { ROUTES } from '../../game/src/data/world/travel.js';
import { CYBER_LEAD_RULES as R } from '../../game/src/data/world/quests-cyber-lead.js';

let seed = 41;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const mk = (o = {}) => {
  const s = st.newSave({ name: 'T', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  Object.assign(s.flags, { 'prologue-done': true });
  s.hero.credits = o.credits ?? 1000;
  s.hero.level = o.level ?? R.level;
  return s;
};
const fails = [];
const check = (name, fn) => { try { fn(); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); } };
const cable = ROUTES.find((r) => r.from === 'gidroponika' && r.to === R.node);

/** One action: a random actionable slot; pol.want — preferred option ids, pol.ok — roll result (null = random). */
function act(s, pol) {
  const sl = QS.slots(s, 'cs-lead').filter((x) => !x.locked || x.gate);
  assert.ok(sl.length, `cs-lead/${s.quests['cs-lead'].stage}: no slots (softlock)`);
  const x = sl[Math.floor(rnd() * sl.length)], g = x.goal;
  const ok = () => (pol.ok == null ? rnd() < 0.5 : pol.ok);
  if (x.kind === 'choice') {
    // a pay option the party cannot afford is disabled in the UI (scenes/location.js) — never the only way on
    const ids = QS.availableOptions(s, x).filter((o) => o.goal?.kind !== 'pay' || s.hero.credits >= o.goal.credits).map((o) => o.id);
    assert.ok(ids.length, `cs-lead/${x.stage.id}: choice without options (softlock)`);
    const pick = ids.find((i) => (pol.want || []).includes(i)) || ids[Math.floor(rnd() * ids.length)];
    return QS.chooseOption(s, x, pick, GAME_DATA);
  }
  if (g.kind === 'reach') { st.visit(s, g.location); return QS.onArrive(s, g.location, GAME_DATA); }
  if (g.kind === 'battle') return ok() ? QS.onBattleWon(s, g.encounter, g.location, GAME_DATA) : QS.failSlot(s, x, GAME_DATA);
  if (g.kind === 'check') return ok() ? QS.completeSlot(s, x, GAME_DATA) : QS.failSlot(s, x, GAME_DATA);
  if (g.kind === 'pay') { assert.ok(s.hero.credits >= g.credits, `pay ${g.credits} offered without credits`); s.hero.credits -= g.credits; }
  return QS.completeSlot(s, x, GAME_DATA);
}
function walk(s, pol, budget = 40) {
  for (let i = 0; i < budget; i++) {
    const q = s.quests['cs-lead'];
    if (q.state !== 'active') return q;
    act(s, pol);
  }
  throw new Error(`cs-lead: not finished in ${budget} steps (stage ${s.quests['cs-lead'].stage}) — softlock`);
}

check('data', () => {
  assert.ok(QUESTS['cs-lead'], 'registered');
  assert.ok(LOCATIONS[R.terminal].quests.includes('cs-lead'), 'reactor terminal offers it');
  assert.ok(cable && cable.hidden && cable.reveal === R.routeFlag, 'hidden cable route');
});
check('offer', () => {
  assert.equal(QS.questsOffered(mk({ level: R.level - 1 }), R.giver).some((q) => q.id === 'cs-lead'), false, 'not below level');
  assert.ok(QS.questsOffered(mk(), R.giver).some((q) => q.id === 'cs-lead'), 'Сера offers it');
});
check('fresh save: the rift is hidden, no cable route', () => {
  const s = mk();
  assert.ok(!s.discovered.includes(R.node));
  st.visit(s, 'gidroponika');
  assert.ok(!s.discovered.includes(R.node), 'visiting Гидропоника does not reveal it without the lead');
  assert.ok(!st.isKnownRoute(s, cable));
});
check('Сокральня path still works', () => {
  const s = mk();
  st.visit(s, 'sokralnya');
  assert.ok(s.discovered.includes(R.node));
  assert.ok(st.isKnownRoute(s, ROUTES.find((r) => r.from === 'sokralnya' && r.to === R.node)));
  assert.equal(s.terminals['term-kiberspeys'], 'ritual');
  assert.ok(LOCATIONS[R.node].battles.some((b) => b.when === 'terminal'), 'cult guards at the ritual terminal');
});

const POLS = [
  { name: 'decode+hack', want: ['decode', 'hack'], ok: true },
  { name: 'radio+calm', want: ['radio', 'calm'], ok: true },
  { name: 'slow+pay', want: ['decode', 'pay'], ok: false },
  { name: 'noisy fight won', want: ['hack', 'fight'], ok: null },
  { name: 'noisy fight lost', want: ['decode', 'hack', 'fight'], ok: false },
  { name: 'noisy pay2', want: ['calm', 'pay2'], ok: false },
  { name: 'random', want: [], ok: null },
];
let runs = 0;
for (const pol of POLS) for (const credits of [1000, 0]) for (let k = 0; k < 15; k++) check(`${pol.name} credits ${credits}`, () => {
  const s = mk({ credits });
  QS.startQuest(s, 'cs-lead');
  const st0 = s.quests['cs-lead'];
  assert.equal(st0.stage, 'listen');
  const q = walk(s, pol);
  runs++;
  assert.equal(q.state, 'done');
  assert.ok(s.discovered.includes(R.node), 'rift on the map');
  assert.ok(s.flags[R.routeFlag] && st.isKnownRoute(s, cable), 'cable route known');
  assert.ok(s.flags[R.portFlag], 'side port open');
  assert.equal(st.locFaction(R.node), null, 'neutral ground');
  // dive entry: on the rift only, not elsewhere; the cult terminal stays ritual
  st.visit(s, R.node);
  const e = CY.diveEntries(s);
  assert.ok(e.some((d) => d.entry === 'port' && d.ok), `port entry ${JSON.stringify(e)}`);
  assert.equal(s.terminals['term-kiberspeys'], 'ritual');
  st.visit(s, 'gidroponika');
  assert.ok(!CY.diveEntries(s).some((d) => d.entry === 'port'));
  st.visit(s, R.node);
  CY.startDive(s, 'port');
  assert.equal(s.cyberspace.entry, 'port');
  assert.equal(CY.diveStatus(s, 'port').ok, false, 'inside — no second dive');
  CY.endDive(s, GAME_DATA, { rng: () => 0.99 });
  assert.ok(!s.cyberspace, 'back from the Net');
});

if (fails.length) { console.error(`FAIL (${fails.length}):\n${[...new Set(fails)].slice(0, 20).join('\n')}`); process.exit(1); }
console.log(`cyber-path-flow: ok, ${runs} walks`);
