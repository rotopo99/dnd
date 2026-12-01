import { open } from './v3-harness.mjs';
const w = +process.argv[2] || 1280, h = +process.argv[3] || 720, night = process.argv.includes('--night'), zoom = +(process.argv.find((a) => a.startsWith('--z='))?.slice(4) || 0);
const T = await open({ w, h, query: '?gfx=3d', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const { page, errors, wait, shot } = T;
page.on('console', (m) => m.type() === 'warning' && console.log('WARN', m.text().slice(0, 300)));
await page.evaluate(async (LOC) => {
  const st = await import('/game/src/world/state.js');
  const s = st.newSave({ name: 'Q', race: 'human', cls: 'ranger', path: null, origin: 'pirates', alignment: 'good', anyStat: null, talents: [] });
  s.flags['prologue-done'] = true; s.hero.credits = 500; s.location = LOC || 'alpha-harmony';
  const D = await import('/game/src/world/data.js');
  for (const id of D.MAP_NODES) { if (!s.discovered.includes(id)) s.discovered.push(id); if (!s.visited.includes(id)) s.visited.push(id); }
  localStorage.setItem('ruslania-save-v1', JSON.stringify(s));
}, process.argv.find((a) => a.startsWith('--loc='))?.slice(6) || '');
await page.reload(); await wait(600);
await page.evaluate(async () => { const m = await import('/game/src/scenes/menu.js'); m.continueGame(window.__game); });
await wait(600);
await page.evaluate(async (night) => { const g = window.__game; while (g.modals.length) g.closeModal(); const m = await import('/game/src/scenes/world-map.js'); g.mapNight = night; g.setScene(m.createWorldMapScene()); }, night);
await wait(3000);
if (process.argv.includes('--measure')) {
  await page.evaluate((d) => { window.__wm = d; }, Object.fromEntries(process.argv.filter((a) => a.startsWith('--n')).map((a) => [a.slice(2), 1])));
  const r = await page.evaluate(async () => {
    const S = window.__game.scene.S, d = [];
    for (let i = 0; i < 40; i++) { S.cam.x += (i % 2 ? -4 : 4); const t = performance.now(); await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))); d.push(performance.now() - t); }
    d.sort((a, b) => a - b); return { p50: d[20], avg: d.reduce((a, b) => a + b) / d.length };
  });
  console.log('MEASURE', JSON.stringify(r));
}
const at = process.argv.find((a) => a.startsWith('--at='))?.slice(5);
if (zoom) { await page.evaluate(([z, at]) => { const S = window.__game.scene.S; S.cam.z = z; if (at) { const p = S.mapPos ? S.mapPos(at) : null; } }, [zoom, at]); await wait(1500); }
if (process.argv.includes('--click')) {
  const id = 'gidroponika';
  const p = await page.evaluate((id) => window.__game.scene.S.pos(id), id);
  await page.mouse.move(p.x, p.y); await wait(300);
  const hv = await page.evaluate(() => { const S = window.__game.scene.S; return { hn: S.hoverNode, lh: S.logHover, area: S.area }; });
  await page.mouse.click(p.x, p.y); await wait(500);
  console.log(JSON.stringify({ p, hv, modals: await page.evaluate(() => window.__game.modals.length), tr: await page.evaluate(() => !!window.__game.scene.S.travel) }));
}
console.log('SHAPES', await page.evaluate(() => window.__game.scene.S.v3d?.shapes()));
await shot(`wm-probe-${process.argv.find((a) => a.startsWith('--loc='))?.slice(6) || ''}${w}${night ? '-night' : ''}${zoom ? '-z' + zoom : ''}`);
console.log(errors.slice(0, 5).join('\n').slice(0, 1500));
await T.browser?.close?.();
process.exit(0);
