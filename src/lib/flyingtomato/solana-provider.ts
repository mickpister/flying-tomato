import { base58 } from "@scure/base";

type Approve = (request: { method: string; params?: unknown }) => Promise<unknown>;

type SolanaPublicKey = {
  toBytes(): Uint8Array;
  toString(): string;
  toBase58(): string;
};

type WireTx = { serialize(): Uint8Array };

type SignedTx = { serialize(): Uint8Array };

type EventName = "connect" | "disconnect" | "accountChanged";

type Listener = (...args: any[]) => void;

function requireText(value: unknown, message: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(message);
  return value;
}

function publicKeyOf(address: string): SolanaPublicKey {
  const bytes = base58.decode(address);
  return {
    toBytes(): Uint8Array {
      return bytes.slice();
    },
    toString(): string {
      return address;
    },
    toBase58(): string {
      return address;
    },
  };
}

export function createSolanaProvider(approve: Approve) {
  let publicKey: SolanaPublicKey | null = null;
  let isConnected = false;
  const listeners = new Map<EventName, Listener[]>();

  function on(event: EventName, handler: Listener) {
    const list = listeners.get(event) ?? [];
    list.push(handler);
    listeners.set(event, list);
  }

  function off(event: EventName, handler: Listener) {
    const list = listeners.get(event);
    if (!list) return;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  }

  function emit(event: EventName, ...args: unknown[]) {
    const list = listeners.get(event);
    if (!list) return;
    for (const handler of [...list]) handler(...args);
  }

  async function connect() {
    const address = requireText(await approve({ method: "connect" }), "Phantom did not return an address.");
    const key = publicKeyOf(address);
    publicKey = key;
    isConnected = true;
    emit("connect", key);
    return { publicKey: key };
  }

  async function disconnect() {
    publicKey = null;
    isConnected = false;
    emit("disconnect");
  }

  async function signMessage(message: Uint8Array) {
    const encoded = requireText(
      await approve({ method: "signMessage", params: { message: base58.encode(message) } }),
      "Phantom did not return a signature.",
    );
    return { signature: base58.decode(encoded) };
  }

  async function signTransaction(tx: WireTx): Promise<SignedTx> {
    const encoded = requireText(
      await approve({ method: "signTransaction", params: { tx: base58.encode(tx.serialize()) } }),
      "Phantom did not return a transaction.",
    );
    const bytes = base58.decode(encoded);
    return {
      serialize(): Uint8Array {
        return bytes.slice();
      },
    };
  }

  async function signAllTransactions(txs: WireTx[]): Promise<SignedTx[]> {
    const signed: SignedTx[] = [];
    for (const tx of txs) signed.push(await signTransaction(tx));
    return signed;
  }

  async function signAndSendTransaction(tx: WireTx) {
    const signature = requireText(
      await approve({ method: "signAndSendTransaction", params: { tx: base58.encode(tx.serialize()) } }),
      "Phantom did not return a signature.",
    );
    return { signature };
  }

  return {
    isPhantom: true as const,
    isFlyingTomato: true as const,
    get isConnected() {
      return isConnected;
    },
    get publicKey() {
      return publicKey;
    },
    connect,
    disconnect,
    signMessage,
    signTransaction,
    signAllTransactions,
    signAndSendTransaction,
    on,
    off,
  };
}
