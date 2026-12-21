// What the page draws from the simulation, packed each frame into textures a vertex shader can read (storage buffers are
// read-write in the solvers' passes, and a vertex shader may only read): per cell of the shallow-water grid
//   state  rgba32float  bed (m), depth (m), velocity x and z (m/s)
//   surf   rgba16float  the surf's foam (0..2), bubbles (0..1.5), stirred sand (0..1), breaking (0..1)
//   roller rgba16float  the roller over the cell: its velocity x and z (m/s), strength 0..1, coverage 0..1
// and the wet sand's own texture (moisture, film, swash marks, the table's depth under the sand).
// Cell (i, k)'s centre is at origin + (i + 0.5, k + 0.5) dx.
import * as THREE from 'three/webgpu';
import { Fn, int, ivec2, vec4, instanceIndex, max, select, textureStore } from 'three/tsl';

export function createFields(renderer, beach) {
  const { swe, sand, grid } = beach, { nx, nz } = grid, NN = nx * nz;
  const make = type => { const t = new THREE.StorageTexture(nx, nz); t.type = type; t.minFilter = t.magFilter = type === THREE.FloatType ? THREE.NearestFilter : THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; return t; };
  const state = make(THREE.FloatType), surf = make(THREE.HalfFloatType), roller = make(THREE.HalfFloatType);
  const pack = Fn(() => {
    const i = int(instanceIndex), x = i.mod(nx), z = i.div(nx), w = swe.watA.element(instanceIndex), h = w.x;
    const u = select(h.greaterThan(1e-4), w.yz.div(max(h, 1e-4)), w.yz.mul(0));
    textureStore(state, ivec2(x, z), vec4(swe.bed.element(instanceIndex), h, u));
    textureStore(surf, ivec2(x, z), swe.surf.buffer.element(instanceIndex));
    textureStore(roller, ivec2(x, z), swe.surf.rollerAt(instanceIndex));
  })().compute(NN);
  return { state, surf, roller, sand: sand.texture, update() { renderer.compute(pack); }, nx, nz, dx: grid.dx, origin: grid.origin };
}
