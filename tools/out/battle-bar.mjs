// Battle bar at 1280×720 (and 1920×1080): a lvl-8 hero with many abilities, belt items, tricks, backpack →
// two-row layout; screenshots tools/out/battle-bar-<w>.png (bar crop) and a list of clipped labels (fitLabel cut).
// node tools/out/battle-bar.mjs [--gfx 3d]
import { open } from './v3-harness.mjs';

const gfx3d = process.argv.includes('--gfx') && process.argv[process.argv.indexOf('--gfx') + 1] === '3d';
let fails = 0;
for (const [w, h] of [[1280, 720], [1920, 1080]]) {
  const { page, errors, wait, shot, close } = await open({ w, h, query: gfx3d ? '?gfx=3d' : '' });
  await page.evaluate(async () => {
    const st = await import('/game/src/world/state.js');
    const g = window.__game;
    g.save = st.newSave({ name: 'Тест', race: 'human', cls: 'reper', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [],
      stats: { str: 8, dex: 12, con: 12, int: 10, per: 12, cha: 15 } });
    g.save.flags['prologue-done'] = true;
    g.save.hero.level = 8; g.save.hero.xp = 99999;
    Object.assign(g.save.hero.items, { bandage: 3, medkit: 2, 'emp-grenade': 1, valerian: 2 }); g.save.hero.quick = ['bandage', 'medkit', 'valerian'];
    g.save.location = 'putinlyandiya';
    st.visit(g.save, 'putinlyandiya');
    const w2 = await import('/game/src/scenes/world-battle.js');
    g.modals.length = 0;
    w2.startWorldBattle(g, { encounter: 'v3-wp-patrol', location: 'putinlyandiya', onWin: () => {} });
  });
  await wait(1500);
  await page.evaluate(() => { window.__game.modals.length = 0; });
  // wait for the hero's turn
  for (let i = 0; i < 40; i++) { if (await page.evaluate(() => window.__game.scene.S?.playerTurn)) break; await wait(250); }
  const info = await page.evaluate(async () => {
    const d = await import('/game/src/ui/draw.js');
    const S = window.__game.scene.S; const ctx = document.querySelector('canvas').getContext('2d');
    const all = [...(S.buttons || []), ...(S.quickBtns || [])];
    return all.map((b) => ({ id: b.id, label: b.label, w: b.w, h: b.h, y: b.y }));
  });
  console.log(`${w}×${h}:`, info.map((b) => `${b.id}[${b.w}x${b.h}] ${b.label}`).join(' | '));
  const L = await page.evaluate(() => window.__game.scene.S.L);
  await shot(`battle-bar-${w}`, { x: 0, y: L.bar.y - 4, width: L.bar.w + 16, height: h - L.bar.y + 4 });
  if (errors.length) { console.log('errors', errors); fails++; }
  await close();
}
process.exit(fails ? 1 : 0);
