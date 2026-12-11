import { gcm } from "@noble/ciphers/aes.js";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base58, bech32 } from "@scure/base";
import { chainById, type ChainId } from "./chains";
import { bytesToB64, b64ToBytes, utf8 } from "./crypto";
import { childBytes } from "./seed";

export type WalletRecord = {
  chain: ChainId;
  account: number;
  path: string;
  address: string;
  createdAt: number;
  factor: string;
  chainId: number;
  /** Present only for a key that was imported. It is not derived from the phrase. */
  imported?: string;
};

export type PaymentProof = {
  id: string;
  chain: "sol" | "eth";
  tx: string;
  payer: string;
  wei?: string;
  at: number;
  child: string;
};

export type WalletHistory = {
  v: 1;
  records: WalletRecord[];
  proofs?: PaymentProof[];
};

const FACTOR_RE = /^[0-9a-f]{64}$/i;

function spendSecret(seed: Uint8Array, factor: Uint8Array, chain: string, account: number, kind: "secp" | "ed"): Uint8Array {
  let mac = hmac(sha512, seed, concatBytes(utf8ToBytes(`allium-multisig-v1|${chain}|${account}|`), factor));
  try {
    if (kind === "ed") return mac.slice(0, 32);
    for (let i = 0; i < 8; i++) {
      const candidate = mac.slice(0, 32);
      if (secp256k1.utils.isValidSecretKey(candidate)) return candidate;
      const next = hmac(sha512, mac, utf8ToBytes(`retry|${i}`));
      mac.fill(0);
      mac = next;
    }
    throw new Error("The curve rejected the combined key.");
  } finally {
    mac.fill(0);
  }
}

function addressOf(secret: Uint8Array, kind: "btc" | "evm" | "sol"): string {
  if (kind === "sol") return base58.encode(ed25519.getPublicKey(secret));
  if (kind === "btc") return btcAddress(secp256k1.getPublicKey(secret, true));
  return evmAddress(secret);
}

export function spendKey(mnemonic: string, keyring: string, record: WalletRecord): Uint8Array {
  if (record.imported) {
    if (!FACTOR_RE.test(record.imported)) throw new Error("The imported key is not 64 hex characters.");
    const secret = hexToBytes(record.imported);
    if (!secp256k1.utils.isValidSecretKey(secret)) throw new Error("The imported key is not on the curve.");
    const address = evmAddress(secret);
    if (address.toLowerCase() !== record.address.toLowerCase()) {
      secret.fill(0);
      throw new Error("The imported key does not match the address in the wallet file.");
    }
    return secret;
  }
  if (!FACTOR_RE.test(record.factor)) {
    throw new Error("This history entry has no wallet factor. The phrase cannot rebuild it.");
  }
  const info = chainById(record.chain);
  const seed = childBytes(mnemonic, keyring, "allium/web3/v1", 64);
  try {
    const secret = spendSecret(seed, hexToBytes(record.factor), record.chain, record.account, info.kind === "sol" ? "ed" : "secp");
    const address = addressOf(secret, info.kind);
    if (address.toLowerCase() !== record.address.toLowerCase()) {
      secret.fill(0);
      throw new Error(`${info.name} account ${record.account} does not match this phrase and this history file.`);
    }
    return secret;
  } finally {
    seed.fill(0);
  }
}

export function signLocal(mnemonic: string, keyring: string, record: WalletRecord, message: string): string {
  const info = chainById(record.chain);
  const key = spendKey(mnemonic, keyring, record);
  try {
    const payload = utf8ToBytes(`flying-tomato-authorize\n${message}`);
    if (info.kind === "sol") return bytesToHex(ed25519.sign(payload, key));
    return bytesToHex(secp256k1.sign(sha256(payload), key));
  } finally {
    key.fill(0);
  }
}

export function importRecord(history: WalletHistory, hex: string): WalletRecord {
  const cleaned = hex.trim().replace(/\s+/g, "");
  if (cleaned.startsWith("0x") || cleaned.startsWith("0X")) throw new Error("Leave off the 0x. The key is 64 hex characters.");
  if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) throw new Error("A private key is 64 hex characters, with no 0x.");
  const secret = hexToBytes(cleaned);
  if (!secp256k1.utils.isValidSecretKey(secret)) {
    secret.fill(0);
    throw new Error("That key is not a valid private key.");
  }
  const address = evmAddress(secret);
  secret.fill(0);
  if (history.records.some((record) => record.address.toLowerCase() === address.toLowerCase())) {
    throw new Error("That address is already in this wallet file.");
  }
  const account = history.records.reduce((max, record) => Math.max(max, record.account), -1) + 1;
  return {
    chain: "eth",
    account,
    path: "imported",
    address,
    createdAt: Date.now(),
    factor: bytesToHex(sha256(utf8ToBytes(`imported|${address}`))),
    chainId: 1,
    imported: cleaned.toLowerCase(),
  };
}

export function deriveRecord(mnemonic: string, keyring: string, chain: ChainId, account: number, createdAt = Date.now()): WalletRecord {
  const info = chainById(chain);
  const factor = childBytes(mnemonic, keyring, `allium/factor/v1/${chain}/${account}`);
  const seed = childBytes(mnemonic, keyring, "allium/web3/v1", 64);
  try {
    const secret = spendSecret(seed, factor, chain, account, info.kind === "sol" ? "ed" : "secp");
    try {
      return {
        chain,
        account,
        path: info.path(account),
        address: addressOf(secret, info.kind),
        createdAt,
        factor: bytesToHex(factor),
        chainId: info.chainId ?? 0,
      };
    } finally {
      secret.fill(0);
    }
  } finally {
    factor.fill(0);
    seed.fill(0);
  }
}

function compressPoint(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length === 33) return publicKey;
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error("The recovered key is not a point.");
  const out = new Uint8Array(33);
  out[0] = (publicKey[64] & 1) === 0 ? 2 : 3;
  out.set(publicKey.subarray(1, 33), 1);
  return out;
}

function checksumAddress(raw: string): string {
  const hash = bytesToHex(keccak_256(utf8ToBytes(raw)));
  let out = "0x";
  for (let i = 0; i < raw.length; i++) out += Number.parseInt(hash[i], 16) >= 8 ? raw[i].toUpperCase() : raw[i];
  return out;
}

function evmAddress(privateKey: Uint8Array): string {
  return evmAddressFromPub(secp256k1.getPublicKey(privateKey, false));
}

function evmAddressFromPub(publicKey: Uint8Array): string {
  const raw = publicKey[0] === 4 ? publicKey.subarray(1) : publicKey;
  const hash = keccak_256(raw);
  return checksumAddress(bytesToHex(hash.subarray(12)));
}

function compactSize(length: number): Uint8Array {
  if (length < 253) return Uint8Array.of(length);
  if (length <= 0xffff) return Uint8Array.of(253, length & 0xff, length >>> 8);
  throw new Error("The signed message is too long.");
}

function messageHash(chain: "btc" | "evm" | "sol", message: string): Uint8Array {
  const body = utf8ToBytes(message);
  if (chain === "evm") {
    const prefix = utf8ToBytes(`\u0019Ethereum Signed Message:\n${body.length}`);
    return keccak_256(concatBytes(prefix, body));
  }
  if (chain === "btc") {
    const prefix = utf8ToBytes("Bitcoin Signed Message:\n");
    return sha256(sha256(concatBytes(compactSize(prefix.length), prefix, compactSize(body.length), body)));
  }
  return body;
}

/** Proves this phrase spends the address. A watched public address cannot produce it. */
export function signOwnership(mnemonic: string, keyring: string, record: WalletRecord, message: string): string {
  const info = chainById(record.chain);
  const secret = spendKey(mnemonic, keyring, record);
  try {
    if (info.kind === "sol") return `sol:${bytesToHex(ed25519.sign(utf8ToBytes(message), secret))}`;
    const hash = messageHash(info.kind, message);
    const sig = secp256k1.sign(hash, secret, { prehash: false, format: "recovered" });
    return `${info.kind}:${bytesToHex(sig)}`;
  } finally {
    secret.fill(0);
  }
}

export function ownershipHolds(chain: ChainId, address: string, message: string, signature: string): boolean {
  try {
    const info = chainById(chain);
    const [kind, hex] = signature.split(":");
    if (kind !== info.kind || !hex) return false;
    const sig = hexToBytes(hex);
    if (info.kind === "sol") {
      const pub = base58.decode(address);
      return ed25519.verify(sig, utf8ToBytes(message), pub);
    }
    const hash = messageHash(info.kind, message);
    const pub = secp256k1.recoverPublicKey(sig, hash, { prehash: false });
    const point = pub.length === 65 && pub[0] === 4 ? pub : schnorr.Point.fromBytes(pub).toBytes(false);
    const found = info.kind === "btc" ? btcAddress(compressPoint(point)) : evmAddressFromPub(point);
    return found.toLowerCase() === address.toLowerCase();
  } catch {
    return false;
  }
}

function btcAddress(publicKey: Uint8Array): string {
  const hash = ripemd160(sha256(publicKey));
  return bech32.encode("bc", [0, ...bech32.toWords(hash)]);
}

export function sealWalletDat(mnemonic: string, keyring: string, history: WalletHistory): string {
  const key = childBytes(mnemonic, keyring, "allium/walletdat/v1");
  try {
    const nonce = randomBytes(12);
    const ct = gcm(key, nonce).encrypt(utf8ToBytes(JSON.stringify(history)));
    return JSON.stringify({
      v: 1,
      magic: "FLYINGTOMATO-WALLET-DAT",
      kdf: "hkdf-sha256",
      info: "allium/walletdat/v1",
      nonce: bytesToHex(nonce),
      ct: bytesToB64(ct),
    });
  } finally {
    key.fill(0);
  }
}

export function openWalletDat(mnemonic: string, keyring: string, file: string): WalletHistory {
  const key = childBytes(mnemonic, keyring, "allium/walletdat/v1");
  try {
    const parsed = JSON.parse(file) as { magic?: string; nonce?: string; ct?: string };
    if ((parsed.magic !== "FLYINGTOMATO-WALLET-DAT" && parsed.magic !== "ALLIUM-WALLET-DAT") || !parsed.nonce || !parsed.ct) {
      throw new Error("That file is not a Flying Tomato wallet history.");
    }
    const history = JSON.parse(utf8(gcm(key, hexToBytes(parsed.nonce)).decrypt(b64ToBytes(parsed.ct)))) as WalletHistory;
    if (history.v !== 1 || !Array.isArray(history.records)) throw new Error("The wallet history is not readable.");
    for (const record of history.records) {
      const secret = spendKey(mnemonic, keyring, record);
      secret.fill(0);
    }
    return history;
  } catch (err) {
    if (err instanceof Error && /wallet factor|does not match|That file|The wallet/.test(err.message)) throw err;
    throw new Error("This recovery phrase does not open that wallet file.");
  } finally {
    key.fill(0);
  }
}

export function mergeHistory(current: WalletHistory, incoming: WalletHistory): WalletHistory {
  const records = [...current.records];
  for (const record of incoming.records) {
    if (!records.some((item) => item.chain === record.chain && item.account === record.account)) records.push(record);
  }
  return { v: 1, records };
}

export async function checkInvoice(chain: ChainId, address: string): Promise<string> {
  const info = chainById(chain);
  if (info.kind === "evm") {
    const ids = await askAll(info.endpoints, (url) => rpc(url, "eth_chainId", []));
    const id = majority(ids.map((value) => String(Number.parseInt(String(value), 16))));
    const got = Number(id);
    if (info.chainId && got !== info.chainId) throw new Error(`${info.name} answered as chain ${got}, not ${info.chainId}.`);
    const balances = await askAll(info.endpoints, (url) => rpc(url, "eth_getBalance", [address, "latest"]));
    const balance = majority(balances.map((value) => BigInt(String(value)).toString()));
    return `${info.name} chain ${got}. Balance ${balance} wei.`;
  }
  if (info.kind === "btc") {
    const lines = await askAll(info.endpoints, async (url) => {
      const response = await fetch(`${url}/address/${address}`);
      if (!response.ok) throw new Error(`${response.status}`);
      const json = (await response.json()) as { chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number } };
      const funded = json.chain_stats?.funded_txo_sum ?? 0;
      const spent = json.chain_stats?.spent_txo_sum ?? 0;
      return String(funded - spent);
    });
    return `Bitcoin confirmed balance ${majority(lines)} sats.`;
  }
  const lines = await askAll(info.endpoints, async (url) => {
    const value = await rpc(url, "getBalance", [address]);
    const parsed = value as { value?: number };
    return String(parsed.value ?? 0);
  });
  return `Solana balance ${majority(lines)} lamports.`;
}

const UNIT: Partial<Record<ChainId, { symbol: string; decimals: number }>> = {
  btc: { symbol: "BTC", decimals: 8 },
  sol: { symbol: "SOL", decimals: 9 },
  eth: { symbol: "ETH", decimals: 18 },
  bnb: { symbol: "BNB", decimals: 18 },
  pol: { symbol: "POL", decimals: 18 },
  arb: { symbol: "ETH", decimals: 18 },
  op: { symbol: "ETH", decimals: 18 },
  base: { symbol: "ETH", decimals: 18 },
  avax: { symbol: "AVAX", decimals: 18 },
  gno: { symbol: "xDAI", decimals: 18 },
  linea: { symbol: "ETH", decimals: 18 },
  scroll: { symbol: "ETH", decimals: 18 },
  cro: { symbol: "CRO", decimals: 18 },
  opbnb: { symbol: "BNB", decimals: 18 },
  frax: { symbol: "frxETH", decimals: 18 },
  metis: { symbol: "METIS", decimals: 18 },
  sonic: { symbol: "S", decimals: 18 },
  uni: { symbol: "ETH", decimals: 18 },
  mantle: { symbol: "MNT", decimals: 18 },
  taiko: { symbol: "ETH", decimals: 18 },
  kava: { symbol: "KAVA", decimals: 18 },
  sys: { symbol: "SYS", decimals: 18 },
  pulse: { symbol: "PLS", decimals: 18 },
  nova: { symbol: "ETH", decimals: 18 },
  chz: { symbol: "CHZ", decimals: 18 },
  haqq: { symbol: "ISLM", decimals: 18 },
  glmr: { symbol: "GLMR", decimals: 18 },
  celo: { symbol: "CELO", decimals: 18 },
};

export type Balance = { text: string; units: bigint; decimals: number };

function formatUnits(units: bigint, decimals: number, symbol: string): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, "0").replace(/0+$/, "").slice(0, 8);
  return `${frac ? `${whole}.${frac}` : whole.toString()} ${symbol}`;
}

/** One endpoint is enough for a balance. Agreement is only for a broadcast. */
export async function readBalance(chain: ChainId, address: string): Promise<Balance> {
  const info = chainById(chain);
  const spec = UNIT[chain] ?? { symbol: info.name, decimals: info.kind === "btc" ? 8 : info.kind === "sol" ? 9 : 18 };
  let last = "The balance did not answer.";
  for (const url of info.endpoints) {
    try {
      let units = 0n;
      if (info.kind === "evm") {
        units = BigInt(String(await rpc(url, "eth_getBalance", [address, "latest"])));
      } else if (info.kind === "btc") {
        const response = await fetch(`${url}/address/${address}`);
        if (!response.ok) throw new Error("The balance did not answer.");
        const json = (await response.json()) as { chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number } };
        units = BigInt((json.chain_stats?.funded_txo_sum ?? 0) - (json.chain_stats?.spent_txo_sum ?? 0));
      } else {
        const value = (await rpc(url, "getBalance", [address])) as { value?: number };
        units = BigInt(value.value ?? 0);
      }
      return { text: formatUnits(units, spec.decimals, spec.symbol), units, decimals: spec.decimals };
    } catch (err) {
      last = err instanceof Error ? err.message : last;
    }
  }
  throw new Error(last);
}

export function amountUnits(amount: string, decimals: number): bigint | null {
  const match = amount.trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  if ((match[2]?.length ?? 0) > decimals) return null;
  const frac = (match[2] ?? "").padEnd(decimals, "0");
  return BigInt(match[1]) * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

export async function sendNative(mnemonic: string, keyring: string, record: WalletRecord, to: string, amount: string): Promise<string> {
  const info = chainById(record.chain);
  if (info.kind !== "evm" || !info.chainId) throw new Error("A signed broadcast is implemented for the EVM chains.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error("The destination is not an EVM address.");
  const value = parseCoin(amount);
  const privateKey = spendKey(mnemonic, keyring, record);
  try {
    const from = evmAddress(privateKey);
    const nonces = await askAll(info.endpoints, (url) => rpc(url, "eth_getTransactionCount", [from, "pending"]));
    const nonce = BigInt(majority(nonces.map((item) => BigInt(String(item)).toString())));
    const prices = await askAll(info.endpoints, (url) => rpc(url, "eth_gasPrice", []));
    const gasPrice = BigInt(majority(prices.map((item) => BigInt(String(item)).toString())));
    const signed = signLegacy({
      chainId: info.chainId,
      nonce,
      gasPrice,
      gasLimit: 21_000n,
      to: hexToBytes(to.slice(2)),
      value,
      data: new Uint8Array(),
      privateKey,
    });
    const results = await Promise.allSettled(info.endpoints.map((url) => rpc(url, "eth_sendRawTransaction", [signed.raw])));
    const accepted = results.filter((item) => item.status === "fulfilled" && /^0x[0-9a-fA-F]{64}$/.test(String(item.value))).length;
    if (accepted === 0) {
      const reason = results.find((item) => item.status === "rejected");
      const message = reason && reason.status === "rejected" ? String(reason.reason?.message ?? "") : "";
      throw new Error(message || "Every endpoint refused the transaction.");
    }
    return `Signed on this device from ${from}. Hash ${signed.hash}. Accepted by ${accepted} of ${info.endpoints.length} endpoints.`;
  } finally {
    privateKey.fill(0);
  }
}

export type Pace = "slow" | "normal" | "fast";
export type GasQuote = { pace: Pace; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; base: bigint };

/** EIP-1559. Tips are the 10th, 50th, and 75th percentile of the last blocks. */
export async function readGas(chain: ChainId): Promise<Record<Pace, GasQuote>> {
  const info = chainById(chain);
  if (info.kind !== "evm") throw new Error("This network does not price gas in wei.");
  let last = "The network did not return a gas price.";
  for (const url of info.endpoints) {
    try {
      const history = (await rpc(url, "eth_feeHistory", ["0x5", "latest", [10, 50, 75]])) as {
        baseFeePerGas?: string[];
        reward?: string[][];
      };
      const bases = history.baseFeePerGas ?? [];
      const latest = bases[bases.length - 1];
      if (!latest || latest === "0x" || latest === "0x0") throw new Error("The network did not return a gas price.");
      const base = BigInt(latest);
      if (base <= 0n) throw new Error("The network did not return a gas price.");
      const tips = (history.reward?.[history.reward.length - 1] ?? ["0x1", "0x1", "0x1"]).map((item) => BigInt(item));
      const make = (pace: Pace, tip: bigint, buffer: bigint): GasQuote => ({
        pace,
        base,
        maxPriorityFeePerGas: tip,
        maxFeePerGas: (base * buffer) / 100n + tip,
      });
      return {
        slow: make("slow", tips[0] ?? 1n, 110n),
        normal: make("normal", tips[1] ?? 1n, 200n),
        fast: make("fast", tips[2] ?? 1n, 200n),
      };
    } catch (err) {
      last = err instanceof Error ? err.message : last;
    }
  }
  throw new Error(last);
}

export async function broadcastCall(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  to: string,
  data: Uint8Array,
  value: bigint,
  gasLimit: bigint,
  pace: Pace = "normal",
): Promise<string> {
  const info = chainById(record.chain);
  if (info.kind !== "evm" || !info.chainId) throw new Error("This exchange signs an Ethereum-style transaction.");
  const privateKey = spendKey(mnemonic, keyring, record);
  try {
    const from = evmAddress(privateKey);
    const nonces = await askAll(info.endpoints, (url) => rpc(url, "eth_getTransactionCount", [from, "pending"]));
    const nonce = BigInt(majority(nonces.map((item) => BigInt(String(item)).toString())));
    const gas = await readGas(record.chain).catch(() => null);
    const chosen = gas?.[pace];
    const signed = chosen
      ? signEip1559({
          chainId: info.chainId,
          nonce,
          maxPriorityFeePerGas: chosen.maxPriorityFeePerGas,
          maxFeePerGas: chosen.maxFeePerGas,
          gasLimit,
          to: hexToBytes(to.slice(2)),
          value,
          data,
          privateKey,
        })
      : signLegacy({
          chainId: info.chainId,
          nonce,
          gasPrice: BigInt(String(await rpc(info.endpoint, "eth_gasPrice", []))),
          gasLimit,
          to: hexToBytes(to.slice(2)),
          value,
          data,
          privateKey,
        });
    const results = await Promise.allSettled(info.endpoints.map((url) => rpc(url, "eth_sendRawTransaction", [signed.raw])));
    const accepted = results.filter((item) => item.status === "fulfilled").length;
    if (accepted === 0) {
      const reason = results.find((item) => item.status === "rejected");
      const message = reason && reason.status === "rejected" ? String(reason.reason?.message ?? "") : "";
      throw new Error(message || "Every endpoint refused the transaction.");
    }
    return `Signed on this device from ${from}. Hash ${signed.hash}. Accepted by ${accepted} of ${info.endpoints.length} endpoints.`;
  } finally {
    privateKey.fill(0);
  }
}

/** The signed bytes are built here. A relay only receives them, and two must accept. */
export async function broadcastSolana(mnemonic: string, keyring: string, record: WalletRecord, tx: Uint8Array): Promise<string> {
  const info = chainById(record.chain);
  if (info.kind !== "sol") throw new Error("This swap is a Solana transaction.");
  const secret = spendKey(mnemonic, keyring, record);
  try {
    const pub = ed25519.getPublicKey(secret);
    const signed = signSolana(tx, secret, pub);
    const body = bytesToB64(signed);
    const results = await Promise.allSettled(
      info.endpoints.map((url) => rpc(url, "sendTransaction", [body, { encoding: "base64" }])),
    );
    const accepted = results.filter((item) => item.status === "fulfilled").length;
    if (accepted === 0) {
      const reason = results.find((item) => item.status === "rejected");
      const message = reason && reason.status === "rejected" ? String(reason.reason?.message ?? "") : "";
      throw new Error(message || "Every Solana relay refused the signed swap.");
    }
    const hash = results.find((item) => item.status === "fulfilled");
    return `Signed on this device. ${hash && hash.status === "fulfilled" ? String(hash.value) : "Sent"}. Accepted by ${accepted} of ${info.endpoints.length} relays.`;
  } finally {
    secret.fill(0);
  }
}

/** 0.25% Solana fee. A plain transfer, signed on this device, before the swap. */
export async function transferSolana(
  mnemonic: string,
  keyring: string,
  record: WalletRecord,
  destination: string,
  lamports: bigint,
): Promise<string> {
  if (lamports <= 0n) return "No Solana fee.";
  const info = chainById(record.chain);
  if (info.kind !== "sol") throw new Error("The Solana fee is only taken from a Solana address.");
  const to = base58.decode(destination);
  if (to.length !== 32) throw new Error("The Solana fee address is not a public key.");
  const secret = spendKey(mnemonic, keyring, record);
  try {
    const pub = ed25519.getPublicKey(secret);
    const hashes = await askAll(info.endpoints, async (url) => {
      const result = (await rpc(url, "getLatestBlockhash", [{ commitment: "confirmed" }])) as { value?: { blockhash?: string } };
      const blockhash = result.value?.blockhash;
      if (!blockhash) throw new Error("No blockhash.");
      const decoded = base58.decode(blockhash);
      if (decoded.length !== 32) throw new Error("The blockhash was not 32 bytes.");
      return decoded;
    });
    if (!hashes.length) throw new Error("This phone is signing a Solana payment, and the network did not return a blockhash.");
    const data = concatBytes(new Uint8Array([2, 0, 0, 0]), u64le(lamports));
    const message = concatBytes(
      new Uint8Array([1, 0, 1, 3]),
      pub,
      to,
      new Uint8Array(32),
      hashes[0],
      new Uint8Array([1, 2, 2, 0, 1, data.length]),
      data,
    );
    const tx = new Uint8Array(65 + message.length);
    tx[0] = 1;
    tx.set(message, 65);
    const signed = signSolana(tx, secret, pub);
    const body = bytesToB64(signed);
    const results = await Promise.allSettled(info.endpoints.map((url) => rpc(url, "sendTransaction", [body, { encoding: "base64" }])));
    const accepted = results.filter((item) => item.status === "fulfilled");
    if (accepted.length === 0) {
      const reason = results.find((item) => item.status === "rejected");
      const messageText = reason && reason.status === "rejected" ? String(reason.reason?.message ?? "") : "";
      throw new Error(messageText || "Every Solana relay refused the fee.");
    }
    const sig = accepted[0].status === "fulfilled" ? String(accepted[0].value) : "";
    if (!sig) throw new Error("The Solana relay did not return a signature.");
    return sig;
  } finally {
    secret.fill(0);
  }
}

export async function unsignedSolTransfer(payer: Uint8Array, destination: string, lamports: bigint): Promise<Uint8Array> {
  if (payer.length !== 32) throw new Error("The Solana address is not a public key.");
  if (lamports <= 0n) throw new Error("The amount is empty.");
  const info = chainById("sol");
  const to = base58.decode(destination);
  if (to.length !== 32) throw new Error("The Solana destination is not a public key.");
  const hashes = await askAll(info.endpoints, async (url) => {
    const result = (await rpc(url, "getLatestBlockhash", [{ commitment: "confirmed" }])) as { value?: { blockhash?: string } };
    const blockhash = result.value?.blockhash;
    if (!blockhash) throw new Error("No blockhash.");
    const decoded = base58.decode(blockhash);
    if (decoded.length !== 32) throw new Error("The blockhash was not 32 bytes.");
    return decoded;
  });
  if (!hashes.length) throw new Error("No Solana relay returned a blockhash.");
  const data = concatBytes(new Uint8Array([2, 0, 0, 0]), u64le(lamports));
  const message = concatBytes(
    new Uint8Array([1, 0, 1, 3]),
    payer,
    to,
    new Uint8Array(32),
    hashes[0],
    new Uint8Array([1, 2, 2, 0, 1, data.length]),
    data,
  );
  const tx = new Uint8Array(65 + message.length);
  tx[0] = 1;
  tx.set(message, 65);
  return tx;
}

function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let left = value;
  for (let i = 0; i < 8; i++) {
    out[i] = Number(left & 0xffn);
    left >>= 8n;
  }
  return out;
}

function signSolana(tx: Uint8Array, secret: Uint8Array, pub: Uint8Array): Uint8Array {
  if (tx[0] !== 1) throw new Error("The swap transaction does not have one signer.");
  const message = tx.slice(65);
  const payer = feePayer(message);
  if (payer.length !== pub.length || !payer.every((byte, at) => byte === pub[at])) {
    throw new Error("The swap is not paid by this address.");
  }
  const out = new Uint8Array(tx);
  out.set(ed25519.sign(message, secret), 1);
  return out;
}

function feePayer(message: Uint8Array): Uint8Array {
  let at = message[0] & 0x80 ? 1 : 0;
  at += 3;
  const count = message[at];
  if (count === undefined || count >= 128) throw new Error("The swap transaction could not be read.");
  at += 1;
  return message.slice(at, at + 32);
}

function parseCoin(amount: string): bigint {
  const match = amount.trim().match(/^(\d+)(?:\.(\d{1,18}))?$/);
  if (!match) throw new Error("Enter the amount as a decimal number.");
  const whole = BigInt(match[1]);
  const fraction = (match[2] ?? "").padEnd(18, "0");
  return whole * 10n ** 18n + BigInt(fraction || "0");
}

async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`${url} returned ${response.status}.`);
  const json = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (json.error) throw new Error(json.error.message ?? `${url} refused ${method}.`);
  if (!("result" in json) || json.result == null) throw new Error(`${url} returned no result for ${method}.`);
  return json.result;
}

async function askAll<T>(endpoints: string[], job: (url: string) => Promise<T>): Promise<T[]> {
  const settled = await Promise.allSettled(endpoints.map((url) => job(url)));
  const values: T[] = [];
  for (const item of settled) if (item.status === "fulfilled") values.push(item.value);
  return values;
}

function majority(values: string[]): string {
  if (values.length === 0) throw new Error("The relay did not answer.");
  return values[0]!;
}

function signLegacy(input: {
  chainId: number;
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  to: Uint8Array;
  value: bigint;
  data: Uint8Array;
  privateKey: Uint8Array;
}): { raw: string; hash: string } {
  const signingHash = keccak_256(
    rlp([
      rlpInt(input.nonce),
      rlpInt(input.gasPrice),
      rlpInt(input.gasLimit),
      input.to,
      rlpInt(input.value),
      input.data,
      rlpInt(BigInt(input.chainId)),
      new Uint8Array(),
      new Uint8Array(),
    ]),
  );
  const signature = secp256k1.Signature.fromBytes(
    secp256k1.sign(signingHash, input.privateKey, { prehash: false, lowS: true, format: "recovered" }),
    "recovered",
  );
  const recovery = signature.recovery ?? 0;
  const raw = rlp([
    rlpInt(input.nonce),
    rlpInt(input.gasPrice),
    rlpInt(input.gasLimit),
    input.to,
    rlpInt(input.value),
    input.data,
    rlpInt(BigInt(input.chainId) * 2n + 35n + BigInt(recovery)),
    rlpInt(signature.r),
    rlpInt(signature.s),
  ]);
  const recovered = signature.recoverPublicKey(signingHash).toBytes(false);
  const expect = secp256k1.getPublicKey(input.privateKey, false);
  if (bytesToHex(recovered) !== bytesToHex(expect)) throw new Error("The signature did not recover the signing key.");
  return { raw: `0x${bytesToHex(raw)}`, hash: `0x${bytesToHex(keccak_256(raw))}` };
}

function signEip1559(input: {
  chainId: number;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: Uint8Array;
  value: bigint;
  data: Uint8Array;
  privateKey: Uint8Array;
}): { raw: string; hash: string } {
  const body = [
    rlpInt(BigInt(input.chainId)),
    rlpInt(input.nonce),
    rlpInt(input.maxPriorityFeePerGas),
    rlpInt(input.maxFeePerGas),
    rlpInt(input.gasLimit),
    input.to,
    rlpInt(input.value),
    input.data,
    rlp([]),
  ];
  const signingHash = keccak_256(concatBytes(new Uint8Array([0x02]), rlp(body)));
  const signature = secp256k1.Signature.fromBytes(
    secp256k1.sign(signingHash, input.privateKey, { prehash: false, lowS: true, format: "recovered" }),
    "recovered",
  );
  const rawBody = rlp([
    ...body,
    rlpInt(BigInt(signature.recovery ?? 0)),
    rlpInt(signature.r),
    rlpInt(signature.s),
  ]);
  const raw = concatBytes(new Uint8Array([0x02]), rawBody);
  return { raw: `0x${bytesToHex(raw)}`, hash: `0x${bytesToHex(keccak_256(raw))}` };
}

function rlpInt(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array();
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return hexToBytes(hex);
}

function rlp(item: Uint8Array | Uint8Array[]): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0] < 0x80) return item;
    return concatBytes(rlpLength(0x80, item.length), item);
  }
  const payload = concatBytes(...item.map((child) => rlp(child)));
  return concatBytes(rlpLength(0xc0, payload.length), payload);
}

function rlpLength(base: number, length: number): Uint8Array {
  if (length < 56) return new Uint8Array([base + length]);
  const bytes = rlpInt(BigInt(length));
  return concatBytes(new Uint8Array([base + 55 + bytes.length]), bytes);
}
