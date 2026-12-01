// 3D world map (three/worldmap.js): day / night at 1280x720 and 1920x1080, hover, zoom, drag, click-to-travel via the UI.
//   node tools/out/worldmap3d.mjs [--2d]  -> tools/out/worldmap3d-<w>-<day|night>.png; exit 1 on failures / console errors
import path from 'node:path';
import { open, root } from './v3-harness.mjs';
const D2 = process.argv.includes('--2d');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
for (const [w, h] of [[1280, 720], [1920, 1080]]) {
  const T = await open({ w, h, query: D2 ? '?gfx=2d' : '?gfx=3d', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const { page, errors, wait } = T;
  // screenshots are evidence, not checks: SwiftShader at 1920x1080 can need > 30 s for a frame on a loaded machine
  const shot = (name) => page.screenshot({ path: path.join(root, 'tools', 'out', `${name}.png`), timeout: 120000 }).catch((e) => console.log(`shot ${name} skipped: ${e.message.split('\n')[0]}`));
  await page.evaluate(async () => {
    const st = await import('/game/src/world/state.js');
    const s = st.newSave({ name: 'Q', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
    s.flags['prologue-done'] = true; s.hero.credits = 500; s.location = 'alpha-harmony';
    s.quests['mq-exodus'] = { state: 'active', stage: 'go-city' };
    localStorage.setItem('ruslania-save-v1', JSON.stringify(s));
  });
  await page.reload(); await wait(600);
  await page.evaluate(async () => { const m = await import('/game/src/scenes/menu.js'); m.continueGame(window.__game); });
  await wait(600);
  await page.evaluate(async () => { const g = window.__game; while (g.modals.length) g.closeModal(); const m = await import('/game/src/scenes/world-map.js'); g.mapNight = false; g.setScene(m.createWorldMapScene()); });
  await page.waitForFunction((d2) => window.__game.scene.S?.v3d || d2, D2, { timeout: 15000 }).catch(() => {});
  await wait(2500);
  const on3d = await page.evaluate(() => !!window.__game.scene.S.v3d);
  ok(D2 ? !on3d : on3d, `3D view ${on3d} at ${w}x${h}`);
  await shot(`worldmap3d-${w}-day`);
  // hover a node: highlight + card
  const tgt = await page.evaluate(async () => {
    const D = await import('/game/src/world/data.js'); const g = window.__game, S = g.scene.S;
    const id = D.MAP_NODES.find((x) => g.save.discovered.includes(x) && x !== g.save.location && !D.LOCATIONS[x].parent);
    return { id, p: S.pos(id), name: D.LOCATIONS[id].name };
  });
  await page.mouse.move(tgt.p.x, tgt.p.y); await wait(400);
  ok(await page.evaluate((id) => window.__game.scene.S.hoverNode === id, tgt.id), `hover ${tgt.id}`);
  await shot(`worldmap3d-${w}-hover`);
  // zoom at the cursor, drag pan
  const c0 = await page.evaluate(() => ({ ...window.__game.scene.S.cam }));
  await page.mouse.wheel(0, -200); await wait(300);
  const c1 = await page.evaluate(() => ({ ...window.__game.scene.S.cam }));
  ok(c1.z > c0.z, `wheel zoom ${c0.z.toFixed(2)} -> ${c1.z.toFixed(2)}`);
  await page.mouse.move(w / 2, h / 2); await page.mouse.down(); await page.mouse.move(w / 2 + 120, h / 2 + 40, { steps: 6 }); await page.mouse.up(); await wait(300);
  const c2 = await page.evaluate(() => ({ ...window.__game.scene.S.cam }));
  ok(c2.x < c1.x, `drag pan x ${c1.x.toFixed(0)} -> ${c2.x.toFixed(0)}`);
  await shot(`worldmap3d-${w}-zoom`);
  // click a node -> confirm window -> travel
  // swiftshader frames can be slower than the key presses: the zoom lands a few steps later — wait until the camera and
  // the node position settle, otherwise the click goes to a stale point (the old test failure, not a game bug)
  for (let i = 0; i < 3; i++) { await T.key('Minus'); await page.waitForFunction(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))); }
  const settle = async () => { let a = null; for (let k = 0; k < 20; k++) { await wait(250); const b = await page.evaluate((id) => { const S = window.__game.scene.S, q = S.pos(id); return `${S.cam.x.toFixed(2)},${S.cam.y.toFixed(2)},${S.cam.z.toFixed(4)},${q.x.toFixed(1)},${q.y.toFixed(1)}`; }, tgt.id); if (b === a) return; a = b; } };
  await settle();
  const p = await page.evaluate((id) => window.__game.scene.S.pos(id), tgt.id);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(() => window.__game.modals.length || window.__game.scene.S.travel, null, { timeout: 5000 }).catch(() => {});
  const md = await page.evaluate(() => ({ n: window.__game.modals.length, title: window.__game.modals.at(-1)?.title || '', travel: !!window.__game.scene.S.travel }));
  ok(md.n > 0 && md.title.includes(tgt.name) || md.travel, `click ${tgt.id}: ${JSON.stringify(md)}`);
  if (md.n) { await page.keyboard.press('Digit1'); await page.waitForFunction(() => !window.__game.modals.length || window.__game.scene.S?.travel || window.__game.scene.id !== 'worldmap', null, { timeout: 5000 }).catch(() => {}); }
  const st = await page.evaluate(() => ({ tr: !!window.__game.scene.S.travel, id: window.__game.scene.id, loc: window.__game.save.location, modal: window.__game.modals.at(-1)?.title || '', opts: (window.__game.modals.at(-1)?.options || []).map((o) => o.label) }));
  ok(st.tr || st.id !== 'worldmap' || st.loc !== 'alpha-harmony', `travel started ${JSON.stringify(st)}`);
  await wait(300);
  await shot(`worldmap3d-${w}-travel`);
  // night
  await page.evaluate(async () => { const g = window.__game; g.scene.S.travel = null; while (g.modals.length) g.closeModal(); const m = await import('/game/src/scenes/world-map.js'); g.mapNight = true; g.setScene(m.createWorldMapScene()); });
  await wait(2500);
  await shot(`worldmap3d-${w}-night`);
  ok(errors.length === 0, `console errors: ${errors.length}\n${errors.slice(0, 5).join('\n')}`);
  await T.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL OK');
process.exit(fails ? 1 : 0);
