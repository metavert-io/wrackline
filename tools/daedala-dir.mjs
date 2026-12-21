// Where Daedala lives: node_modules/daedala (the release package.json pins), or DAEDALA_DIR (absolute, or relative to this
// repository's root) when it is set to a Daedala checkout to work against.
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DAEDALA_DIR = process.env.DAEDALA_DIR ? resolve(ROOT, process.env.DAEDALA_DIR) : resolve(ROOT, 'node_modules/daedala');
if (!existsSync(resolve(DAEDALA_DIR, 'package.json'))) {
  throw new Error(process.env.DAEDALA_DIR ? `Daedala not found at ${DAEDALA_DIR} (DAEDALA_DIR)` : 'Daedala not found: run npm install, or set DAEDALA_DIR to a Daedala checkout (README, "Run it")');
}
const pkg = JSON.parse(readFileSync(resolve(DAEDALA_DIR, 'package.json'), 'utf8'));

// 'daedala' or 'daedala/<subpath>' -> the file its package.json exports, or null for anything else
export function daedalaFile(spec) {
  if (spec !== 'daedala' && !spec.startsWith('daedala/')) return null;
  const key = spec === 'daedala' ? '.' : './' + spec.slice('daedala/'.length);
  const target = pkg.exports?.[key];
  if (!target) throw new Error(`daedala has no export '${key}' (in ${DAEDALA_DIR}/package.json)`);
  return resolve(DAEDALA_DIR, typeof target === 'string' ? target : target.default ?? target.import);
}
