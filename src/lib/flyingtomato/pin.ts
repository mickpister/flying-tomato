import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { openAes, sealAes } from "./crypto";

export type PinVerifier = { salt: string; hash: string; fails: number };

const BOX = "flyingtomato.pin.box.v2";

export function assertPin(pin: string) {
  if (!/^[0-9]{6}$/.test(pin)) throw new Error("The PIN is 6 digits.");
}

function assertPassword(password: string) {
  const text = password.trim();
  if (text.length < 8) throw new Error("The screen password needs at least 8 characters.");
  return text;
}

function lockKey(pin: string, password: string, salt: Uint8Array, pub: Uint8Array): Uint8Array {
  return sha512(concatBytes(utf8ToBytes("flying-tomato-lock-v2"), salt, utf8ToBytes(pin), utf8ToBytes(password), pub)).slice(0, 32);
}

type Box = { v: 2; salt: string; pub: string; nonce: string; ct: string };

function readBox(): Box | null {
  const raw = localStorage.getItem(BOX);
  if (!raw) return null;
  try {
    const box = JSON.parse(raw) as Box;
    if (box.v !== 2 || !box.salt || !box.pub || !box.nonce || !box.ct) return null;
    return box;
  } catch {
    return null;
  }
}

export function hasPinBox(): boolean {
  return readBox() != null;
}

export async function savePinBox(pin: string, password: string, secrets: unknown): Promise<string> {
  assertPin(pin);
  const pass = assertPassword(password);
  const salt = randomBytes(32);
  const pair = secp256k1.keygen();
  pair.secretKey.fill(0);
  const key = lockKey(pin, pass, salt, pair.publicKey);
  try {
    const sealed = sealAes(key, new TextEncoder().encode(JSON.stringify(secrets)));
    const box: Box = { v: 2, salt: bytesToHex(salt), pub: bytesToHex(pair.publicKey), nonce: sealed.nonce, ct: sealed.ct };
    localStorage.setItem(BOX, JSON.stringify(box));
    return bytesToHex(key);
  } finally {
    key.fill(0);
  }
}

function openRaw<T>(key: Uint8Array): T | null {
  const box = readBox();
  if (!box) return null;
  try {
    const plain = openAes(key, box.nonce, box.ct);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

export async function openPinBox<T>(pin: string, password: string): Promise<T | null> {
  if (!/^[0-9]{6}$/.test(pin)) return null;
  const box = readBox();
  if (!box) return null;
  const key = lockKey(pin, password.trim(), hexToBytes(box.salt), hexToBytes(box.pub));
  try {
    return openRaw<T>(key);
  } finally {
    key.fill(0);
  }
}

export function openPinKey<T>(keyHex: string): T | null {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) return null;
  const key = hexToBytes(keyHex);
  try {
    return openRaw<T>(key);
  } finally {
    key.fill(0);
  }
}
