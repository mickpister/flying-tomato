/**
 * Files between contacts, phone to phone over one I2P stream, with no fixed size cap.
 *
 *   sealing   each file gets its own AES-256-GCM key. Only ciphertext is stored (blobstore.ts) or sent. The chat
 *             letter carries a FileRef: name, type, size, the key and the ciphertext's hash, sealed like any letter.
 *   offering  the sender lets exactly the contact it sent the file to fetch it.
 *   fetching  the receiver opens a "fetch" stream; the sender streams 32 KB chunks; every chunk is acknowledged.
 *   pacing    the sender measures acknowledgements and sizes its window from them: it doubles while acks come back,
 *             grows by one per round past the threshold, and halves when an ack is late. No byte count is fixed;
 *             the path's own speed sets the pace, and the throughput is reported to the screen.
 */
import { gcm } from "@noble/ciphers/aes.js";
import { noteRtt, noteThroughput } from "./bandwidth.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { isHex } from "./contract.mjs";
import { getBlob, putBlob } from "./blobstore.ts";
import { isRecord, keepRead, keepWrite } from "./keep.ts";
import type { Stream } from "./stream.ts";

export const CHUNK = 32 * 1024;
const OFFERS_KEY = "flyingtomato.files.offers.v1";
const STALL_MS = 60_000;

export type FileRef = { v: 1; id: string; name: string; mime: string; size: number; key: string; nonce: string; sha: string };

export function isFileRef(v: unknown): v is FileRef {
  return (
    isRecord(v) &&
    v.v === 1 &&
    isHex(v.id, 16) &&
    typeof v.name === "string" &&
    v.name.length <= 200 &&
    typeof v.mime === "string" &&
    v.mime.length <= 120 &&
    Number.isInteger(v.size) &&
    (v.size as number) >= 0 &&
    isHex(v.key, 32) &&
    isHex(v.nonce, 12) &&
    isHex(v.sha, 32)
  );
}

// ------------------------------------------------------------------ sealing

export async function sealFile(bytes: Uint8Array, name: string, mime: string): Promise<FileRef> {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce).encrypt(bytes);
  const sha = bytesToHex(sha256(ct));
  const ref: FileRef = { v: 1, id: sha.slice(0, 32), name: name.slice(0, 200), mime: (mime || "application/octet-stream").slice(0, 120), size: bytes.length, key: bytesToHex(key), nonce: bytesToHex(nonce), sha };
  await putBlob(ref.id, ct);
  return ref;
}

/** The file's bytes, when its ciphertext is on this phone and checks. Null when it has not arrived. */
export async function openFile(ref: FileRef): Promise<Uint8Array | null> {
  const ct = await getBlob(ref.id);
  if (!ct || bytesToHex(sha256(ct)) !== ref.sha) return null;
  return gcm(hexToBytes(ref.key), hexToBytes(ref.nonce)).decrypt(ct);
}

// ----------------------------------------------------------------- offering

const isOffers = (v: unknown): v is Record<string, string[]> => isRecord(v);

/** The contact (by ed25519 key) this file was sent to may fetch it. */
export function offer(id: string, peerEd: string): void {
  const map = keepRead<Record<string, string[]>>(OFFERS_KEY, {}, isOffers);
  map[id] = [...new Set([...(Array.isArray(map[id]) ? map[id] : []), peerEd])];
  const keys = Object.keys(map);
  if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete map[k];
  keepWrite(OFFERS_KEY, map);
}

export function mayFetch(id: string, peerEd: string): boolean {
  const row = keepRead<Record<string, string[]>>(OFFERS_KEY, {}, isOffers)[id];
  return Array.isArray(row) && row.includes(peerEd);
}

// --------------------------------------------------------------- progress

export type Transfer = { state: "sending" | "receiving" | "done" | "failed"; have: number; of: number; bytesPerSecond: number; window: number; error?: string };
const transfers = new Map<string, Transfer>();

export function transferState(id: string): Transfer | null {
  return transfers.get(id) ?? null;
}

function b64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function unb64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ----------------------------------------------------------------- serving

/** Streams one file to a contact who asked for it, paced by their acknowledgements. Resolves when it is over. */
export async function serve(stream: Stream, id: string, peerEd: string): Promise<boolean> {
  const ct = mayFetch(id, peerEd) ? await getBlob(id) : null;
  if (!ct) {
    stream.send("FT1 none");
    stream.close();
    return false;
  }
  const n = Math.max(1, Math.ceil(ct.length / CHUNK));
  const started = Date.now();
  let window = 4;
  let threshold = 64;
  let next = 0;
  let srtt = 0;
  let acked = 0;
  let lastProgress = Date.now();
  const inflight = new Map<number, number>();
  const lost: number[] = [];
  const done = new Set<number>();
  const row: Transfer = { state: "sending", have: 0, of: n, bytesPerSecond: 0, window };
  transfers.set(id, row);

  const send = (i: number) => {
    inflight.set(i, Date.now());
    stream.send(`FT1 chunk ${i} ${n} ${b64(ct.subarray(i * CHUNK, (i + 1) * CHUNK))}`);
  };
  const pump = () => {
    while (inflight.size < Math.floor(window) && (lost.length || next < n)) {
      const i = lost.length ? (lost.shift() as number) : next++;
      if (!done.has(i)) send(i);
    }
  };

  return new Promise<boolean>((resolve) => {
    let over = false;
    const finish = (ok: boolean, error?: string) => {
      if (over) return;
      over = true;
      clearInterval(timer);
      Object.assign(row, { state: ok ? "done" : "failed", error });
      // a whole file sent is a measurement of this phone's upload (bandwidth.ts picks the router's class from it)
      if (ok) noteThroughput("up", row.bytesPerSecond, ct.length);
      if (srtt) noteRtt(srtt);
      stream.close();
      resolve(ok);
    };
    const timer = setInterval(() => {
      const now = Date.now();
      const rto = Math.max(4000, 3 * srtt);
      let late = false;
      for (const [i, at] of inflight) {
        if (now - at > rto) {
          inflight.delete(i);
          lost.push(i);
          late = true;
        }
      }
      if (late) {
        threshold = Math.max(2, Math.floor(window / 2));
        window = threshold;
        row.window = window;
        pump();
      }
      if (now - lastProgress > STALL_MS) finish(false, "The other phone stopped answering.");
    }, 500);
    stream.listen(
      (line) => {
        if (line === "FT1 done") return finish(acked >= n);
        const m = /^FT1 ack (\d+)$/.exec(line);
        if (!m) return;
        const i = Number(m[1]);
        const at = inflight.get(i);
        if (at === undefined || done.has(i)) return;
        inflight.delete(i);
        done.add(i);
        acked += 1;
        lastProgress = Date.now();
        const sample = Date.now() - at;
        srtt = srtt ? 0.875 * srtt + 0.125 * sample : sample;
        window = Math.min(256, window < threshold ? window + 1 : window + 1 / window);
        Object.assign(row, { have: acked, window: Math.floor(window), bytesPerSecond: Math.round((acked * CHUNK) / Math.max(0.001, (Date.now() - started) / 1000)) });
        pump();
      },
      () => finish(acked >= n, acked >= n ? undefined : "The stream closed early."),
    );
    pump();
  });
}

// ---------------------------------------------------------------- fetching

/** Takes one file over a stream the caller opened, checks it whole, stores it. */
export function receive(stream: Stream, ref: FileRef): Promise<boolean> {
  const chunks: Uint8Array[] = [];
  let have = 0;
  let total = 0;
  const started = Date.now();
  const row: Transfer = { state: "receiving", have: 0, of: Math.max(1, Math.ceil((ref.size + 16) / CHUNK)), bytesPerSecond: 0, window: 0 };
  transfers.set(ref.id, row);
  return new Promise<boolean>((resolve) => {
    let over = false;
    const finish = (ok: boolean, error?: string) => {
      if (over) return;
      over = true;
      Object.assign(row, { state: ok ? "done" : "failed", error });
      if (ok) noteThroughput("down", row.bytesPerSecond, ref.size);
      stream.close();
      resolve(ok);
    };
    stream.listen(
      (line) => {
        if (line === "FT1 none") return finish(false, "The sender no longer has that file.");
        const m = /^FT1 chunk (\d+) (\d+) ([A-Za-z0-9+/=]+)$/.exec(line);
        if (!m) return;
        const i = Number(m[1]);
        const n = Number(m[2]);
        if (!total) {
          total = n;
          row.of = n;
        }
        if (n !== total || i >= n) return finish(false, "The sender's parts did not add up.");
        if (!chunks[i]) {
          chunks[i] = unb64(m[3] as string);
          have += 1;
          Object.assign(row, { have, bytesPerSecond: Math.round((have * CHUNK) / Math.max(0.001, (Date.now() - started) / 1000)) });
        }
        stream.send(`FT1 ack ${i}`);
        if (have < total) return;
        const size = chunks.reduce((sum, c) => sum + c.length, 0);
        const ct = new Uint8Array(size);
        let at = 0;
        for (const c of chunks) {
          ct.set(c, at);
          at += c.length;
        }
        if (bytesToHex(sha256(ct)) !== ref.sha) return finish(false, "The file did not match what the sender sealed.");
        void putBlob(ref.id, ct).then(
          () => {
            stream.send("FT1 done");
            finish(true);
          },
          () => finish(false, "There is no room for that file on this phone."),
        );
      },
      () => finish(false, have ? `The stream closed after ${have} of ${total} parts.` : "The sender's phone did not answer."),
    );
  });
}
