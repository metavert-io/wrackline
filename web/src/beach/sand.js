// The sand: the shallow-water grid's own sand (its height from the solver's bed each frame, its moisture, film of water and
// swash marks from the wet-sand solver) and the beach and dunes beyond the grid (heights at 1 m). One photographed sand
// for the dry upper beach and the berm (pale, wind-rippled), one for the dunes' loose sand, one for the damp sand the swash
// leaves; all sampled so their tiles never show (daedala/nodes/ground untiled). Moisture darkens it (wet sand reflects about
// half what dry sand does: Lekner and Dorf 1988, chosen 0.5) and smooths it; the film of water left behind each swash
// glazes it to a mirror in patches; swash marks lie on it as thin dark lines; foam the water strands on it stays a while.
import * as THREE from 'three/webgpu';
import { Fn, attribute, positionLocal, positionWorld, vec2, vec3, vec4, ivec2, int, float, texture, textureLoad, uniform, normalize, cross, mix, smoothstep, clamp, max, min, abs, select, transformNormalToView, varying, cameraPosition, length, pow } from 'three/tsl';
import { untiled, untiledWith, valueNoise, aaBand } from 'daedala/nodes/ground';
import { rockAboveSand, landWeight } from '../shared/beach.js';
import { mx_worley_noise_float } from 'three/tsl';

const loader = new THREE.TextureLoader();
export async function loadMaps(name, { repeat = true } = {}) {
  const get = (suffix, srgb) => loader.loadAsync(`assets/textures/${name}_${suffix}.webp`).then(t => {
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8; return t;
  });
  const [color, normal, orm] = await Promise.all([get('color', true), get('normal', false), get('orm', false)]);
  return { color, normal, orm };
}

// a heightfield's tangent frame from its normal (uv = world x, z): the normal map's x along +x, its y (green) along +z
function perturb(n, nt) {
  const T = normalize(vec3(1, 0, 0).sub(n.mul(n.x))), B = normalize(cross(T, n));
  return normalize(T.mul(nt.x).add(B.mul(nt.y)).add(n.mul(nt.z)));
}
export { perturb };

// each photograph's mean (linear) colour, measured from the packed maps: the page normalises each to the albedo this sand
// has (chosen: a pale quartz beach sand, dry about 0.4, damp about 0.62 of that, soaked about 0.5: Lekner and Dorf 1988),
// so the textures give the grain and the pattern and the numbers give the brightness
const MEAN = { sand_dry: [0.282, 0.238, 0.195], sand_dune: [0.382, 0.307, 0.162], sand_damp: [0.152, 0.120, 0.075], sand_tidal: [0.109, 0.093, 0.061], upland: [0.0747, 0.0619, 0.0298], cliff_face: [0.1767, 0.1256, 0.0546] };
export const ALBEDO = { dry: [0.42, 0.36, 0.275], dune: [0.44, 0.375, 0.27], damp: [0.27, 0.205, 0.13], soaked: [0.205, 0.152, 0.096],
  // the upland's winter grass and moss among stones, and the coast's brown rock, as the scanned cliffs' (chosen: about 0.12
  // and 0.11)
  grass: [0.13, 0.12, 0.066], rock: [0.13, 0.108, 0.078] };
const norm = (c, name, target) => c.div(vec3(...MEAN[name])).mul(vec3(...target));

export async function createSand(app, { fields, terrain, tide, grid: gridData }) {
  const [dry, dune, damp, tidal, upland, cliff] = await Promise.all([loadMaps('sand_dry'), loadMaps('sand_dune'), loadMaps('sand_damp'), loadMaps('sand_tidal'), loadMaps('upland'), loadMaps('cliff_face')]);
  const { nx, nz, dx, origin } = fields, x1 = origin[0] + nx * dx, z1 = origin[1] + nz * dx;
  const U = { tide, time: uniform(0) };

  // the sand's look at a world point, given its normal and (on the grid) its moisture, film, marks and stranded foam
  function shade({ normal, wet = null }) {
    const xz = positionWorld.xz;
    // dry: the wind-rippled beach photographed from above at its own scale (30 m), with a close-up grain over it (the damp
    // sand's 2 m photograph, its relief at half strength); the dunes' looser sand (1.5 m)
    const tD = untiled(dry.color, xz.div(30), { seed: 3, cells: 0.3 }), tG = untiled(damp.color, xz.div(2.0), { seed: 4 }), tU = untiled(dune.color, xz.div(1.5), { seed: 5 });
    const tW = untiled(damp.color, xz.div(2.0), { seed: 7 }), tT = untiled(tidal.color, xz.div(1.87), { seed: 9 });
    const N = (t, tex) => untiledWith(tex.normal, t).xyz.mul(2).sub(1);
    const grain = tG.color.rgb.dot(vec3(0.2126, 0.7152, 0.0722)).div(0.125).clamp(0.5, 1.6);
    const y = positionWorld.y, big = valueNoise(xz.div(23), 11), duneW = smoothstep(1.25, 1.9, y.add(big.sub(0.5).mul(0.6)));
    const dryCol = norm(tD.color.rgb, 'sand_dry', ALBEDO.dry).mul(mix(1, grain, 0.45));
    let col = mix(dryCol, norm(tU.color.rgb, 'sand_dune', ALBEDO.dune), duneW).mul(mix(0.93, 1.06, big));
    // (one sampled texture fewer each: WebGPU allows 16 a stage, with the shadow maps and the environment; the dunes take the
    // dry sand's relief, the dry sand a fixed roughness)
    let nt = normalize(N(tD, dry).add(N(tG, damp).mul(vec3(0.5, 0.5, 0))));
    let rough = float(0.9);
    const W = wet ?? { m: smoothstep(tide.add(0.12), tide.sub(0.02), y), film: float(0), marks: float(0), foam: float(0), h: float(0) };
    // (a darker band of wet sand at the cliffs' feet, where water seeps out of the rock and the shade keeps it damp: chosen)
    const footWet = smoothstep(65.8, 68.6, abs(xz.x).add(valueNoise(xz.mul(0.6), 87).sub(0.5).mul(1.6))).mul(0.7);
    const m = max(W.m, footWet), damped = smoothstep(0.04, 0.45, m), soaked = smoothstep(0.78, 1.0, m);
    // damp sand: the damp photograph; soaked (the swash zone), the backwash-striated one
    const dampCol = norm(tW.color.rgb, 'sand_damp', ALBEDO.damp), soakCol = norm(tT.color.rgb, 'sand_tidal', ALBEDO.soaked);
    col = mix(mix(col, dampCol, damped), soakCol, soaked);
    nt = normalize(mix(mix(nt, N(tW, damp), damped), N(tT, tidal), soaked));
    rough = mix(mix(rough, 0.62, damped), 0.42, soaked);
    // backwash rills: faint channels running down the face in the soaked sand (chosen: 5 to 15 cm apart, wavering)
    const rillN = valueNoise(vec2(xz.x.mul(7.5).add(valueNoise(xz.mul(0.8), 51).mul(3)), xz.y.mul(0.55)), 53);
    const rill = smoothstep(0.62, 0.8, rillN).mul(soaked);
    nt = normalize(nt.add(vec3(rillN.sub(0.5).mul(0.5).mul(soaked), 0, 0)));
    col = col.mul(mix(1, 0.9, rill));
    // the film: a glaze of water in patches with ragged edges (3 cm islands to sheets of a metre), smooth as water where
    // it is whole; where it is thin the sand's grain stands through it
    const patch = valueNoise(xz.mul(4.5), 21).mul(0.6).add(valueNoise(xz.mul(13), 23).mul(0.4));
    const grainUp = grain.sub(1).mul(0.35);
    const film = smoothstep(0.3, 0.62, W.film.add(patch.sub(0.5).mul(0.45)).sub(grainUp.mul(float(1).sub(W.film))).add(rill.mul(0.25)));
    rough = mix(rough, 0.04, film);
    nt = normalize(mix(nt, vec3(0, 0, 1), film.mul(0.8)));
    col = col.mul(mix(1, 0.85, film));
    // swash marks: thin lines where the up-rush stopped (contours of the marks field, wavering): fine dark grains with a
    // paler rim of the finest sand beside them (chosen: subtle, as they are)
    const wob = valueNoise(xz.mul(2.2), 31).sub(0.5).mul(0.08).add(valueNoise(xz.mul(9), 37).sub(0.5).mul(0.04));
    const mk = W.marks.add(wob), on = smoothstep(0.02, 0.1, W.marks);
    const line = aaBand(mk, 0.315, 0.33).add(aaBand(mk, 0.625, 0.638).mul(0.8)).min(1).mul(on);
    const rim = aaBand(mk, 0.335, 0.36).add(aaBand(mk, 0.642, 0.66).mul(0.8)).min(1).mul(on);
    col = mix(col, col.mul(vec3(0.72, 0.68, 0.64)), line.mul(0.85)).mul(mix(1, 1.12, rim.mul(0.7)));
    // foam the water left on the sand: islands of bubbles with crisp edges on the wet sand, popping (thinning) as they age
    // (rounded islands 5-25 cm, chosen; inside them bubbles of a few millimetres to 2 cm, their rims a little grey)
    const wq = xz.add(vec2(valueNoise(xz.mul(3.1), 61), valueNoise(xz.mul(3.1), 63)).sub(0.5).mul(0.12));
    const fS = mx_worley_noise_float(wq.mul(6.0));
    const amt = W.foam.add(valueNoise(xz.mul(1.3), 41).sub(0.5).mul(0.35)), thS = float(0.5).sub(amt.mul(0.18));
    const isl = smoothstep(thS.add(0.012), thS.sub(0.006), fS).mul(smoothstep(0.55, 0.9, amt));
    const bubS = mx_worley_noise_float(xz.mul(70).add(13.1)), rimS = smoothstep(thS.sub(0.03), thS, fS);
    const stranded = isl.mul(smoothstep(0.004, 0.0008, W.h)).mul(mix(0.6, 1.0, smoothstep(0.08, 0.4, bubS))).mul(mix(1, 0.8, rimS));
    col = mix(col, vec3(0.8, 0.8, 0.78), stranded.mul(0.9)); rough = mix(rough, 0.45, stranded);
    return { col, rough, nW: perturb(normal, nt) };
  }
  const apply = (mat, { col, rough, nW }) => { mat.colorNode = col; mat.roughnessNode = rough; mat.metalnessNode = float(0); mat.normalNode = transformNormalToView(nW); };

  // the land beyond the beach, given its normal: the upland's grass, moss and stones (photographed from above, 15 m), and
  // where it is steep, or low enough for the sea's spray, rock: the cliff photograph projected three ways (a face takes the
  // projection it faces most), banded by its strata, darker and glossy where the sea wets it
  function landShade(n) {
    const p = positionWorld, xz = p.xz, y = p.y;
    const tg = untiled(upland.color, xz.div(15), { seed: 15 }), ng = untiledWith(upland.normal, tg).xyz.mul(2).sub(1);
    const patch = valueNoise(xz.div(41), 17).mul(0.7).add(valueNoise(xz.div(9), 19).mul(0.3));
    // (last summer's grass dead and pale in drifts among the green: chosen)
    const straw = smoothstep(0.5, 0.75, valueNoise(xz.div(6.5), 18).mul(0.6).add(patch.mul(0.4)));
    const grassCol = norm(tg.color.rgb, 'upland', ALBEDO.grass).mul(mix(0.8, 1.15, patch)).mul(mix(vec3(1), vec3(1.6, 1.42, 1.25), straw.mul(0.7)));
    const w0 = abs(n), w4 = w0.mul(w0).mul(w0).mul(w0), ws = w4.div(w4.x.add(w4.y).add(w4.z)), S = 11;
    const tX = untiled(cliff.color, vec2(p.z, y).div(S), { seed: 21 }), tY = untiled(cliff.color, xz.div(S), { seed: 22 }), tZ = untiled(cliff.color, vec2(p.x, y).div(S), { seed: 23 });
    const nX = untiledWith(cliff.normal, tX).xyz.mul(2).sub(1), nY = untiledWith(cliff.normal, tY).xyz.mul(2).sub(1), nZ = untiledWith(cliff.normal, tZ).xyz.mul(2).sub(1);
    // (each projection's map turned into the world: its u, v along the projection's axes, its z along the face's side)
    const sX = n.x.add(1e-4).sign(), sY = n.y.add(1e-4).sign(), sZ = n.z.add(1e-4).sign();
    const rockN = normalize(vec3(nX.z.mul(sX), nX.y, nX.x).mul(ws.x).add(vec3(nY.x, nY.z.mul(sY), nY.y).mul(ws.y)).add(vec3(nZ.x, nZ.y, nZ.z.mul(sZ)).mul(ws.z)).add(n.mul(0.6)));
    const rockRaw = tX.color.rgb.mul(ws.x).add(tY.color.rgb.mul(ws.y)).add(tZ.color.rgb.mul(ws.z));
    // (the strata: beds 30 cm to a metre thick, dipping a little, some harder and paler: chosen)
    const strata = valueNoise(vec2(y.mul(1.6).add(valueNoise(xz.div(30), 31).mul(2.5)), xz.x.mul(0.01)), 33);
    // (the photograph's grey-violet rock warmed toward the scanned cliffs' brown, its moss kept: chosen)
    const rockN0 = norm(rockRaw, 'cliff_face', ALBEDO.rock), rockLum = rockN0.dot(vec3(0.2126, 0.7152, 0.0722));
    const rockCol = mix(vec3(rockLum), rockN0, 0.65).mul(vec3(1.1, 1.0, 0.84)).mul(mix(0.72, 1.16, strata)).mul(mix(0.85, 1.1, valueNoise(xz.div(17), 35)));
    // rock where it is steeper than about 40 degrees, and everywhere within the spray's reach (2.2 m over the tide, ragged)
    const lowR = smoothstep(tide.add(2.6), tide.add(1.6), y.add(valueNoise(xz.div(4), 37).sub(0.5).mul(1.2)));
    // (and along the scanned cliffs' tops, so their rock runs on into the land's: chosen, 3 to 6 m back, ragged)
    const fringe = smoothstep(79.5, 76, abs(p.x).add(valueNoise(xz.div(3), 41).sub(0.5).mul(4))).mul(smoothstep(36, 30, p.z)).mul(0.9);
    const rocky = max(max(smoothstep(0.8, 0.58, n.y), lowR), fringe);
    const wetR = smoothstep(tide.add(1.3), tide.add(0.35), y.add(valueNoise(xz.mul(0.7), 39).sub(0.5).mul(0.5)));
    const col = mix(grassCol, rockCol, rocky).mul(mix(1, 0.5, wetR));
    const rough = mix(mix(0.95, 0.82, rocky), 0.35, wetR);
    return { col, rough, nW: normalize(mix(perturb(n, ng), rockN, rocky)) };
  }

  // ---- the grid's sand: its height and normal from the solver's bed (vertex shader), its moisture from the sand's texture
  const gridGeo = new THREE.BufferGeometry(), gp = new Float32Array(nx * nz * 3), gc = new Float32Array(nx * nz * 2);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const j = k * nx + i; gp.set([origin[0] + (i + 0.5) * dx, 0, origin[1] + (k + 0.5) * dx], j * 3); gc.set([i, k], j * 2); }
  const gi = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let k = 0, q = 0; k < nz - 1; k++) for (let i = 0; i < nx - 1; i++, q += 6) { const a = k * nx + i; gi.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], q); }
  gridGeo.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gridGeo.setAttribute('cell', new THREE.BufferAttribute(gc, 2)); gridGeo.setIndex(new THREE.BufferAttribute(gi, 1));
  gridGeo.boundingBox = new THREE.Box3(new THREE.Vector3(origin[0], -5, origin[1]), new THREE.Vector3(x1, 8, z1)); gridGeo.boundingSphere = gridGeo.boundingBox.getBoundingSphere(new THREE.Sphere());
  // (the solver's bed carries the rocks and the headlands; the sand is drawn from the bed less the rock on it, and where rock
  // stands it is tucked 5 cm under the rock's foot, never stretched up its sides)
  const rockTex = new THREE.DataTexture(gridData.rock, nx, nz, THREE.RedFormat, THREE.FloatType); rockTex.needsUpdate = true;
  const rockAt = (i, k) => textureLoad(rockTex, ivec2(clamp(i, 0, nx - 1), clamp(k, 0, nz - 1))).x;
  const bedAt = (i, k) => { const r = rockAt(i, k); return textureLoad(fields.state, ivec2(clamp(i, 0, nx - 1), clamp(k, 0, nz - 1))).x.sub(r).sub(select(r.greaterThan(0), float(0.05), float(0))); };
  const cell = attribute('cell'), ci = int(cell.x), ck = int(cell.y);
  const gridMat = new THREE.MeshStandardNodeMaterial();
  gridMat.positionNode = vec3(positionLocal.x, bedAt(ci, ck), positionLocal.z);
  const gridNormal = varying(normalize(vec3(bedAt(ci.sub(1), ck).sub(bedAt(ci.add(1), ck)), 2 * dx, bedAt(ci, ck.sub(1)).sub(bedAt(ci, ck.add(1))))));
  const guv = positionWorld.xz.sub(vec2(...origin)).div(vec2(nx * dx, nz * dx));
  const sandTex = texture(fields.sand, guv), surfTex = texture(fields.surf, guv), stateTex = texture(fields.state, guv);
  apply(gridMat, shade({ normal: normalize(gridNormal), wet: { m: sandTex.x, film: sandTex.y, marks: sandTex.z, foam: surfTex.x.mul(0.5), h: stateTex.y } }));
  const grid = new THREE.Mesh(gridGeo, gridMat); grid.receiveShadow = true; grid.castShadow = false; grid.frustumCulled = false;

  // ---- the beach and dunes beyond the grid (and under its rim, where the grid's edge meets it)
  const { nx: tnx, nz: tnz, cell: tc, origin: to } = terrain, th = terrain.heights;
  const terGeo = new THREE.PlaneGeometry((tnx - 1) * tc, (tnz - 1) * tc, tnx - 1, tnz - 1); terGeo.rotateX(-Math.PI / 2);
  const tpos = terGeo.attributes.position;
  const rockA = new Float32Array(tnx * tnz), landA = new Float32Array(tnx * tnz);
  for (let k = 0; k < tnz; k++) for (let i = 0; i < tnx; i++) { const j = k * tnx + i, x = to[0] + i * tc, z = to[1] + k * tc; tpos.setXYZ(j, x, th[j], z); rockA[j] = Math.abs(x) > 75 || rockAboveSand(x, z) > 0.05 ? 1 : 0; landA[j] = landWeight(x, z); }
  terGeo.setAttribute('rock', new THREE.BufferAttribute(rockA, 1)); terGeo.setAttribute('land', new THREE.BufferAttribute(landA, 1));
  terGeo.computeVertexNormals(); terGeo.computeBoundingBox(); terGeo.computeBoundingSphere();
  // sand, or the land beyond it (the shading of both, mixed by how much of the point is land)
  const landed = (mat) => {
    const n = normalize(attribute('normal')), L = attribute('land'), sd = shade({ normal: n }), ld = landShade(n);
    apply(mat, { col: mix(sd.col, ld.col, L), rough: mix(sd.rough, ld.rough, L), nW: normalize(mix(sd.nW, ld.nW, L)) });
  };
  const terMat = new THREE.MeshStandardNodeMaterial();
  landed(terMat);
  // (inside the grid, the grid's own sand is drawn)
  const inside = positionWorld.x.greaterThan(origin[0] + 0.3).and(positionWorld.x.lessThan(x1 - 0.3)).and(positionWorld.z.greaterThan(origin[1] + 0.3)).and(positionWorld.z.lessThan(z1 - 0.3));
  const rockW = attribute('rock');
  terMat.opacityNode = select(inside.and(rockW.lessThan(0.5)), float(0), float(1)); terMat.alphaTest = 0.5;
  const outer = new THREE.Mesh(terGeo, terMat); outer.receiveShadow = true;
  // ---- the far ground round everything, at 8 m, drawn where the near terrain is not (the same shading)
  const F = terrain.far, farGeo = new THREE.PlaneGeometry((F.nx - 1) * F.cell, (F.nz - 1) * F.cell, F.nx - 1, F.nz - 1); farGeo.rotateX(-Math.PI / 2);
  const fpos = farGeo.attributes.position, fland = new Float32Array(F.nx * F.nz);
  for (let k = 0; k < F.nz; k++) for (let i = 0; i < F.nx; i++) { const j = k * F.nx + i, x = F.origin[0] + i * F.cell, z = F.origin[1] + k * F.cell; fpos.setXYZ(j, x, F.heights[j], z); fland[j] = landWeight(x, z); }
  farGeo.setAttribute('land', new THREE.BufferAttribute(fland, 1));
  farGeo.computeVertexNormals(); farGeo.computeBoundingBox(); farGeo.computeBoundingSphere();
  const farMat = new THREE.MeshStandardNodeMaterial();
  landed(farMat);
  const tx1 = to[0] + (tnx - 1) * tc, tz1 = to[1] + (tnz - 1) * tc;
  const inNear = positionWorld.x.greaterThan(to[0] + 2).and(positionWorld.x.lessThan(tx1 - 2)).and(positionWorld.z.greaterThan(to[1] + 2)).and(positionWorld.z.lessThan(tz1 - 2));
  farMat.opacityNode = select(inNear, float(0), float(1)); farMat.alphaTest = 0.5;
  // (the far ground takes no shadows: the sun's map over the whole scene, 4.5 degrees up, reaches a few hundred metres past the
  // camera, and ended on the far ground in a dark slab: chosen)
  const far = new THREE.Mesh(farGeo, farMat); far.receiveShadow = false;
  // (the near terrain's own edge is cut 2 m in, so the far ground overlaps it under its seam and no gap shows)
  const group = new THREE.Group(); group.add(grid, outer, far);
  // the ground's height for the camera (the terrain's, bilinear)
  const heightAt = (x, z) => {
    const fx = (x - to[0]) / tc, fz = (z - to[1]) / tc, i = Math.max(0, Math.min(tnx - 2, Math.floor(fx))), k = Math.max(0, Math.min(tnz - 2, Math.floor(fz))), u = Math.min(1, Math.max(0, fx - i)), v = Math.min(1, Math.max(0, fz - k));
    const h = (a, b) => th[b * tnx + a]; return (h(i, k) * (1 - u) + h(i + 1, k) * u) * (1 - v) + (h(i, k + 1) * (1 - u) + h(i + 1, k + 1) * u) * v;
  };
  return { group, grid, outer, far, U, heightAt };
}
