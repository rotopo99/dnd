// Wave 8: COMBAT.summon scaling check. Overrides COMBAT.summon before the rules load, then runs classes-v4.mjs (solo, L10/15/20 patrols/hosts).
// Usage: node tools/sim/wave8-summon.mjs --sd 1 --sh 3 [--n 20 --levels 10,20 --size 1 --only cls]  (sd = dmgPerLevel, sh = hpPerLevel)
const a = process.argv; const g = (k, d) => { const i = a.indexOf(k); return i >= 0 ? +a[i + 1] : d; };
const { COMBAT } = await import('../../game/src/data/combat.js');
COMBAT.summon = { hpPerLevel: g('--sh', 3), dmgPerLevel: g('--sd', 1) };
console.log('summon', JSON.stringify(COMBAT.summon));
await import('./classes-v4.mjs');
