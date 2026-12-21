// Fetch Wrackline's photographed materials and scanned models from their original CC0 sources, and pack them for the page:
//   Poly Haven (polyhaven.com, api.polyhaven.com): every asset CC0 1.0
//   ambientCG (ambientcg.com): every asset CC0 1.0
// Downloads go to assets-src/<source>/<id>/ (a link to the external drive), each asset in its own folder; what the page loads
// goes to web/public/assets/ (also a link there):
//   textures/<name>_color.webp  base colour (sRGB)       textures/<name>_normal.webp  normal (OpenGL: green up)
//   textures/<name>_orm.webp    AO, roughness, metalness  textures/<name>_disp.webp    height, when the table asks
//   models/<name>/...           a Poly Haven glTF as it comes (tools/bake-props.mjs reduces it for the page)
//   atlases/<name>_*.webp       an ambientCG atlas's maps (colour, normal, roughness, opacity)
// and CREDITS.md: every asset with its source page, its authors and its licence.
//
//   node tools/fetch-assets.mjs            everything in tools/assets/*.json
//   node tools/fetch-assets.mjs --only a,b some names
//   node tools/fetch-assets.mjs --force    download and pack again
// Needs ImageMagick (magick) and unzip.
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = ROOT + 'assets-src/', OUT = ROOT + 'web/public/assets/', TABLES = ROOT + 'tools/assets/';
// (both sources ask automated clients for a User-Agent of their own)
const UA = { 'User-Agent': 'wrackline-asset-fetch/1.0' };
const args = process.argv.slice(2), opt = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; }, has = k => args.includes('--' + k);
const getJson = async url => { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); };
const download = async (url, file) => {
  if (existsSync(file) && statSync(file).size > 0 && !has('force')) return;
  mkdirSync(dirname(file), { recursive: true });
  const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
};
const magick = (...a) => execFileSync('magick', a, { stdio: ['ignore', 'ignore', 'inherit'] });
const only = opt('only')?.split(',') ?? null;
const tables = readdirSync(TABLES).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(TABLES + f, 'utf8')));
const want = kind => tables.flatMap(t => Object.entries(t[kind] ?? {}).map(([name, a]) => ({ name, ...a }))).filter(a => !only || only.includes(a.name));
for (const d of ['textures', 'models', 'atlases']) mkdirSync(OUT + d, { recursive: true });

const credits = new Map();
const phInfo = async id => { if (!credits.has('ph:' + id)) { const i = await getJson(`https://api.polyhaven.com/info/${id}`); credits.set('ph:' + id, { source: 'Poly Haven', title: i.name, authors: Object.keys(i.authors ?? {}), url: `https://polyhaven.com/a/${id}` }); } return credits.get('ph:' + id); };
const acgInfo = async id => { if (!credits.has('acg:' + id)) { const d = await getJson(`https://ambientcg.com/api/v2/full_json?id=${id}`), a = d.foundAssets[0]; credits.set('acg:' + id, { source: 'ambientCG', title: a.displayName, authors: ['Lennart Demes (ambientCG)'], url: `https://ambientcg.com/view?id=${id}` }); } return credits.get('acg:' + id); };

// ---- Poly Haven textures
for (const a of want('textures')) {
  const dir = SRC + 'polyhaven/' + a.id + '/';
  const files = await getJson(`https://api.polyhaven.com/files/${a.id}`), at = key => files[key]?.['2k']?.jpg?.url ?? files[key]?.['2k']?.png?.url ?? null;
  const urls = { color: at('Diffuse'), normal: at('nor_gl'), arm: at('arm'), ao: at('AO'), rough: at('Rough'), disp: at('Displacement') };
  if (!urls.color || !urls.normal) throw new Error(`${a.name}: ${a.id} has no 2k diffuse or OpenGL normal map`);
  const local = {};
  for (const [k, url] of Object.entries(urls)) if (url && (k !== 'disp' || a.disp)) { local[k] = dir + url.split('/').pop(); await download(url, local[k]); }
  const S = a.size ?? 2048, R = `${S}x${S}!`, out = OUT + `textures/${a.name}`;
  magick(local.color, '-resize', R, '-quality', '92', out + '_color.webp');
  magick(local.normal, '-resize', R, '-quality', '95', out + '_normal.webp');
  if (local.arm) magick(local.arm, '-resize', R, '-quality', '92', out + '_orm.webp');
  else {
    const ch = (file, fill) => file ? [file, '-resize', R, '-colorspace', 'gray'] : ['-size', `${S}x${S}`, `xc:${fill}`];
    magick(...ch(local.ao, 'white'), ...ch(local.rough, 'gray50'), '-size', `${S}x${S}`, 'xc:black', '-combine', '-quality', '92', out + '_orm.webp');
  }
  if (local.disp) magick(local.disp, '-resize', R, '-colorspace', 'gray', '-depth', '16', out + '_disp.png');
  const c = await phInfo(a.id); console.log(`texture ${a.name.padEnd(14)} ${a.id} ${S}px  (${c.title}, ${c.authors.join(', ')})`);
}

// ---- Poly Haven models: the glTF and its textures as they come, at the table's resolution
for (const a of want('models')) {
  const res = a.res ?? '2k', files = await getJson(`https://api.polyhaven.com/files/${a.id}`), g = files.gltf?.[res]?.gltf;
  if (!g) throw new Error(`${a.name}: ${a.id} has no ${res} glTF`);
  const dir = SRC + 'polyhaven/' + a.id + '/' + res + '/';
  await download(g.url, dir + g.url.split('/').pop());
  for (const [rel, f] of Object.entries(g.include ?? {})) await download(f.url, dir + rel);
  const out = OUT + 'models/' + a.name + '/';
  mkdirSync(out + 'textures', { recursive: true });
  copyFileSync(dir + g.url.split('/').pop(), out + a.name + '.gltf');
  for (const rel of Object.keys(g.include ?? {})) { mkdirSync(dirname(out + rel), { recursive: true }); copyFileSync(dir + rel, out + rel); }
  const c = await phInfo(a.id); console.log(`model   ${a.name.padEnd(14)} ${a.id} ${res}  (${c.title}, ${c.authors.join(', ')})`);
}

// ---- ambientCG atlases and materials (a zip of JPGs: Color, NormalGL, Roughness, Opacity, Displacement, AmbientOcclusion)
for (const a of want('ambientcg')) {
  const res = a.res ?? '2K', dir = SRC + 'ambientcg/' + a.id + '/', zip = dir + `${a.id}_${res}-JPG.zip`;
  await download(`https://ambientcg.com/get?file=${a.id}_${res}-JPG.zip`, zip);
  execFileSync('unzip', ['-o', '-q', zip, '-d', dir + res]);
  const pick = suffix => readdirSync(dir + res).find(f => f.includes(`_${suffix}.`));
  const S = a.size ?? 2048, R = `${S}x${S}!`, out = OUT + (a.atlas ? 'atlases/' : 'textures/') + a.name;
  for (const [suffix, as] of [['Color', 'color'], ['NormalGL', 'normal'], ['Roughness', 'rough'], ['Opacity', 'opacity'], ['AmbientOcclusion', 'ao'], ['Displacement', 'disp']]) {
    const f = pick(suffix); if (!f) continue;
    magick(dir + res + '/' + f, '-resize', R, ...(as === 'color' || as === 'normal' ? [] : ['-colorspace', 'gray']), '-quality', '92', `${out}_${as}.webp`);
  }
  // a material (not an atlas) also gets the packed AO, roughness, metalness map the page's loadMaps reads, as the
  // Poly Haven textures do (no AO: white; metalness: none)
  if (!a.atlas) {
    const ao = pick('AmbientOcclusion'), rough = pick('Roughness');
    const ch = (f, fill) => f ? [dir + res + '/' + f, '-resize', R, '-colorspace', 'gray'] : ['-size', `${S}x${S}`, `xc:${fill}`];
    magick(...ch(ao, 'white'), ...ch(rough, 'gray50'), '-size', `${S}x${S}`, 'xc:black', '-combine', '-quality', '92', `${out}_orm.webp`);
  }
  const c = await acgInfo(a.id); console.log(`ambientCG ${a.name.padEnd(12)} ${a.id} ${res}  (${c.title})`);
}

// ---- CREDITS.md: every asset any table names
const rows = [];
for (const t of tables) {
  for (const [name, a] of Object.entries(t.textures ?? {})) { const c = await phInfo(a.id); rows.push([name, 'photographed material', c]); }
  for (const [name, a] of Object.entries(t.models ?? {})) { const c = await phInfo(a.id); rows.push([name, 'scanned model', c]); }
  for (const [name, a] of Object.entries(t.ambientcg ?? {})) { const c = await acgInfo(a.id); rows.push([name, a.atlas ? 'photographed atlas' : 'photographed material', c]); }
}
writeFileSync(ROOT + 'CREDITS.md', `# Credits

Every photographed material and scanned model in Wrackline is CC0 1.0 (public domain), fetched from its original source by
\`node tools/fetch-assets.mjs\` (the tables in \`tools/assets/\`). Nothing is taken from any other project's repository. The
beach, its sand, water, foam, swash marks, grass, pebbles, the float and the sky are made by Daedala and the page.

| In the page | What | Source | Asset | Authors | Licence |
|---|---|---|---|---|---|
${rows.map(([name, what, c]) => `| ${name} | ${what} | ${c.source} | [${c.title}](${c.url}) | ${c.authors.join(', ')} | CC0 1.0 |`).join('\n')}
`);
console.log(`CREDITS.md: ${rows.length} assets`);
