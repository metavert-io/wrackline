// The grids the bake and the page share (plain Node, no GPU), from web/src/shared/beach.js and the rocks' scanned meshes:
//   web/public/data/grid.bin + grid.json   the shallow-water grid: bed (the sand, the rocks standing on it), floor (rock: the
//                                          sand may not be cut below it), sea (the rim's band, 0..1), table (the ground
//                                          water's resting level), rock (how far rock stands above the sand)
//   web/public/data/terrain.bin + .json    the beach drawn beyond the grid (heights at 1 m)
//   web/public/data/wrack.json             where the wrack lies at dawn: the storm's line high on the beach and bits on the
//                                          lower beach
//   node tools/bake-grid.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { DOMAIN, TERRAIN, FAR, ROCKS, bedAt, beachAt, rockAboveSand, tideAt, noise } from '../web/src/shared/beach.js';

const ROOT = new URL('..', import.meta.url).pathname, OUT = process.env.BAKE_DATA ?? ROOT + 'web/public/data/', MODELS = ROOT + 'web/public/assets/models/';
mkdirSync(OUT, { recursive: true });

import { gltfPositions as readGltf } from './gltf.mjs';
const gltfPositions = name => readGltf(`${MODELS}${name}/${name}.gltf`);
// a rock placed: its points turned about y, scaled, set on the sand at its centre and sunk by `sink`
export function placeRock(r, mesh) {
  const c = Math.cos(r.turn), s = Math.sin(r.turn), base = r.base ?? bedAt(r.at[0], r.at[1]) - r.sink - mesh.min[1] * r.scale, P = new Float32Array(mesh.P.length);
  for (let i = 0; i < P.length; i += 3) {
    const x = mesh.P[i] * r.scale, y = mesh.P[i + 1] * r.scale, z = mesh.P[i + 2] * r.scale;
    P[i] = r.at[0] + c * x + s * z; P[i + 1] = base + y; P[i + 2] = r.at[1] - s * x + c * z;
  }
  return { P, I: mesh.I, base };
}

// ---- the shallow-water grid
const [x0, z0] = DOMAIN.origin, dx = DOMAIN.cell, nx = Math.round(DOMAIN.size[0] / dx), nz = Math.round(DOMAIN.size[1] / dx), n = nx * nz;
const sandH = new Float32Array(n), rockTop = new Float32Array(n).fill(-1e9);
for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
  const x = x0 + (i + 0.5) * dx, z = z0 + (k + 0.5) * dx, j = k * nx + i;
  sandH[j] = beachAt(x, z);
  const top = rockAboveSand(x, z); if (top > 0) rockTop[j] = sandH[j] + top;   // (the headlands' tops are rock)
}
// the rocks rasterised: the highest point of each triangle over each cell centre it covers (a top view of the rock)
const meshes = {}, placed = [];
for (const r of ROCKS) {
  meshes[r.model] ??= gltfPositions(r.model);
  const pr = placeRock(r, meshes[r.model]); placed.push({ ...r, base: pr.base });
  const { P, I } = pr;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ax = P[a], az = P[a + 2], bx = P[b], bz = P[b + 2], cx = P[c], cz = P[c + 2];
    const minI = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / dx - 0.5)), maxI = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / dx - 0.5));
    const minK = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / dx - 0.5)), maxK = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) - z0) / dx - 0.5));
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(det) < 1e-12) continue;
    for (let k = minK; k <= maxK; k++) for (let i = minI; i <= maxI; i++) {
      const px = x0 + (i + 0.5) * dx, pz = z0 + (k + 0.5) * dx;
      const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const y = l1 * P[a + 1] + l2 * P[b + 1] + l3 * P[c + 1], j = k * nx + i;
      if (y > rockTop[j]) rockTop[j] = y;
    }
  }
}
const bed = new Float32Array(n), floor = new Float32Array(n).fill(-1e9), rock = new Float32Array(n), sea = new Float32Array(n), table = new Float32Array(n);
for (let j = 0; j < n; j++) {
  // a cell is rock where the rock stands more than 2 cm above the sand in it (chosen: thinner is the rock's skirt in the sand)
  const above = rockTop[j] - sandH[j];
  if (above > 0.02) { bed[j] = rockTop[j]; floor[j] = rockTop[j]; rock[j] = above; } else bed[j] = sandH[j];
}
// the sea's band: the rim along the seaward edge, and along the side edges where they cross the sea (fading inward over rim m)
const rim = DOMAIN.rim, level0 = tideAt(0);
for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
  // (the side bands only over water deeper than half a metre at low tide: in the swash a forced side would drive water up
  // the beach along the wall: chosen)
  const j = k * nx + i, x = x0 + (i + 0.5) * dx, z = z0 + (k + 0.5) * dx, wet = sandH[j] < -0.85;
  const fromSea = (z - z0) / rim, fromSide = Math.min(x - x0, x0 + nx * dx - x) / rim;
  sea[j] = Math.max(Math.max(0, 1 - fromSea), wet ? Math.max(0, 1 - fromSide) : 0);
}
// the resting ground water (Swash's: the sea's level, pumped 0.15 m up within a few metres behind the still waterline), from
// the mean tide's still waterline, never above the sand
const dist = new Float32Array(n);
for (let j = 0; j < n; j++) dist[j] = bed[j] < 0 ? 0 : 1e9;
for (let pass = 0; pass < 2; pass++) for (let s = 0; s < n; s++) {
  const j = pass === 0 ? s : n - 1 - s, i = j % nx, k = (j / nx) | 0, d = pass === 0 ? -1 : 1;
  let v = dist[j];
  if (i + d >= 0 && i + d < nx) v = Math.min(v, dist[j + d] + dx);
  if (k + d >= 0 && k + d < nz) v = Math.min(v, dist[j + d * nx] + dx);
  dist[j] = v;
}
for (let j = 0; j < n; j++) table[j] = Math.min(0 + 0.15 * (1 - Math.exp(-dist[j] / 5)), bed[j]);

const layers = { bed, floor, sea, table, rock };
const bin = Buffer.concat(Object.values(layers).map(a => Buffer.from(a.buffer)));
writeFileSync(OUT + 'grid.bin', bin);
writeFileSync(OUT + 'grid.json', JSON.stringify({ nx, nz, dx, origin: [x0, z0], layers: Object.keys(layers), rocks: placed, tide0: level0 }, null, 1));

// ---- the terrain drawn beyond the grid, at 1 m (the grid's sand drawn from its own heights where it covers)
const [tx0, tz0] = TERRAIN.origin, tc = TERRAIN.cell, tnx = Math.round(TERRAIN.size[0] / tc) + 1, tnz = Math.round(TERRAIN.size[1] / tc) + 1;
const th = new Float32Array(tnx * tnz);
for (let k = 0; k < tnz; k++) for (let i = 0; i < tnx; i++) th[k * tnx + i] = bedAt(tx0 + i * tc, tz0 + k * tc);
// (under and just behind the scanned cliffs the land is kept 8 cm below the scan's own top, rising back to the upland at 0.2
// m in each metre: the scan's top edge is the skyline, the land's own face never shows over it, and the scan's top is
// grown over by the land's grass: chosen)
{
  const top = new Float32Array(tnx * tnz).fill(-1e9);
  for (const r of placed.filter(r => r.headland)) {
    const { P, I } = placeRock(r, meshes[r.model]);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, ax = P[a], az = P[a + 2], bx = P[b], bz = P[b + 2], cx = P[c], cz = P[c + 2];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(det) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - tx0) / tc)), i1 = Math.min(tnx - 1, Math.ceil((Math.max(ax, bx, cx) - tx0) / tc));
      const k0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - tz0) / tc)), k1 = Math.min(tnz - 1, Math.ceil((Math.max(az, bz, cz) - tz0) / tc));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        const px = tx0 + i * tc, pz = tz0 + k * tc;
        const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det, l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const y = l1 * P[a + 1] + l2 * P[b + 1] + l3 * P[c + 1], j = k * tnx + i; if (y > top[j]) top[j] = y;
      }
    }
  }
  // (only where the scan's top is the land's edge: where the land stands more than 0.6 m over it, at the scan's inland end and
  // its foot, the land covers it and is not cut down to it)
  const cap = new Float32Array(tnx * tnz).fill(1e9), R = 6;
  for (let k = 0; k < tnz; k++) for (let i = 0; i < tnx; i++) {
    const t = top[k * tnx + i]; if (t < -1e8 || t < th[k * tnx + i] - 0.6) continue;
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) {
      const ii = i + a, kk = k + b; if (ii < 0 || kk < 0 || ii >= tnx || kk >= tnz) continue;
      const j = kk * tnx + ii, v = t - 0.08 + 0.2 * Math.hypot(a, b) * tc; if (v < cap[j] && th[j] - v < 0.7) cap[j] = v;   // (a trim, never a pit)
    }
  }
  let lowered = 0, most = 0; for (let j = 0; j < th.length; j++) if (th[j] > cap[j]) { most = Math.max(most, th[j] - cap[j]); th[j] = cap[j]; lowered++; }
  console.log(`terrain: ${lowered} points kept under the scanned cliffs' tops (lowered at most ${most.toFixed(2)} m)`);
}
writeFileSync(OUT + 'terrain.bin', Buffer.from(th.buffer));
writeFileSync(OUT + 'terrain.json', JSON.stringify({ nx: tnx, nz: tnz, cell: tc, origin: [tx0, tz0] }));
// ---- the far ground round everything, at 8 m (the coast beyond the headlands, the land behind the dunes, the sea floor)
{
  const fc = FAR.cell, fnx = Math.round(FAR.size[0] / fc) + 1, fnz = Math.round(FAR.size[1] / fc) + 1, fh = new Float32Array(fnx * fnz);
  for (let k = 0; k < fnz; k++) for (let i = 0; i < fnx; i++) fh[k * fnx + i] = bedAt(FAR.origin[0] + i * fc, FAR.origin[1] + k * fc);
  writeFileSync(OUT + 'far.bin', Buffer.from(fh.buffer));
  writeFileSync(OUT + 'far.json', JSON.stringify({ nx: fnx, nz: fnz, cell: fc, origin: FAR.origin }));
}

// ---- the wrack at dawn: the storm's line along the berm's face (where the storm's swash stopped, about +0.85 m), in clumps,
// and bits scattered over the lower beach (chosen: a few thousand pieces)
const wrack = [];
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const zAt = (x, y) => { let lo = -20, hi = 30; for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (bedAt(x, m) < y) lo = m; else hi = m; } return (lo + hi) / 2; };
for (let q = 0; q < 2400; q++) {
  const x = -64 + rnd() * 128, clump = noise(x / 3.5, 0, 31);
  if (rnd() > 0.25 + 0.75 * clump) continue;
  const z = zAt(x, 0.86) + (rnd() - 0.5) * 1.6 * (0.4 + clump);
  wrack.push([+x.toFixed(3), +z.toFixed(3), +rnd().toFixed(3)]);
}
for (let q = 0; q < 900; q++) { const x = -64 + rnd() * 128, z = -6 + rnd() * 14; wrack.push([+x.toFixed(3), +z.toFixed(3), +rnd().toFixed(3)]); }
writeFileSync(OUT + 'wrack.json', JSON.stringify(wrack));
let rockCells = 0; for (const v of rock) if (v > 0) rockCells++;
console.log(`grid ${nx} x ${nz} (${n} cells at ${dx} m); rock in ${rockCells} cells; terrain ${tnx} x ${tnz}; wrack ${wrack.length} bits`);
