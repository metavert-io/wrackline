// A Poly Haven glTF's first mesh (positions, indices, uvs, normals) read straight from its .gltf and .bin (plain Node).
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
export function gltfPositions(file) {
  const g = JSON.parse(readFileSync(file, 'utf8')), prim = g.meshes[0].primitives[0], dir = dirname(file) + '/';
  const bufs = g.buffers.map(b => readFileSync(dir + b.uri));
  const read = (index, T, size) => { const acc = g.accessors[index], view = g.bufferViews[acc.bufferView], buf = bufs[view.buffer]; return new T(buf.buffer, buf.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * size).slice(); };
  const acc = g.accessors[prim.attributes.POSITION], ia = g.accessors[prim.indices];
  return {
    P: read(prim.attributes.POSITION, Float32Array, 3), I: read(prim.indices, ia.componentType === 5125 ? Uint32Array : Uint16Array, 1),
    N: prim.attributes.NORMAL !== undefined ? read(prim.attributes.NORMAL, Float32Array, 3) : null, UV: prim.attributes.TEXCOORD_0 !== undefined ? read(prim.attributes.TEXCOORD_0, Float32Array, 2) : null,
    min: acc.min, max: acc.max,
  };
}
