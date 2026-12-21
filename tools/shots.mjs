// node tools/shots.mjs <out-dir> <spec.json>: many pictures from one load of the page (faster than shot.mjs each time),
// from the dev server (npm run dev; URL= another).
// spec: [{ name, t, view?: shot name, cam?: [x, y, z, lx, ly, lz], fov? }]. The page is paused; each picture jumps the
// story to t (the page runs the water up from its keyframe) and sets the view.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || new URL('../package.json', import.meta.url).pathname)('playwright');
const [out, specFile] = process.argv.slice(2), spec = JSON.parse(readFileSync(specFile, 'utf8'));
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
const p = await b.newPage({ viewport: { width: +(process.env.SHOT_W ?? 1600), height: +(process.env.SHOT_H ?? 900) } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 400)));
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 300)); });
await p.goto(`${process.env.URL ?? 'http://127.0.0.1:4525/'}?paused&shot&cam=0,5,20,0,0,0${process.env.QUERY ? '&' + process.env.QUERY : ''}`);   // (QUERY: more of the page's options, e.g. data=data-next or hide=plants)
await p.waitForFunction(() => window.__daedalaReady === true, null, { timeout: 120000 });
for (const s of spec) {
  await p.evaluate(async s => {
    const d = window.__demo; await d.jump(s.t);
    if (s.view) d.go(s.view, 0); else { d.app.fly.pose(s.cam.slice(0, 3), s.cam.slice(3)); }
    if (s.fov) { d.app.camera.fov = s.fov; d.app.camera.updateProjectionMatrix(); }
  }, s);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${out}/${s.name}.png` });
  console.log(s.name);
}
await b.close();
