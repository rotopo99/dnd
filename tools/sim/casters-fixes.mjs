// Candidate patches for docs/BALANCE-casters-start.md (applied in memory by casters-start.mjs --fix a,b).
// Every fix mutates the loaded class data (the sim builds the hero from class weapon / armor / hpPerLevel).
const setW = (id, dice, hit) => ({ CLASSES }) => { CLASSES[id].weapon = { ...CLASSES[id].weapon, dice, hit: hit ?? CLASSES[id].weapon.hit }; };
export const FIXES = {
  // weapon dice of the starting caster weapons
  'pistol-d6': setW('technomant', '1d6'),
  'nail-d8': setW('itishnik', '1d8'),
  'nail-d6hit1': setW('itishnik', '1d6', 1),
  'sickle-d8': setW('ecolog', '1d8'),
  'mic-d8': setW('reper', '1d8'),
  'blade-d8': setW('cybertech', '1d8'),
  // hp / kb
  'itish-hp': ({ CLASSES }) => { CLASSES.itishnik.hpPerLevel = 3; },
  'itish-kb': ({ CLASSES }) => { CLASSES.itishnik.armor = { ...CLASSES.itishnik.armor, kb: 3 }; },
  'techno-kb': ({ CLASSES }) => { CLASSES.technomant.armor = { ...CLASSES.technomant.armor, kb: CLASSES.technomant.armor.kb + 1 }; },
  // Q = offensive / summon ability
  'itish-q-turret': ({ CLASSES }) => { const a = CLASSES.itishnik.abilities; const i = a.findIndex((x) => x.id === 'deploy-turret'); a.unshift(...a.splice(i, 1)); },
};
FIXES['nail-d8hit1'] = setW('itishnik', '1d8', 1);
FIXES['itish-hp5'] = ({ CLASSES }) => { CLASSES.itishnik.hpPerLevel = 5; };
FIXES['itish-kb4'] = ({ CLASSES }) => { CLASSES.itishnik.armor = { ...CLASSES.itishnik.armor, kb: 4 }; };
FIXES['pistol-d6hit1'] = setW('technomant', '1d6', 1);
FIXES['pistol-d8'] = setW('technomant', '1d8');
// level-1 class passives (no item / engine change): the proposed form
const pas = (cls, op) => ({ CLASSES }) => { (CLASSES[cls].passives ||= []).push({ id: 'starter-grit', name: 'Стартовая закалка', level: 1, path: null, desc: 'sim', op }); };
FIXES['p-itish'] = pas('itishnik', { hit: 1, dmg: { ranged: 1 }, kb: 1, maxHp: 3 });
FIXES['p-techno1'] = pas('technomant', { hit: 1, dmg: { ranged: 1 } });
FIXES['p-techno2'] = pas('technomant', { hit: 1, dmg: { ranged: 2 } });
FIXES['p-techno3'] = pas('technomant', { hit: 1, dmg: { ranged: 1 }, maxHp: 3 });
FIXES['p-melee1'] = (c) => { for (const k of ['reper', 'cybertech', 'ecolog']) pas(k, { hit: 1, dmg: { melee: 1 } })(c); };
FIXES['p-melee2'] = (c) => { for (const k of ['reper', 'cybertech', 'ecolog']) pas(k, { dmg: { melee: 1 } })(c); };
// proposed set (docs/BALANCE-casters-start.md)
FIXES['proposed'] = (c) => {
  pas('itishnik', { hit: 1, dmg: { ranged: 2 }, kb: 1, maxHp: 3 })(c);
  pas('technomant', { hit: 1, dmg: { ranged: 2 } })(c);
  for (const k of ['reper', 'cybertech', 'ecolog']) pas(k, { hit: 1, dmg: { melee: 1 } })(c);
  FIXES['itish-q-turret'](c);
};
FIXES['proposed-noq'] = (c) => { FIXES.proposed(c); };
// wave8 (docs/BALANCE-wave8.md section 3): the first skill of ecolog / cybertech is a ranged *attack roll* spell — adjacent foes give
// disadvantage (attackMode: !melee && enemyAdjacent), so Q at melee range (46% vs the sickle's 65%) loses to a plain click.
const tweak = (cls, id, f) => ({ CLASSES }) => { const a = CLASSES[cls].abilities.find((x) => x.id === id); f(a); };
const toSave = (save, half = true) => (a) => { a.roll = 'save'; a.save = save; if (half) a.onSave = 'half'; };
FIXES['w8-thorns-save'] = ({ CLASSES }) => tweak('ecolog', 'thorns', toSave('dex'))({ CLASSES });
FIXES['w8-thorns-save-con'] = ({ CLASSES }) => tweak('ecolog', 'thorns', toSave('con'))({ CLASSES });
FIXES['w8-shot-save'] = ({ CLASSES }) => tweak('cybertech', 'one-dim-shot', toSave('wil'))({ CLASSES });
FIXES['w8-shot-save-dex'] = ({ CLASSES }) => tweak('cybertech', 'one-dim-shot', toSave('dex'))({ CLASSES });
FIXES['w8-first-save'] = (c) => { FIXES['w8-thorns-save'](c); FIXES['w8-shot-save'](c); };
FIXES['w8-whisper-first'] = ({ CLASSES }) => { const a = CLASSES.cybertech.abilities; const i = a.findIndex((x) => x.id === 'judge-whisper'); a.unshift(...a.splice(i, 1)); };
// bigger cantrip dice in addition
FIXES['w8-first-save-d8'] = (c) => { FIXES['w8-first-save'](c); for (const [k, id] of [['ecolog', 'thorns'], ['cybertech', 'one-dim-shot']]) tweak(k, id, (a) => { a.effects = a.effects.map((e) => (e.op === 'damage' ? { ...e, dice: k === 'ecolog' ? '1d8' : '1d10' } : e)); })(c); };
FIXES['w8-first-save-nohalf'] = ({ CLASSES }) => { tweak('ecolog', 'thorns', toSave('dex', false))({ CLASSES }); tweak('cybertech', 'one-dim-shot', toSave('wil', false))({ CLASSES }); };
