import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";

export const CELL = 512;
export const HEADER = 42;
export const BODY = CELL - HEADER;
export const DATA = 4;
export const PARITY = 2;

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
let x = 1;
for (let i = 0; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

function mul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function div(a, b) {
  if (b === 0) throw new Error("The swarm cannot divide by zero.");
  if (a === 0) return 0;
  return EXP[(LOG[a] - LOG[b] + 255) % 255];
}

function coeff(shard, col) {
  if (shard < DATA) return shard === col ? 1 : 0;
  const p = shard - DATA + 1;
  return EXP[((col + 1) * p) % 255];
}

function invert(matrix) {
  const n = matrix.length;
  const m = matrix.map((row, i) => {
    const extra = new Array(n).fill(0);
    extra[i] = 1;
    return row.concat(extra);
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    while (pivot < n && m[pivot][col] === 0) pivot += 1;
    if (pivot === n) throw new Error("These cloves do not rebuild the piece.");
    const hold = m[col];
    m[col] = m[pivot];
    m[pivot] = hold;
    const inv = div(1, m[col][col]);
    for (let j = 0; j < n * 2; j++) m[col][j] = mul(m[col][j], inv);
    for (let row = 0; row < n; row++) {
      if (row === col || m[row][col] === 0) continue;
      const factor = m[row][col];
      for (let j = 0; j < n * 2; j++) m[row][j] ^= mul(factor, m[col][j]);
    }
  }
  return m.map((row) => row.slice(n));
}

function u32(value) {
  return Uint8Array.of((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

function readU32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

export function packFrames(frames) {
  const parts = [Uint8Array.of(frames.length)];
  for (const frame of frames) {
    if (frame.length > 0xffff) throw new Error("A frame does not fit in one clove.");
    parts.push(Uint8Array.of(frame.length >> 8, frame.length & 255), frame);
  }
  return concatBytes(...parts);
}

export function unpackFrames(bytes) {
  const count = bytes[0] ?? 0;
  const frames = [];
  let at = 1;
  for (let i = 0; i < count; i++) {
    const length = ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
    at += 2;
    frames.push(bytes.slice(at, at + length));
    at += length;
  }
  if (at !== bytes.length) throw new Error("The bundled frames did not end cleanly.");
  return frames;
}

function cell(id, payloadLen, stripe, stripes, shard, body) {
  const out = new Uint8Array(CELL);
  out[0] = 0x54;
  out[1] = 1;
  out[2] = shard;
  out[3] = stripe;
  out[4] = stripes;
  out[5] = DATA;
  out.set(u32(payloadLen), 6);
  out.set(id, 10);
  out.set(body.subarray(0, BODY), HEADER);
  return out;
}

export function readCell(bytes) {
  if (bytes.length !== CELL || bytes[0] !== 0x54 || bytes[1] !== 1) throw new Error("This is not a swarm cell.");
  return {
    shard: bytes[2],
    stripe: bytes[3],
    stripes: bytes[4],
    payloadLen: readU32(bytes, 6),
    id: bytesToHex(bytes.subarray(10, 42)),
    body: bytes.subarray(HEADER),
  };
}

export function stripe(payload) {
  const id = sha256(payload);
  const stripes = Math.max(1, Math.ceil(payload.length / (DATA * BODY)));
  const cells = [];
  for (let s = 0; s < stripes; s++) {
    const parts = [];
    for (let i = 0; i < DATA; i++) {
      const start = (s * DATA + i) * BODY;
      const part = new Uint8Array(BODY);
      part.set(payload.subarray(start, start + BODY));
      parts.push(part);
      cells.push(cell(id, payload.length, s, stripes, i, part));
    }
    for (let p = 0; p < PARITY; p++) {
      const parity = new Uint8Array(BODY);
      for (let col = 0; col < BODY; col++) {
        let acc = 0;
        for (let i = 0; i < DATA; i++) acc ^= mul(parts[i][col], coeff(DATA + p, i));
        parity[col] = acc;
      }
      cells.push(cell(id, payload.length, s, stripes, DATA + p, parity));
    }
  }
  return cells;
}

function rebuildStripe(group) {
  const byShard = new Map();
  for (const item of group) if (!byShard.has(item.shard)) byShard.set(item.shard, item.body);
  const data = [];
  for (let i = 0; i < DATA; i++) if (byShard.has(i)) data.push(i);
  if (data.length === DATA) return data.map((i) => byShard.get(i));
  const have = [...byShard.keys()].slice(0, DATA);
  if (have.length < DATA) return null;
  const matrix = have.map((shard) => Array.from({ length: DATA }, (_, col) => coeff(shard, col)));
  const inverse = invert(matrix);
  const parts = Array.from({ length: DATA }, () => new Uint8Array(BODY));
  for (let col = 0; col < BODY; col++) {
    const sample = have.map((shard) => byShard.get(shard)[col]);
    for (let row = 0; row < DATA; row++) {
      let acc = 0;
      for (let k = 0; k < DATA; k++) acc ^= mul(inverse[row][k], sample[k]);
      parts[row][col] = acc;
    }
  }
  return parts;
}

export function recover(cells) {
  if (cells.length === 0) return null;
  const parsed = cells.map(readCell);
  const id = parsed[0].id;
  const stripes = parsed[0].stripes;
  const payloadLen = parsed[0].payloadLen;
  const groups = Array.from({ length: stripes }, () => []);
  for (const item of parsed) {
    if (item.id !== id) continue;
    groups[item.stripe]?.push(item);
  }
  const parts = [];
  for (const group of groups) {
    const rebuilt = rebuildStripe(group);
    if (!rebuilt) return null;
    parts.push(...rebuilt);
  }
  return concatBytes(...parts).subarray(0, payloadLen);
}

export function score(hop) {
  return Math.round(hop.rtt * (1 + hop.loss));
}

export function pickPaths(hops, keep = 3) {
  const ranked = hops.filter((hop) => hop.id && !hop.id.includes(".") && !hop.id.includes("@")).sort((a, b) => score(a) - score(b));
  if (ranked.length === 0) return [];
  const mid = score(ranked[Math.floor(ranked.length / 2)]);
  return ranked.filter((hop) => score(hop) <= Math.max(1, mid) * 3).slice(0, keep);
}

export function rarest(counts, have) {
  const owned = new Set(have);
  let best = null;
  let low = Infinity;
  for (const [id, count] of Object.entries(counts)) {
    if (owned.has(id) || count >= low) continue;
    low = count;
    best = id;
  }
  return best;
}

export function nextRate(kbps, depth) {
  if (depth > 8) return { kbps: Math.max(8, Math.floor(kbps * 0.5)), slow: true };
  if (depth < 2) return { kbps: Math.min(256, Math.ceil(kbps * 1.25)), slow: false };
  return { kbps, slow: false };
}

const buckets = new Map();
const inbox = new Map();

export function takePacked(id, frame, force = false) {
  const list = buckets.get(id) ?? [];
  if (frame) list.push(frame);
  if (list.length === 0) return null;
  if (!force && list.length < 8) {
    buckets.set(id, list);
    return null;
  }
  buckets.set(id, []);
  return packFrames(list);
}

export function ingest(cell) {
  const parsed = readCell(cell);
  const list = inbox.get(parsed.id) ?? [];
  list.push(cell);
  inbox.set(parsed.id, list);
  const payload = recover(list);
  if (!payload) return null;
  inbox.delete(parsed.id);
  return payload;
}
