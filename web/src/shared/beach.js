// The beach: one invented stretch of pale sand the morning after a storm, shared by the bakes and the page. Plain JavaScript.
//
// Metres, y up; x along the shore (east +x), z across it, the sea at -z and the dunes at +z; mean sea level y = 0.
// From the sea in: the shelf deepening to 3 m at the grid's rim, an offshore bar 30 m out (its crest 0.75 to 1 m under mean
// sea level, wandering along the shore as storm bars do), the trough behind it, the beach face at 1:20 to the storm's berm
// at about +1 m, the berm's top, and the dunes behind (beach grass on them). A low outcrop of rock at the east end stands in
// the swash, so the up-rush runs round it.
//
// The numbers are chosen (a beach of fine to medium sand and a moderate swell): a bar and trough on a 1:20 face, the
// storm's berm a metre up, the dunes four to six metres.

export const SEA = 0;                       // mean sea level (m)
/** The shallow-water grid: [x0, z0] its corner, size [along, across] (m), cell (m). Its rim (the sea's band) is the
 *  seaward edge, z0, and the side edges where they cross water. */
export const DOMAIN = { origin: [-80, -58], size: [160, 92], cell: 0.25, rim: 7 };   // (wide enough that its side walls are well beyond the shots: chosen)
/** The terrain drawn beyond it (m): the shelf out to sea, the beach along the shore, the dunes inland. */
export const TERRAIN = { origin: [-220, -260], size: [440, 400], cell: 1 };

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
// a smooth value noise (for the bar's wander, the dunes' hummocks), plain JavaScript
function hash(i, j, s) { let h = (i * 374761393 + j * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function noise(x, z, s = 0) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash(i, j, s), hash(i + 1, j, s), u), lerp(hash(i, j + 1, s), hash(i + 1, j + 1, s), u), v);
}
const fbm = (x, z, s, oct = 4) => { let a = 0, w = 0.5, f = 1; for (let k = 0; k < oct; k++) { a += w * (noise(x * f, z * f, s + k) - 0.5); w *= 0.5; f *= 2.03; } return a; };

/** The bar's crest line (z, m) at a place along the shore: about 30 m out, wandering +-4 m over 70 to 110 m. */
export const barZ = x => -30 + 3.2 * Math.sin(x / 17.5 + 0.6) + 1.4 * Math.sin(x / 9.1 - 1.3);

/** The headlands at both ends of the beach: scanned cliffs 92 m long stand along |x| 73 m from the sea (z -61 m) to z 32 m,
 *  their tops about 6.4 m up. The beach between is a pocket beach; the grid's side walls lie inside the rock. (chosen) */
export const HEADLAND = { x: 73, top: 6.4, tip: -61, end: 32 };
/** The coast beyond the beach: from each headland's tip (6 m seaward of the scanned cliffs' ends, so their ends are inside
 *  the rock) the shore runs on as cliffs, then back inland (chosen: 0.6 m in for each metre along past 100 m, wandering
 *  into bays and points a few hundred metres apart). No sand beyond the headlands:
 *  the only beach is the simulated one. */
export const coastZ = ax => HEADLAND.tip - 6 * smooth(98, 80, ax) + 2.5 * Math.sin(ax / 7.3) + 1.5 * (noise(ax / 4, 3.3, 71) - 0.5) + 0.6 * Math.max(0, ax - 100)
  + (6 * (noise(ax / 37, 1.1, 75) - 0.5) + 40 * (noise(ax / 160, 2.7, 76) - 0.5)) * smooth(100, 160, ax);
/** The upland: one rolling, grassy and stony land behind the whole coast, the headlands' tops part of it: 6.4 m up at the
 *  cliffs, rising inland from 40 m behind the shore (2 m in each 100 m) to low hills half a kilometre off (chosen). */
export function uplandAt(x, z) {
  const ax = Math.abs(x), inland = Math.max(0, z - Math.max(HEADLAND.end, coastZ(ax) + 40));
  const rough = 1 + 0.6 * smooth(40, 300, inland);
  return HEADLAND.top + rough * (0.9 * fbm(x / 9, z / 9, 73) + 0.12 * fbm(x / 2.2, z / 2.2, 79)) + 0.02 * inland
    + 14 * smooth(40, 600, inland) * (noise(x / 210, z / 210, 77) - 0.3) + 2.5 * smooth(20, 120, inland) * (noise(x / 55, z / 55, 78) - 0.5);
}
/** The land beyond the beach (m): the upland, cut by the coast's cliffs (their faces wandering a metre or two in buttresses
 *  and gullies, about 70 degrees: chosen), a platform of rock about the low tide's level at their feet (6 to 16 m wide,
 *  strewn with boulders), then the sea floor, 4 m down and deepening. */
export function headlandAt(x, z) {
  const ax = Math.abs(x), cz = coastZ(ax), up = uplandAt(x, z);
  const s = z - cz + 2.2 * (noise(ax / 3.1, z / 7, 91) - 0.5);
  const platW = 6 + 10 * noise(ax / 29, 4.5, 95);
  const plat = -0.75 + 0.45 * fbm(x / 6, z / 6, 93) + 4 * Math.max(0, noise(x / 2.6, z / 2.6, 97) - 0.66) + 2.4 * Math.max(0, noise(x / 1.1, z / 1.1, 98) - 0.72);
  // (the floor deepens as the beach's own shelf does, never shallower than 4.2 m off the platforms: so the two meet)
  const floor = Math.min(-4.2 - 0.012 * Math.max(0, cz - z), -1 - 0.053 * Math.max(0, -20 - z));
  return s >= 0 ? lerp(plat, up, smooth(-0.3, 3.4, s)) : lerp(floor, plat, smooth(-platW - 6, -platW, s));
}
/** How far outside the beach's pocket a point lies (m, roughly; negative inside): the cliffs at |x| 73 m up to z 30 m, and
 *  behind them the dunes' back, closing in a curve to z about 96 m, where they meet the upland. (chosen) */
export function coveOut(x, z) {
  const ax = Math.abs(x) + 4 * (noise(z / 13, 0.5, 101) - 0.5) * smooth(30, 40, z);
  if (z <= 30) return ax - HEADLAND.x - 2.5 * (noise(z / 4.5, 1.5, 105) - 0.5) * smooth(-58, -62, z);   // (ragged past the cliffs' seaward ends)
  const rz = 66 + 10 * (noise(x / 31, 2.5, 103) - 0.5), u = ax / HEADLAND.x, v = (z - 30) / rz;
  return (Math.hypot(u, v) - 1) * Math.min(HEADLAND.x, rz);
}
/** How far rock stands above the sand at a point (the headlands' tops), m; 0 on the beach. */
export const rockAboveSand = (x, z) => Math.abs(x) < HEADLAND.x - 1 ? 0 : Math.max(0, headlandAt(x, z) - beachAt(x, z));

/** The ground's height (m) at a point: the beach and its dunes in the pocket, the land beyond: along the cliffs the land
 *  stands at the pocket's edge (behind the scanned faces); past their ends the dunes climb onto the upland over 18 m. */
export function bedAt(x, z) {
  const ax = Math.abs(x), d = coveOut(x, z);
  if (d < -18) return beachAt(x, z);
  const k = smooth(HEADLAND.end + 4, HEADLAND.end - 2, z), land = headlandAt(x, z);
  if (k >= 1 && ax > HEADLAND.x + 2) return land;
  const sand = beachAt(x, z), back = lerp(sand, land, smooth(-18, 0, d));
  if (k <= 0) return back;
  const side = lerp(sand, ax > HEADLAND.x + 2 ? land : Math.max(sand, land), smooth(-1, 1.5, d));
  return lerp(back, side, k);
}
/** How much of a point is the land beyond the beach (0 sand, 1 land: the upland, its cliffs and their platforms), for the
 *  page's shading. */
export function landWeight(x, z) {
  const ax = Math.abs(x), d = coveOut(x, z), k = smooth(HEADLAND.end + 4, HEADLAND.end - 2, z);
  // (along the cliffs the land's face behind the scans is rock wherever it stands over the sand)
  if (k >= 1) return ax > HEADLAND.x + 2 ? 1 : ax > HEADLAND.x - 1.5 && headlandAt(x, z) > beachAt(x, z) + 0.15 ? 1 : 0;
  // (behind the dunes the grass takes over raggedly, and grows in patches over the back dunes: grey dunes, chosen)
  const rag = d + 9 * (noise(x / 11, z / 11, 109) - 0.5), patches = smooth(0.45, 0.7, noise(x / 9, z / 9, 111)) * smooth(-38, -14, d) * 0.85;
  return lerp(Math.max(smooth(-10, 2, rag), patches), smooth(-1, 1.5, d), k);
}
/** The far ground drawn round everything (m): the same, at 8 m. */
export const FAR = { origin: [-1200, -1300], size: [2400, 2400], cell: 8 };

/** The beach's sand alone (m). */
export function beachAt(x, z) {
  // the beach face, 1:20 through the still waterline at z = 0, wandering a little along the shore (cusps of the storm)
  const shoreShift = 1.2 * Math.sin(x / 13 + 0.4) + 0.6 * fbm(x / 9, 0, 3);
  const zs = z - shoreShift;
  let y = zs / 20;
  // offshore of the face (z < -20) the shelf falls faster, to about 3 m at the rim (z = -58)
  if (zs < -20) y = -1 - (-20 - zs) * 0.053;
  // the trough behind the bar, carved
  y -= 0.42 * Math.exp(-(((zs + 21) / 4.2) ** 2));
  // the bar: a ridge 0.75 m high, 5 m wide (one sigma)
  y += 0.75 * Math.exp(-(((z - barZ(x)) / 5) ** 2));
  // the berm: the face rolls over at about +1.0 m (z = 20) into a gently rising top, then the dune toe at z = 30
  const berm = 1.0 + 0.012 * (zs - 20);
  y = lerp(y, berm, smooth(15, 23, zs));
  // the dunes: rising from z = 30 to four to six metres by z = 48, hummocky, cut by a blowout or two
  const blow = 2.4 * Math.exp(-(((x - 21) / 7) ** 2)) + 1.8 * Math.exp(-(((x + 34) / 5.5) ** 2));   // (two blowouts, chosen)
  const dune = berm + (3.8 + 1.6 * noise(x / 23, 1.7, 7) - blow * smooth(46, 34, zs)) * smooth(29, 50, zs) + 0.9 * fbm(x / 11, z / 11, 11) * smooth(28, 40, zs)
    + 1.8 * fbm(x / 17, z / 17, 13) * smooth(34, 48, zs);
  y = Math.max(y, lerp(y, dune, smooth(27, 33, zs)));
  // small relief everywhere on the dry sand (wind), none under water
  y += 0.04 * fbm(x / 3, z / 3, 21) * smooth(12, 24, zs);
  // sand banked against the cliffs at both ends, highest above the swash (chosen: up to 0.7 m within 5 m of the face)
  y += 0.7 * smooth(63.5, 69, Math.abs(x)) * smooth(-4, 8, zs) * (0.75 + 0.5 * noise(z / 3.7, x / 9, 83));
  // toward the cliffs' inland ends the dunes climb against them to their tops (climbing dunes: chosen, from 14 m before the
  // ends, within 15 m of the faces), burying the ends
  const climb = smooth(56, 71, Math.abs(x)) * smooth(HEADLAND.end - 14, HEADLAND.end + 2, z);
  y = lerp(y, Math.max(y, HEADLAND.top - 0.25 + 0.3 * fbm(x / 7, z / 7, 107)), climb);
  return y;
}

/** The outcrop at the east end: each rock's model, place (x, z: its centre on the ground), turn (radians about y), scale,
 *  and how deep its foot is set (m). The page draws them; the bake rasterises them into the grid as obstacles. */
export const ROCKS = [
  // the headlands: a scanned coastal cliff 92 m long at each end, its length across the shore, its foot in the sea floor
  { model: 'cliff', at: [74, -14], turn: -Math.PI / 2, scale: 1, base: -2.95, headland: true },
  { model: 'cliff', at: [-74, -14], turn: Math.PI / 2, scale: 1, base: -2.95, headland: true },
  { model: 'rock_ledge', at: [47, -4], turn: 0.7, scale: 1.0, sink: 0.35 },
  { model: 'rock_reef', at: [41.5, -9.5], turn: 2.1, scale: 1.15, sink: 0.25 },
  { model: 'rock_reef', at: [53, -11], turn: -0.6, scale: 0.9, sink: 0.25 },
  { model: 'boulder', at: [38.5, -2.0], turn: 1.3, scale: 0.85, sink: 0.3 },
  { model: 'boulder', at: [56, 2.5], turn: -2.2, scale: 1.1, sink: 0.35 },
];

// the talus at each cliff's foot: boulders fallen from the face, biggest close under it, smaller ones strewn out onto the beach
// and into the swash (chosen: 16 a side, 0.8 to 3 m across, half sunk in the sand)
{
  let seed = 913; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (const side of [1, -1]) for (let q = 0; q < 16; q++) {
    const z = -12 + rnd() * 44, out = Math.pow(rnd(), 1.6) * 6.5, x = side * (68.8 - out), big = 1 - out / 6.5;
    ROCKS.push({ model: 'boulder', at: [x, z], turn: rnd() * Math.PI * 2, scale: 0.8 + 2.2 * big * rnd() + 0.3 * rnd(), sink: 0.35 + 0.3 * rnd(), talus: true });
  }
}

/** The story: seconds of the morning shown, the tide rising through them (time-lapsed: chosen, a real tide takes hours to
 *  rise this far), the swell at the rim and the wind. */
export const STORY = {
  seconds: 240,
  tide: { from: -0.35, to: 0.35 },          // (m, mean sea level 0: the flood half of a 1.4 m range, over the story)
  // (chosen: the storm's swell still running the next morning, Hs 1.3 m at the rim in 3 m of water, a 10 s groundswell:
  // big enough that the inner bar's re-formed waves break on the shore as bores half a metre high)
  // (chosen: after a storm the younger swell still carries much of the energy, so the breakers rise and fall along the
  // beach: regular 0.65 of it in the groundswell (Swash's default 0.9), the younger swell spread more (12; Swash's 25))
  swell: { height: 1.3, period: 10, heading: 92, crossing: 40, regular: 0.65, spreading: 12 },   // (Hs at the rim, m; the groundswell's peak period, s; degrees, 90 = straight onshore)
  wind: { speed: 7, heading: 80, fetch: 60000 },                     // (m/s, degrees toward which it blows, m)
  keyframe: 10,                                                      // (s between the bake's saved states)
};
export const tideAt = t => { const s = Math.min(1, Math.max(0, t / STORY.seconds)); return STORY.tide.from + (STORY.tide.to - STORY.tide.from) * (0.5 - 0.5 * Math.cos(Math.PI * s)); };

/** The log and the float, as they lie at dawn (the storm left them): place (x, z), yaw (radians, the log's length from +x
 *  toward +z), density (kg/m^3: driftwood soaked through, chosen 520 as the water-forces checks use; a hollow plastic float,
 *  chosen 120), the float's radius (m). */
export const BODIES = [
  { name: 'log', kind: 'log', at: [-9, 2.2], yaw: 0.35, density: 520 },
  { name: 'float', kind: 'float', at: [7.5, -1.2], radius: 0.15, density: 120 },
];
