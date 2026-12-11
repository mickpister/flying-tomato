/**
 * Introduction notes and mail drops, carried by container mailboxes over I2P.
 *
 * A wire item is one JSON object: { v, k, from, to, ts, p, sig }.
 *   k "n"  a note. `p` is a hybrid X25519 + ML-KEM envelope sealed to the recipient, so a container sees only ciphertext.
 *   k "d"  a mail drop. `p` is already an end-to-end envelope made by the message layer.
 * `sig` is the sender's ed25519 signature over everything else, including the recipient, so an item cannot be
 * replayed to someone else. The wire item is striped into 512-byte swarm cells; each cell carries a small
 * work proof so a flood costs the flooder. The recipient reads with a signed request and acknowledges what
 * it has stored, so a lost reply loses nothing.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { LIMITS, canon, isHex, lines, minePow } from "./contract.mjs";
import { isArrayOf, isRecord, keepRead, keepWrite } from "./keep.ts";
import { homeSeeds } from "./seeds.ts";
import { readCell, recover, stripe } from "./swarmcore.mjs";
import { TransportError, ask, query } from "./transport.ts";

export const MAX_WIRE = 48_000;

export type SelfKeys = { edSecret: string; edPub: string; xSecret: string; kemSecret: string };
export type Peer = { edPub: string; xPub: string; kemPub: string; home: string[] };

/** The message layer's own sealer. Injected so this module has no dependency on the app's crypto. */
export type Sealer = {
  seal(plain: string, xPub: string, kemPub: string): unknown;
  open(envelope: unknown, xSecret: string, kemSecret: string): string;
};

export type Item = { kind: "n" | "d"; from: string; ts: number; body: string };

const SEEN_KEY = "flyingtomato.notes.seen.v1";
const ACK_KEY = "flyingtomato.notes.ack.v1";
const isStrings = isArrayOf((v): v is string => typeof v === "string");
const isAckMap = (v: unknown): v is Record<string, string[]> => isRecord(v) && Object.values(v).every(isStrings);

const sigLine = (w: Record<string, unknown>) => `flying-tomato-note-v1|${canon({ ...w, sig: undefined })}`;

function signed(self: SelfKeys, w: Record<string, unknown>): Record<string, unknown> {
  return { ...w, sig: bytesToHex(ed25519.sign(utf8ToBytes(sigLine(w)), hexToBytes(self.edSecret))) };
}

function verifiedWire(raw: unknown, self: SelfKeys): Record<string, unknown> | null {
  try {
    if (!isRecord(raw) || raw.v !== 1 || (raw.k !== "n" && raw.k !== "d") || raw.to !== self.edPub || !isHex(raw.from, 32) || typeof raw.p !== "string") return null;
    if (!ed25519.verify(hexToBytes(String(raw.sig)), utf8ToBytes(sigLine(raw)), hexToBytes(raw.from as string))) return null;
    if (typeof raw.ts !== "number" || Date.now() - raw.ts > LIMITS.mailboxTtlMs || raw.ts - Date.now() > LIMITS.skewMs) return null;
    return raw;
  } catch {
    return null;
  }
}

export type SendResult = { posted: number; asked: number; error?: string };

export async function send(self: SelfKeys, peer: Peer, kind: "n" | "d", payload: string, sealer: Sealer): Promise<SendResult> {
  const p = kind === "n" ? JSON.stringify(sealer.seal(payload, peer.xPub, peer.kemPub)) : payload;
  const wire = signed(self, { v: 1, k: kind, from: self.edPub, to: peer.edPub, ts: Date.now(), p });
  const bytes = utf8ToBytes(JSON.stringify(wire));
  if (bytes.length > MAX_WIRE) throw new TransportError("refused", "That is too large to send through a container mailbox.");
  const cells = stripe(bytes);
  const dests = peer.home.slice(0, 3);
  if (dests.length === 0) throw new TransportError("no-seed", "That person has not said which container reaches them.");
  const rows = await Promise.allSettled(
    dests.map(async (dest) => {
      for (const cell of cells) await ask(dest, "POST", "/v1/mailbox", { to: peer.edPub, cell: bytesToHex(cell), pow: minePow(cell) });
    }),
  );
  const bad = rows.find((row): row is PromiseRejectedResult => row.status === "rejected");
  return { posted: rows.filter((row) => row.status === "fulfilled").length, asked: dests.length, error: bad ? String((bad.reason as Error)?.message ?? bad.reason) : undefined };
}

export type PullResult = { items: Item[]; reached: number; asked: number; error?: string };

export async function pull(self: SelfKeys, sealer: Sealer, dests = homeSeeds()): Promise<PullResult> {
  const out: Item[] = [];
  let reached = 0;
  let error: string | undefined;
  const seen = new Set(keepRead<string[]>(SEEN_KEY, [], isStrings));
  const acks = keepRead<Record<string, string[]>>(ACK_KEY, {}, isAckMap);

  for (const dest of dests) {
    try {
      const ts = Date.now();
      const sig = bytesToHex(ed25519.sign(utf8ToBytes(lines.mailbox(self.edPub, ts)), hexToBytes(self.edSecret)));
      const owed = acks[dest] ?? [];
      const reply = (await ask(dest, "GET", `/v1/mailbox${query({ to: self.edPub, ts, sig, ack: owed.join(",") })}`)) as { cells?: { id: string; cell: string }[] };
      reached += 1;
      acks[dest] = [];

      const groups = new Map<string, { id: string; bytes: Uint8Array }[]>();
      for (const row of reply.cells ?? []) {
        try {
          const bytes = hexToBytes(row.cell);
          const piece = readCell(bytes).id;
          groups.set(piece, [...(groups.get(piece) ?? []), { id: row.id, bytes }]);
        } catch {
          acks[dest]!.push(row.id); // not a cell we can read: clear it
        }
      }
      for (const [piece, cells] of groups) {
        if (seen.has(piece)) {
          acks[dest]!.push(...cells.map((c) => c.id));
          continue;
        }
        const payload = recover(cells.map((c) => c.bytes));
        if (!payload) continue; // the rest of its cells may still be on the way
        acks[dest]!.push(...cells.map((c) => c.id));
        seen.add(piece);
        let wire: Record<string, unknown> | null = null;
        try {
          wire = verifiedWire(JSON.parse(new TextDecoder().decode(payload)), self);
        } catch {
          wire = null;
        }
        if (!wire) continue;
        try {
          const body = wire.k === "n" ? sealer.open(JSON.parse(String(wire.p)), self.xSecret, self.kemSecret) : String(wire.p);
          out.push({ kind: wire.k as "n" | "d", from: String(wire.from), ts: Number(wire.ts), body });
        } catch {
          // sealed for another key, or damaged: it is dropped, and acknowledged above so it does not return
        }
      }
    } catch (err) {
      error = String((err as Error)?.message ?? err);
    }
  }
  keepWrite(SEEN_KEY, [...seen].slice(-1000));
  keepWrite(ACK_KEY, acks);
  return { items: out, reached, asked: dests.length, error: reached ? undefined : error };
}

export const pieceId = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
