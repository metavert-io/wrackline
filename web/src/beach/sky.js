// The sky at dawn the morning after the storm: the sun a few degrees up over the sea to the east-south-east, in salt haze
// (Preetham's daylight model, daedala/nodes/sky), under the storm's breaking cloud: a deck of stratocumulus 1.5 km up,
// grey on its shaded undersides and gilded where the low sun lights its edges. One function of a direction gives the sky
// for the dome, for the water's and the wet sand's reflections and for the environment light, so all three agree.
import * as THREE from 'three/webgpu';
import { Fn, vec2, vec3, uniform, normalize, positionWorld, cameraPosition, exp, smoothstep, dot, float, length, fog, max, mix, pow, select, mx_fractal_noise_float } from 'three/tsl';
import { createSkyUniforms, skyRadiance, skyRadianceJS, horizonRadiance } from 'daedala/nodes/sky';
import { sunShadows } from 'daedala/nodes/sunshadow';

// (chosen: the sun 4.5 degrees up toward the east-south-east over the sea; the haze after a storm; the storm's cloud breaking up, two thirds cover)
export const SUN = { elevation: 4.5, azimuth: 50, turbidity: 5.5, rayleigh: 1.5, mie: 0.006, mieG: 0.72 };
export const CLOUD = { height: 1500, cover: 0.66, scale: 2200, drift: [3.5, -1.2] };
export function sunDirection(el = SUN.elevation, az = SUN.azimuth) {
  const e = el * Math.PI / 180, a = az * Math.PI / 180;   // azimuth from +x (east, along the shore) toward -z (out to sea)
  return new THREE.Vector3(Math.cos(e) * Math.cos(a), Math.sin(e), -Math.cos(e) * Math.sin(a)).normalize();
}

export function createSky(app) {
  const { scene, renderer, camera } = app;
  const sunDir = sunDirection();
  const U = createSkyUniforms({ turbidity: SUN.turbidity, rayleigh: SUN.rayleigh, mieCoefficient: SUN.mie, mieDirectionalG: SUN.mieG });
  U.sunDir.value.copy(sunDir);
  const gain = uniform(1), time = uniform(0), cover = uniform(CLOUD.cover);
  const rgb = skyRadianceJS([sunDir.x, sunDir.y + 0.02, sunDir.z], [sunDir.x, sunDir.y, sunDir.z], { turbidity: SUN.turbidity, rayleigh: SUN.rayleigh, mieCoefficient: SUN.mie, mieDirectionalG: SUN.mieG });
  // (the direct beam at 6.5 degrees crosses about eight air masses: gold, red and green far over blue. The sky model's own
  // near-sun radiance gives the hue; chosen: deepened toward a measured low-sun spectrum's (1, 0.74, 0.47))
  void rgb; const sunColor = new THREE.Color(1.0, 0.66, 0.36);
  const sunCol = uniform(sunColor.clone());

  // the sky toward a direction d (unit vector), clouds and all; withSun: the sun's disc too
  const skyColor = (d, withSun = false) => {
    const clear = skyRadiance(d, U).mul(gain);
    // the cloud deck: where the ray meets the plane 1.5 km up, a fractal noise thresholded to the cover; thicker cores
    const up = max(d.y, 0.012), at = d.xz.div(up).mul(CLOUD.height).add(vec2(...CLOUD.drift).mul(time));
    const n = mx_fractal_noise_float(vec3(at.div(CLOUD.scale), 0.3), 5, 2.1, 0.52).mul(0.5).add(0.5);
    const lo = float(1).sub(cover), density = smoothstep(lo, lo.add(0.28), n), thick = smoothstep(lo.add(0.1), lo.add(0.45), n);
    // lit: grey undersides take the sky's light; toward the sun the thin edges glow gold (forward scattering, chosen lobes)
    const toSun = max(dot(d, normalize(U.sunDir)), 0);
    const base = mix(vec3(0.3, 0.29, 0.3), vec3(0.16, 0.155, 0.17), thick).mul(gain).add(sunCol.mul(pow(toSun, 3).mul(0.35)));
    const silver = sunCol.mul(pow(toSun, 6).mul(1.6).add(pow(toSun, 40).mul(5))).mul(float(1).sub(thick.mul(0.85)));
    const gilt = sunCol.mul(0.22).mul(float(1).sub(d.y.mul(4).clamp(0, 1)));   // (lower clouds catch the low sun's light)
    const cloud = base.add(silver).add(gilt.mul(float(1).sub(thick)));
    const fade = smoothstep(0.012, 0.12, d.y);   // (the deck fades into the haze toward the horizon)
    let c = mix(clear, cloud, density.mul(fade).mul(0.96));
    c = c.div(c.div(6).add(1));   // (a soft shoulder over the circumsolar glow, so a frame toward the sun keeps the sea)
    if (withSun) c = c.add(sunCol.mul(smoothstep(0.99994, 0.99998, dot(d, normalize(U.sunDir))).mul(60).mul(float(1).sub(density.mul(0.9)))));
    return c;
  };

  const dome = new THREE.Mesh(new THREE.SphereGeometry(15000, 64, 32), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.material.colorNode = Fn(() => skyColor(normalize(positionWorld.sub(cameraPosition)), true))();
  dome.frustumCulled = false; dome.renderOrder = -10;
  scene.add(dome);

  // the sun's light (its colour from the sky model's direct beam at this elevation)
  const sun = new THREE.DirectionalLight(sunColor, 3.0);
  sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 900 });
  sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.02;
  sun.shadow.shadowNode = sunShadows(sun, { camera, splits: [6, 40], mapSize: 2048, base: { bias: 0.6, slopeBias: 1, normalBias: 1 } });
  scene.add(sun, sun.target);

  // the environment: the same sky above, the sand-coloured ground lit by it below (PMREM of a dome)
  const envScene = new THREE.Scene(), envDome = new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide }));
  envDome.material.colorNode = Fn(() => { const d = normalize(positionWorld); return select(d.y.greaterThan(0), skyColor(d), vec3(0.3, 0.27, 0.22).mul(gain).mul(0.55)); })();
  envScene.add(envDome);
  const pmrem = new THREE.PMREMGenerator(renderer); let envRT = null;
  const updateEnv = () => { envRT = pmrem.fromScene(envScene, 0, 0.1, 400, { size: 256, renderTarget: envRT }); scene.environment = envRT.texture; };
  updateEnv(); scene.environmentIntensity = 1.0;

  // the haze
  const toward = normalize(positionWorld.sub(cameraPosition)), dist = length(positionWorld.sub(cameraPosition));
  const hz = horizonRadiance(toward, U).mul(gain).mul(0.9);
  scene.fogNode = fog(hz.div(hz.div(1.2).add(1)), float(1).sub(exp(dist.mul(-1 / 4500))));   // (chosen: about 13 km of visibility)
  return {
    U, sun, sunDir, sunColor, sunCol, gain, time, cover, dome, skyColor, updateEnv,
    update(t) {
      time.value = t;
      sun.target.position.set(camera.position.x, 0, camera.position.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
    },
  };
}
