import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { broadcastCall, spendKey, transferSolana, type WalletRecord } from "./wallets";

export type Web3Request =
  | { method: "connect"; chain: "eth" | "sol" }
  | { method: "personal_sign"; message: string }
  | { method: "signTypedData_v4"; typedData: string }
  | { method: "eth_sendTransaction"; to: string; value: string; data?: string }
  | { method: "sol_signMessage"; message: string }
  | { method: "sol_signAndSend"; to: string; lamports: string };

type Field = { name: string; type: string };
type TypeMap = Record<string, Field[]>;

const DOMAIN_FIELDS: Field[] = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
  { name: "salt", type: "bytes32" },
];

function messageBytes(hexOrUtf8: string): Uint8Array {
  if (/^0x/i.test(hexOrUtf8)) {
    const body = hexOrUtf8.slice(2);
    if (body.length % 2 !== 0 || (body.length > 0 && !/^[0-9a-fA-F]+$/.test(body))) {
      throw new Error("The hex message is not even hex.");
    }
    return body.length === 0 ? new Uint8Array() : hexToBytes(body);
  }
  return utf8ToBytes(hexOrUtf8);
}

function signDigest(digest: Uint8Array, key: Uint8Array): string {
  const recovered = secp256k1.sign(digest, key, {
    prehash: false,
    lowS: true,
    format: "recovered",
  });
  if (recovered.length !== 65) throw new Error("The signature was not 65 bytes.");
  const out = new Uint8Array(65);
  out.set(recovered.subarray(1), 0);
  out[64] = 27 + recovered[0];
  return `0x${bytesToHex(out)}`;
}

export function signPersonal(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  hexOrUtf8Message: string,
): string {
  if (record.chain !== "eth") throw new Error("personal_sign is only for an Ethereum wallet.");
  const key = spendKey(mnemonic, keyring, record);
  try {
    const body = messageBytes(hexOrUtf8Message);
    const prefix = utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`);
    return signDigest(keccak_256(concatBytes(prefix, body)), key);
  } finally {
    key.fill(0);
  }
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object.`);
  }
  return value as Record<string, unknown>;
}

function readTypes(value: unknown): TypeMap {
  const source = asRecord(value, "types");
  const types: TypeMap = {};
  for (const [name, fields] of Object.entries(source)) {
    if (!Array.isArray(fields)) throw new Error(`Type ${name} is not a field list.`);
    types[name] = fields.map((field) => {
      const item = asRecord(field, `Type ${name}`);
      if (typeof item.name !== "string" || typeof item.type !== "string") {
        throw new Error(`Type ${name} has a bad field.`);
      }
      return { name: item.name, type: item.type };
    });
  }
  return types;
}

function withDomain(types: TypeMap, domain: Record<string, unknown>): TypeMap {
  if (types.EIP712Domain) return types;
  return {
    ...types,
    EIP712Domain: DOMAIN_FIELDS.filter((field) => domain[field.name] != null),
  };
}

function baseType(type: string): string {
  return type.replace(/\[[0-9]*\]/g, "");
}

function isAtomic(type: string): boolean {
  if (type === "address" || type === "bool" || type === "string" || type === "bytes") return true;
  const bytes = type.match(/^bytes(\d+)$/);
  if (bytes) {
    const width = Number(bytes[1]);
    return width >= 1 && width <= 32;
  }
  const integer = type.match(/^u?int(\d*)$/);
  if (!integer) return false;
  const bits = integer[1] ? Number(integer[1]) : 256;
  return bits >= 8 && bits <= 256 && bits % 8 === 0;
}

function findTypeDependencies(
  primaryType: string,
  types: TypeMap,
  results: string[] = [],
): string[] {
  const name = baseType(primaryType);
  if (results.includes(name) || types[name] === undefined) {
    if (types[name] === undefined && !isAtomic(name) && name.length > 0) {
      throw new Error(`No type definition specified: ${name}.`);
    }
    return results;
  }
  results.push(name);
  for (const field of types[name]) findTypeDependencies(field.type, types, results);
  return results;
}

function encodeType(primaryType: string, types: TypeMap): string {
  const deps = findTypeDependencies(primaryType, types).filter((type) => type !== primaryType);
  deps.sort();
  deps.unshift(primaryType);
  let result = "";
  for (const type of deps) {
    const children = types[type];
    if (!children) throw new Error(`No type definition specified: ${type}.`);
    result += `${type}(${children.map((child) => `${child.type} ${child.name}`).join(",")})`;
  }
  return result;
}

function wordUint(value: bigint, bits = 256): Uint8Array {
  if (value < 0n || value >= 1n << BigInt(bits)) throw new Error(`uint${bits} is out of range.`);
  const hex = value.toString(16).padStart(64, "0");
  return hexToBytes(hex);
}

function wordInt(value: bigint, bits: number): Uint8Array {
  const min = -(1n << BigInt(bits - 1));
  const max = (1n << BigInt(bits - 1)) - 1n;
  if (value < min || value > max) throw new Error(`int${bits} is out of range.`);
  return wordUint(value < 0n ? (1n << 256n) + value : value, 256);
}

function asBigint(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("Pass large integers as strings.");
    return BigInt(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^0x[0-9a-fA-F]+$/i.test(trimmed) || /^-?\d+$/.test(trimmed)) return BigInt(trimmed);
  }
  throw new Error("Expected an integer.");
}

function parseHexBytes(value: unknown, label: string): Uint8Array {
  if (typeof value !== "string") throw new Error(`${label} is not hex.`);
  const body = value.trim().replace(/^0x/i, "");
  if (body.length === 0) return new Uint8Array();
  if (!/^[0-9a-fA-F]+$/.test(body) || body.length % 2 !== 0)
    throw new Error(`${label} is not hex.`);
  return hexToBytes(body);
}

function encodeField(type: string, value: unknown, types: TypeMap): Uint8Array {
  const array = type.match(/^(.*)\[(\d*)\]$/);
  if (array) {
    if (!Array.isArray(value)) throw new Error(`${type} is not an array.`);
    const expected = array[2] ? Number(array[2]) : null;
    if (expected != null && value.length !== expected)
      throw new Error(`${type} has the wrong length.`);
    const parts = value.map((item) => encodeField(array[1], item, types));
    return keccak_256(parts.length === 0 ? new Uint8Array() : concatBytes(...parts));
  }
  if (types[type]) {
    return hashStruct(type, asRecord(value, type), types);
  }
  if (type === "string") {
    if (typeof value !== "string") throw new Error("string is not text.");
    return keccak_256(utf8ToBytes(value));
  }
  if (type === "bytes") return keccak_256(parseHexBytes(value, "bytes"));
  const bytes = type.match(/^bytes(\d+)$/);
  if (bytes) {
    const width = Number(bytes[1]);
    const raw = parseHexBytes(value, type);
    if (raw.length !== width) throw new Error(`${type} is not ${width} bytes.`);
    const out = new Uint8Array(32);
    out.set(raw, 0);
    return out;
  }
  if (type === "bool") {
    if (value === true || value === 1 || value === "1" || value === "true") return wordUint(1n);
    if (value === false || value === 0 || value === "0" || value === "false") return wordUint(0n);
    throw new Error("bool is not true or false.");
  }
  if (type === "address") {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
      throw new Error("address is not 20 bytes.");
    }
    const out = new Uint8Array(32);
    out.set(hexToBytes(value.slice(2)), 12);
    return out;
  }
  const integer = type.match(/^(u?)int(\d*)$/);
  if (integer) {
    const bits = integer[2] ? Number(integer[2]) : 256;
    return integer[1] === "u" ? wordUint(asBigint(value), bits) : wordInt(asBigint(value), bits);
  }
  throw new Error(`Unsupported type ${type}.`);
}

function encodeData(
  primaryType: string,
  data: Record<string, unknown>,
  types: TypeMap,
): Uint8Array {
  const fields = types[primaryType];
  if (!fields) throw new Error(`No type definition specified: ${primaryType}.`);
  let encoded = keccak_256(utf8ToBytes(encodeType(primaryType, types)));
  for (const field of fields) {
    if (data[field.name] == null) throw new Error(`Missing ${primaryType}.${field.name}.`);
    encoded = concatBytes(encoded, encodeField(field.type, data[field.name], types));
  }
  return encoded;
}

function hashStruct(
  primaryType: string,
  data: Record<string, unknown>,
  types: TypeMap,
): Uint8Array {
  return keccak_256(encodeData(primaryType, data, types));
}

function typedDigest(typedJson: string): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(typedJson);
  } catch {
    throw new Error("The typed data is not JSON.");
  }
  const body = asRecord(parsed, "The typed data");
  if (typeof body.primaryType !== "string" || body.primaryType.length === 0) {
    throw new Error("The typed data has no primaryType.");
  }
  const domain = asRecord(body.domain, "domain");
  const message = asRecord(body.message, "message");
  const types = withDomain(readTypes(body.types), domain);
  if (!types[body.primaryType])
    throw new Error(`No type definition specified: ${body.primaryType}.`);
  return keccak_256(
    concatBytes(
      new Uint8Array([0x19, 0x01]),
      hashStruct("EIP712Domain", domain, types),
      hashStruct(body.primaryType, message, types),
    ),
  );
}

export function signTypedV4(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  typedJson: string,
): string {
  if (record.chain !== "eth") throw new Error("signTypedData_v4 is only for an Ethereum wallet.");
  const digest = typedDigest(typedJson);
  const key = spendKey(mnemonic, keyring, record);
  try {
    return signDigest(digest, key);
  } finally {
    key.fill(0);
  }
}

export function signSolanaMessage(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  message: Uint8Array,
): Uint8Array {
  if (record.chain !== "sol") throw new Error("This signature is only for a Solana wallet.");
  const key = spendKey(mnemonic, keyring, record);
  try {
    return ed25519.sign(message, key);
  } finally {
    key.fill(0);
  }
}

function parseHexWei(value: string): bigint {
  const body = value.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]+$/.test(body)) throw new Error("value is not a hex wei string.");
  return BigInt(`0x${body}`);
}

function callGas(data: Uint8Array): bigint {
  if (data.length === 0) return 21_000n;
  let gas = 21_000n;
  for (const byte of data) gas += byte === 0 ? 4n : 16n;
  return gas + 80_000n;
}

function transactionHash(note: string): string {
  const found = note.match(/Hash (0x[0-9a-fA-F]{64})/);
  if (!found?.[1]) throw new Error("broadcastCall did not return a transaction hash.");
  return found[1];
}

export async function sendEth(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  tx: { to: string; value: string; data?: string },
): Promise<string> {
  if (record.chain !== "eth") throw new Error("sendEth requires an Ethereum wallet.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(tx.to))
    throw new Error("The destination is not an Ethereum address.");
  const value = parseHexWei(tx.value);
  const data =
    tx.data == null || tx.data === "" || /^0x$/i.test(tx.data)
      ? new Uint8Array()
      : parseHexBytes(tx.data, "data");
  const key = spendKey(mnemonic, keyring, record);
  try {
    const note = await broadcastCall(mnemonic, keyring, record, tx.to, data, value, callGas(data));
    return transactionHash(note);
  } finally {
    key.fill(0);
  }
}

export async function sendSol(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  to: string,
  lamports: bigint,
): Promise<string> {
  if (record.chain !== "sol") throw new Error("sendSol requires a Solana wallet.");
  const key = spendKey(mnemonic, keyring, record);
  try {
    const signature = await transferSolana(mnemonic, keyring, record, to, lamports);
    if (!signature || signature === "No Solana fee.") {
      throw new Error("transferSolana did not return a signature.");
    }
    return signature;
  } finally {
    key.fill(0);
  }
}
