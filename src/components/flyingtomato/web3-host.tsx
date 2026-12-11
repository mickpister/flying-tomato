import { useEffect, useRef, useState } from "react";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58 } from "@scure/base";
import { hexToBytes } from "@noble/hashes/utils.js";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { createEthereumProvider, ProviderRpcError } from "@/lib/flyingtomato/eip1193";
import { createSolanaProvider } from "@/lib/flyingtomato/solana-provider";
import { sendEth, signPersonal, signSolanaMessage, signTypedV4 } from "@/lib/flyingtomato/web3-sign";
import { spendKey, type WalletRecord } from "@/lib/flyingtomato/wallets";
import { noteParty, ping, readParties } from "@/lib/flyingtomato/alerts";
import { Web3Approve } from "./web3-approve";

type Ask = { method: string; detail: string };

const SOLANA_RPC = "https://api.mainnet-beta.solana.com";

function detailOf(params: unknown): string {
  try {
    const text = JSON.stringify(params);
    return text.length > 420 ? `${text.slice(0, 420)}…` : text;
  } catch {
    return "";
  }
}

function bytesOf(value: string): Uint8Array {
  const clean = value.trim();
  if (/^(0x)?[0-9a-fA-F]+$/.test(clean) && clean.replace(/^0x/, "").length % 2 === 0 && clean.replace(/^0x/, "").length >= 2) {
    const hex = clean.replace(/^0x/, "");
    if (/^[0-9a-fA-F]+$/.test(hex)) return hexToBytes(hex);
  }
  return base58.decode(clean);
}

function compact(bytes: Uint8Array, offset: number): [number, number] {
  let length = 0;
  let shift = 0;
  let at = offset;
  while (at < bytes.length) {
    const byte = bytes[at];
    at += 1;
    length |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [length, at];
    shift += 7;
  }
  throw new Error("The transaction length is cut off.");
}

function signSolanaTx(mnemonic: string, keyring: string, record: WalletRecord, raw: Uint8Array): Uint8Array {
  const [count, slot] = compact(raw, 0);
  if (count < 1 || slot + count * 64 >= raw.length) throw new Error("The transaction has no signature slot.");
  const message = raw.subarray(slot + count * 64);
  const [, keysAt] = compact(message, 3);
  const feePayer = message.subarray(keysAt, keysAt + 32);
  if (base58.encode(feePayer) !== record.address) throw new Error("This transaction is not from the Solana address on this phone.");
  const key = spendKey(mnemonic, keyring, record);
  try {
    const signature = ed25519.sign(message, key);
    const out = raw.slice();
    out.set(signature, slot);
    return out;
  } finally {
    key.fill(0);
  }
}

async function broadcastSolana(signed: Uint8Array): Promise<string> {
  const response = await fetch(SOLANA_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [base58.encode(signed), { encoding: "base58" }] }),
  });
  const body = (await response.json()) as { result?: string; error?: { message?: string } };
  if (!body.result) throw new Error(body.error?.message || "Solana did not accept the transaction.");
  return body.result;
}

export function Web3Host() {
  const secrets = useFlyingTomato((s) => s.secrets);
  const [ask, setAsk] = useState<Ask | null>(null);
  const gate = useRef<((yes: boolean) => void) | null>(null);
  const secretsRef = useRef(secrets);
  secretsRef.current = secrets;

  async function fulfill(method: string, params: unknown): Promise<unknown> {
    const session = secretsRef.current;
    if (!session) throw new Error("Open the account first.");
    const wallets = useFlyingTomato.getState().listWallets();
    const eth = wallets.find((item) => item.chain === "eth");
    const sol = wallets.find((item) => item.chain === "sol");
    const name = method.toLowerCase();
    if (name === "eth_requestaccounts" || name === "wallet_requestpermissions") {
      if (!eth) throw new Error("No Ethereum wallet on this phone.");
      return name === "wallet_requestpermissions" ? [{ parentCapability: "eth_accounts" }] : [eth.address];
    }
    if (name === "personal_sign" || name === "eth_sign") {
      if (!eth) throw new Error("No Ethereum wallet on this phone.");
      const list = Array.isArray(params) ? params.map(String) : [];
      const message = list[0]?.startsWith("0x") && list[0].length > 42 ? list[0] : list[1] || list[0] || "";
      return signPersonal(session.mnemonic, session.keyring, eth, message);
    }
    if (name === "eth_signtypeddata_v4") {
      if (!eth) throw new Error("No Ethereum wallet on this phone.");
      const list = Array.isArray(params) ? params : [];
      const typed = list.find((item) => typeof item === "string" && item.includes("primaryType")) ?? list[1] ?? list[0];
      return signTypedV4(session.mnemonic, session.keyring, eth, typeof typed === "string" ? typed : JSON.stringify(typed));
    }
    if (name === "eth_sendtransaction") {
      if (!eth) throw new Error("No Ethereum wallet on this phone.");
      const tx = (Array.isArray(params) ? params[0] : params) as { to?: string; value?: string; data?: string };
      if (!tx?.to) throw new Error("The payment has no destination.");
      return sendEth(session.mnemonic, session.keyring, eth, { to: tx.to, value: tx.value || "0x0", data: tx.data });
    }
    if (name === "eth_signtransaction") throw new Error("This phone sends the Ethereum payment. It does not hand the signed transaction to the site.");
    if (name === "connect") {
      if (!sol) throw new Error("No Solana wallet on this phone.");
      return sol.address;
    }
    if (name === "signmessage") {
      if (!sol) throw new Error("No Solana wallet on this phone.");
      const encoded = typeof params === "object" && params && "message" in params ? String((params as { message: unknown }).message) : "";
      return base58.encode(signSolanaMessage(session.mnemonic, session.keyring, sol, bytesOf(encoded)));
    }
    if (name === "signtransaction" || name === "signandsendtransaction") {
      if (!sol) throw new Error("No Solana wallet on this phone.");
      const encoded = typeof params === "object" && params && "tx" in params ? String((params as { tx: unknown }).tx) : "";
      const signed = signSolanaTx(session.mnemonic, session.keyring, sol, bytesOf(encoded));
      if (name === "signtransaction") return base58.encode(signed);
      return broadcastSolana(signed);
    }
    throw new Error("This phone does not do that.");
  }

  const fulfillRef = useRef(fulfill);
  fulfillRef.current = fulfill;

  useEffect(() => {
    let alive = true;
    const approve = async (request: { method: string; params?: unknown }) => {
      const waiting = window.setTimeout(() => {
        if (gate.current && readParties().length) {
          ping("pay", "Payment waiting", "No action yet.");
        }
      }, 20000);
      try {
        const yes = await new Promise<boolean>((resolve) => {
          gate.current = resolve;
          setAsk({ method: request.method, detail: detailOf(request.params) });
        });
        gate.current = null;
        if (!alive) throw new ProviderRpcError(4001, "The page closed.");
        if (!yes) throw new ProviderRpcError(4001, "You rejected it.");
        const result = await fulfillRef.current(request.method, request.params);
        const name = request.method.toLowerCase();
        if ((name === "connect" || name === "eth_requestaccounts") && typeof result === "string") {
          noteParty({ kind: "site", name: "Site", address: result });
        }
        if (name === "eth_requestaccounts" && Array.isArray(result) && typeof result[0] === "string") {
          noteParty({ kind: "site", name: "Site", address: result[0] });
        }
        return result;
      } finally {
        window.clearTimeout(waiting);
      }
    };
    const ethereum = createEthereumProvider(approve);
    const solana = createSolanaProvider(approve);
    const win = window as unknown as { ethereum?: unknown; solana?: unknown; phantom?: { solana?: unknown }; __tomatoWeb3?: (raw: string) => void; __tomatoSign?: (raw: string) => void };
    win.ethereum = ethereum;
    win.solana = solana;
    win.phantom = { solana };
    win.__tomatoSign = (raw: string) => {
      const body = JSON.parse(raw) as { id: string; method: string; params?: unknown };
      void fulfillRef
        .current(body.method, body.params)
        .then((result) => {
          const bridge = (window as unknown as { Tomato?: { web3Answer?: (id: string, ok: string, payload: string) => void } }).Tomato;
          bridge?.web3Answer?.(body.id, "1", JSON.stringify(result));
        })
        .catch((err: unknown) => {
          const bridge = (window as unknown as { Tomato?: { web3Answer?: (id: string, ok: string, payload: string) => void } }).Tomato;
          bridge?.web3Answer?.(body.id, "0", err instanceof Error ? err.message : "Rejected.");
        });
    };
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="fixed inset-x-0 top-14 z-40 px-3">
      <Web3Approve
        request={ask}
        onYes={() => {
          setAsk(null);
          gate.current?.(true);
        }}
        onNo={() => {
          setAsk(null);
          gate.current?.(false);
        }}
      />
    </div>
  );
}
