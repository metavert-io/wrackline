// npm test: checks of the morning as baked (web/public/data, from npm run grid and npm run bake). The solvers' own measured
// checks are Daedala's (its test/physics); these check that this beach's run tells its story:
//   - the grids and every keyframe are there, and the bodies' track covers the whole run;
//   - the swash runs up the beach and soaks it: the water reaches at least 0.6 m above the highest tide, and more than
//     50,000 cells (a sixteenth of a square metre each) are soaked by the end;
//   - the log and the float are lifted and carried at least 4 m up the beach, and lie still on the sand at the end;
//   - the wrack line (the highest tenth of the stranded bits) is higher up the beach at the end than at dawn.
// The thresholds are chosen well inside what the bake measures (README, "The morning, as baked"), so a GPU that rounds
// differently still passes. Exit status 1 when a check fails.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { STORY } from '../web/src/shared/beach.js';

const DATA = new URL('../web/public/data/', import.meta.url).pathname;
let failed = 0, passed = 0;
const check = (name, ok, got) => { if (ok) passed++; else failed++; console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${got === undefined ? '' : `  (${got})`}`); };

for (const f of ['grid.json', 'grid.bin', 'terrain.json', 'terrain.bin', 'far.json', 'far.bin', 'wrack.json', 'run.json', 'bodies.bin']) {
  if (!existsSync(DATA + f)) { console.log(`missing web/public/data/${f}: run npm run grid and npm run bake first`); process.exit(1); }
}
const run = JSON.parse(readFileSync(DATA + 'run.json', 'utf8')), m = run.measured, first = m[0], last = m[m.length - 1];

check('a keyframe every ' + STORY.keyframe + ' s, all on disk', run.keys.length === Math.floor(run.seconds / STORY.keyframe) + 1 && run.keys.every(k => existsSync(DATA + k.file) && statSync(DATA + k.file).size === k.bytes), `${run.keys.length} keyframes`);
check('the bodies\' track covers the run', statSync(DATA + 'bodies.bin').size === (Math.round(run.seconds * run.poses.fps) + 1) * run.poses.stride * 4);

const highest = Math.max(...m.map(x => x.waterTop)), tideTop = Math.max(...m.map(x => x.tide));
check('the swash runs up the beach', highest >= tideTop + 0.6, `water up to ${highest.toFixed(2)} m, highest tide ${tideTop.toFixed(2)} m`);
check('the swash soaks the sand', last.soakedCells > 50000 && last.soakedCells > first.soakedCells, `${last.soakedCells} cells soaked`);

for (const [k, name] of [[0, 'log'], [1, 'float']]) {
  const carried = last.bodies[k][2] - first.bodies[k][2], rose = last.bodies[k][1] - first.bodies[k][1];
  check(`the ${name} is carried up the beach`, carried >= 4 && rose > 0.2, `${carried.toFixed(1)} m up the beach, ${rose.toFixed(2)} m higher`);
  const a = m[m.length - 2].bodies[k], b = last.bodies[k];
  check(`the ${name} lies stranded at the end`, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.25, `moved ${Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]).toFixed(2)} m in the last ${STORY.keyframe} s`);
}
check('the wrack line moves up the beach', last.wrackZ90 > first.wrackZ90, `${first.wrackZ90} -> ${last.wrackZ90} m`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
