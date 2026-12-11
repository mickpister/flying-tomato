import { useEffect, useId, useRef, useState } from "react";
import { BarcodeDetector } from "barcode-detector";
import { encode } from "uqr";
import { CHAINS, type ChainId } from "@/lib/flyingtomato/chains";
import { isOnline, readAnnouncements } from "@/lib/flyingtomato/presence";
import { readRecoverySheet } from "@/lib/flyingtomato/phrase";
import { armLocalVault } from "@/lib/flyingtomato/vault";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { amountUnits, readBalance, readGas, signLocal, type Balance, type Pace } from "@/lib/flyingtomato/wallets";
import { assetById, assetsOn, auditContracts, executeJupiter, executeUniswap, quoteJupiter, quotePair, simulateSwap, type JupiterQuote, type UniswapQuote } from "@/lib/flyingtomato/uniswap";
import { stableBySymbol } from "@/lib/flyingtomato/stables";
import { commitOrder, orderBound, type BookOrder } from "@/lib/flyingtomato/book";
import { boundContext, handshake, handshakeOk, type Handshake } from "@/lib/flyingtomato/escrow";
import { publishBook, pullBook } from "@/lib/flyingtomato/directory";
import { connectMetaMask, connectPhantom, readLinked } from "@/lib/flyingtomato/external-wallets";
import { setDesk, useDesk } from "@/lib/flyingtomato/desk";
import { Gallery } from "./gallery";
import { Button, Card } from "./ui";

const BACKUP_WARNING = "A new address is only on this phone until you download wallet.dat again.";

const LOOK: Record<ChainId, { coin: string; color: string }> = {
  btc: { coin: "bitcoin", color: "#f7931a" },
  eth: { coin: "ethereum", color: "#627eea" },
  sol: { coin: "solana", color: "#14f195" },
  bnb: { coin: "binancecoin", color: "#f3ba2f" },
  pol: { coin: "polygon-ecosystem-token", color: "#8247e5" },
  arb: { coin: "ethereum", color: "#28a0f0" },
  op: { coin: "ethereum", color: "#ff0420" },
  base: { coin: "ethereum", color: "#0052ff" },
  avax: { coin: "avalanche-2", color: "#e84142" },
  gno: { coin: "xdai", color: "#04795b" },
  linea: { coin: "ethereum", color: "#61dfff" },
  scroll: { coin: "ethereum", color: "#e8c99b" },
  cro: { coin: "crypto-com-chain", color: "#1199fa" },
  opbnb: { coin: "binancecoin", color: "#f0b90b" },
  frax: { coin: "frax-ether", color: "#c8c8c8" },
  metis: { coin: "metis-token", color: "#00dacc" },
  sonic: { coin: "sonic-3", color: "#e6e6e6" },
  uni: { coin: "ethereum", color: "#ff37c7" },
  mantle: { coin: "mantle", color: "#9b8cff" },
  taiko: { coin: "taiko", color: "#e81899" },
  kava: { coin: "kava", color: "#ff564f" },
  sys: { coin: "syscoin", color: "#008dd0" },
  pulse: { coin: "pulsechain", color: "#00e676" },
  nova: { coin: "ethereum", color: "#ef8220" },
  chz: { coin: "chiliz", color: "#cd0124" },
  haqq: { coin: "islamic-coin", color: "#0d9f6e" },
  glmr: { coin: "moonbeam", color: "#53cbc8" },
  celo: { coin: "celo", color: "#fcff52" },
};

const TICK: Partial<Record<ChainId, string>> = {
  btc: "BTC", eth: "ETH", sol: "SOL", bnb: "BNB", pol: "POL", arb: "ARB", op: "OP", base: "BASE",
  avax: "AVAX", gno: "GNO", linea: "LINEA", scroll: "SCRL", cro: "CRO", opbnb: "opBNB",
};

function tick(id: ChainId): string {
  return TICK[id] ?? id.slice(0, 4).toUpperCase();
}

function Mark({ id }: { id: ChainId }) {
  if (id === "btc") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <circle cx="12" cy="12" r="10" fill="#f7931a" />
        <path fill="#fff" d="M13.2 6.2c1.7.2 2.8 1.2 2.7 2.8-.1 1.1-.8 1.8-1.8 2.1 1.3.3 2.1 1.2 2 2.6-.2 1.8-1.6 2.8-3.6 3v1.5h-1.3v-1.4c-.3 0-.7 0-1 0v1.4H9v-1.5c-1.3-.1-2.6-.4-2.6-.4l.4-1.5s.7.2 1.2.3c.4.1.6 0 .7-.3V10c-.2-.3-.5-.4-.9-.5-.4-.1-.8-.2-.8-.2l.3-1.5s1.1.3 2.2.3V6.6h1.2V8c.3 0 .6 0 .9.1V6.6h1.2v1.2c.2 0 .4-.1.4-.1zM11.2 10.6c.8-.2 2.4-.5 2.4-1.6 0-.8-.7-1.2-1.6-1.3v2.9h-.8zm0 4.6v-3.1h.9c1.1 0 2.1.4 2.1 1.6 0 1.1-1 1.6-2.1 1.5h-.9z" />
      </svg>
    );
  }
  if (id === "eth" || id === "arb" || id === "op" || id === "base" || id === "linea" || id === "scroll" || id === "uni" || id === "nova") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <path fill={LOOK[id].color} d="M12 2 6 12.2l6 3.5 6-3.5L12 2z" />
        <path fill={LOOK[id].color} opacity="0.7" d="M12 16.4 6 13.1 12 22l6-8.9-6 3.3z" />
      </svg>
    );
  }
  if (id === "sol") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <path fill="#14f195" d="M5 16.5 7.2 19h11.3l-2.2-2.5H5zM5 5h11.3L18.5 7.5H7.2L5 5zm0 5.7h11.3l2.2 2.5H7.2L5 10.7z" />
      </svg>
    );
  }
  if (id === "bnb" || id === "opbnb") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <path fill="#f3ba2f" d="M12 3.2 14.2 5.4 12 7.6 9.8 5.4 12 3.2zm-6.6 6.6L7.6 7.6 9.8 9.8 7.6 12 5.4 9.8zm13.2 0L18.4 12l-2.2-2.2 2.2-2.2 2.2 2.2zM12 9.8l2.2 2.2L12 14.2 9.8 12 12 9.8zM7.6 14.2 9.8 16.4 7.6 18.6 5.4 16.4l2.2-2.2zm8.8 0 2.2 2.2-2.2 2.2-2.2-2.2 2.2-2.2zM12 16.4l2.2 2.2L12 20.8 9.8 18.6 12 16.4z" />
      </svg>
    );
  }
  if (id === "pol") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <path fill="#8247e5" d="M15.2 8.6 12.8 7.2c-.4-.2-.9-.2-1.3 0L9 8.6c-.4.2-.6.6-.6 1.1v2.7c0 .5.2.9.6 1.1l2.5 1.4c.4.2.9.2 1.3 0l2.4-1.4c.4-.2.6-.6.6-1.1V9.7c0-.5-.2-.9-.6-1.1z" />
        <path fill="#8247e5" opacity="0.65" d="M8.2 13.4 6.4 12.4c-.3-.2-.5-.5-.5-.9V9.2c0-.4.2-.7.5-.9l1.8-1 .7 1.1-1.4.8v1.8l1.4.8-.7 1.1-.6-.5zm7.6-6.1 1.8 1c.3.2.5.5.5.9v2.3c0 .4-.2.7-.5.9l-1.8 1-.7-1.1 1.4-.8v-1.8l-1.4-.8.7-1.1z" />
      </svg>
    );
  }
  if (id === "gno") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <circle cx="12" cy="12" r="8" fill="none" stroke="#04795b" strokeWidth="1.6" />
        <circle cx="9.2" cy="11" r="1.1" fill="#04795b" />
        <circle cx="14.8" cy="11" r="1.1" fill="#04795b" />
        <path d="M9 14.2c1 .9 5 .9 6 0" fill="none" stroke="#04795b" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "avax") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
        <path fill="#e84142" d="M8.2 19 12 5.5h2.2L9.6 19H8.2zm5.2 0 1.2-2.2h5.1L16.2 19h-2.8z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
      <text x="12" y="15" textAnchor="middle" fontSize="7" fontWeight="700" fill={LOOK[id].color}>
        {tick(id).slice(0, 3)}
      </text>
    </svg>
  );
}

function CoinMark({ id, on, label, onClick }: { id: ChainId; on: boolean; label: string; onClick: () => void }) {
  const color = LOOK[id].color;
  return (
    <button type="button" onClick={onClick} className="flex w-14 flex-col items-center gap-1">
      <span
        className="grid h-8 w-8 place-items-center rounded-full bg-bg"
        style={{ boxShadow: on ? `0 0 0 1.5px ${color}, 0 0 14px 3px ${color}` : `0 0 10px 2px ${color}` }}
      >
        <Mark id={id} />
      </span>
      <span className="w-full truncate text-center text-[10px] leading-tight text-muted">{label}</span>
    </button>
  );
}

function shortAddress(address: string): string {
  return address.length < 14 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

type Mark = { usd: number; usd_24h_change?: number };
type Tab = "wallets" | "backup" | "trade" | "prices" | "entities" | "book";

type SavedRequest = { id: string; chain: ChainId; name: string; address: string; amount: string; handshake?: Handshake };

const REQUESTS = "tomato.requests.v1";

function readRequests(): SavedRequest[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(REQUESTS) ?? "[]") as SavedRequest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function phraseTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/^\d+\./, "").replace(/[^a-z]/g, ""))
    .filter((token) => token.length > 0)
    .slice(0, 24);
}

async function liveMarks(ids: string[]): Promise<Record<string, Mark>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return {};
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${unique.join(",")}&vs_currencies=usd&include_24hr_change=true`;
  const response = await fetch(url);
  if (!response.ok) throw new Error("The price feed did not answer.");
  return (await response.json()) as Record<string, Mark>;
}

function thin(values: number[], max = 64): number[] {
  if (values.length <= max) return values;
  const out: number[] = [];
  const step = (values.length - 1) / (max - 1);
  for (let i = 0; i < max; i += 1) out.push(values[Math.round(i * step)]);
  return out;
}

function LiveTape({ chain }: { chain: ChainId }) {
  const look = LOOK[chain];
  const name = CHAINS.find((item) => item.id === chain)?.name ?? chain;
  const ink = look.color === "#fcff52" || look.color === "#14f195" || look.color === "#00e676" ? "#14120f" : "#fff8ee";
  const gid = useId().replace(/:/g, "");
  const [days, setDays] = useState<1 | 7 | 30>(1);
  const [series, setSeries] = useState<number[]>([]);
  const [mark, setMark] = useState<Mark | null>(null);
  const [fault, setFault] = useState("");

  useEffect(() => {
    let stop = false;
    const pull = () => {
      const chart = fetch(`https://api.coingecko.com/api/v3/coins/${look.coin}/market_chart?vs_currency=usd&days=${days}`);
      const spot = fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${look.coin}&vs_currencies=usd&include_24hr_change=true`,
      );
      void Promise.all([chart, spot])
        .then(async ([chartResponse, spotResponse]) => {
          if (!chartResponse.ok || !spotResponse.ok) throw new Error("The price feed did not answer.");
          const drawn = (await chartResponse.json()) as { prices?: [number, number][] };
          const quoted = (await spotResponse.json()) as Record<string, Mark>;
          if (stop) return;
          setSeries(thin((drawn.prices ?? []).map((point) => point[1]).filter((value) => Number.isFinite(value))));
          setMark(quoted[look.coin] ?? null);
          setFault("");
        })
        .catch((err) => {
          if (!stop) setFault(err instanceof Error ? err.message : "The price feed did not answer.");
        });
    };
    pull();
    const id = window.setInterval(pull, 45000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [look.coin, days]);

  const min = series.length ? Math.min(...series) : 0;
  const max = series.length ? Math.max(...series) : 0;
  const span = max - min || Math.abs(max) * 0.02 || 1;
  const width = 320;
  const height = 148;
  const coords = series.map((value, index) => {
    const x = series.length === 1 ? width / 2 : (index / (series.length - 1)) * width;
    const y = 12 + (1 - (value - min) / span) * (height - 24);
    return [x, y] as const;
  });
  const line = coords.map((point, index) => `${index ? "L" : "M"}${point[0].toFixed(2)} ${point[1].toFixed(2)}`).join(" ");
  const area = coords.length ? `${line} L${width} ${height} L0 ${height} Z` : "";
  const last = coords[coords.length - 1];
  const usd = mark?.usd;
  const price =
    usd == null ? "—" : `$${usd.toLocaleString(undefined, { maximumFractionDigits: usd >= 100 ? 2 : 4 })}`;
  const change = mark?.usd_24h_change;
  const day = change == null ? "" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;

  return (
    <div className="mt-3 rounded-3xl bg-raised p-3" style={{ boxShadow: `inset 0 0 0 1px ${look.color}55` }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-wide uppercase" style={{ color: look.color }}>
            {name}
          </p>
          <p className="text-3xl" style={{ color: look.color }}>
            {price}
          </p>
          {day ? <p className={`text-sm ${change != null && change < 0 ? "text-clay" : "text-fg"}`}>{day} today</p> : null}
        </div>
        <div className="flex gap-1">
          {(
            [
              [1, "1D"],
              [7, "1W"],
              [30, "1M"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setDays(value)}
              className="min-h-10 rounded-full px-3 text-sm"
              style={
                days === value
                  ? { background: look.color, color: ink }
                  : { background: "transparent", color: look.color }
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {coords.length > 1 ? (
        <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-36 w-full" role="img" aria-label={`${name} price`}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={look.color} stopOpacity="0.38" />
              <stop offset="1" stopColor={look.color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gid})`} />
          <path d={line} fill="none" stroke={look.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          {last ? <circle cx={last[0]} cy={last[1]} r="4" fill={look.color} /> : null}
        </svg>
      ) : (
        <p className="mt-3 text-sm text-muted">{fault || "The chart is loading."}</p>
      )}
      {series.length > 1 ? (
        <p className="mt-1 flex justify-between text-xs text-muted">
          <span>Low {min.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
          <span>High {max.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
        </p>
      ) : null}
    </div>
  );
}

function AddressQr({ value, color }: { value: string; color: string }) {
  const qr = encode(value, { ecc: "M", border: 2 });
  return (
    <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="mx-auto mt-3 h-48 w-48 rounded-2xl bg-white p-2" role="img" aria-label="Address code">
      {qr.data.flatMap((row, y) =>
        row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#14120f" /> : null)),
      )}
      <rect x="0" y="0" width={qr.size} height="1.2" fill={color} />
    </svg>
  );
}

function requestUri(chain: ChainId, address: string, amount: string): string {
  const clean = amount.trim();
  if (!clean) return address;
  const info = CHAINS.find((item) => item.id === chain);
  if (info?.kind === "btc") return `bitcoin:${address}?amount=${encodeURIComponent(clean)}`;
  if (info?.kind === "sol") return `solana:${address}?amount=${encodeURIComponent(clean)}`;
  const wei = amountUnits(clean, 18);
  if (wei == null) return address;
  return `ethereum:${address}@${info?.chainId ?? 1}?value=${wei}`;
}

function pullRequest(raw: string): { address: string; amount: string } {
  const text = raw.trim();
  const eth = text.match(/^ethereum:([^@?\s]+)(?:@\d+)?(?:\?(.+))?$/i);
  if (eth) {
    const params = new URLSearchParams(eth[2] ?? "");
    const named = params.get("amount") ?? "";
    const value = params.get("value") ?? "";
    if (named) return { address: eth[1], amount: named };
    if (/^\d+$/.test(value)) {
      const units = BigInt(value);
      const base = 10n ** 18n;
      const whole = units / base;
      const frac = (units % base).toString().padStart(18, "0").replace(/0+$/, "").slice(0, 8);
      return { address: eth[1], amount: frac ? `${whole}.${frac}` : whole.toString() };
    }
    return { address: eth[1], amount: "" };
  }
  const tagged = text.match(/^(?:bitcoin|solana):([^?\s]+)(?:\?(.+))?$/i);
  if (tagged) {
    const params = new URLSearchParams(tagged[2] ?? "");
    return { address: tagged[1], amount: params.get("amount") ?? "" };
  }
  return { address: pullAddress(text), amount: "" };
}

function pullAddress(raw: string): string {
  const text = raw.trim();
  const uri = text.match(/(?:ethereum|bitcoin|solana):([^\s?]+)/i);
  const body = (uri?.[1] ?? text).trim();
  const hex = body.match(/0x[0-9a-fA-F]{40}/);
  if (hex) return hex[0];
  const btc = body.match(/((?:bc1|[13])[a-zA-HJ-NP-Z0-9]{20,80})/);
  if (btc) return btc[1];
  return body;
}

function ScanCode({ onRead, onClose }: { onRead: (value: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const read = useRef(onRead);
  read.current = onRead;
  const [fault, setFault] = useState("");
  useEffect(() => {
    let stop = false;
    let stream: MediaStream | null = null;
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((opened) => {
        stream = opened;
        const node = video.current;
        if (!node || stop) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        node.srcObject = opened;
        void node.play();
        const tick = () => {
          if (stop || !video.current) return;
          void detector
            .detect(video.current)
            .then((codes) => {
              const raw = codes[0]?.rawValue;
              if (raw && !stop) {
                stop = true;
                read.current(raw);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              if (!stop) window.setTimeout(tick, 250);
            });
        };
        window.setTimeout(tick, 400);
      })
      .catch(() => {
        if (!stop) setFault("The camera did not open. Allow the camera, or paste the address.");
      });
    return () => {
      stop = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      <video ref={video} className="min-h-0 flex-1 object-cover" muted playsInline />
      <div className="grid gap-2 p-4">
        {fault ? <p className="text-sm text-muted">{fault}</p> : <p className="text-sm text-fg">Point the camera at a recipient address code.</p>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

export function WalletPanel() {
  const listWallets = useFlyingTomato((s) => s.listWallets);
  const addWallet = useFlyingTomato((s) => s.addWallet);
  const importPrivateKey = useFlyingTomato((s) => s.importPrivateKey);
  const backupDue = useFlyingTomato((s) => s.backupDue);
  const dismissBackup = useFlyingTomato((s) => s.dismissBackup);
  const authorizeExport = useFlyingTomato((s) => s.authorizeExport);
  const importWalletDat = useFlyingTomato((s) => s.importWalletDat);
  const sendToHandle = useFlyingTomato((s) => s.sendToHandle);
  const sendToAddress = useFlyingTomato((s) => s.sendToAddress);
  const setPin = useFlyingTomato((s) => s.setPin);
  const pinLock = useFlyingTomato((s) => s.pinLock);
  const secrets = useFlyingTomato((s) => s.secrets);
  const profile = useFlyingTomato((s) => s.profile);
  const [records, setRecords] = useState(() => {
    try {
      return listWallets();
    } catch (err) {
      return [];
    }
  });
  const [tab, setTab] = useState<Tab>("wallets");
  const [pin, setPinValue] = useState("");
  const [lockPass, setLockPass] = useState("");
  const [lockAgain, setLockAgain] = useState("");
  const [page, setPage] = useState("");
  const [gate, setGate] = useState(false);
  const [payee, setPayee] = useState("");
  const [addChain, setAddChain] = useState<ChainId>("eth");
  const [rawKey, setRawKey] = useState("");
  const [signText, setSignText] = useState("");
  const [watchChain, setWatchChain] = useState<ChainId>("eth");
  const [watchAddr, setWatchAddr] = useState("");
  const [watched, setWatched] = useState<{ chain: ChainId; address: string; text: string }[]>([]);
  const [linked, setLinked] = useState(readLinked);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [fault, setFault] = useState("");
  const [warn, setWarn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<ChainId[]>([]);
  const [againstBtc, setAgainstBtc] = useState(true);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [priceNote, setPriceNote] = useState("");
  const [focus, setFocus] = useState<ChainId>("eth");
  const [picked, setPicked] = useState("");
  const [scanned, setScanned] = useState("");
  const [scanning, setScanning] = useState(false);
  const [ask, setAsk] = useState("");
  const [hold, setHold] = useState<(Balance & { key: string }) | null>(null);
  const [requests, setRequests] = useState<SavedRequest[]>(() => readRequests());
  const [orders, setOrders] = useState<BookOrder[]>([]);
  const [side, setSide] = useState<"bid" | "ask">("ask");
  const [want, setWant] = useState("");
  const [offer, setOffer] = useState("");
  const [payId, setPayId] = useState("native");
  const [recvId, setRecvId] = useState("USDC");
  const [dexQuote, setDexQuote] = useState<UniswapQuote | JupiterQuote | null>(null);
  const [rehearsal, setRehearsal] = useState("");
  const [pace, setPace] = useState<Pace>("normal");
  const [gasLine, setGasLine] = useState("");
  const [codeOpen, setCodeOpen] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const desk = useDesk();
  const opened = [...new Set(records.map((record) => record.chain))];
  const chosen = records.find((record) => `${record.chain}-${record.account}` === picked) ?? records[0];
  const chosenKey = chosen ? `${chosen.chain}-${chosen.address}` : "";
  const late = records.length > 0 && !backupDue;
  const people = readAnnouncements().filter((item) => isOnline(item.at) && item.wallets?.some((wallet) => wallet.chain === addChain));
  const tradeChains = CHAINS.filter((item) => opened.includes(item.id));

  function refresh() {
    setRecords(listWallets());
  }

  function openBackup() {
    setTab("backup");
    setGate(true);
    setFault("");
  }

  function download(text: string) {
    const bridge = (window as unknown as { Tomato?: { save: (name: string, body: string) => void } }).Tomato;
    if (bridge) {
      bridge.save("wallet.dat", text);
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "wallet.dat";
    link.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    const next = desk === "send" ? "trade" : desk === "exchange" ? "book" : desk === "nfts" ? "entities" : "wallets";
    setTab(next);
  }, [desk]);

  useEffect(() => {
    if (!chosen || (tab !== "trade" && tab !== "book" && tab !== "wallets")) return;
    let stop = false;
    setHold(null);
    void readBalance(chosen.chain, chosen.address)
      .then((got) => {
        if (!stop) setHold({ key: `${chosen.chain}-${chosen.address}`, ...got });
      })
      .catch(() => {
        if (!stop) setHold(null);
      });
    return () => {
      stop = true;
    };
  }, [chosenKey, tab]);

  useEffect(() => {
    setShown((current) => {
      const next = current.filter((id) => opened.includes(id));
      for (const id of opened) if (!next.includes(id)) next.push(id);
      return next;
    });
  }, [records]);

  useEffect(() => {
    if (tab !== "book") return;
    let stop = false;
    void pullBook()
      .then((next) => {
        if (!stop) setOrders((current) => {
          const merged = [...current];
          for (const order of next) if (!merged.some((item) => item.commitment === order.commitment)) merged.push(order);
          return merged;
        });
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== "prices" && tab !== "trade" && tab !== "book" && tab !== "wallets") return;
    const coins = opened.filter((id) => shown.includes(id)).map((id) => LOOK[id].coin);
    if (againstBtc) coins.push("bitcoin");
    let stop = false;
    const pull = () => {
      void liveMarks(coins)
        .then((next) => {
          if (!stop) {
            setMarks(next);
            setPriceNote("");
          }
        })
        .catch((err) => {
          if (!stop) setPriceNote(err instanceof Error ? err.message : "The price feed did not answer.");
        });
    };
    pull();
    const id = window.setInterval(pull, 45000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [tab, againstBtc, shown.join(","), opened.join(",")]);

  function money(chain: ChainId): string {
    const mark = marks[LOOK[chain].coin];
    if (!mark?.usd) return "—";
    const usd = mark.usd.toLocaleString(undefined, { maximumFractionDigits: mark.usd >= 100 ? 0 : 4 });
    const change = mark.usd_24h_change;
    const day = change == null ? "" : ` ${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;
    const btc = marks.bitcoin?.usd;
    const ratio = againstBtc && btc && chain !== "btc" ? ` · ${(mark.usd / btc).toFixed(6)} BTC` : "";
    return `$${usd}${day}${ratio}`;
  }

  return (
    <>
      {tab === "wallets" || tab === "backup" ? (
        <button type="button" onClick={() => setTab(tab === "backup" ? "wallets" : "backup")} className="min-h-10 rounded-full bg-raised px-4 text-sm text-fg">
          {tab === "backup" ? "Wallets" : "Backup"}
        </button>
      ) : null}

      {tab === "wallets" ? (
        <Card>
          <h2 className="text-2xl text-fg">Flying Tomato wallet</h2>
          <p className="mt-1 text-sm text-muted">Add a coin only if you want one. The backup stays on its own tab.</p>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_8.5rem] items-center gap-2">
            <select
              value={addChain}
              onChange={(event) => setAddChain(event.target.value as ChainId)}
              className="min-h-11 min-w-0 rounded-full border bg-bg px-3 text-sm"
              style={{ borderColor: LOOK[addChain].color, color: LOOK[addChain].color }}
            >
              {CHAINS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Button
              className="w-full px-3 text-sm"
              onClick={() => {
                if (records.filter((record) => record.chain === addChain).length >= 6) {
                  setNote("That coin already has six addresses.");
                  return;
                }
                addWallet(addChain);
                const next = listWallets();
                setRecords(next);
                const made = [...next].reverse().find((record) => record.chain === addChain);
                const item = CHAINS.find((chain) => chain.id === addChain);
                if (made) {
                  setPicked(`${made.chain}-${made.account}`);
                  setNote(`${item?.name ?? addChain} was added.`);
                }
              }}
            >
              Add wallet
            </Button>
          </div>
          <div className="mt-3 grid gap-2">
            <input
              value={rawKey}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Import a private key, 64 hex characters, no 0x"
              onChange={(event) => setRawKey(event.target.value.trim())}
              className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
            />
            <Button
              variant="quiet"
              onClick={() => {
                try {
                  const address = importPrivateKey(rawKey);
                  setRawKey("");
                  setRecords(listWallets());
                  setNote(`${address} is in the wallet file. The phrase opens that file. Without the file, this key is gone.`);
                } catch (err) {
                  setNote(err instanceof Error ? err.message : "The key was not imported.");
                }
              }}
            >
              Import private key
            </Button>
            <p className="text-xs text-muted">This key is not made from your words. Save the wallet file after importing. Both are required to get it back. An imported key can send, receive, and sign a payment for a forum thread or a shop.</p>
            <input
              value={signText}
              placeholder="Note to sign with the selected wallet"
              onChange={(event) => setSignText(event.target.value)}
              className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
            />
            <Button
              variant="quiet"
              onClick={() => {
                if (!secrets || !chosen || !signText.trim()) {
                  setNote("Select a wallet and write the note to sign.");
                  return;
                }
                try {
                  const sig = signLocal(secrets.mnemonic, secrets.keyring, chosen, signText.trim());
                  setNote(`Signed by ${chosen.address}. ${sig.slice(0, 32)}… The key stayed on this phone.`);
                  setSignText("");
                } catch (err) {
                  setNote(err instanceof Error ? err.message : "The note was not signed.");
                }
              }}
            >
              Sign with this wallet
            </Button>
            <p className="text-xs text-muted">Track an address you do not hold. It shows a balance. It cannot send.</p>
            <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
              <select value={watchChain} onChange={(event) => setWatchChain(event.target.value as ChainId)} className="min-h-12 rounded-full border border-line bg-bg px-3 text-sm text-fg">
                {CHAINS.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <input
                value={watchAddr}
                spellCheck={false}
                placeholder="Public address to track"
                onChange={(event) => setWatchAddr(event.target.value.trim())}
                className="min-h-12 min-w-0 rounded-full border border-line bg-bg px-4 text-fg"
              />
            </div>
            <Button
              variant="quiet"
              onClick={() => {
                const address = watchAddr.trim();
                if (address.length < 20) {
                  setNote("That address is too short to track.");
                  return;
                }
                setNote("Reading that address.");
                void readBalance(watchChain, address)
                  .then((got) => {
                    setWatched((current) => [{ chain: watchChain, address, text: got.text }, ...current.filter((item) => item.address !== address)].slice(0, 8));
                    setWatchAddr("");
                    setNote("");
                  })
                  .catch((err) => setNote(err instanceof Error ? err.message : "The balance did not answer."));
              }}
            >
              Track address
            </Button>
            {watched.map((item) => (
              <p key={item.address} className="break-all text-xs text-muted">{item.chain.toUpperCase()} {item.address} · {item.text}</p>
            ))}
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                variant="quiet"
                onClick={() => {
                  void connectPhantom()
                    .then((address) => {
                      setLinked(readLinked());
                      if (address) setNote(`Phantom ${address} is linked. It can pay a thread or move funds. It is not this phone's seed.`);
                      else setNote("Phantom is opening. Approve the link there. This app comes back when you accept. If Phantom is not installed, the store opens instead.");
                    })
                    .catch((err) => setNote(err instanceof Error ? err.message : "Phantom did not connect."));
                }}
              >
                {linked.phantom ? "Phantom linked" : "Connect Phantom"}
              </Button>
              <Button
                variant="quiet"
                onClick={() => {
                  void connectMetaMask()
                    .then((address) => {
                      setLinked(readLinked());
                      setNote(`MetaMask ${address} is linked. It is not this phone's seed.`);
                    })
                    .catch((err) => setNote(err instanceof Error ? err.message : "MetaMask did not connect."));
                }}
              >
                {linked.metamask ? "MetaMask linked" : "Connect MetaMask"}
              </Button>
            </div>
          </div>
          {opened.length ? (
            <div className="mt-4 flex flex-wrap justify-center gap-x-3 gap-y-2">
              {opened.map((id) => {
                const on = chosen?.chain === id;
                const name = CHAINS.find((chain) => chain.id === id)?.name ?? tick(id);
                return (
                  <CoinMark
                    key={id}
                    id={id}
                    on={on}
                    label={name}
                    onClick={() => {
                      const first = records.find((record) => record.chain === id);
                      if (first) setPicked(`${first.chain}-${first.account}`);
                      setCodeOpen(false);
                    }}
                  />
                );
              })}
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">No wallet yet.</p>
          )}
          {chosen ? <p className="mt-3 text-center text-sm text-fg">{CHAINS.find((chain) => chain.id === chosen.chain)?.name}</p> : null}
          {chosen ? (
            <div className="mt-3 grid gap-2">
              <select
                value={`${chosen.chain}-${chosen.account}`}
                onChange={(event) => setPicked(event.target.value)}
                className="min-h-12 rounded-full border bg-bg px-4 text-sm text-fg"
                style={{ borderColor: LOOK[chosen.chain].color }}
              >
                {records
                  .filter((record) => record.chain === chosen.chain)
                  .map((record) => (
                    <option key={`${record.chain}-${record.account}`} value={`${record.chain}-${record.account}`}>
                      {shortAddress(record.address)}
                    </option>
                  ))}
              </select>
              <Button
                variant="quiet"
                disabled={records.filter((record) => record.chain === chosen.chain).length >= 6}
                onClick={() => {
                  if (records.filter((record) => record.chain === chosen.chain).length >= 6) {
                    setNote("That coin already has six addresses.");
                    return;
                  }
                  addWallet(chosen.chain);
                  const next = listWallets();
                  setRecords(next);
                  const made = [...next].reverse().find((record) => record.chain === chosen.chain);
                  if (made) setPicked(`${made.chain}-${made.account}`);
                }}
              >
                Add another address
              </Button>
              <p className="break-all text-center font-mono text-[11px] leading-relaxed text-muted">{chosen.address}</p>
              <p className="text-center text-sm text-fg">{hold && hold.key === chosenKey ? hold.text : "Reading the chain."}</p>
              <p className="text-center text-sm text-muted">{money(chosen.chain)}</p>
              <div className="flex justify-center gap-3">
                <button type="button" onClick={() => setDesk("send")} className="h-11 w-28 rounded-full bg-[#1f8a4c] text-sm font-medium text-white">
                  Request
                </button>
                <button type="button" onClick={() => setDesk("send")} className="h-11 w-28 rounded-full bg-[#9b2c2c] text-sm font-medium text-white">
                  Send
                </button>
                <button type="button" onClick={() => setTab("prices")} className="h-11 w-28 rounded-full bg-raised text-sm font-medium text-fg">
                  Prices
                </button>
              </div>
            </div>
          ) : null}
          {backupDue ? (
            <div className="mt-3 rounded-2xl border border-clay p-3">
              <p className="text-sm text-fg">{BACKUP_WARNING}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={openBackup}>Save backup now</Button>
                <Button variant="quiet" onClick={dismissBackup}>
                  Continue without saving
                </Button>
              </div>
            </div>
          ) : null}
          {note ? <p className="mt-3 text-sm text-muted">{note}</p> : null}
        </Card>
      ) : null}

      {tab === "backup" ? (
        <>
        <Card>
          <h2 className="text-2xl text-fg">Screen lock</h2>
          <p className="mt-1 text-sm text-muted">This only keeps someone else out of the phone. It does not derive a wallet. The next open uses this PIN and password, or a fingerprint. The 24 words are not asked again on this phone.</p>
          <input
            value={pin}
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="6-digit PIN"
            onChange={(event) => setPinValue(event.target.value.replace(/\D/g, "").slice(0, 6))}
            className="mt-3 min-h-12 w-full rounded-full border border-line bg-bg px-4 text-fg"
          />
          <input
            value={lockPass}
            type="password"
            autoComplete="new-password"
            placeholder="Screen password, 8 or more characters"
            onChange={(event) => setLockPass(event.target.value)}
            className="mt-2 min-h-12 w-full rounded-full border border-line bg-bg px-4 text-fg"
          />
          <input
            value={lockAgain}
            type="password"
            autoComplete="new-password"
            placeholder="Repeat the password"
            onChange={(event) => setLockAgain(event.target.value)}
            className="mt-2 min-h-12 w-full rounded-full border border-line bg-bg px-4 text-fg"
          />
          <Button
            className="mt-3 w-full"
            disabled={pin.length !== 6 || lockPass.trim().length < 8 || lockPass !== lockAgain}
            onClick={() => {
              setBusy("export");
              setFault("");
              void setPin(pin, lockPass)
                .then(() => {
                  setPinValue("");
                  setLockPass("");
                  setLockAgain("");
                })
                .catch((err) => setFault(err instanceof Error ? err.message : "The screen lock was not saved."))
                .finally(() => setBusy(null));
            }}
          >
            Save screen lock
          </Button>
          <Button variant="quiet" className="mt-2" onClick={pinLock}>
            Lock now
          </Button>
          {fault ? <p className="mt-3 text-sm text-clay">{fault}</p> : null}
        </Card>
        <Card className="mt-4">
          <h2 className="text-2xl text-fg">Save backup now</h2>
          <p className="mt-1 text-sm text-muted">The wallet file is separate from the screen lock. Saving it asks for the 24 words. Opening the phone does not.</p>
          {!gate ? (
            <Button className="mt-3 w-full" onClick={() => setGate(true)}>
              Save backup now
            </Button>
          ) : (
            <div className="mt-3 grid gap-2">
              <textarea
                value={page}
                onChange={(event) => setPage(event.target.value)}
                rows={4}
                spellCheck={false}
                placeholder="Paste or type the 24 words"
                className="rounded-2xl border border-line bg-raised px-3 py-3 text-base text-fg"
              />
              <div className="flex flex-wrap gap-1">
                {phraseTokens(page).map((word, index) => (
                  <span key={`${word}-${index}`} className="rounded-full bg-raised px-2 py-1 text-xs text-fg">
                    {index + 1}. {word}
                  </span>
                ))}
              </div>
              <Button
                variant="quiet"
                onClick={() => {
                  const read = navigator.clipboard?.readText?.bind(navigator.clipboard);
                  if (!read) {
                    setFault("Paste the words into the box.");
                    return;
                  }
                  void read()
                    .then((text) => {
                      if (!text.trim()) {
                        setFault("The clipboard is empty.");
                        return;
                      }
                      setPage(text);
                      setFault("");
                    })
                    .catch(() => setFault("The clipboard could not be read. Paste the words instead."));
                }}
              >
                Use the copied words
              </Button>
              <Button
                className="w-full"
                disabled={busy === "export" || phraseTokens(page).length !== 24}
                onClick={() => {
                  const read = readRecoverySheet(page);
                  setBusy("export");
                  setFault("");
                  armLocalVault();
                  void authorizeExport(read.phrase, read.keyring, "")
                    .then((text) => {
                      download(text);
                      setPage("");
                      setGate(false);
                      setWarn(true);
                    })
                    .catch((err) => setFault(err instanceof Error ? err.message : "The download was refused."))
                    .finally(() => setBusy(null));
                }}
              >
                Export now
              </Button>
              {fault ? <p className="text-sm text-clay">{fault}</p> : null}
            </div>
          )}
          <label className="mt-4 inline-flex min-h-12 cursor-pointer items-center rounded-full px-4 text-base font-medium text-clove">
            Import history
            <input
              type="file"
              accept=".dat,application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void file.text().then((text) => {
                  try {
                    armLocalVault();
                    importWalletDat(text);
                    refresh();
                    setFault("History merged. The keys were derived again from the phrase.");
                  } catch (err) {
                    setFault(err instanceof Error ? err.message : "The file did not open.");
                  }
                });
              }}
            />
          </label>
        </Card>
        </>
      ) : null}

      {tab === "trade" ? (
        <Card>
          <h2 className="text-2xl text-fg">Send or request</h2>
          <p className="mt-1 text-sm text-muted">The balance is for this payment only.</p>
          {tradeChains.length === 0 || !chosen ? (
            <p className="mt-3 text-sm text-muted">Open a wallet before sending.</p>
          ) : (
            <div className="mt-3 grid gap-2">
              <p className="text-sm" style={{ color: LOOK[chosen.chain].color }}>
                {hold && hold.key === chosenKey ? `Available ${hold.text}` : "—"}
              </p>
              <select
                value={`${chosen.chain}-${chosen.account}`}
                onChange={(event) => {
                  setPicked(event.target.value);
                  setScanned("");
                  setCodeOpen(false);
                }}
                className="min-h-12 rounded-full border bg-bg px-4 text-fg"
                style={{ borderColor: LOOK[chosen.chain].color }}
              >
                {records
                  .filter((record) => record.chain === chosen.chain)
                  .map((record) => (
                    <option key={`${record.chain}-${record.account}`} value={`${record.chain}-${record.account}`}>
                      {shortAddress(record.address)}
                    </option>
                  ))}
              </select>
              <input
                value={amount}
                inputMode="decimal"
                placeholder="Amount"
                onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              />
              <input
                value={scanned}
                placeholder="Recipient address"
                onChange={(event) => setScanned(event.target.value.trim())}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              />
              <button type="button" onClick={() => setScanning(true)} className="min-h-12 rounded-full bg-raised px-4 text-fg">
                Scan a recipient code
              </button>
              <select
                value={payee}
                onChange={(event) => setPayee(event.target.value)}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              >
                <option value="">Or select an @name</option>
                {people.map((person) => (
                  <option key={person.address} value={person.handle}>
                    @{person.handle}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setAsk(amount);
                  setCodeOpen((open) => !open);
                }}
                className="min-h-12 rounded-full bg-[#1f8a4c] px-4 font-medium text-white"
              >
                {codeOpen ? "Hide QR code" : "Request"}
              </button>
              {codeOpen ? (
                <p className="text-center text-xs text-muted">View QR code</p>
              ) : null}
              <button
                type="button"
                disabled={
                  !hold ||
                  hold.key !== chosenKey ||
                  hold.units <= 0n ||
                  !amount ||
                  (amountUnits(amount, hold.decimals) ?? 0n) <= 0n ||
                  (amountUnits(amount, hold.decimals) ?? 0n) > hold.units ||
                  (!scanned && !payee) ||
                  CHAINS.find((item) => item.id === chosen.chain)?.kind !== "evm"
                }
                onClick={() => setConfirmSend(true)}
                className="min-h-12 rounded-full bg-[#9b2c2c] px-4 font-medium text-white disabled:opacity-40"
              >
                {hold && hold.key === chosenKey && hold.units <= 0n ? "Nothing to send" : "Send"}
              </button>
              {codeOpen ? (
                <div>
                  <AddressQr value={requestUri(chosen.chain, chosen.address, ask || amount)} color={LOOK[chosen.chain].color} />
                  <p className="mt-2 break-all text-center text-xs text-muted">{requestUri(chosen.chain, chosen.address, ask || amount)}</p>
                </div>
              ) : null}
              {hold && hold.key === chosenKey && amount && (amountUnits(amount, hold.decimals) ?? 0n) > hold.units ? (
                <p className="text-sm text-muted">That is more than the available balance.</p>
              ) : null}
              {CHAINS.find((item) => item.id === chosen.chain)?.kind !== "evm" ? (
                <p className="text-sm text-muted">A request code works for this coin. A send from this phone is ready for Ethereum-style coins.</p>
              ) : null}
              {note ? <p className="text-sm text-muted">{note}</p> : null}
            </div>
          )}
          <div className="mt-4 rounded-2xl border border-line p-3">
            <p className="text-sm text-fg">{CHAINS.find((chain) => chain.id === chosen?.chain)?.name ?? "Price"}</p>
            <p className="mt-1 text-sm text-fg">{chosen ? money(chosen.chain) : "—"}</p>
          </div>
        </Card>
      ) : null}

      {tab === "prices" ? (
        <Card>
          <h2 className="text-2xl text-fg">Live prices</h2>
          <p className="mt-1 text-sm text-muted">Check a wallet to open its chart. All shows every wallet you opened.</p>
          {opened.length === 0 ? <p className="mt-3 text-sm text-muted">Open a wallet first.</p> : null}
          {opened.length ? (
            <label className="mt-3 flex items-center gap-3 text-sm text-fg">
              <input
                type="checkbox"
                checked={opened.every((id) => shown.includes(id))}
                onChange={() => setShown(opened.every((id) => shown.includes(id)) ? [] : [...opened])}
              />
              All
            </label>
          ) : null}
          <ul className="mt-2 grid gap-2">
            {opened.map((id) => {
              const item = CHAINS.find((chain) => chain.id === id);
              return (
                <li key={id}>
                  <label className="flex items-center gap-3 text-sm" style={{ color: LOOK[id].color }}>
                    <input
                      type="checkbox"
                      checked={shown.includes(id)}
                      onChange={() => setShown((current) => (current.includes(id) ? current.filter((itemId) => itemId !== id) : [...current, id]))}
                    />
                    {item?.name ?? id}
                  </label>
                </li>
              );
            })}
          </ul>
          {opened.filter((id) => shown.includes(id)).map((id) => (
            <LiveTape key={id} chain={id} />
          ))}
          <label className="mt-3 flex items-center gap-3 text-sm text-fg">
            <input type="checkbox" checked={againstBtc} onChange={() => setAgainstBtc((value) => !value)} />
            Show each price against Bitcoin
          </label>
          {priceNote ? <p className="mt-2 text-sm text-muted">{priceNote}</p> : null}
        </Card>
      ) : null}

      {tab === "entities" ? (
        <Gallery
          rows={records.filter((record) => !chosen || record.chain === chosen.chain).map((record) => ({ chain: record.chain, address: record.address }))}
          phone={profile?.phone}
          handle={secrets?.handle}
          edSecret={secrets?.edSecret}
        />
      ) : null}

      {tab === "book" ? (
        <Card>
          <h2 className="text-2xl text-fg">Exchange</h2>
          <p className="mt-1 text-sm text-muted">
            One relay reads the Uniswap pools, including a direct pool and a hop through ETH or USDC. Nobody else has to be on this network. This phone proves that exact route and signs it. The signed swap is broadcast on the public chain.
          </p>
          {!chosen ? (
            <p className="mt-3 text-sm text-muted">Open a wallet before swapping.</p>
          ) : (
            <div className="mt-3 grid gap-2">
              <p className="text-sm" style={{ color: LOOK[chosen.chain].color }}>
                {hold && hold.key === chosenKey && payId === "native" ? `Available ${hold.text}` : "Available on the payment screen for the coin itself."}
              </p>
              <select
                value={payId}
                onChange={(event) => {
                  setPayId(event.target.value);
                  setDexQuote(null);
                  setRehearsal("");
                }}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              >
                {assetsOn(chosen.chain).map((asset) => (
                  <option key={asset.id} value={asset.id}>
                    Pay {asset.symbol}
                  </option>
                ))}
              </select>
              <select
                value={recvId}
                onChange={(event) => {
                  setRecvId(event.target.value);
                  setDexQuote(null);
                  setRehearsal("");
                }}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              >
                {assetsOn(chosen.chain)
                  .filter((asset) => asset.id !== payId)
                  .map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      Receive {asset.symbol}
                    </option>
                  ))}
              </select>
              <input
                value={offer}
                inputMode="decimal"
                placeholder="Amount to swap"
                onChange={(event) => {
                  setOffer(event.target.value.replace(/[^\d.]/g, ""));
                  setDexQuote(null);
                  setRehearsal("");
                }}
                className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
              />
              <Button
                variant="quiet"
                disabled={!offer || busy === "book"}
                onClick={() => {
                  setBusy("book");
                  setNote("");
                  const pay = assetById(chosen.chain, payId);
                  const receive = assetById(chosen.chain, recvId);
                  if (chosen.chain === "sol" && payId !== "native") {
                    setNote("On Solana this phone swaps SOL for a stable.");
                    setBusy(null);
                    return;
                  }
                  const job =
                    chosen.chain === "sol"
                      ? quoteJupiter(offer, stableBySymbol("sol", recvId) ?? { symbol: "USDC", decimals: 6, token: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" })
                      : pay && receive
                        ? quotePair(chosen.chain, pay, receive, offer)
                        : Promise.reject(new Error("This coin is not on the Uniswap router."));
                  void job
                    .then((got) => {
                      setDexQuote(got);
                      setRehearsal("");
                      if (chosen.chain === "sol") {
                        setGasLine("");
                        return;
                      }
                      return readGas(chosen.chain).then((gas) => {
                        const gwei = (value: bigint) => Number(value / 1_000_000_000n);
                        setGasLine(`Network base ${gwei(gas.normal.base)} gwei. Slow ${gwei(gas.slow.maxFeePerGas)}, normal ${gwei(gas.normal.maxFeePerGas)}, fast ${gwei(gas.fast.maxFeePerGas)}.`);
                      });
                    })
                    .catch((err) => setNote(err instanceof Error ? err.message : "The exchange did not quote."))
                    .finally(() => setBusy(null));
                }}
              >
                Quote
              </Button>
              {dexQuote ? <p className="text-sm text-fg">{dexQuote.text}</p> : null}
              {gasLine ? <p className="text-sm text-muted">{gasLine}</p> : null}
              {chosen.chain !== "sol" ? (
                <div className="grid grid-cols-3 gap-2">
                  {(["slow", "normal", "fast"] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setPace(item)}
                      className={`min-h-11 rounded-full px-2 text-sm ${pace === item ? "bg-fg text-bg" : "bg-raised text-fg"}`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              ) : null}
              {"pay" in (dexQuote ?? {}) ? (
                <Button
                  variant="quiet"
                  disabled={!secrets || !profile?.phone || busy === "book"}
                  onClick={() => {
                    if (!secrets || !profile?.phone || !dexQuote || !("pay" in dexQuote) || !chosen) return;
                    setBusy("book");
                    setRehearsal("");
                    void simulateSwap(chosen.chain, dexQuote, chosen.address, profile.phone, secrets.handle, secrets.edSecret)
                      .then((text) => setRehearsal(text))
                      .catch((err) => setRehearsal(err instanceof Error ? err.message : "The simulation failed."))
                      .finally(() => setBusy(null));
                  }}
                >
                  Simulate
                </Button>
              ) : null}
              {rehearsal ? <p className="text-sm text-fg">{rehearsal}</p> : null}
              <button
                type="button"
                disabled={!secrets || !profile?.phone || !dexQuote || busy === "book" || ("pay" in (dexQuote ?? {}) && !rehearsal.startsWith("Simulation held"))}
                onClick={() => {
                  if (!secrets || !profile?.phone || !dexQuote || !chosen) return;
                  setBusy("book");
                  setNote("");
                  const output = stableBySymbol("sol", recvId);
                  const job =
                    "raw" in dexQuote && output
                      ? executeJupiter(dexQuote, output, chosen, secrets.mnemonic, secrets.keyring, profile.phone, secrets.handle, secrets.edSecret)
                      : "pay" in dexQuote
                        ? executeUniswap(chosen.chain, dexQuote, chosen, secrets.mnemonic, secrets.keyring, profile.phone, secrets.handle, secrets.edSecret, pace)
                        : Promise.reject(new Error("Quote again before swapping."));
                  void job
                    .then((text) => setNote(text))
                    .catch((err) => setNote(err instanceof Error ? err.message : "The swap was refused."))
                    .finally(() => setBusy(null));
                }}
                className="min-h-12 rounded-full bg-[#9b2c2c] px-4 font-medium text-white disabled:opacity-40"
              >
                Swap
              </button>
              {assetsOn(chosen.chain).length === 0 ? (
                <p className="text-sm text-muted">This coin is not on the Uniswap router or Jupiter.</p>
              ) : null}
              {note ? <p className="text-sm text-muted">{note}</p> : null}
            </div>
          )}
        </Card>
      ) : null}

      {confirmSend && chosen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-3xl bg-surface p-5" role="dialog" aria-modal="true">
            <p className="text-lg text-fg">Are you sure you want to send {amount} to {scanned || (payee ? `@${payee}` : "this address")}?</p>
            <div className="mt-4 grid gap-2">
              <button
                type="button"
                className="min-h-12 rounded-full bg-[#9b2c2c] px-4 font-medium text-white"
                onClick={() => {
                  setConfirmSend(false);
                  setBusy("send");
                  setNote("");
                  const job = scanned ? sendToAddress(chosen.chain, scanned, amount, chosen.address) : sendToHandle(chosen.chain, payee, amount, chosen.address);
                  void job
                    .then((text) => setNote(text))
                    .catch((err) => setNote(err instanceof Error ? err.message : "The send did not broadcast."))
                    .finally(() => setBusy(null));
                }}
              >
                Send
              </button>
              <button type="button" className="min-h-12 rounded-full bg-raised px-4 text-fg" onClick={() => setConfirmSend(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {scanning ? (
        <ScanCode
          onRead={(raw) => {
            const found = pullRequest(raw);
            setScanned(found.address);
            if (found.amount) setAmount(found.amount);
            setScanning(false);
            setTab("trade");
          }}
          onClose={() => setScanning(false)}
        />
      ) : null}
      {warn ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-3xl bg-surface p-5" role="dialog" aria-modal="true" aria-labelledby="wallet-keep-title">
            <p id="wallet-keep-title" className="text-lg text-fg">Keep both pieces</p>
            <p className="mt-2 text-sm text-muted">
              This file does nothing by itself, and the 24 words do nothing by themselves. Keep both, apart or together.
              If either is missing, the wallet cannot be opened and nothing in it can be recovered.
            </p>
            <Button className="mt-4 w-full" onClick={() => setWarn(false)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
