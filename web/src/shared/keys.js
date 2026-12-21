// The bake's keyframes: what the page needs to pick the run up at a moment, small enough to fetch. The water (depth, the
// two discharges and the foam it carries) and the sand's surface (moisture, film, swash marks) and ground water as half
// floats, the bed as its change since dawn (half floats: millimetres keep their precision), the wrack as it is. The surf's
// rollers and foam are not kept: the page runs two seconds before it shows a jump, and they form again in that time.
//
// pack(state, grid) -> Uint8Array (a JSON header line, then the arrays); unpack(bytes, grid) -> state for sim.load()
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(v) {
  f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
  if (e <= 0) { if (e < -10) return s; const mm = (m | 0x800000) >> (1 - e); return s | ((mm + 0x1000) >> 13); }
  if (e >= 31) return s | 0x7c00;
  const h = s | (e << 10) | (m >> 13); return (m & 0x1000) ? h + 1 : h;
}
export function fromHalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 5.960464477539063e-8;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}
const half = (a, stride = 1, pick = null) => {
  const n = a.length / stride, k = pick ? pick.length : stride, out = new Uint16Array(n * k);
  for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) out[i * k + c] = toHalf(a[i * stride + (pick ? pick[c] : c)]);
  return out;
};
export function pack(state, grid) {
  const b = state.buffers, n = grid.nx * grid.nz, bedDelta = new Float32Array(n);
  for (let i = 0; i < n; i++) bedDelta[i] = b.bed[i] - grid.bed[i];
  const parts = [['water', half(b.water)], ['sand', half(b.sand, 4, [0, 1, 2])], ['table', half(b.table)], ['bed', half(bedDelta)], ...(b.wrack ? [['wrack', b.wrack]] : [])];
  const head = new TextEncoder().encode(JSON.stringify({ time: state.time, parts: parts.map(([k, a]) => [k, a.constructor.name, a.length]) }) + '\n');
  const out = new Uint8Array(head.length + parts.reduce((t, [, a]) => t + a.byteLength, 0));
  out.set(head); let o = head.length; for (const [, a] of parts) { out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o); o += a.byteLength; }
  return out;
}
export function unpack(bytes, grid) {
  const nl = bytes.indexOf(10), head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, nl))), n = grid.nx * grid.nz, got = {};
  let o = nl + 1;
  for (const [k, type, len] of head.parts) {
    const T = type === 'Uint16Array' ? Uint16Array : Float32Array, size = len * T.BYTES_PER_ELEMENT;
    got[k] = new T(bytes.slice(o, o + size).buffer); o += size;
  }
  const f = a => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i++) out[i] = fromHalf(a[i]); return out; };
  const water = f(got.water), s3 = f(got.sand), table = f(got.table), dbed = f(got.bed), sand = new Float32Array(n * 4), bed = new Float32Array(n);
  for (let i = 0; i < n; i++) { sand[i * 4] = s3[i * 3]; sand[i * 4 + 1] = s3[i * 3 + 1]; sand[i * 4 + 2] = s3[i * 3 + 2]; sand[i * 4 + 3] = water[i * 4] > 0.0003 ? 0 : 100; bed[i] = grid.bed[i] + dbed[i]; }
  // (a cell's depth and discharges below the half float's step stay as they were packed; a cell drier than dry has none)
  return { time: head.time, buffers: { water, sand, table, bed, ...(got.wrack ? { wrack: got.wrack } : {}) } };
}
