import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Daedala comes from node_modules/daedala, or from DAEDALA_DIR (absolute, or relative to this repository's root) when it is
// set to a Daedala checkout to work against. Either way there is one copy of three, the page's, which Daedala's solvers
// must build their nodes with.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DAEDALA_DIR = process.env.DAEDALA_DIR ? resolve(ROOT, process.env.DAEDALA_DIR) : null;
const daedalaDir = DAEDALA_DIR && {
  name: 'daedala-dir', enforce: 'pre',
  resolveId(id) {
    if (id !== 'daedala' && !id.startsWith('daedala/')) return null;
    const t = JSON.parse(readFileSync(resolve(DAEDALA_DIR, 'package.json'), 'utf8')).exports[id === 'daedala' ? '.' : './' + id.slice(8)];
    if (!t) throw new Error(`daedala has no export for ${id} (in ${DAEDALA_DIR})`);
    return resolve(DAEDALA_DIR, typeof t === 'string' ? t : t.default);
  },
};
// (PORT and PREVIEW_PORT override the ports)
const port = +(process.env.PORT || 4525), previewPort = +(process.env.PREVIEW_PORT || 4526);
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  cacheDir: resolve(ROOT, 'local/vite-cache'),
  plugins: daedalaDir ? [daedalaDir] : [],
  // ('three' itself is three/webgpu, which holds the whole core: the addons' imports of 'three' would load a second copy)
  resolve: { dedupe: ['three', '@dimforge/rapier3d-simd-compat'], alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  server: { host: '127.0.0.1', port, strictPort: true, ...(DAEDALA_DIR ? { fs: { allow: [ROOT, DAEDALA_DIR] } } : {}) },
  preview: { host: '127.0.0.1', port: previewPort, strictPort: true },
  build: { target: 'esnext', chunkSizeWarningLimit: 8000 },
  worker: { format: 'es', plugins: () => (daedalaDir ? [daedalaDir] : []) },
  optimizeDeps: { exclude: ['daedala', '@dimforge/rapier3d-simd-compat'] },
});
