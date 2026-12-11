const ETHEREUM_RPC = "https://ethereum.publicnode.com";
const CHAIN_ID = "0x1";

const USER_REJECTED = 4001;
const UNRECOGNIZED_CHAIN = 4902;
const DISCONNECTED = 4900;
const INVALID_REQUEST = -32600;
const INTERNAL_ERROR = -32603;

export class ProviderRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "ProviderRpcError";
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

export type RequestArguments = {
  method: string;
  params?: readonly unknown[] | object;
};

export type Approve = (request: RequestArguments) => Promise<unknown>;

export type JsonRpcId = string | number | null;

export type JsonRpcPayload = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method: string;
  params?: readonly unknown[] | object;
};

export type JsonRpcErrorBody = {
  code: number;
  message: string;
  data?: unknown;
};

export type JsonRpcResult = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorBody;
};

export type JsonRpcCallback = (error: ProviderRpcError | null, response: JsonRpcResult) => void;

type Listener = (...args: any[]) => void;

export type Eip1193Provider = {
  request(args: RequestArguments): Promise<unknown>;
  send(
    methodOrPayload: string | JsonRpcPayload,
    paramsOrCallback?: readonly unknown[] | object | JsonRpcCallback,
  ): Promise<unknown> | void;
  sendAsync(payload: JsonRpcPayload, callback: JsonRpcCallback): void;
  on(event: string, listener: Listener): Eip1193Provider;
  addListener(event: string, listener: Listener): Eip1193Provider;
  removeListener(event: string, listener: Listener): Eip1193Provider;
  off(event: string, listener: Listener): Eip1193Provider;
};

const SIGNATURE_METHODS = new Set([
  "personal_sign",
  "eth_sign",
  "eth_signTypedData_v4",
  "eth_sendTransaction",
  "eth_signTransaction",
  "wallet_requestPermissions",
]);

function toRpcError(error: unknown, fallback: number): ProviderRpcError {
  if (error instanceof ProviderRpcError) return error;
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number" && Number.isFinite(code)) {
      const message =
        "message" in error && typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : fallback === USER_REJECTED
            ? "User rejected the request."
            : "Request failed.";
      const data = "data" in error ? (error as { data?: unknown }).data : undefined;
      return new ProviderRpcError(code, message, data);
    }
  }
  if (error instanceof Error && error.message) return new ProviderRpcError(fallback, error.message);
  if (typeof error === "string" && error) return new ProviderRpcError(fallback, error);
  return new ProviderRpcError(
    fallback,
    fallback === USER_REJECTED ? "User rejected the request." : "Request failed.",
  );
}

function plainError(error: ProviderRpcError): JsonRpcErrorBody {
  const body: JsonRpcErrorBody = { code: error.code, message: error.message };
  if (error.data !== undefined) body.data = error.data;
  return body;
}

function callArgs(method: string, params: RequestArguments["params"]): RequestArguments {
  return params === undefined ? { method } : { method, params };
}

function isMainnetChainId(value: string): boolean {
  if (!/^0x[0-9a-fA-F]+$/i.test(value)) return false;
  try {
    return BigInt(value) === 1n;
  } catch {
    return false;
  }
}

function requestedChainId(params: RequestArguments["params"]): string | undefined {
  const source = Array.isArray(params) ? params[0] : params;
  if (!source || typeof source !== "object") return undefined;
  const chainId = (source as { chainId?: unknown }).chainId;
  return typeof chainId === "string" ? chainId : undefined;
}

function asAddressList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new ProviderRpcError(
      INTERNAL_ERROR,
      "eth_requestAccounts did not return an address array.",
    );
  }
  const next: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(item)) {
      throw new ProviderRpcError(
        INTERNAL_ERROR,
        "eth_requestAccounts returned a value that is not an address.",
      );
    }
    next.push(item);
  }
  return next;
}

function sameAccounts(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item.toLowerCase() === right[index]?.toLowerCase())
  );
}

function payloadId(payload: unknown): JsonRpcId {
  if (!payload || typeof payload !== "object" || !("id" in payload)) return null;
  const id = (payload as { id?: unknown }).id;
  if (typeof id === "string" || typeof id === "number" || id === null) return id;
  return null;
}

function isPayload(value: unknown): value is JsonRpcPayload {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isCallback(value: unknown): value is JsonRpcCallback {
  return typeof value === "function";
}

function createSink(getThis: () => object) {
  const target = new EventTarget();
  const wrappers = new Map<string, Map<Listener, EventListener>>();

  function wrap(event: string, listener: Listener): EventListener {
    let bucket = wrappers.get(event);
    if (!bucket) {
      bucket = new Map();
      wrappers.set(event, bucket);
    }
    const existing = bucket.get(listener);
    if (existing) return existing;
    const wrapped: EventListener = (ev: Event) => {
      const detail = (ev as CustomEvent<unknown[]>).detail;
      Reflect.apply(listener, getThis(), Array.isArray(detail) ? detail : []);
    };
    bucket.set(listener, wrapped);
    return wrapped;
  }

  return {
    on(event: string, listener: Listener) {
      if (typeof listener !== "function") throw new TypeError("Expected a listener function.");
      target.addEventListener(event, wrap(event, listener));
    },
    removeListener(event: string, listener: Listener) {
      const wrapped = wrappers.get(event)?.get(listener);
      if (!wrapped) return;
      target.removeEventListener(event, wrapped);
      wrappers.get(event)?.delete(listener);
    },
    emit(event: string, ...args: unknown[]) {
      target.dispatchEvent(new CustomEvent(event, { detail: args }));
    },
  };
}

export function createEthereumProvider(approve: Approve): Eip1193Provider {
  if (typeof approve !== "function") throw new TypeError("approve must be a function.");

  const slot: { provider: Eip1193Provider | null } = { provider: null };
  const events = createSink(() => slot.provider ?? slot);
  let accounts: string[] = [];
  let connected = false;
  let rpcId = 1;

  function announceConnect() {
    if (connected) return;
    connected = true;
    events.emit("connect", { chainId: CHAIN_ID });
  }

  function announceDisconnect(message: string) {
    if (!connected) return;
    connected = false;
    events.emit("disconnect", new ProviderRpcError(DISCONNECTED, message));
  }

  async function forward(method: string, params: RequestArguments["params"]): Promise<unknown> {
    let body: string;
    try {
      body = JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId++,
        method,
        params: params ?? [],
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Could not encode the RPC request.";
      throw new ProviderRpcError(INTERNAL_ERROR, message);
    }

    if (typeof globalThis.fetch !== "function") {
      const message = "The provider is disconnected from all chains.";
      announceDisconnect(message);
      throw new ProviderRpcError(INTERNAL_ERROR, message);
    }

    let response: Response;
    try {
      response = await globalThis.fetch(ETHEREUM_RPC, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body,
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "The provider is disconnected from all chains.";
      announceDisconnect(message);
      throw new ProviderRpcError(INTERNAL_ERROR, message);
    }

    if (!response.ok) {
      throw new ProviderRpcError(
        INTERNAL_ERROR,
        `Ethereum RPC failed with HTTP ${response.status}.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProviderRpcError(INTERNAL_ERROR, "Ethereum RPC returned invalid JSON.");
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ProviderRpcError(INTERNAL_ERROR, "Ethereum RPC returned an unexpected response.");
    }

    const message = payload as {
      result?: unknown;
      error?: { message?: unknown; data?: unknown };
    };
    if (message.error) {
      const text =
        typeof message.error.message === "string" && message.error.message
          ? message.error.message
          : "Ethereum RPC error.";
      throw new ProviderRpcError(INTERNAL_ERROR, text, message.error.data ?? message.error);
    }
    if (!("result" in message)) {
      throw new ProviderRpcError(INTERNAL_ERROR, "Ethereum RPC response did not include a result.");
    }

    announceConnect();
    return message.result;
  }

  async function ask(method: string, params: RequestArguments["params"]): Promise<unknown> {
    try {
      return await approve(callArgs(method, params));
    } catch (error) {
      throw toRpcError(error, USER_REJECTED);
    }
  }

  function switchChain(params: RequestArguments["params"]): null {
    const chainId = requestedChainId(params);
    if (!chainId || !isMainnetChainId(chainId)) {
      throw new ProviderRpcError(
        UNRECOGNIZED_CHAIN,
        chainId
          ? `Unrecognized chain ID "${chainId}". Try adding the chain using wallet_addEthereumChain first.`
          : "Unrecognized chain ID. Try adding the chain using wallet_addEthereumChain first.",
        chainId ? { chainId } : undefined,
      );
    }
    return null;
  }

  async function requestAccounts(params: RequestArguments["params"]): Promise<string[]> {
    const next = asAddressList(await ask("eth_requestAccounts", params));
    const changed = !sameAccounts(accounts, next);
    accounts = next.slice();
    if (changed) events.emit("accountsChanged", accounts.slice());
    return accounts.slice();
  }

  async function request(args: RequestArguments): Promise<unknown> {
    if (
      !args ||
      typeof args !== "object" ||
      typeof args.method !== "string" ||
      args.method.length === 0
    ) {
      throw new ProviderRpcError(INVALID_REQUEST, "Invalid request.");
    }
    const { method, params } = args;
    switch (method) {
      case "eth_chainId":
        return CHAIN_ID;
      case "net_version":
        return "1";
      case "eth_accounts":
        return accounts.slice();
      case "wallet_switchEthereumChain":
        return switchChain(params);
      case "eth_requestAccounts":
        return requestAccounts(params);
      default:
        break;
    }
    if (SIGNATURE_METHODS.has(method)) return ask(method, params);
    return forward(method, params);
  }

  function sendAsync(payload: JsonRpcPayload, callback: JsonRpcCallback): void {
    const id = payloadId(payload);
    const method = isPayload(payload) && typeof payload.method === "string" ? payload.method : "";
    const params = isPayload(payload) ? payload.params : undefined;
    void request({ method, params })
      .then(
        (result) => {
          callback(null, { jsonrpc: "2.0", id, result });
        },
        (error: unknown) => {
          const rpc = toRpcError(error, INTERNAL_ERROR);
          callback(rpc, { jsonrpc: "2.0", id, error: plainError(rpc) });
        },
      )
      .catch(() => undefined);
  }

  function send(
    methodOrPayload: string | JsonRpcPayload,
    paramsOrCallback?: readonly unknown[] | object | JsonRpcCallback,
  ): Promise<unknown> | void {
    if (typeof methodOrPayload === "string") {
      const params = isCallback(paramsOrCallback) ? undefined : paramsOrCallback;
      return request({ method: methodOrPayload, params });
    }
    if (isCallback(paramsOrCallback)) {
      sendAsync(methodOrPayload, paramsOrCallback);
      return;
    }
    const id = payloadId(methodOrPayload);
    return request({
      method:
        isPayload(methodOrPayload) && typeof methodOrPayload.method === "string"
          ? methodOrPayload.method
          : "",
      params: isPayload(methodOrPayload) ? methodOrPayload.params : undefined,
    }).then((result) => ({ jsonrpc: "2.0" as const, id, result }));
  }

  const provider: Eip1193Provider & { isFlyingTomato: true } = {
    isFlyingTomato: true,
    request,
    send,
    sendAsync,
    on(event, listener) {
      events.on(event, listener);
      return provider;
    },
    addListener(event, listener) {
      events.on(event, listener);
      return provider;
    },
    removeListener(event, listener) {
      events.removeListener(event, listener);
      return provider;
    },
    off(event, listener) {
      events.removeListener(event, listener);
      return provider;
    },
  };
  slot.provider = provider;

  queueMicrotask(() => {
    announceConnect();
  });

  return provider;
}
