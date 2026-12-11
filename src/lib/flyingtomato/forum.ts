import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";
import { publishForum, pullForum, type ForumPost, type ForumWire } from "./directory";
import { TOMATO_FEE_RECIPIENT, TOMATO_SOL_FEE } from "./uniswap";
import { chainById } from "./chains";
import { broadcastCall, spendKey, transferSolana, type WalletRecord } from "./wallets";

export const THREAD_LAMPORTS = 50_000_000n;

export type ThreadQuote = { solUsd: number; ethUsd: number; ethWei: bigint; text: string };

const seenTx = new Set<string>();

export function ethText(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export async function threadQuote(): Promise<ThreadQuote> {
  const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum&vs_currencies=usd");
  if (!response.ok) throw new Error("The price feed did not answer.");
  const json = (await response.json()) as { solana?: { usd?: number }; ethereum?: { usd?: number } };
  const solUsd = Number(json.solana?.usd);
  const ethUsd = Number(json.ethereum?.usd);
  if (!Number.isFinite(solUsd) || !Number.isFinite(ethUsd) || solUsd <= 0 || ethUsd <= 0) {
    throw new Error("The price feed did not answer.");
  }
  const eth = (0.05 * solUsd) / ethUsd;
  const ethWei = BigInt(Math.round(eth * 1e18));
  try {
    localStorage.setItem("tomato.thread.quote", JSON.stringify({ solUsd, ethUsd, ethWei: ethWei.toString(), at: Date.now() }));
  } catch {
    // The quote is still shown.
  }
  return {
    solUsd,
    ethUsd,
    ethWei,
    text: `0.05 SOL, or ${ethText(ethWei)} ETH at the live rate ($${solUsd.toFixed(2)} SOL, $${ethUsd.toFixed(2)} ETH).`,
  };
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
  return json.result;
}

export async function proveSol(signature: string, payer: string, min = THREAD_LAMPORTS): Promise<void> {
  const info = chainById("sol");
  let saw = false;
  for (const url of info.endpoints) {
    try {
      const tx = (await rpc(url, "getTransaction", [
        signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
      ])) as {
        meta?: { err?: unknown; innerInstructions?: { instructions?: ParsedIx[] }[] };
        transaction?: { message?: { instructions?: ParsedIx[] } };
      } | null;
      if (!tx) continue;
      saw = true;
      if (tx.meta?.err) throw new Error("The Solana payment failed on chain.");
      const lists = [tx.transaction?.message?.instructions ?? [], ...(tx.meta?.innerInstructions ?? []).flatMap((item) => item.instructions ?? [])];
      for (const list of lists) {
        for (const ix of Array.isArray(list) ? list : [list]) {
          const info = ix.parsed?.info;
          if (
            ix.program === "system" &&
            ix.parsed?.type === "transfer" &&
            info?.destination === TOMATO_SOL_FEE &&
            info.source === payer &&
            BigInt(info.lamports ?? 0) >= min
          ) {
            return;
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("The Solana payment")) throw err;
    }
  }
  if (!saw) throw new Error("The Solana payment is not on chain yet.");
  throw new Error(min > THREAD_LAMPORTS ? "That signature does not pay 0.1 SOL to the network address." : "That signature does not pay 0.05 SOL to the network address.");
}

type ParsedIx = { program?: string; parsed?: { type?: string; info?: { source?: string; destination?: string; lamports?: number } } };

export async function proveEth(hash: string, payer: string, wei: bigint): Promise<void> {
  const info = chainById("eth");
  let saw = false;
  for (const url of info.endpoints) {
    try {
      const tx = (await rpc(url, "eth_getTransactionByHash", [hash])) as { from?: string; to?: string; value?: string } | null;
      if (!tx) continue;
      saw = true;
      const receipt = (await rpc(url, "eth_getTransactionReceipt", [hash])) as { status?: string } | null;
      if (receipt && receipt.status !== "0x1") throw new Error("The Ethereum payment failed on chain.");
      const value = BigInt(tx.value ?? "0x0");
      if (tx.to?.toLowerCase() === TOMATO_FEE_RECIPIENT.toLowerCase() && tx.from?.toLowerCase() === payer.toLowerCase() && value >= wei) return;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("The Ethereum payment")) throw err;
    }
  }
  if (!saw) throw new Error("The Ethereum payment is not on chain yet.");
  throw new Error("That transaction does not pay the live Ethereum equivalent to the network address.");
}

export function adminMessage(handle: string, title: string, body: string): Uint8Array {
  return utf8ToBytes(`flying-tomato-admin-v1\n${handle}\n${title}\n${body}`);
}

export function proveAdmin(handle: string, title: string, body: string, sigHex: string): void {
  const ok = ed25519.verify(hexToBytes(sigHex), adminMessage(handle, title, body), base58.decode(TOMATO_SOL_FEE));
  if (!ok) throw new Error("The admin signature does not match the network Solana address.");
}

function rememberedWei(): bigint {
  try {
    const saved = JSON.parse(localStorage.getItem("tomato.thread.quote") || "null") as { ethWei?: string } | null;
    if (saved?.ethWei) return BigInt(saved.ethWei);
  } catch {
    // no saved quote
  }
  return 0n;
}

export async function acceptPost(post: ForumPost, used: Set<string>, floor = 0n): Promise<boolean> {
  if (used.has(post.chain === "admin" ? post.id : post.tx)) return false;
  try {
    if (post.chain === "admin") proveAdmin(post.handle, post.title, post.body, post.adminSig ?? "");
    else if (post.chain === "sol") await proveSol(post.tx, post.payer);
    else if (post.chain === "eth") {
      const wei = BigInt(post.wei ?? "0");
      if (floor > 0n && wei * 100n < floor * 90n) return false;
      await proveEth(post.tx, post.payer, wei);
    } else return false;
    used.add(post.chain === "admin" ? post.id : post.tx);
    return true;
  } catch {
    return false;
  }
}

export async function loadThreads(): Promise<ForumPost[]> {
  const rows = await pullForum();
  let floor = rememberedWei();
  try {
    floor = (await threadQuote()).ethWei;
  } catch {
    // A saved quote still rejects a payment that is far under the last rate.
  }
  const used = new Set<string>();
  const kept: ForumPost[] = [];
  for (const row of rows) {
    if (seenTx.has(row.tx) && row.chain !== "admin") continue;
    if (await acceptPost(row, used, floor)) kept.push(row);
  }
  return kept;
}

export async function publishChecked(edSecretHex: string, card: ForumWire): Promise<void> {
  if (card.chain === "admin") proveAdmin(card.handle, card.title, card.body, card.adminSig ?? "");
  if (card.chain === "sol") await proveSol(card.tx, card.payer);
  if (card.chain === "eth") {
    const quote = await threadQuote();
    const wei = BigInt(card.wei ?? "0");
    if (wei * 100n < quote.ethWei * 90n) throw new Error("That Ethereum payment is under the live 0.05 SOL equivalent.");
    await proveEth(card.tx, card.payer, wei);
  }
  await publishForum(edSecretHex, card);
}

export function adminSign(mnemonic: string, keyring: string, record: WalletRecord, handle: string, title: string, body: string): string {
  if (record.address !== TOMATO_SOL_FEE) throw new Error("Only the network Solana address posts without paying.");
  const secret = spendKey(mnemonic, keyring, record);
  try {
    return bytesToHex(ed25519.sign(adminMessage(handle, title, body), secret));
  } finally {
    secret.fill(0);
  }
}
export async function payInternalSol(mnemonic: string, keyring: string, record: WalletRecord): Promise<string> {
  const sig = await transferSolana(mnemonic, keyring, record, TOMATO_SOL_FEE, THREAD_LAMPORTS);
  await proveSol(sig, record.address);
  return sig;
}

export async function payInternalEth(mnemonic: string, keyring: string, record: WalletRecord, wei: bigint): Promise<string> {
  const note = await broadcastCall(mnemonic, keyring, record, TOMATO_FEE_RECIPIENT, new Uint8Array(), wei, 21_000n);
  const hash = note.match(/Hash (0x[0-9a-fA-F]+)/)?.[1];
  if (!hash) throw new Error("The Ethereum payment did not return a hash.");
  await proveEth(hash, record.address, wei);
  return hash;
}
