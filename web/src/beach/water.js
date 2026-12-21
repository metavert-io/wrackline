// The water: on the shallow-water grid, its surface where the solver has water (the bores, the swash, the backwash), with
// the surf's foam and the white water under it; beyond the grid, the open sea: the same swell carried out to deeper water
// (daedala/solvers/swell open(): the rim's sea shoaled out, so the two meet at the seam) with the wind's chop on it as FFT
// cascades (daedala/solvers/windwaves). Both shaded alike: the sky reflected by Fresnel's law, the sun's glints, and the
// sand seen through the water (the frame behind, refracted a little), dimmed and coloured by the depth of water the light
// crosses (absorption and scattering of coastal water after a storm: chosen, khaki-green and murky).
import * as THREE from 'three/webgpu';
import { Fn, attribute, positionLocal, positionWorld, cameraPosition, vec2, vec3, vec4, ivec2, int, float, texture, textureLoad, uniform, normalize, mix, smoothstep, clamp, max, min, abs, select, exp, pow, dot, reflect, sqrt, varying, viewportSharedTexture, screenUV, length, fwidth, floor, fract } from 'three/tsl';
import { createWindWaves } from 'daedala/solvers/windwaves';
import { mx_worley_noise_float, mx_noise_float } from 'three/tsl';

import { valueNoise } from 'daedala/nodes/ground';
import { STORY } from '../shared/beach.js';

const deg = Math.PI / 180;
// coastal water the morning after a storm (chosen): extinction per metre (red goes first, the sediment and its yellow
// matter take the blue), and the colour the water scatters back, as a share of the sky's light
const EXTINCTION = [0.95, 0.5, 0.62], SCATTER = [0.055, 0.105, 0.085];

export function createWater(app, { fields, beach, sky, terrain, grid: gridData }) {
  const { renderer } = app, { nx, nz, dx, origin } = fields, x1 = origin[0] + nx * dx, z1 = origin[1] + nz * dx;
  const W = STORY.wind;
  const chop = createWindWaves(renderer, { wind: W.speed, heading: W.heading * deg, fetch: W.fetch, cutoff: 8, choppiness: 1, seed: 5 });
  const time = beach.swe.U.time, sunDir = uniform(sky.sunDir.clone()), sunCol = uniform(new THREE.Color().copy(sky.sunColor).multiplyScalar(sky.sun.intensity));
  const ws = s => mx_worley_noise_float(s);
  const ambient = uniform(new THREE.Color(0.42, 0.44, 0.47));   // (the sky's light on a level surface, scene units: chosen to match the environment)

  // the shading: n (world normal), depth of water under the point (m; deep: a large number), foam 0..2, white water 0..1,
  // flow (m/s, the water's velocity: foam streaks along it), edge 0..1 (the swash's leading edge: a bright line of bubbles)
  function shade(n, depth, foam, white, flow = vec2(0, 1), edge = float(0), roll = float(0)) {
    const p = positionWorld, v = normalize(cameraPosition.sub(p)), cosI = clamp(dot(n, v), 0, 1);
    const F = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosI), 5)));
    const r0 = reflect(v.negate(), n), r = normalize(vec3(r0.x, abs(r0.y).max(0.01), r0.z));
    const refl = sky.skyColor(r);
    // the sun's glints: a sharp lobe and a broader one (the surface's slopes finer than its normal: chosen)
    const sd = max(dot(r, normalize(sunDir)), 0), glint = sunCol.mul(pow(sd, 2400).mul(6).add(pow(sd, 260).mul(0.25)));
    // through the water: the frame behind, nudged by the surface's tilt, dimmed and coloured over the path the light travels
    const cosT = sqrt(float(1).sub(float(1).sub(cosI.mul(cosI)).div(1.77))), path = depth.div(max(cosT, 0.25));
    const behind = viewportSharedTexture(screenUV.add(n.xz.mul(min(depth, 0.6)).mul(0.06))).rgb;
    const ext = vec3(...EXTINCTION), att = exp(ext.mul(path).negate());
    const body = behind.mul(att).add(vec3(...SCATTER).mul(ambient).mul(float(1).sub(att)).mul(1.6)).add(ambient.mul(white).mul(0.35));
    // backlit crests: where the face leans toward the camera and the sun is behind it, its light comes through the water
    // (green-turquoise after the reds are absorbed in the crest's thickness: chosen)
    const back = max(dot(v.negate(), normalize(sunDir)), 0), lean = max(dot(n, v), 0).mul(float(1).sub(n.y)).mul(4).clamp(0, 1);
    const through = sunCol.mul(vec3(0.05, 0.24, 0.2)).mul(pow(back, 3)).mul(lean).mul(smoothstep(0.05, 0.4, depth));
    const water = mix(body, refl, F).add(glint.mul(F.mul(8).min(1))).add(through);
    // foam: rafts and islands with crisp bubbly edges and cells of open water between them (Worley cells about 0.25 m and
    // 7 cm, the islands drawn out a little along the flow: chosen), solid where thick; the bore's roller white
    const xz = p.xz, sp = length(flow), dir = select(sp.greaterThan(0.05), flow.div(max(sp, 0.05)), vec2(0, 1)), perp = vec2(dir.y.negate(), dir.x);
    void perp;
    // (two scales of cells over a warped plane, so the holes are irregular and of every size; more foam, fewer holes)
    const wq = xz.add(vec2(mx_noise_float(xz.mul(1.7)), mx_noise_float(xz.mul(1.7).add(5.3))).mul(0.22));
    const cells = ws(wq.mul(3.2)), fine = ws(wq.mul(9.5).add(31.7)), drift = mx_noise_float(xz.mul(0.8)).mul(0.5).add(mx_noise_float(xz.mul(2.9)).mul(0.3));
    // (and the bubbles themselves, a few centimetres: the foam's edge crisp, its face pitted)
    // (seen from far off, a pixel spans many bubbles and cells: the lace gives way to its mean cover, so it never sparkles:
    // the cells' detail from about 4 cm a pixel, the bubbles' from about 1 cm)
    const px = length(fwidth(xz)), keepCells = smoothstep(0.12, 0.04, px), keepBub = smoothstep(0.03, 0.01, px);
    const bub = mix(float(0.5), ws(wq.mul(38).add(3.3)), keepBub), amount = foam.add(drift.mul(0.45)), f = mix(float(0.5), cells.mul(0.55).add(fine.mul(0.3)).add(bub.mul(0.15)), keepCells), th = float(0.52).sub(amount.mul(0.22));
    const laceNear = smoothstep(th.sub(0.018), th.add(0.006), f).mul(smoothstep(0.1, 0.28, amount)).max(smoothstep(1.6, 2.0, amount).mul(smoothstep(0.02, 0.12, bub.add(0.08))));
    const lace = mix(smoothstep(0.15, 1.2, amount).mul(0.85), laceNear, keepCells);
    const cover = lace.max(roll.mul(smoothstep(0.22, 0.3, f))).max(edge.mul(smoothstep(0.08, 0.25, f.add(0.1))));
    // foam is lumpy: its own relief (mounds 10-30 cm, chosen) shaded by the low sun, a little self-shadow in the hollows
    const bump = vec2(mx_noise_float(xz.mul(5.5)), mx_noise_float(xz.mul(5.5).add(9.2))).mul(1.1).add(vec2(mx_noise_float(xz.mul(17)), mx_noise_float(xz.mul(17).add(4.4))).mul(0.4));
    const nf = normalize(vec3(n.x.add(bump.x), n.y, n.z.add(bump.y)));
    const lit = sunCol.mul(max(dot(nf, normalize(sunDir)), 0).mul(1.1).add(0.12)).mul(0.3).add(ambient.mul(0.9));
    const bubbly = mix(0.66, 0.97, smoothstep(0.05, 0.35, bub)).mul(mix(0.72, 1.0, smoothstep(0.1, 0.5, mix(float(0.5), cells, keepCells))));
    return mix(water, vec3(0.9, 0.9, 0.88).mul(lit).mul(bubbly), cover.mul(0.95));
  }

  // ---- on the grid
  const geo = new THREE.BufferGeometry(), gp = new Float32Array(nx * nz * 3), gc = new Float32Array(nx * nz * 2);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const j = k * nx + i; gp.set([origin[0] + (i + 0.5) * dx, 0, origin[1] + (k + 0.5) * dx], j * 3); gc.set([i, k], j * 2); }
  const gi = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let k = 0, q = 0; k < nz - 1; k++) for (let i = 0; i < nx - 1; i++, q += 6) { const a = k * nx + i; gi.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], q); }
  geo.setAttribute('position', new THREE.BufferAttribute(gp, 3)); geo.setAttribute('cell', new THREE.BufferAttribute(gc, 2)); geo.setIndex(new THREE.BufferAttribute(gi, 1));
  const S = (i, k) => textureLoad(fields.state, ivec2(clamp(i, 0, nx - 1), clamp(k, 0, nz - 1)));
  const cell = attribute('cell'), ci = int(cell.x), ck = int(cell.y), me = S(ci, ck);
  // (no water drawn over rock: the rock's cells are tucked under the sand, so the water meets the rock where it stands)
  const rockTex = new THREE.DataTexture(gridData.rock, nx, nz, THREE.RedFormat, THREE.FloatType); rockTex.needsUpdate = true;
  const rockAt = (i, k) => textureLoad(rockTex, ivec2(clamp(i, 0, nx - 1), clamp(k, 0, nz - 1))).x;
  const rockHere = rockAt(ci, ck);
  // (a rock's cells carry the open water's level on from round the rock, flat, through the rock's footprint: where the rock
  // stands above it the rock hides it and the two meet at the rock's waterline; where the water stands above the rock's top
  // (a bore over the reef) it covers the rock at that level. Never tucked under the rock, never stepping cell to cell: the
  // level is the mean of the open water's cells round the cell, the nearest ring that has any, up to 2.5 m each way)
  const etaN = (i, k) => { const s2 = S(i, k); return select(s2.y.greaterThan(0.0004).and(rockAt(i, k).lessThanEqual(0)), s2.x.add(s2.y), float(-1e9)); };
  const ring = d => {
    let sum = float(0), cnt = float(0);
    for (const [a, b] of [[-d, 0], [d, 0], [0, -d], [0, d]]) { const e = etaN(ci.add(a), ck.add(b)), ok = e.greaterThan(-1e8); sum = sum.add(select(ok, e, float(0))); cnt = cnt.add(select(ok, float(1), float(0))); }
    return { mean: sum.div(cnt.max(1)), any: cnt.greaterThan(0) };
  };
  const r1 = ring(1), r3 = ring(3), r6 = ring(6), r10 = ring(10);
  const openAny = r1.any.or(r3.any).or(r6.any).or(r10.any);
  const openL = select(r1.any, r1.mean, select(r3.any, r3.mean, select(r6.any, r6.mean, r10.mean)));
  const onRockCell = rockHere.greaterThan(0), ownWet = me.y.greaterThan(0.0004);
  const wet = ownWet.and(onRockCell.not()).or(onRockCell.and(openAny.or(ownWet)));
  // (on a rock: the open level round it, or the solver's own water there where that is higher: a sheet over the rock's top)
  const levelW = select(onRockCell, select(openAny, select(ownWet, max(me.x.add(me.y), openL), openL), me.x.add(me.y)), me.x.add(me.y));
  // (the depth the light crosses: over the rock's top where the water covers it, else down to the sand beside it)
  const sandHere = me.x.sub(rockHere);
  const depthHere = select(onRockCell, select(levelW.greaterThan(me.x), levelW.sub(me.x), levelW.sub(sandHere)), levelW.sub(me.x));
  // a neighbour's surface where it is wet, else this cell's (the shoreline is not a slope of the water)
  const eta = (i, k) => { const s = S(i, k); return select(s.y.greaterThan(0.0004).and(rockAt(i, k).lessThanEqual(0)), s.x.add(s.y), levelW); };   // (a dry or rock neighbour: level with this cell)
  const gmat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  // (where dry, the surface is tucked 5 cm under the sand, so the waterline is where the two meet)
  const chopFade = smoothstep(0.25, 1.4, me.y);
  const cd = chop.tsl.displacement(positionLocal.xz);
  // the roller churns the bore's face: a few centimetres of lumpy, quickly changing surface where it rides (chosen)
  const ro = textureLoad(fields.roller, ivec2(ci, ck)), churn = mx_noise_float(vec3(positionLocal.xz.mul(3.2), time.mul(2.3))).mul(ro.z.mul(ro.w)).mul(0.06);
  const pile = textureLoad(fields.surf, ivec2(ci, ck)).x.clamp(0, 2).mul(0.025).mul(smoothstep(0.02, 0.2, me.y));   // (thick foam stands a few cm proud: chosen)
  // (the chop rises and falls on the grid, but does not lean sideways there: a grid's vertices pulled sideways where the chop
  // fades, by the shore or a rock, fold its triangles up into sheets; none at all within half a metre of rock)
  const nearRock = max(max(rockAt(ci.sub(2), ck), rockAt(ci.add(2), ck)), max(rockAt(ci, ck.sub(2)), rockAt(ci, ck.add(2)))).max(max(max(rockAt(ci.sub(1), ck), rockAt(ci.add(1), ck)), max(rockAt(ci, ck.sub(1)), rockAt(ci, ck.add(1)))));
  const chopV = cd.y.mul(chopFade).mul(select(nearRock.greaterThan(0).or(rockHere.greaterThan(0)), float(0), float(1)));
  // (by a rock the solver's surface steps steeply where a bore strikes it, one cell to the next: drawn smoothed over 3 x 3
  // cells there, chosen, so it never stands up in sheets)
  let sum9 = float(0); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) sum9 = sum9.add(eta(ci.add(a), ck.add(b)));
  const drawn = select(nearRock.greaterThan(0).or(rockHere.greaterThan(0)), mix(levelW, sum9.div(9), 0.75), levelW);
  // (over the last 3.5 m to the rim the grid's surface hands over to the open sea's own, height and slope, so the two are one
  // surface at the seam: the open sea is drawn under the grid's last metres, the grid drawn over it)
  const z0g = origin[1], toOpen = smoothstep(z0g + 3.6, z0g + 0.4, positionLocal.z);
  const openG = beach.swell.tsl.open(positionLocal.xz, time, 0.05), openH = beach.swe.U.seaLevel.add(openG.x).add(cd.y);
  gmat.positionNode = vec3(positionLocal.x, select(wet, mix(drawn.add(chopV).add(churn).add(pile), openH, toOpen), me.x.sub(rockHere).sub(0.1)), positionLocal.z);
  gmat.polygonOffset = true; gmat.polygonOffsetFactor = -1; gmat.polygonOffsetUnits = -2;
  const ng = varying(normalize(vec3(eta(ci.sub(1), ck).sub(eta(ci.add(1), ck)), 2 * dx, eta(ci, ck.sub(1)).sub(eta(ci, ck.add(1))))));
  const depthV = varying(select(wet, depthHere, float(0))), fadeV = varying(chopFade), flowV = varying(me.zw), rollV = varying(ro.z.mul(ro.w));
  const guv = positionWorld.xz.sub(vec2(...origin)).div(vec2(nx * dx, nz * dx)), surf = texture(fields.surf, guv);
  gmat.colorNode = Fn(() => {
    const sl = chop.tsl.slope(positionWorld.xz).mul(fadeV.mul(float(1).sub(smoothstep(0.2, 0.8, surf.x))));
    // thin sheets: capillary ripples and the sand's grain break the mirror up (chosen: slopes of a few per cent, 3-8 cm)
    const sheet = float(1).sub(smoothstep(0.004, 0.03, depthV)), rip = vec2(mx_noise_float(positionWorld.xz.mul(19)), mx_noise_float(positionWorld.xz.mul(19).add(7.1))).mul(sheet.mul(0.07));
    // the roller's face: rough and white
    const churnN = vec2(mx_noise_float(vec3(positionWorld.xz.mul(6), time.mul(3))), mx_noise_float(vec3(positionWorld.xz.mul(6).add(3.3), time.mul(3)))).mul(rollV.mul(0.5));
    const g = normalize(ng), nGrid = normalize(vec3(g.x.sub(sl.x).add(rip.x).add(churnN.x), g.y, g.z.sub(sl.y).add(rip.y).add(churnN.y)));
    const tO = smoothstep(z0g + 3.6, z0g + 0.4, positionWorld.z), oS = beach.swell.tsl.open(positionWorld.xz, time, 0.05), slO = chop.tsl.slope(positionWorld.xz);
    const n = normalize(mix(nGrid, normalize(vec3(oS.y.negate().sub(slO.x), 1, oS.z.negate().sub(slO.y))), tO));
    // the swash's leading edge: where the water is a few millimetres deep and the surf has foam on it
    const edge = smoothstep(0.0005, 0.0018, depthV).mul(float(1).sub(smoothstep(0.003, 0.01, depthV))).mul(smoothstep(0.02, 0.25, surf.x.add(rollV)));
    return shade(n, depthV, mix(surf.x.mul(0.85).add(surf.w.mul(0.4)), chop.tsl.foam(positionWorld.xz).mul(1.6), tO), surf.y.mul(0.6).add(rollV.mul(0.5)).mul(float(1).sub(tO)), flowV, edge, smoothstep(0.04, 0.25, rollV));
  })();
  gmat.opacityNode = smoothstep(0.0004, 0.004, depthV);
  const grid = new THREE.Mesh(geo, gmat); grid.frustumCulled = false; grid.renderOrder = 2;

  // ---- the open sea beyond the grid: rings of quads about the camera, finer near it
  const R = 6000, rings = 150, segs = 192, sp = [], si = [];
  for (let r = 0; r <= rings; r++) { const rad = r === 0 ? 0 : 0.5 * Math.pow(R / 0.5, r / rings) ; for (let s = 0; s < segs; s++) { const a = s / segs * Math.PI * 2; sp.push(Math.cos(a) * rad, 0, Math.sin(a) * rad); } }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) { const a = r * segs + s, b = r * segs + (s + 1) % segs; si.push(a, b, a + segs, b, b + segs, a + segs); }   // (wound to face up)
  const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sgeo.setIndex(si);
  const smat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  const centre = uniform(new THREE.Vector2()), level = beach.swe.U.seaLevel;
  const wp = positionLocal.xz.add(centre), dist = length(positionLocal.xz);
  const foot = dist.mul(0.002).max(0.05);
  const open = beach.swell.tsl.open(wp, time, foot), cdo = chop.tsl.displacement(wp).mul(smoothstep(900, 200, dist));
  smat.positionNode = vec3(wp.x.add(cdo.x), level.add(open.x).add(cdo.y), wp.y.add(cdo.z));
  // the depth of water there: the sea's level over the terrain (a texture of its heights)
  const terTex = new THREE.DataTexture(terrain.heights, terrain.nx, terrain.nz, THREE.RedFormat, THREE.FloatType); terTex.needsUpdate = true;
  const tuv = positionWorld.xz.sub(vec2(...terrain.origin)).div(vec2((terrain.nx - 1) * terrain.cell, (terrain.nz - 1) * terrain.cell)).add(vec2(0.5 / terrain.nx, 0.5 / terrain.nz));
  const F = terrain.far, farTex = new THREE.DataTexture(F.heights, F.nx, F.nz, THREE.RedFormat, THREE.FloatType); farTex.needsUpdate = true;
  const fuv = positionWorld.xz.sub(vec2(...F.origin)).div(vec2((F.nx - 1) * F.cell, (F.nz - 1) * F.cell)).add(vec2(0.5 / F.nx, 0.5 / F.nz));
  // (the ground under the sea: the near terrain's heights, else the far ground's; past both, land inland and deep water out)
  // (bilinear by hand: a float texture is not filtered, and its nearest texels drew the rock platforms' white water in squares)
  const bilin = (tex, T, xz) => {
    const f = xz.sub(vec2(...T.origin)).div(T.cell), c = floor(f), t = fract(f), i = int(c.x), k = int(c.y);
    const h = (a, b) => textureLoad(tex, ivec2(clamp(i.add(a), 0, T.nx - 1), clamp(k.add(b), 0, T.nz - 1))).x;
    return mix(mix(h(0, 0), h(1, 0), t.x), mix(h(0, 1), h(1, 1), t.x), t.y);
  };
  const ground = select(tuv.x.greaterThan(0).and(tuv.x.lessThan(1)).and(tuv.y.greaterThan(0)).and(tuv.y.lessThan(1)), bilin(terTex, terrain, positionWorld.xz),
    select(fuv.x.greaterThan(0).and(fuv.x.lessThan(1)).and(fuv.y.greaterThan(0)).and(fuv.y.lessThan(1)), bilin(farTex, F, positionWorld.xz), select(positionWorld.z.greaterThan(200), float(50), float(-40))));
  const insideGrid = positionWorld.x.greaterThan(origin[0] + 0.5).and(positionWorld.x.lessThan(x1 - 0.5)).and(positionWorld.z.greaterThan(origin[1] + 3)).and(positionWorld.z.lessThan(z1 - 0.5));
  smat.colorNode = Fn(() => {
    const sl = chop.tsl.slope(positionWorld.xz).mul(smoothstep(1500, 300, dist)), o = beach.swell.tsl.open(positionWorld.xz, time, foot);
    const n = normalize(vec3(o.y.negate().sub(sl.x), 1, o.z.negate().sub(sl.y)));
    // (over the rock platforms at the cliffs' feet the swell breaks and washes: white water where the water is shallow,
    // coming and going with the waves: chosen; outside the grid only rock lies that shallow)
    const dep = max(positionWorld.y.sub(ground), 0), wave = o.x.mul(2.2).add(mx_noise_float(vec3(positionWorld.xz.mul(0.3), time.mul(0.35))).mul(0.6));
    const streaks = mx_noise_float(vec3(positionWorld.xz.mul(0.18), time.mul(0.12))).mul(0.5).add(0.5);
    const wash = smoothstep(1.3, 0.2, dep).mul(smoothstep(-0.2, 0.6, wave).mul(0.8).add(0.2)).mul(smoothstep(0.25, 0.75, streaks).mul(0.8).add(0.2));
    return shade(n, dep, chop.tsl.foam(positionWorld.xz).mul(1.6).add(wash.mul(0.9)), wash.mul(0.15));
  })();
  smat.opacityNode = select(insideGrid, float(0), smoothstep(0.0, 0.03, positionWorld.y.sub(ground)));
  smat.alphaTest = 0.01;
  const sea = new THREE.Mesh(sgeo, smat); sea.frustumCulled = false; sea.renderOrder = 1;

  const group = new THREE.Group(); group.add(sea, grid);
  return {
    group, chop, grid, sea, ambient,
    update(camera, t) { chop.step(t); centre.value.set(Math.round(camera.position.x / 4) * 4, Math.round(camera.position.z / 4) * 4); },
  };
}
