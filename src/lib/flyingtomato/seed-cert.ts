import { ed25519 } from "@noble/curves/ed25519.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

const KEY = "flying-tomato.seed-cert.v1";

export type SeedCert = {
  v: 1;
  role: "seed";
  handle: string;
  nodePub: string;
  dest: string;
  exp: number;
  sig: string;
};

function line(cert: Pick<SeedCert, "handle" | "nodePub" | "dest" | "exp">): Uint8Array {
  return utf8ToBytes(`flying-tomato-seed-v1|${cert.handle}|${cert.nodePub}|${cert.dest}|${cert.exp}`);
}

export function seedCertValid(cert: SeedCert, handle: string): boolean {
  if (cert.v !== 1 || cert.role !== "seed") return false;
  if (cert.handle !== handle) return false;
  if (!Number.isFinite(cert.exp) || cert.exp < Date.now()) return false;
  if (!/^[0-9a-f]{64}$/.test(cert.nodePub) || !/^[0-9a-f]{128}$/.test(cert.sig)) return false;
  if (cert.dest.length < 100 || /@|mailto:|(?:\d{1,3}\.){3}\d{1,3}/.test(cert.dest)) return false;
  try {
    return ed25519.verify(hexToBytes(cert.sig), line(cert), hexToBytes(cert.nodePub));
  } catch {
    return false;
  }
}

export function readSeedCert(): SeedCert | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "null") as SeedCert | null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSeedCert(cert: SeedCert, handle: string) {
  if (!seedCertValid(cert, handle)) throw new Error("That full-node certificate does not check.");
  localStorage.setItem(KEY, JSON.stringify(cert));
}

export function seedExempt(handle: string): boolean {
  const cert = readSeedCert();
  return cert != null && seedCertValid(cert, handle);
}
