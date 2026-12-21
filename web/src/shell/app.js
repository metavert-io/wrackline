// The page shell: the renderer and its pipeline (the scene pass, a little bloom on the sun's glints, the exposure, tone
// mapping and a dither before the canvas's 8 bits), the camera and its free flight, the panel, the frame loop.
//   const app = await createShell() -> { renderer, scene, camera, post, ui, fly, params, exposure, onFrame(fn(dt)), start(), frame() }
// URL: ?shot hides the interface; ?scale=<pixel ratio>; ?nobloom.
import * as THREE from 'three/webgpu';
import { pass, uniform, vec2, vec4, renderOutput, screenCoordinate, interleavedGradientNoise } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createFly } from './camera.js';
import { createPanel } from './panel.js';

export async function createShell() {
  const q = new URLSearchParams(location.search);
  if (q.has('shot')) document.body.classList.add('shot');
  const renderer = new THREE.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await renderer.init();
  renderer.setPixelRatio(q.has('scale') ? +q.get('scale') : Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 20000);
  const ui = createPanel();

  const exposure = uniform(1);
  const post = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: q.has('nomsaa') ? 0 : 4 });
  // (a camera set to daylight white balance at dawn: the scene's light renders warm, as photographs of it do: chosen)
  const whiteBalance = uniform(new THREE.Vector3(1.07, 1.0, 0.86));
  const col = scenePass.getTextureNode('output'), exposed = vec4(col.rgb.mul(exposure).mul(whiteBalance), 1);
  const bloomPass = bloom(vec4(exposed.rgb.min(12), 1), 0.12, 0.3, 3.2);
  post.outputColorTransform = false;
  const graded = renderOutput(q.has('nobloom') ? exposed : exposed.add(bloomPass));
  const sc = screenCoordinate.xy, dither = interleavedGradientNoise(sc).add(interleavedGradientNoise(sc.add(vec2(47.3, 13.7)))).sub(1).div(255);
  post.outputNode = vec4(graded.rgb.add(dither), graded.a);

  const app = { renderer, scene, camera, post, scenePass, exposure, whiteBalance, ui, params: q, hooks: [], time: { now: 0, dt: 0 } };
  app.onFrame = fn => app.hooks.push(fn);
  app.fly = createFly(camera, renderer.domElement, { groundAt: (x, z) => app.groundAt?.(x, z) ?? -1e9, clearance: 0.12, bounds: 3000 });
  app.fly.speed = 4;
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
  let last = performance.now();
  const frame = async () => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    app.time.dt = dt; app.time.now += dt;
    app.fly.update(dt);
    for (const fn of app.hooks) await fn(dt);
    post.render();
  };
  app.frame = frame;
  let busy = false;
  app.start = () => renderer.setAnimationLoop(async () => { if (busy) return; busy = true; try { await frame(); } finally { busy = false; } });
  window.__app = app;
  return app;
}
