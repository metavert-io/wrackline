// The dunes' beach grass and the loose things on the upper beach. Marram (grey-green, in clumps, densest on the dune crests
// and their lee, sparse at the foredune's toe, with last year's straw among it) as Daedala's grass (daedala/nodes/grass:
// clumps round the camera on the GPU, bending in the wind); shells (photographed scallops, ambientCG's atlas, on domed
// cards) and pebbles (daedala/nodes/litter) along the storm's wrack line and over the berm.
import * as THREE from 'three/webgpu';
import { Fn, float, int, ivec2, vec2, vec3, mix, smoothstep, clamp, floor, fract, textureLoad, texture, uv, positionWorld } from 'three/tsl';
import { createGrass } from 'daedala/nodes/grass';
import { scatterLitter, pebbleGeometry } from 'daedala/nodes/litter';
import { valueNoise } from 'daedala/nodes/ground';
import { bedAt } from '../shared/beach.js';

export async function createPlants(app, { terrain, heightAt, grid }) {
  const { renderer } = app;
  // the terrain's height in a compute pass (bilinear by hand: a float texture is not filtered)
  const terTex = new THREE.DataTexture(terrain.heights, terrain.nx, terrain.nz, THREE.RedFormat, THREE.FloatType); terTex.needsUpdate = true;
  const groundTSL = xz => {
    const f = xz.sub(vec2(...terrain.origin)).div(terrain.cell), c = floor(f), t = fract(f), i = int(c.x), k = int(c.y);
    const h = (a, b) => textureLoad(terTex, ivec2(clamp(i.add(a), 0, terrain.nx - 1), clamp(k.add(b), 0, terrain.nz - 1))).x;
    return mix(mix(h(0, 0), h(1, 0), t.x), mix(h(0, 1), h(1, 1), t.x), t.y);
  };
  // marram on the dunes: none below the dune toe (about +1.6 m), clumped, thinner on the steep faces (chosen)
  const grass = createGrass(renderer, {
    ground: groundTSL,
    density: xz => { const y = groundTSL(xz), clump = valueNoise(xz.mul(0.45), 3).mul(0.6).add(valueNoise(xz.mul(1.7), 5).mul(0.4)); return smoothstep(1.7, 2.6, y).mul(smoothstep(0.35, 0.65, clump)).mul(0.95); },
    color: xz => { const n = valueNoise(xz.mul(0.8), 7), straw = smoothstep(0.55, 0.85, valueNoise(xz.mul(2.3), 9)); return mix(mix(vec3(0.115, 0.14, 0.075), vec3(0.16, 0.17, 0.1), n), vec3(0.36, 0.29, 0.15), straw.mul(0.55)); },
    height: xz => mix(0.45, 0.85, valueNoise(xz.mul(0.9), 13)),
    rings: [{ to: 18, spacing: 0.22 }, { to: 55, spacing: 0.55, blades: 3 }, { to: 140, spacing: 1.3, blades: 2 }],
    blades: 6, width: 0.006, spread: 0.09, seed: 4,
  });
  grass.U.wind.value.set(2.2, 0.8);

  // ---- shells and pebbles, from one seeded draw
  const loader = new THREE.TextureLoader(), at = s => loader.loadAsync(`assets/atlases/shells_${s}.webp`);
  const [col, nor, opa, rough] = await Promise.all([at('color'), at('normal'), at('opacity'), at('rough')]);
  col.colorSpace = THREE.SRGBColorSpace; for (const t of [nor, opa, rough]) t.colorSpace = THREE.NoColorSpace;
  const shellMat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 });
  shellMat.colorNode = texture(col, uv()).rgb.mul(0.95); shellMat.opacityNode = texture(opa, uv()).x; shellMat.roughnessNode = texture(rough, uv()).x.mul(0.8).add(0.15);
  shellMat.normalMap = nor;
  // a scallop valve: a domed disc 1 m across (scaled by size), its uvs one cell of the 3 x 3 atlas
  const shellGeo = v => {
    const g = new THREE.CircleGeometry(0.5, 20, 0, Math.PI * 2); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position, u = g.attributes.uv, cx = v % 3, cy = Math.floor(v / 3);
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r2 = x * x + z * z; p.setY(i, 0.16 * (1 - r2 / 0.25)); u.setXY(i, (cx + 0.5 + x * 0.92) / 3, (cy + 0.5 - z * 0.92) / 3); }
    g.computeVertexNormals(); return g;
  };
  const stormZ = x => { let lo = -20, hi = 30; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (bedAt(x, m) < 0.86) lo = m; else hi = m; } return (lo + hi) / 2; };
  const [x0, z0] = grid.origin, w = grid.nx * grid.dx;
  // (along the storm's line most, then over the berm, never where today's swash will reach: chosen)
  const placeBeach = (R, t) => { const x = -64 + R() * 128, along = t % 3 !== 0; const z = along ? stormZ(x) + (R() - 0.4) * 2.2 : stormZ(x) + 1 + R() * 12; return [x, z]; };
  const litter = scatterLitter({
    heightAt, seed: 9,
    sets: [
      { name: 'shells', variants: 9, count: 90, tries: 2000, geometry: shellGeo, material: shellMat, place: placeBeach, size: [0.035, 0.035], lift: 0.004, tilt: [0.5, 0.5] },
      { name: 'pebbles', variants: 6, count: 160, tries: 3000, geometry: v => pebbleGeometry(v + 3, { detail: 2, cuts: v % 2 }), place: placeBeach, size: [0.012, 0.022, 2], sink: [0.25, 0.2], tilt: [0.4, 0.4],
        palette: [{ share: 3, from: [150, 142, 132], to: [205, 198, 186] }, { share: 2, from: [92, 86, 80], to: [140, 128, 112] }, { share: 1, from: [120, 92, 70], to: [170, 130, 96] }] },
    ],
  });
  const group = new THREE.Group(); group.add(grass.group, litter.group);
  return { group, grass, litter, update(camera, t) { grass.update(camera); grass.U.time.value = t; } };
}
