// What lies on the beach: the rock outcrop at the east end (scanned rocks, wet and darker below the swash's reach), the
// driftwood log and the float (posed each frame from the bake's run: Rapier moved by the water's forces), the wrack (bits
// of weed and shell the water floats and strands: the simulation's tracers, drawn where they are), and the shells and
// pebbles on the upper beach.
import * as THREE from 'three/webgpu';
import { Fn, texture, uv, vec2, vec3, vec4, float, int, ivec2, uniform, positionWorld, positionLocal, attribute, mix, smoothstep, clamp, dot, select, storage, instanceIndex, textureLoad, normalize, sin, cos } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { valueNoise } from 'daedala/nodes/ground';
import { loadMaps } from './sand.js';

const gltf = new GLTFLoader();
const lum = c => dot(c, vec3(0.2126, 0.7152, 0.0722));

// a scanned model's material as a node material, its colour and roughness changed by `look(color, rough)`
function nodeMaterial(src, look) {
  const m = new THREE.MeshStandardNodeMaterial();
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (src[k]) m[k] = src[k];
  m.normalScale = src.normalScale?.clone?.() ?? new THREE.Vector2(1, 1);
  const col = src.map ? texture(src.map, uv()).rgb : vec3(0.5), rough = src.roughnessMap ? texture(src.roughnessMap, uv()).g : float(0.8);
  const r = look(col, rough); m.colorNode = r.color; m.roughnessNode = r.rough; m.metalnessNode = float(0);
  return m;
}
const loadModel = async name => (await gltf.loadAsync(`assets/models/${name}/${name}.gltf`)).scene.getObjectByProperty('type', 'Mesh');

export async function createProps(app, { grid, run, tide, fields }) {
  const group = new THREE.Group();
  // ---- the rocks: darker and glossier below where the swash and its spray reach (chosen: up to 0.8 m over the tide)
  const rockLook = (c, r) => {
    const wet = smoothstep(tide.add(0.85), tide.add(0.25), positionWorld.y.add(valueNoise(positionWorld.xz.mul(1.3), 5).sub(0.5).mul(0.3)));
    return { color: c.mul(mix(1, 0.55, wet)), rough: mix(r, r.mul(0.45), wet) };
  };
  const models = {};
  for (const r of grid.rocks) {
    models[r.model] ??= await loadModel(r.model);
    // (the cliffs' scan is a dark rock in flat light; its face in the low sun's shade takes the sky's light: lifted by half,
    // chosen, so its relief reads and it matches the coast's rock beyond it, and darker still below the swash's reach)
    const look = r.headland ? (c, ro) => { const w = rockLook(c, ro); return { color: w.color.mul(1.5), rough: w.rough }; } : rockLook;
    const src = models[r.model], key = r.headland ? 'wrackCliff' : 'wrack', mesh = new THREE.Mesh(src.geometry, src.userData[key] ??= nodeMaterial(src.material, look));
    mesh.position.set(r.at[0], r.base, r.at[1]); mesh.rotation.y = r.turn; mesh.scale.setScalar(r.scale);
    if (r.headland) mesh.frustumCulled = true;
    mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
  }

  // ---- the log and the float, posed from the bake (bodies.bin: per frame, per body x y z qx qy qz qw)
  const poses = run.posesData, stride = run.poses.stride, pfps = run.poses.fps, nFrames = poses.length / stride;
  const bodies = [];
  for (const [b, k] of run.bodies.map((b, k) => [b, k])) {
    const holder = new THREE.Group(); group.add(holder);
    if (b.kind === 'log') {
      const src = await loadModel('log'), geo = src.geometry.clone();
      geo.translate(-b.meshCentre[0], -b.meshCentre[1], -b.meshCentre[2]);
      // driftwood: the trunk's bark gone, its wood bleached silver-grey by sun and salt, darker where it is wet (chosen)
      const mat = nodeMaterial(src.material, (c, r) => {
        const wet = smoothstep(tide.add(0.18), tide.sub(0.05), positionWorld.y);
        // (bleached driftwood: grey 0.3 to 0.45 in albedo, its grain from the scan's own luminance: chosen)
        const l = lum(c), grey = vec3(1.0, 0.96, 0.9).mul(l.mul(1.6).add(0.16));
        return { color: mix(grey, c, 0.12).mul(mix(1, 0.55, wet)), rough: mix(r.max(0.72), 0.4, wet) };
      });
      const mesh = new THREE.Mesh(geo, mat); mesh.rotation.y = b.yaw; mesh.castShadow = mesh.receiveShadow = true; holder.add(mesh);
    } else {
      // the float: a hard plastic net float, faded orange, scuffed (ambientCG's scratched plastic for its relief)
      const pl = await loadMaps('float_plastic').catch(() => null);
      const mat = new THREE.MeshStandardNodeMaterial({ color: 0xd8532a, roughness: 0.55 });
      if (pl) { mat.normalMap = pl.normal; mat.roughnessMap = pl.orm; }
      const ball = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 48, 32), mat); ball.castShadow = ball.receiveShadow = true;
      const eye = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.009, 10, 24), mat); eye.position.y = b.radius + 0.018; eye.castShadow = true;
      const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, b.radius + 0.03, 0), new THREE.Vector3(0.06, b.radius + 0.02, 0.03), new THREE.Vector3(0.16, b.radius - 0.05, 0.02), new THREE.Vector3(0.27, -0.02, -0.04)]), 24, 0.006, 6), new THREE.MeshStandardNodeMaterial({ color: 0x3c5a4a, roughness: 0.9 }));
      rope.castShadow = true; holder.add(ball, eye, rope);
    }
    bodies.push({ holder, k });
  }
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
  function pose(t) {
    const f = Math.min(nFrames - 1.001, Math.max(0, t * pfps)), i = Math.floor(f), u = f - i;
    for (const { holder, k } of bodies) {
      const a = i * stride + k * 7, b = (i + 1) * stride + k * 7;
      holder.position.set(poses[a] * (1 - u) + poses[b] * u, poses[a + 1] * (1 - u) + poses[b + 1] * u, poses[a + 2] * (1 - u) + poses[b + 2] * u);
      q0.set(poses[a + 3], poses[a + 4], poses[a + 5], poses[a + 6]); q1.set(poses[b + 3], poses[b + 4], poses[b + 5], poses[b + 6]);
      holder.quaternion.slerpQuaternions(q0, q1, u);
    }
  }

  // ---- the wrack: a small frond or a shell fragment at each tracer, lying on the sand, or riding the water when afloat
  const tracers = run.tracers;
  if (tracers) {
    const N = tracers.value.count, T = storage(tracers.value, 'vec4', N).toReadOnly();
    // a frond: a strip 12 to 30 cm long, curled, olive-brown (bladder and serrated wrack, eelgrass: chosen colours)
    const strip = new THREE.PlaneGeometry(1, 1, 6, 1); strip.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.55 });
    const p = T.element(instanceIndex), kind = p.w, len = mix(0.12, 0.3, kind), wid = mix(0.012, 0.03, kind.mul(7.3).fract());
    const yaw = kind.mul(91.7), cy = cos(yaw), sy = sin(yaw);
    const { nx, nz, dx, origin } = fields;
    const ci = int(p.x.sub(origin[0]).div(dx)), ck = int(p.y.sub(origin[1]).div(dx)), st = textureLoad(fields.state, ivec2(clamp(ci, 0, nx - 1), clamp(ck, 0, nz - 1)));
    const lx = positionLocal.x.mul(len), lz = positionLocal.z.mul(wid), curl = sin(positionLocal.x.mul(6.0).add(kind.mul(13))).mul(0.012);
    const afloat = p.z.lessThan(0.5);
    mat.positionNode = vec3(p.x.add(lx.mul(cy)).sub(lz.mul(sy)), st.x.add(select(afloat, st.y, float(0))).add(0.006).add(curl), p.y.add(lx.mul(sy)).add(lz.mul(cy)));
    const tone = kind.mul(17.1).fract();
    mat.colorNode = mix(vec3(0.07, 0.065, 0.03), vec3(0.2, 0.15, 0.06), tone).mul(mix(1, 0.6, select(afloat, float(1), float(0))));
    const wrack = new THREE.InstancedMesh(strip, mat, N); wrack.frustumCulled = false; wrack.castShadow = true; wrack.receiveShadow = true;
    group.add(wrack);
  }
  return { group, pose, bodyPosition: k => bodies[k]?.holder.position };
}
