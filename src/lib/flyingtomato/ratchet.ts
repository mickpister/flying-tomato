import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { bytesToB64, b64ToBytes, utf8 } from "./crypto";
import { childBytes } from "./seed";

type Skipped = { dh: string; n: number; mk: string };

type RatchetState = {
  dhSecret: string;
  dhPublic: string;
  dhRemote: string | null;
  root: string;
  ckSend: string | null;
  ckRecv: string | null;
  ns: number;
  nr: number;
  pn: number;
  skipped: Skipped[];
};

type Packet = { dh: string; pn: number; n: number; nonce: string; ct: string };

const MAX_SKIP = 40;

function kdfRk(root: Uint8Array, dh: Uint8Array): [Uint8Array, Uint8Array] {
  const out = hkdf(sha256, dh, root, utf8ToBytes("allium/dr-rk"), 64);
  return [out.slice(0, 32), out.slice(32)];
}

function kdfCk(ck: Uint8Array): { mk: Uint8Array; next: Uint8Array } {
  return { mk: hmac(sha256, ck, Uint8Array.of(1)), next: hmac(sha256, ck, Uint8Array.of(2)) };
}

function sharedRoot(ourSecret: string, ourPublic: string, theirPublic: string): Uint8Array {
  const shared = x25519.getSharedSecret(hexToBytes(ourSecret), hexToBytes(theirPublic));
  const pubs = [ourPublic, theirPublic].sort();
  return hkdf(sha256, shared, utf8ToBytes(pubs.join("|")), utf8ToBytes("allium/ratchet-root/v1"), 32);
}

function alice(ourSecret: string, ourPublic: string, theirPublic: string): RatchetState {
  const sk = sharedRoot(ourSecret, ourPublic, theirPublic);
  const eph = x25519.keygen();
  const dh = x25519.getSharedSecret(eph.secretKey, hexToBytes(theirPublic));
  const [root, ck] = kdfRk(sk, dh);
  sk.fill(0);
  return {
    dhSecret: bytesToHex(eph.secretKey),
    dhPublic: bytesToHex(eph.publicKey),
    dhRemote: theirPublic,
    root: bytesToHex(root),
    ckSend: bytesToHex(ck),
    ckRecv: null,
    ns: 0,
    nr: 0,
    pn: 0,
    skipped: [],
  };
}

function bob(ourSecret: string, ourPublic: string, theirPublic: string): RatchetState {
  const sk = sharedRoot(ourSecret, ourPublic, theirPublic);
  return {
    dhSecret: ourSecret,
    dhPublic: ourPublic,
    dhRemote: null,
    root: bytesToHex(sk),
    ckSend: null,
    ckRecv: null,
    ns: 0,
    nr: 0,
    pn: 0,
    skipped: [],
  };
}

function dhRatchet(state: RatchetState, remote: string) {
  state.pn = state.ns;
  state.ns = 0;
  state.nr = 0;
  state.dhRemote = remote;
  let [root, ck] = kdfRk(hexToBytes(state.root), x25519.getSharedSecret(hexToBytes(state.dhSecret), hexToBytes(remote)));
  state.root = bytesToHex(root);
  state.ckRecv = bytesToHex(ck);
  const next = x25519.keygen();
  const second = x25519.getSharedSecret(next.secretKey, hexToBytes(remote));
  [root, ck] = kdfRk(hexToBytes(state.root), second);
  state.root = bytesToHex(root);
  state.ckSend = bytesToHex(ck);
  state.dhSecret = bytesToHex(next.secretKey);
  state.dhPublic = bytesToHex(next.publicKey);
}

function skip(state: RatchetState, until: number) {
  if (!state.ckRecv) return;
  if (until - state.nr > MAX_SKIP) throw new Error("The ratchet skipped too far.");
  while (state.nr < until) {
    const { mk, next } = kdfCk(hexToBytes(state.ckRecv));
    state.skipped.push({ dh: state.dhRemote ?? "", n: state.nr, mk: bytesToHex(mk) });
    state.ckRecv = bytesToHex(next);
    state.nr += 1;
    if (state.skipped.length > MAX_SKIP) state.skipped.shift();
  }
}

function encrypt(state: RatchetState, text: string): string {
  if (!state.ckSend || !state.dhPublic) throw new Error("The send chain is not ready.");
  const { mk, next } = kdfCk(hexToBytes(state.ckSend));
  const header = { dh: state.dhPublic, pn: state.pn, n: state.ns };
  state.ns += 1;
  state.ckSend = bytesToHex(next);
  const nonce = randomBytes(12);
  const aad = utf8ToBytes(JSON.stringify(header));
  const ct = gcm(mk, nonce, aad).encrypt(utf8ToBytes(text));
  mk.fill(0);
  const packet: Packet = { ...header, nonce: bytesToHex(nonce), ct: bytesToHex(ct) };
  return `dr1:${bytesToB64(utf8ToBytes(JSON.stringify(packet)))}`;
}

function decrypt(state: RatchetState, payload: string): string {
  if (!payload.startsWith("dr1:")) throw new Error("Not a ratchet letter.");
  const packet = JSON.parse(utf8(b64ToBytes(payload.slice(4)))) as Packet;
  const skipped = state.skipped.findIndex((item) => item.dh === packet.dh && item.n === packet.n);
  if (skipped >= 0) {
    const mk = hexToBytes(state.skipped[skipped].mk);
    state.skipped.splice(skipped, 1);
    return open(mk, packet);
  }
  if (packet.dh !== state.dhRemote) {
    skip(state, packet.pn);
    dhRatchet(state, packet.dh);
  }
  skip(state, packet.n);
  if (!state.ckRecv) throw new Error("The receive chain is not ready.");
  const { mk, next } = kdfCk(hexToBytes(state.ckRecv));
  state.ckRecv = bytesToHex(next);
  state.nr += 1;
  return open(mk, packet);
}

function open(mk: Uint8Array, packet: Packet): string {
  const header = { dh: packet.dh, pn: packet.pn, n: packet.n };
  try {
    return utf8(gcm(mk, hexToBytes(packet.nonce), utf8ToBytes(JSON.stringify(header))).decrypt(hexToBytes(packet.ct)));
  } finally {
    mk.fill(0);
  }
}

function sessions(mnemonic: string, keyring: string, blob: string | undefined): Record<string, RatchetState> {
  if (!blob) return {};
  const key = childBytes(mnemonic, keyring, "allium/ratchet-store/v1");
  try {
    const parsed = JSON.parse(blob) as { nonce: string; ct: string };
    return JSON.parse(utf8(gcm(key, hexToBytes(parsed.nonce)).decrypt(b64ToBytes(parsed.ct)))) as Record<string, RatchetState>;
  } finally {
    key.fill(0);
  }
}

function save(mnemonic: string, keyring: string, map: Record<string, RatchetState>): string {
  const key = childBytes(mnemonic, keyring, "allium/ratchet-store/v1");
  try {
    const nonce = randomBytes(12);
    const ct = gcm(key, nonce).encrypt(utf8ToBytes(JSON.stringify(map)));
    return JSON.stringify({ nonce: bytesToHex(nonce), ct: bytesToB64(ct) });
  } finally {
    key.fill(0);
  }
}

export function sealRatchet(
  mnemonic: string,
  keyring: string,
  blob: string | undefined,
  peer: string,
  ourSecret: string,
  ourPublic: string,
  theirPublic: string,
  text: string,
): { payload: string; blob: string } {
  const map = sessions(mnemonic, keyring, blob);
  const state = map[peer] ?? alice(ourSecret, ourPublic, theirPublic);
  const payload = encrypt(state, text);
  map[peer] = state;
  return { payload, blob: save(mnemonic, keyring, map) };
}

export function openRatchet(
  mnemonic: string,
  keyring: string,
  blob: string | undefined,
  peer: string,
  ourSecret: string,
  ourPublic: string,
  theirPublic: string,
  payload: string,
): { text: string; blob: string } {
  const map = sessions(mnemonic, keyring, blob);
  const state = map[peer] ?? bob(ourSecret, ourPublic, theirPublic);
  const text = decrypt(state, payload);
  map[peer] = state;
  return { text, blob: save(mnemonic, keyring, map) };
}
