import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** Names the messaging key. It is not a chain address and it is not a spend key. */
export function childHash(edPub: string): string {
  return bytesToHex(sha512(concatBytes(utf8ToBytes("allium/user/v1"), new Uint8Array([0]), hexToBytes(edPub))));
}

export function signChild(edSecretHex: string, statement: string): string {
  return bytesToHex(ed25519.sign(utf8ToBytes(statement), hexToBytes(edSecretHex)));
}

export function verifyChild(edPub: string, statement: string, sigHex: string): boolean {
  if (!statement.includes(childHash(edPub))) return false;
  try {
    return ed25519.verify(hexToBytes(sigHex), utf8ToBytes(statement), hexToBytes(edPub));
  } catch {
    return false;
  }
}