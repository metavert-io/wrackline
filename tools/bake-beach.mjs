// The morning on the beach, run headless on the GPU (Daedala in Node, through Dawn) with the same solvers the page runs:
// the water, its surf and the swell at the rim, the wet sand, the wrack; the log and the float (when the water's forces on
// bodies are in the Daedala build). It writes what the page starts from and jumps to:
//   web/public/data/keys/<t>.bin   every STORY.keyframe seconds: every buffer that carries from a frame to the next
//   web/public/data/run.json       the run: frames, substeps, keyframe times and sizes, what was measured (run-up, the
//                                  wrack line's height over time, the sand moved)
//   node --import ./tools/register.mjs tools/bake-beach.mjs [--seconds 240] [--preview out.png]
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { getGpu, closeGpu } from 'daedala';
import { createRigidWorld } from 'daedala/solvers/rigid';
import { coupleSurf, heightfieldMesh } from 'daedala/solvers/surf-bodies';
import { pathToFileURL } from 'node:url';
import { DAEDALA_DIR } from './daedala-dir.mjs';
import { gltfPositions } from './gltf.mjs';
import { BODIES } from '../web/src/shared/beach.js';
import { createBeachSim } from '../web/src/shared/sim.js';
import { pack } from '../web/src/shared/keys.js';
import { gzipSync } from 'node:zlib';
import { STORY, tideAt } from '../web/src/shared/beach.js';

// (BAKE_DATA: bake into another folder, so a page being looked at keeps its data until the new one is swapped in)
const ROOT = new URL('..', import.meta.url).pathname, DATA = process.env.BAKE_DATA ?? ROOT + 'web/public/data/';
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const seconds = +opt('seconds', STORY.seconds), fps = 60, preview = opt('preview', null);

export function readGrid() {
  const g = JSON.parse(readFileSync(DATA + 'grid.json', 'utf8')), b = readFileSync(DATA + 'grid.bin'), n = g.nx * g.nz, out = { ...g };
  g.layers.forEach((k, q) => { out[k] = new Float32Array(b.buffer.slice(b.byteOffset + q * n * 4, b.byteOffset + (q + 1) * n * 4)); });
  return out;
}

const grid = readGrid(), wrack = JSON.parse(readFileSync(DATA + 'wrack.json', 'utf8'));
const gpu = await getGpu();
const sim = createBeachSim(gpu.renderer, grid, { wrack });
// substeps: the fastest a signal can move, over a quarter of a cell a substep (the shallow op's own rule at order 2)
let hmax = 0, bmin = Infinity, bmax = -Infinity;
for (let i = 0; i < grid.nx * grid.nz; i++) { bmin = Math.min(bmin, grid.bed[i]); bmax = Math.max(bmax, grid.bed[i]); }
hmax = STORY.tide.to + STORY.swell.height - bmin;
const c = 2 * Math.sqrt(9.81 * hmax) + Math.sqrt(2 * 9.81 * Math.min(bmax - bmin, 3)), substeps = Math.ceil(c / (0.25 * grid.dx * fps));
console.log(`grid ${grid.nx} x ${grid.nz}, ${seconds} s at ${fps} fps, ${substeps} substeps a frame (wave speed bound ${c.toFixed(1)} m/s)`);

// ---- the log and the float: Rapier through Daedala's rigid world, moved by the water's forces (daedala/solvers/surf-bodies:
// each body's patch of water read each frame; Swash's buoyancy, slope push, drag, added mass and slam). The log is the
// scanned trunk's own hull (its points thinned); the float a ball. On the sand as it was at dawn (the static bed).
const { getRapier } = await import(pathToFileURL(DAEDALA_DIR + '/src/host/physics.js').href);
const R = await getRapier(), BODY_SUB = 4;
const world = createRigidWorld(R, { dt: 1 / (fps * BODY_SUB), friction: 0.7, restitution: 0.05 });
{ const { V, I } = heightfieldMesh(grid.nx, grid.nz, grid.dx, grid.origin, grid.bed); world.addStatic(V, I); }
const logMesh = gltfPositions(ROOT + 'web/public/assets/models/log/log.gltf'), pieces = [];
for (const b of BODIES) {
  let local;
  if (b.kind === 'log') {
    // the trunk's points, every 25th (its hull is the same within a millimetre), centred, turned about y by the body's yaw
    const P = logMesh.P, m = Math.floor(P.length / 3 / 25), c = [0, 0, 0];
    for (let i = 0; i < m; i++) for (let q = 0; q < 3; q++) c[q] += P[i * 75 + q] / m;
    local = new Float32Array(m * 3); const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw);
    for (let i = 0; i < m; i++) { const x = P[i * 75] - c[0], y = P[i * 75 + 1] - c[1], z = P[i * 75 + 2] - c[2]; local.set([cy * x + sy * z, y, -sy * x + cy * z], i * 3); }
    b.meshCentre = c;
  } else {
    // a ball of 42 points (an icosphere), radius r
    const t = (1 + Math.sqrt(5)) / 2, v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    const pts = [...v]; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) { const d = Math.hypot(...v[i].map((x, q) => x - v[j][q])); if (d < 2.1) pts.push(v[i].map((x, q) => (x + v[j][q]) / 2)); }
    local = Float32Array.from(pts.flatMap(p => { const l = Math.hypot(...p); return p.map(x => x / l * b.radius); }));
  }
  let lo = Infinity; for (let i = 1; i < local.length; i += 3) lo = Math.min(lo, local[i]);
  const y = sim.grid.bed[Math.floor((b.at[1] - grid.origin[1]) / grid.dx) * grid.nx + Math.floor((b.at[0] - grid.origin[0]) / grid.dx)] - lo + 0.01;
  const [k] = world.addPieces([{ local, c: [b.at[0], y, b.at[1]], density: b.density }]);
  pieces.push({ ...b, k, c0: [b.at[0], y, b.at[1]] });
}
const coupled = coupleSurf(gpu.renderer, sim.swe, world, pieces.map(p => ({ piece: p.k, ...(p.kind === 'float' ? { shape: { ball: p.radius } } : {}) })));
const poses = [];   // per frame, per body: x, y, z, qx, qy, qz, qw
const pose = () => { for (const p of pieces) { const { t, q } = world.transform(p.k); poses.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w); } };

rmSync(DATA + 'keys', { recursive: true, force: true }); mkdirSync(DATA + 'keys', { recursive: true });
const keys = [], measured = [];
const t0 = performance.now();
const frames = Math.round(seconds * fps);
for (let f = 0; f <= frames; f++) {
  const t = f / fps;
  if (f % Math.round(STORY.keyframe * fps) === 0) {
    const s = await sim.save(), bytes = gzipSync(pack(s, grid), { level: 9 });
    const file = `keys/${String(Math.round(t)).padStart(4, '0')}.key`;   // (gzip inside, named so no server marks it Content-Encoding: gzip)
    writeFileSync(DATA + file, bytes);
    keys.push({ t, file, bytes: bytes.length });
    // what the water and the sand did so far: the highest the water reached up the beach (run-up), the wrack line's height
    const w = s.buffers.water, sand = s.buffers.sand, wr = s.buffers.wrack, { nx, nz, dx, origin } = grid;
    let top = -Infinity, wet = 0; for (let j = 0; j < nx * nz; j++) if (w[j * 4] > 0.003) { top = Math.max(top, grid.bed[j] + w[j * 4]); if (sand[j * 4] > 0.9) wet++; }
    const stranded = []; if (wr) for (let q = 0; q < wr.length / 4; q++) if (wr[q * 4 + 2] > 0.5) stranded.push(wr[q * 4 + 1]);
    stranded.sort((a, b) => a - b);
    const bodyAt = pieces.map(p => { const { t: bt } = world.transform(p.k); return [+bt.x.toFixed(2), +bt.y.toFixed(3), +bt.z.toFixed(2)]; });
    measured.push({ t, bodies: bodyAt, tide: +tideAt(t).toFixed(3), waterTop: +top.toFixed(3), soakedCells: wet, wrackZ90: stranded.length ? +stranded[Math.floor(stranded.length * 0.9)].toFixed(2) : null, ms: Math.round(performance.now() - t0) });
    console.log(JSON.stringify(measured[measured.length - 1]));
  }
  pose();
  if (f < frames) {
    coupled.sync(); sim.step(1 / fps, substeps); await coupled.read((f + 1) / fps);
    for (let j = 0; j < BODY_SUB; j++) world.step();
    world.frame?.();
  }
  if (f % 30 === 29) await gpu.renderer.getArrayBufferAsync(sim.swe.watA.value).catch(() => {});   // (keep the queue short)
}
writeFileSync(DATA + 'bodies.bin', Buffer.from(Float32Array.from(poses).buffer));
const bodies = pieces.map(p => ({ name: p.name, kind: p.kind, density: p.density, radius: p.radius, yaw: p.yaw, meshCentre: p.meshCentre, water: world.waterBody(pieces.indexOf(p)) }));
writeFileSync(DATA + 'run.json', JSON.stringify({ seconds, fps, substeps, keyframe: STORY.keyframe, keys, measured, bodies, poses: { file: 'bodies.bin', fps, stride: 7 * pieces.length }, grid: { nx: grid.nx, nz: grid.nz, dx: grid.dx, origin: grid.origin } }, null, 1));
console.log(`run: ${((performance.now() - t0) / 1000).toFixed(1)} s for ${seconds} s`);

if (preview) {
  // a top view of the last state: water depth (blue), foam (white), wet sand (dark), marks (black), rocks (grey)
  const s = await sim.save(), { nx, nz } = grid, rgb = Buffer.alloc(nx * nz * 3);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const j = k * nx + i, o = ((nz - 1 - k) * nx + i) * 3, h = s.buffers.water[j * 4], foam = Math.min(1, s.buffers.surf[j * 4] / 1.2), m = s.buffers.sand[j * 4], mk = s.buffers.sand[j * 4 + 2];
    let r = 225 - 120 * m, g = 210 - 115 * m, b = 180 - 95 * m;
    if (grid.rock[j] > 0) { r = g = b = 110; }
    if (h > 0.002) { const d = Math.min(1, h / 1.5); r = 40 + 60 * (1 - d); g = 90 + 70 * (1 - d); b = 120 + 60 * (1 - d); }
    r = r + (255 - r) * foam; g = g + (255 - g) * foam; b = b + (255 - b) * foam;
    r *= 1 - 0.7 * mk; g *= 1 - 0.7 * mk; b *= 1 - 0.7 * mk;
    rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
  }
  if (s.buffers.wrack) { const wr = s.buffers.wrack; for (let q = 0; q < wr.length / 4; q++) { const i = Math.floor((wr[q * 4] - grid.origin[0]) / grid.dx), k = Math.floor((wr[q * 4 + 1] - grid.origin[1]) / grid.dx); if (i >= 0 && i < nx && k >= 0 && k < nz) { const o = ((nz - 1 - k) * nx + i) * 3; rgb[o] = 200; rgb[o + 1] = 40; rgb[o + 2] = 30; } } }
  const raw = ROOT + 'local/preview.rgb'; mkdirSync(ROOT + 'local', { recursive: true }); writeFileSync(raw, rgb);
  execFileSync('magick', ['-size', `${nx}x${nz}`, '-depth', '8', `rgb:${raw}`, preview]);
  console.log('preview', preview);
}
await closeGpu();
