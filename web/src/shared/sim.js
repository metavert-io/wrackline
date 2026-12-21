// The beach's water and sand, the same in the bake (Node, headless WebGPU) and the page: Daedala's shallow-water solver with
// the surf zone and the swell at its rim (daedala/solvers/swe, surf, swell: ported from Swash), the wet sand under it
// (daedala/solvers/wetsand: ported from Swash) and the wrack, bits of weed and shell the water floats and strands (this
// project's own: a tracer each, carried at the surface's speed while the water is deep enough to float it, left where the
// water leaves it).
//
// createBeachSim(renderer, grid, { wrack }) -> { swe, sand, swell, tracers, U, step(dt), time, save() -> state, load(state),
//   setTide(level) }
//   grid: { nx, nz, dx, origin, bed (with the rocks), floor, sea (the band's weights), table } (tools/bake-grid.mjs writes it)
import { createSWE } from 'daedala/solvers/swe';
import { createSwell } from 'daedala/solvers/swell';
import { createWetSand } from 'daedala/solvers/wetsand';
import { Fn, If, float, int, vec2, vec4, instancedArray, instanceIndex, uniform, clamp, floor, fract, mix, max, min, hash, select, length, smoothstep } from 'three/tsl';
import { STORY, tideAt } from './beach.js';

const deg = Math.PI / 180;
/** The swash's floating debris: how deep the water must be to keep a bit of weed afloat (m), and how deep to lift one off
 *  the sand again (m: a frond lying on wet sand is held by its wetted contact and friction until the water can lift it
 *  clear, chosen), the share of the surface's speed it moves at (chosen: weed drags in the water), and a random wander. */
export const WRACK = { float: 0.004, lift: 0.015, carry: 0.85, jitter: 0.04 };

export function createBeachSim(renderer, grid, o = {}) {
  const { nx, nz, dx, origin } = grid, NN = nx * nz;
  // the swell at the rim: Swash's groundswell and younger swell, at the rim's mean depth
  let dsum = 0, wsum = 0; for (let i = 0; i < NN; i++) if (grid.sea[i] > 0 && grid.bed[i] < 0) { dsum += grid.sea[i] * -grid.bed[i]; wsum += grid.sea[i]; }
  const W = STORY.swell;
  const swell = createSwell({ height: W.height, period: W.period, heading: W.heading * deg, normal: 90 * deg, crossing: W.crossing * deg, regular: W.regular, spreading: W.spreading, depth: dsum / wsum, rim: [0, origin[1]] });
  const water = new Float32Array(NN), level0 = tideAt(0);
  for (let i = 0; i < NN; i++) water[i] = Math.max(0, level0 - grid.bed[i]);
  const swe = createSWE(renderer, {
    nx, nz, dx, bed: grid.bed, water, order: 2, manning: 0.02, dry: 1e-4, origin,
    sea: { weight: grid.sea, mean: level0, rate: 3, level: (xz, t) => swell.tsl.level(xz, t), velocity: (xz, t) => swell.tsl.velocity(xz, t), seaOnly: true },
    surf: {},
  });
  const sand = createWetSand(renderer, { sim: swe, origin, table: grid.table, floor: grid.floor, foam: i => swe.surf.buffer.element(i).x.mul(0.5), dry: 3600 });

  // the sand at dawn: the night's storm tide wet everything below its line (where it left the wrack, about +0.86 m), the
  // sun has not dried it yet (damp, 0.72: chosen); above it, dry. (Overwritten by a keyframe when the page jumps.)
  if (o.dawn !== false) {
    const S0 = sand.buffers.surface.value.array;
    for (let i = 0; i < NN; i++) {
      const x = origin[0] + (i % nx + 0.5) * dx, edge = 0.86 + 0.05 * Math.sin(x / 3.1) + 0.03 * Math.sin(x / 1.3 + 1);
      S0[i * 4] = grid.bed[i] < edge ? 0.72 : Math.max(0.02, 0.72 * Math.exp(-(grid.bed[i] - edge) / 0.04));
      S0[i * 4 + 3] = 1e4;
    }
    sand.buffers.surface.value.needsUpdate = true;
  }

  // ---- the wrack: tracers (x, z, a stranded flag, a kind 0..1) on the grid, floated and stranded by the water
  const N = o.wrack?.length ?? 0;
  const tracers = N ? instancedArray(Float32Array.from(o.wrack.flatMap(p => [p[0], p[1], 1, p[2] ?? Math.random()])), 'vec4') : null;
  const U = { dt: uniform(1 / 60), frame: uniform(0), float: uniform(WRACK.float), carry: uniform(WRACK.carry) };
  const at = (i, k) => clamp(k, 0, nz - 1).mul(nx).add(clamp(i, 0, nx - 1));
  const wrackPass = N ? Fn(() => {
    const p = tracers.element(instanceIndex), g = vec2(p.x.sub(origin[0]), p.y.sub(origin[1])).div(dx).sub(0.5), c = floor(g), f = fract(g), i = int(c.x), k = int(c.y);
    // the water's depth and velocity at the bit, bilinear (velocity from discharge over depth, so a dry neighbour adds none)
    const w00 = swe.watA.element(at(i, k)), w10 = swe.watA.element(at(i.add(1), k)), w01 = swe.watA.element(at(i, k.add(1))), w11 = swe.watA.element(at(i.add(1), k.add(1)));
    const wv = mix(mix(w00, w10, f.x), mix(w01, w11, f.x), f.y), h = wv.x;
    // afloat it stays afloat down to `float`; stranded, it needs `lift` to come off the sand again
    const floats = h.greaterThan(select(p.z.greaterThan(0.5), float(WRACK.lift), U.float)).toVar();
    If(floats, () => {
      // floating things surf on the bores: under a roller a bit moves with the roller (its speed by the jump relation), else
      // with the water's mean flow (the depth-averaged flow carries no Stokes drift: chosen, the roller stands for it)
      const ro = swe.surf.rollerAt(at(i, k)), mean = wv.yz.div(max(h, 1e-4));
      const u = mix(mean, ro.xy, ro.w.mul(smoothstep(0.1, 0.4, ro.z))), r = vec2(hash(instanceIndex.add(U.frame.mul(7919))), hash(instanceIndex.mul(3).add(U.frame.mul(104729)))).sub(0.5);
      const step = u.mul(U.carry).mul(U.dt).add(r.mul(WRACK.jitter).mul(length(u).mul(U.dt).sqrt()));
      p.assign(vec4(p.xy.add(step), 0, p.w));
    });
    If(floats.not(), () => { p.z.assign(1); });
  })().compute(N) : null;

  let time = 0;
  const S = {
    swe, sand, swell, tracers, U, grid,
    get time() { return time; },
    /** One frame of dt seconds: the tide, the swell's ramp, the water (substeps), the surf, the sand, the wrack. */
    step(dt, substeps) {
      swe.U.seaLevel.value = tideAt(time); swell.setGain(Math.min(1, time / (2 * W.period)));
      swe.step(dt, substeps);
      sand.step(dt);
      if (wrackPass) { U.dt.value = dt; U.frame.value++; renderer.compute(wrackPass); }
      time += dt;
    },
    /** Everything that carries from one frame to the next, read back: { time, buffers: { name: Float32Array } }. */
    async save() {
      const bufs = { water: swe.watA, surf: swe.surf.buffer, roller: swe.surf.roller, sand: sand.buffers.surface, table: sand.buffers.table, bed: swe.bed, ...(tracers ? { wrack: tracers } : {}) };
      const out = {};
      // (before the first step a buffer is only its starting array)
      for (const [k, b] of Object.entries(bufs)) { try { out[k] = new Float32Array(await renderer.getArrayBufferAsync(b.value)); } catch { out[k] = Float32Array.from(b.value.array); } }
      return { time, buffers: out };
    },
    /** Back to a saved state (the bake's keyframes). */
    load(state) {
      const bufs = { water: swe.watA, surf: swe.surf.buffer, roller: swe.surf.roller, sand: sand.buffers.surface, table: sand.buffers.table, bed: swe.bed, ...(tracers ? { wrack: tracers } : {}) };
      for (const [k, b] of Object.entries(bufs)) if (state.buffers[k]) { b.value.array.set(state.buffers[k]); b.value.needsUpdate = true; }
      time = state.time; swe.U.time.value = state.time;
    },
  };
  return S;
}
