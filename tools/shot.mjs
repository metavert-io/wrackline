// node tools/shot.mjs <url> <out.png> [waitMs] [evalJs] — a picture of the page in headless Chromium (WebGPU on the machine's
// GPU), after it says it is ready (window.__daedalaReady) and waitMs more; prints the page's errors and warnings.
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || new URL('../package.json', import.meta.url).pathname)('playwright');
if (process.argv.length < 4) { console.error('usage: node tools/shot.mjs <url> <out.png> [waitMs] [evalJs]'); process.exit(1); }
const [url, out, wait = '3000', js] = process.argv.slice(2);
const W = +(process.env.SHOT_W ?? 1600), H = +(process.env.SHOT_H ?? 900);
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[' + m.type() + ']', m.text().slice(0, 600)); });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 800)));
await p.goto(url);
// (ready, or an error thrown while the page loads: then stop waiting)
let failed; const pageFailed = new Promise(r => { failed = r; }); p.on('pageerror', () => failed());
await Promise.race([p.waitForFunction(() => window.__daedalaReady === true || (window.__daedalaReady && window.__daedalaReady.error), null, { timeout: 120000 }), pageFailed]).catch(e => console.log('[not ready]', String(e).slice(0, 200)));
await p.waitForTimeout(+wait);
if (js) console.log('eval:', JSON.stringify(await p.evaluate(js)));
console.log('state:', JSON.stringify(await p.evaluate(`(() => { const s = window.__demo; if (!s) return null; return s.info ? s.info() : (s.error ?? null); })()`)));
await p.screenshot({ path: out }); await b.close();
