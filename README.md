# Wrackline

![Dawn on a pocket beach: wind-rippled pale sand running down to the water, the low sun over the sea through a broken grey-gold cloud deck, the swash glazing the lower beach with the driftwood log on it, and a dark cliffed headland closing the beach on the right](media/wide.jpg)

A pocket beach of pale sand between two cliffed headlands, the morning after a storm, made with
[Daedala](https://github.com/metavert-io/daedala)'s surf solvers and shown live in three.js WebGPU. The storm's swell is
still running: it breaks over the offshore bar, re-forms in the trough and breaks again on the shore. The swash runs up
and back over sand that wets and dries, leaving swash marks and lines of foam. A driftwood log and a plastic float are
lifted, carried, stranded and floated again, and the rising tide moves the wrack line up the beach while the wind's chop
rides the sea beyond the bar. It is kept simple: one beach, its water, its sand, a few rocks, a log and a float.

https://github.com/user-attachments/assets/6d3a3fe0-f48c-46e3-a2d0-91e5dff79193

**See it live** at [demos.metavert.io/wrackline](https://demos.metavert.io/wrackline/), in a browser with WebGPU, and
more about it at [metavert.io/3dweb/wrackline](https://metavert.io/3dweb/wrackline).

**The morning** is a guided tour of the four minutes the bake covers: wide at dawn, into the shore break, low along the
wet sand, overhead of the shoreline and the log, each shot following the swash up the beach as the tide rises.
**Explore** hands you a free camera at any moment of the morning. The water, the surf, the wet sand and the wrack run live
in the page, so the timeline can jump anywhere: the page loads the last keyframe before that moment and runs the water up
to it.

## What is simulated

| What | How |
|---|---|
| The surf zone: the swell breaking over the bar and on the shore, bores and the rollers on them, foam made, carried, gathered and shed, stirred sand | `daedala/solvers/swe`, the shallow-water solver (second order, wetting and drying), with its `surf` (`daedala/solvers/surf`) |
| The swell at the grid's rim, a groundswell with a younger swell crossing it; the open sea beyond the grid, the same sea shoaled out to deeper water so the two meet | `daedala/solvers/swell` (its `open()` draws the open sea) |
| Run-up and backwash; the tide rising (time-lapsed) | `daedala/solvers/swe`, the sea band's level |
| The wet sand: its moisture, the glassy film each swash leaves, the swash marks where the up-rush stops, the ground water under the beach, the sand the swash moves | `daedala/solvers/wetsand` |
| The wind's chop on the sea | `daedala/solvers/windwaves` (FFT cascades on the GPU, from the same JONSWAP spectrum as `daedala/solvers/ocean`) |
| The log and the float, lifted, carried, stranded and floated again | Rapier through `daedala/solvers/rigid`, moved by the water's forces (`daedala/solvers/surf-bodies`); baked, and played back in the page |
| The wrack: bits of weed and shell floated by the water and stranded where it leaves them | this project's tracers on the water's field (`web/src/shared/sim.js`) |

The surf, swell, wet-sand, wind-wave and water-force solvers are Daedala's ports of
[Swash](https://github.com/Zicore/swash) (MIT), and each has measured checks in Daedala's `test/physics`. Among them:

- a dam break's bore lands within 1 % of Stoker's solution;
- a regular swell's run-up on a 1:20 beach comes within 3 % of Hunt's formula (on a 1:30 beach it comes out 20 % over);
- a solitary wave's run-up on a 1:19.85 beach comes within 2 % of Synolakis' measurement;
- a tide's range and lag in a beach's water table come within 0.2 % and 0.003 rad of Nielsen's (1990) solution;
- the chop and the ocean's longer waves together carry the growth law's wave height within 1 %;
- a log on the sand floats off the rising tide within 0.05 mm of Archimedes.

The full list, with the numbers, is in Daedala's CHANGELOG.

Drawn, not simulated:

- the headlands (scanned cliffs, with fallen boulders at their feet);
- the rocky coast beyond them, with rock platforms the swell washes white;
- the grassy upland behind it all;
- the dunes' marram grass, the shells and pebbles;
- the sky and its cloud deck at dawn.

## Daedala features used

- **Solvers:** `daedala/solvers/swe`, `daedala/solvers/surf` (through `swe`), `daedala/solvers/swell`,
  `daedala/solvers/wetsand`, `daedala/solvers/windwaves`, `daedala/solvers/rigid`, `daedala/solvers/surf-bodies`.
- **Page nodes:** `daedala/nodes/sky`, `daedala/nodes/ground`, `daedala/nodes/grass`, `daedala/nodes/litter`,
  `daedala/nodes/sunshadow`.
- **In Node:** `getGpu` for the headless bake, which runs the same simulation code as the page (`web/src/shared/sim.js`).

## Pictures

![The swash spreading over the lower beach as a thin glassy sheet with foam at its edge, the driftwood log lifted in it and the orange float on the sand beyond, the east headland's cliffs and fallen boulders in the distance](media/swash.jpg)

The swash, a minute into the morning: the log lifted in a thin sheet of water, the float stranded beyond it.

![A broken wave rolling up the beach as a band of white water, the wet sand in front of it glazed like a mirror under the cloud deck, the west headland at the left](media/break.jpg)

Into the shore break.

![The cove from the air at dawn, seen over the west headland: the beach and its dunes, the surf lines in the bay, the east headland's cliffs running out to sea and the sun's glitter on the water](media/cove.jpg)

The cove from the air: the headlands, the dunes climbing to the upland, the surf in the bay.

## Run it

Requirements:

- Node 22.18 or newer;
- a GPU with WebGPU, for the bake in Node and for the page (Chrome or Edge 113+, Safari 26+);
- an internet connection the first time, for the CC0 textures and models (Poly Haven and ambientCG); `npm run assets`
  needs ImageMagick (`magick`) and `unzip`.

```sh
npm ci              # Daedala comes from github:metavert-io/daedala
npm run assets      # the CC0 textures and models from their sources: about 220 MB down, 145 MB packed (CREDITS.md)
npm run grid        # the beach's grids, the rocks rasterised into them, the terrain round it, the wrack at dawn (seconds)
npm run bake        # the morning, headless: keyframes every 10 s, the log's and the float's run (1 to 2 minutes)
npm test            # checks that the bake tells the story: run-up, wet sand, the log and float carried and stranded
npm run build       # the page, into web/dist
npm run dev         # http://127.0.0.1:4525/
```

`npm run setup` runs the first three. The bake writes about 36 MB to `web/public/data` (git-ignored), most of it the 25
keyframes, and comes out the same on every run on the same GPU. To work against a Daedala checkout instead of the
installed copy, set `DAEDALA_DIR=/path/to/daedala` for any of these. `BAKE_DATA=web/public/data-next/` bakes into another
folder, which the page loads with `?data=data-next`.

In the page:

- **The morning:** the guided tour. A click on the scene leaves it; **Tour** in the timeline takes it up again.
- **Explore:** drag to look, W A S D to move, E and Q up and down, Shift faster, the wheel for speed.
- **The timeline** at the bottom: play and pause (K), speeds 1x 2x 4x, the shots; click or drag it to go anywhere in the
  morning (the water is caught up from the keyframe before).
- **Address options:**
  - `?view=wide|break|low|overhead|log` holds a shot, and `?go` skips the start screen;
  - `?t=` (story seconds, 0 to 240) starts there, and `?paused` holds it;
  - `?cam=x,y,z,lx,ly,lz` sets the camera;
  - `?shot` hides the interface;
  - `?hide=water,sea,sand,outer,props,plants` leaves those out;
  - `?exp=` fixes the exposure, `?scale=` the pixel ratio;
  - `?nobloom` and `?nomsaa` turn off the bloom and the multisampling;
  - `?data=<folder>` loads another bake's folder.

Tools (they need `npx playwright install chromium` once and the dev server running):

- `npm run shot -- <url> <out.png> [ms]`: a screenshot in headless Chromium.
- `npm run shots -- <out-dir> <spec.json>`: many stills from one load of the page. The spec lists
  `{ name, t, view | cam, fov }`, each a moment and a shot or camera.
- On macOS they start Chromium with `--use-angle=metal`.

## The morning, as baked

These numbers are chosen for the story, each labelled "chosen" where it is set in `web/src/shared/beach.js`:

- **The beach:** a beach of fine to medium sand at 1:20, with an offshore bar 30 m out and the storm's berm a metre up.
- **The swell:** still running after the storm, Hs 1.3 m at the grid's rim in 3 m of water. A 10 s groundswell carries
  0.65 of the energy, and a younger swell crosses it at 40 degrees (spread 12), so the breakers rise and fall along the
  beach.
- **The tide:** the flood from -0.35 to +0.35 m over the four minutes. This is time-lapsed: a real tide takes hours.
- **The wind and light:** a 7 m/s wind for the chop, the sun 4.5 degrees up in the east-south-east, and a camera's
  daylight white balance.

The shallow-water grid is 160 by 92 m at 0.25 m (235,520 cells), stepped at 60 frames a second.

Measured in the bake (`web/public/data/run.json`; `npm test` checks the same, with margins):

- the swash reaches 1.4 m above mean sea level, and about 161,000 cells are soaked by the end;
- the log is lifted off the sand and carried in steps from 2.2 m to 13.2 m up the beach, where it is stranded;
- the float is carried, stranded and floated again, and ends 14.7 m up, near the storm's line;
- the wrack line (the highest tenth of the stranded bits) moves up the beach from 17.9 m to 18.6 m as the tide rises.

## Known limits

- **The shore break:** the solver has bores, not overturning lips, so the broken waves are a lumpy white roll with no
  translucent lip. There is no spray.
- **Foam and wrack:** the foam lace on thin swash is busier than real foam, and the wrack bits are flat strips.
- **Rocks:**
  - their wetness is a height band over the tide, not the solver's;
  - when a bore covers them, a few glassy facets can show at its front;
  - the scanned rocks are drawn at their full detail.
- **The coast beyond the headlands** is drawn, not simulated: its white water is a shading over shallow rock, not surf.
- **The log and the float** are baked: the page plays their run, so they do not answer a different moment's water.
- **Speed:** the page runs the water live, about 235,000 cells at 60 frames a second, so it needs a capable GPU. A jump on
  the timeline takes a few seconds while the water is caught up.

## Credits

The surf zone, the swell at the rim, the wet sand, the wind's chop and the water's forces on the log and the float are
Daedala's solvers, ported from [Swash](https://github.com/Zicore/swash) by Zicore (MIT). Each ported file in Daedala
names what it took, and Swash's licence is in Daedala's THIRD_PARTY_NOTICES.md. Wrackline takes no code and no assets from
Swash, and its beach is its own invention.

The photographed sand, rock and grass, the scanned cliffs, rocks and log, the shells and the float's plastic are CC0, from
Poly Haven and ambientCG (see [CREDITS.md](CREDITS.md)). The water, foam, swash marks, grass, pebbles, the float's shape
and the sky are made by Daedala and the page's shaders.

## Licence

MIT, copyright Metavert LLC: see [LICENSE](LICENSE).

Made with Daedala and Claude Code.
