// Wrackline's page: the beach the morning after a storm, its water, surf and wet sand simulated live by Daedala's solvers
// (the same run the bake made: web/src/shared/sim.js), started from the bake's keyframes so the timeline can jump anywhere;
// the log and the float played from the bake's run (Rapier moved by the water's forces).
// URL: ?t=<story s> starts there; ?shot hides the interface; ?view=wide|low|overhead|log; ?cam=x,y,z,lx,ly,lz; ?paused.
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createShell } from './shell/app.js';
import { createBeachSim } from './shared/sim.js';
import { unpack } from './shared/keys.js';
import { STORY, tideAt, bedAt } from './shared/beach.js';
import { createFields } from './beach/fields.js';
import { createSky } from './beach/sky.js';
import { createSand } from './beach/sand.js';
import { createWater } from './beach/water.js';
import { createProps } from './beach/props.js';
import { createPlants } from './beach/plants.js';

// the shots: each a function of the story's time (the swash moves up the beach with the tide), its eye, where it looks and
// its exposure (chosen per shot: into the low sun the picture is held down so the sea keeps its detail)
const shoreZ = (x, t, above = 0) => { let lo = -25, hi = 30; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (bedAt(x, m) < tideAt(t) + above) lo = m; else hi = m; } return (lo + hi) / 2; };
export const SHOTS = {
  wide: { name: 'Wide at dawn', at: () => ({ eye: [-34, 6.8, 36], look: [30, 0, -14], exposure: 0.62 }) },
  low: { name: 'Low along the wet sand', at: t => { const z = shoreZ(-4, t, 0.22); return { eye: [-4, bedAt(-4, z) + 0.42, z], look: [20, tideAt(t) + 0.05, shoreZ(20, t) - 4.5], exposure: 0.8, fov: 38 }; } },
  break: { name: 'Into the shore break', at: t => { const z = shoreZ(3, t, 0.3); return { eye: [3, bedAt(3, z) + 0.5, z], look: [-4, tideAt(t) + 0.2, shoreZ(-4, t) - 9], exposure: 0.8, fov: 28 }; } },
  overhead: { name: 'Overhead of the shoreline', at: t => { const z = shoreZ(2, t, 0.2); return { eye: [2, 20, z + 8], look: [2, 0, z - 2], exposure: 1.0 }; } },
  log: { name: 'The log', at: () => ({ eye: [-5.6, 1.05, 5.8], look: [-9.2, 0.25, 1.9], exposure: 0.95 }) },
};
const TOUR = [[0, 'wide'], [18, 'break'], [52, 'low'], [86, 'overhead'], [112, 'log'], [150, 'break'], [178, 'low'], [206, 'wide']];

const app = await createShell();
const { ui, scene, camera, renderer, params: q } = app;
window.__demo = { ready: false };
const json = u => fetch(u).then(r => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); });
const bin = (u, T = Float32Array) => fetch(u).then(r => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.arrayBuffer(); }).then(b => new T(b));
const gunzip = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); };
// (?data=<folder>: a bake other than the page's own, e.g. one being made into data-next)
const dataParam = new URLSearchParams(location.search).get('data'), DATA = dataParam && /^[\w-]+$/.test(dataParam) ? dataParam : 'data';
const busyEl = document.createElement('div'); busyEl.id = 'tl-busy'; document.body.appendChild(busyEl);

try {
  ui.progress(0.05, 'The beach…');
  const [gridMeta, gridBin, terMeta, terBin, farMeta, farBin, wrack, run, poses] = await Promise.all([
    json(`${DATA}/grid.json`), bin(`${DATA}/grid.bin`), json(`${DATA}/terrain.json`), bin(`${DATA}/terrain.bin`), json(`${DATA}/far.json`), bin(`${DATA}/far.bin`), json(`${DATA}/wrack.json`), json(`${DATA}/run.json`), bin(`${DATA}/bodies.bin`),
  ]);
  const n = gridMeta.nx * gridMeta.nz, grid = { ...gridMeta };
  gridMeta.layers.forEach((k, i) => { grid[k] = gridBin.subarray(i * n, (i + 1) * n); });
  const terrain = { ...terMeta, heights: terBin, far: { ...farMeta, heights: farBin } };

  // ---- the simulation, live
  ui.progress(0.2, 'The water and the sand…');
  const beach = createBeachSim(renderer, grid, { wrack });
  beach.swell.setGain(1);
  const fields = createFields(renderer, beach);
  const tide = uniform(tideAt(0));

  // ---- the world
  const sky = createSky(app);
  ui.progress(0.35, 'The sand…');
  const sand = await createSand(app, { fields, terrain, tide, grid }); scene.add(sand.group);
  app.groundAt = (x, z) => sand.heightAt(x, z);
  const water = createWater(app, { fields, beach, sky, terrain, grid }); scene.add(water.group);
  ui.progress(0.55, 'The rocks, the log, the float…');
  const props = await createProps(app, { grid, run: { ...run, posesData: poses, tracers: beach.tracers }, tide, fields }); scene.add(props.group);
  ui.progress(0.7, 'The grass, the shells…');
  const plants = await createPlants(app, { terrain, heightAt: sand.heightAt, grid }); scene.add(plants.group);

  // (?hide=water,sea,sand,outer,props,plants: leave parts out, to look at the rest)
  for (const k of (q.get('hide') ?? '').split(',').filter(Boolean)) { const o = { water: water.grid, sea: water.sea, sand: sand.grid, outer: sand.outer, props: props.group, plants: plants.group }[k]; if (o) o.visible = false; }

  // ---- the clock: story time; the simulation steps 1/60 s at a time to keep up with it
  const FPS = run.fps, SUB = run.substeps, clock = { t: 0, playing: !q.has('paused'), speed: 1, simT: 0, busy: false };
  const keyAt = t => run.keys.reduce((b, k) => (k.t <= t + 1e-6 ? k : b), run.keys[0]);
  const keyCache = new Map();
  async function jump(t) {
    t = Math.max(0, Math.min(run.seconds, t));
    clock.busy = true; busyEl.textContent = 'Catching the water up…';
    try {
      const k = keyAt(Math.max(0, t - 2));   // (two seconds before, at least: the surf's foam and rollers form again)
      if (!keyCache.has(k.file)) keyCache.set(k.file, unpack(await gunzip(`${DATA}/${k.file}`), grid));
      beach.load(keyCache.get(k.file));
      let s = k.t, i = 0;
      while (s < t - 0.5 / FPS) { tide.value = tideAt(s); beach.step(1 / FPS, SUB); s += 1 / FPS; if (++i % 30 === 0) { busyEl.textContent = `Catching the water up… ${Math.round((s - k.t) / Math.max(t - k.t, 1e-3) * 100)} %`; await renderer.getArrayBufferAsync(beach.swe.watA.value).catch(() => {}); } }
      clock.t = clock.simT = s;
    } finally { clock.busy = false; busyEl.textContent = ''; }
  }

  // ---- the timeline
  const range = document.getElementById('tl-range'), timeEl = document.getElementById('tl-time'), playBtn = document.getElementById('tl-play');
  range.max = String(run.seconds);
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const ticks = document.getElementById('tl-ticks');
  for (const [t, v] of TOUR) { const sp = document.createElement('span'); sp.style.left = `${t / run.seconds * 100}%`; sp.textContent = SHOTS[v].name.split(' ')[0]; ticks.appendChild(sp); }
  let scrubbing = false;
  range.addEventListener('input', () => { scrubbing = true; timeEl.textContent = fmt(+range.value); });
  range.addEventListener('change', async () => { await jump(+range.value); scrubbing = false; });
  const setPlay = on => { clock.playing = on; playBtn.textContent = on ? '❚❚' : '▶'; };
  playBtn.addEventListener('click', () => setPlay(!clock.playing));
  addEventListener('keydown', e => { if (e.code === 'KeyK') setPlay(!clock.playing); });
  for (const b of document.querySelectorAll('#tl-speed button')) b.addEventListener('click', () => { clock.speed = +b.dataset.s; for (const o of document.querySelectorAll('#tl-speed button')) o.classList.toggle('on', o === b); });
  let tour = !q.has('view') && !q.has('cam');
  const shotsEl = document.getElementById('tl-shots');
  let shotExposure = 1, current = null;
  const go = (v, seconds = 2.5) => { const s = SHOTS[v].at(clock.t); current = v; shotExposure = s.exposure; shotFov = s.fov ?? 45; if (seconds > 0) app.fly.glideTo(s.eye, s.look, seconds); else app.fly.pose(s.eye, s.look); };
  let shotFov = 45;
  for (const [v, s] of Object.entries(SHOTS)) { const b = document.createElement('button'); b.textContent = s.name.split(' ').slice(0, 2).join(' '); b.title = s.name; b.addEventListener('click', () => { tour = false; go(v); }); shotsEl.appendChild(b); }
  const tourBtn = document.createElement('button'); tourBtn.textContent = 'Tour'; tourBtn.addEventListener('click', () => { tour = true; lastShot = null; }); shotsEl.appendChild(tourBtn);
  renderer.domElement.addEventListener('pointerdown', () => { tour = false; });
  let lastShot = null;

  // ---- each frame
  app.onFrame(async dt => {
    if (!clock.busy && clock.playing && !scrubbing) {
      clock.t = Math.min(run.seconds, clock.t + dt * clock.speed);
      // (at most 8 steps a frame: if the page falls behind, the story waits for the water)
      let steps = 0;
      while (clock.simT + 1 / FPS <= clock.t + 1e-9 && steps < 8) { tide.value = tideAt(clock.simT); beach.step(1 / FPS, SUB); clock.simT += 1 / FPS; steps++; }
      clock.t = Math.min(clock.t, clock.simT + 1 / FPS);
      if (clock.t >= run.seconds) setPlay(false);
    }
    if (tour) { const v = TOUR.reduce((b, [t, s]) => (t <= clock.t ? s : b), TOUR[0][1]); if (v !== lastShot) { go(v, lastShot ? 3 : 0); lastShot = v; } }
    // (a held shot follows its subject as the tide moves the swash: the camera eases toward the shot's place)
    if (current && !app.fly.dragging && !app.fly.gliding && (tour || q.has('view'))) { const s = SHOTS[current].at(clock.t); if (current !== 'log') app.fly.pose(s.eye, s.look); }
    app.exposure.value += ((q.has('exp') ? +q.get('exp') : shotExposure) - app.exposure.value) * Math.min(1, dt * 2);
    { const f = camera.fov + (shotFov - camera.fov) * (q.has('view') ? 1 : Math.min(1, dt * 1.5)); if (Math.abs(f - camera.fov) > 0.01) { camera.fov = f; camera.updateProjectionMatrix(); } }
    fields.update();
    tide.value = tideAt(clock.simT);
    water.update(camera, clock.simT);
    props.pose(clock.simT);
    plants.update(camera, clock.simT);
    // (the log's shot follows the log: from its landward side, the sun across it)
    if (current === 'log') { const L = props.bodyPosition(0); if (L) { const e = [L.x + 3.6, L.y + 0.9, L.z + 3.9]; SHOTS.log.at = () => ({ eye: e, look: [L.x, L.y, L.z], exposure: 0.95 }); if (!app.fly.dragging && !app.fly.gliding && (tour || q.get('view') === 'log')) app.fly.pose(e, [L.x, L.y, L.z]); } }
    sky.update(clock.simT);
    if (!scrubbing) { range.value = String(clock.t); timeEl.textContent = `${fmt(clock.t)} · tide ${tideAt(clock.t) >= 0 ? '+' : ''}${tideAt(clock.t).toFixed(2)} m`; }
  });

  // ---- start
  ui.progress(0.85, 'Preparing the shaders…');
  const t0 = q.has('t') ? +q.get('t') : 0;
  await jump(t0);
  const cam = q.get('cam')?.split(',').map(Number);
  if (cam?.length === 6) app.fly.pose(cam.slice(0, 3), cam.slice(3)); else go(q.get('view') ?? 'wide', 0);
  if (q.has('view')) { lastShot = q.get('view'); app.exposure.value = shotExposure; }
  app.start();
  ui.progress(1); ui.ready();
  // (The morning plays the tour; Explore leaves the camera to the person)
  ui.onStart?.(mode => { ui.hideStart(); if (mode === 'explore') tour = false; });
  if (q.has('go') || q.has('shot') || q.has('view') || q.has('t')) ui.hideStart();
  ui.hint('An invented beach the morning after a storm');
  window.__demo = { ready: true, app, beach, clock, jump, go, SHOTS, setT: v => jump(v), info: () => ({ t: +clock.t.toFixed(2), simT: +clock.simT.toFixed(2), tide: +tideAt(clock.simT).toFixed(3) }) };
  window.__daedalaReady = true;
} catch (e) {
  console.error(e); ui.error?.(String(e?.stack ?? e)); window.__demo = { ready: false, error: String(e?.stack ?? e) }; window.__daedalaReady = { error: String(e) };
}
