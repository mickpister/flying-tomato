import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowLeftRight, ArrowUpFromLine, Bell, BookOpen, Globe, Images, KeyRound, Mail, MessagesSquare, Phone, Search, Server, Store, X } from "lucide-react";
import type { ViewId } from "@/lib/flyingtomato/types";
import { setDesk, useDesk, type Desk } from "@/lib/flyingtomato/desk";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { exchangeCards, searchDirectory } from "@/lib/flyingtomato/directory";
import { canSayDirect } from "@/lib/flyingtomato/direct";
import { cardFor, tokens } from "@/lib/flyingtomato/rollup";
import { touchSeen } from "@/lib/flyingtomato/delivery";
import { setBlocked, subscribePresence } from "@/lib/flyingtomato/presence";
import { finishPhantomRedirect } from "@/lib/flyingtomato/external-wallets";
import { parseInviteLink } from "./people";
import { faultText, recordFault } from "@/lib/flyingtomato/fault";
import { Button } from "./ui";
import { Ceremony } from "./ceremony";
import { Discover } from "./discover";
import { ForumView } from "./forum-view";
import { Identity } from "./identity";
import { MarketView } from "./market-view";
import { WikiView } from "./wiki-view";
import { DappBrowser } from "./dapp-browser";
import { AlertWatch, AlertsView } from "./alerts-view";
import { Web3Host } from "./web3-host";
import { MailView } from "./mail";
import { RouteLab } from "./route-lab";
import { CallBanner, CallDock, Voice } from "./voice";
import { SeedAdmin } from "./seed-admin";
import coverUrl from "../../../public/tomato-cover.png";

const NAV: { id: ViewId; label: string; icon: LucideIcon; desk?: Desk }[] = [
  { id: "mail", label: "Chats", icon: Mail },
  { id: "voice", label: "Calls", icon: Phone },
  { id: "discover", label: "People", icon: Search },
  { id: "forum", label: "Forum", icon: MessagesSquare },
  { id: "market", label: "Market", icon: Store },
  { id: "identity", label: "Wallet", icon: KeyRound, desk: "assets" },
  { id: "identity", label: "Send", icon: ArrowUpFromLine, desk: "send" },
  { id: "identity", label: "Exchange", icon: ArrowLeftRight, desk: "exchange" },
  { id: "identity", label: "NFTs", icon: Images, desk: "nfts" },
  { id: "wiki", label: "Wiki", icon: BookOpen },
  { id: "sites", label: "Sites", icon: Globe },
  { id: "node", label: "Node", icon: Server },
  { id: "alerts", label: "Alerts", icon: Bell },
];

function openNav(item: (typeof NAV)[number], setView: (view: ViewId) => void) {
  if (item.desk) setDesk(item.desk);
  setView(item.id);
}

export function App() {
  const phase = useFlyingTomato((s) => s.phase);
  const boot = useFlyingTomato((s) => s.boot);
  const [hold, setHold] = useState(true);
  useEffect(() => {
    void boot();
    const timer = window.setTimeout(() => setHold(false), 2000);
    return () => window.clearTimeout(timer);
  }, [boot]);
  if (phase === "boot" || hold) return wrap(<TomatoSplash />);
  if (typeof location !== "undefined" && location.hash === "#seed") return wrap(<SeedAdmin />);
  if (phase === "pin") return wrap(<Guard><PinGate /></Guard>);
  if (phase !== "ready") return wrap(<Guard><Ceremony /></Guard>);
  return wrap(<Guard><Shell /></Guard>);
}

function wrap(node: ReactNode) {
  return (
    <>
      <FaultBanner />
      {node}
    </>
  );
}

function FaultBanner() {
  const [line, setLine] = useState("");
  useEffect(() => {
    const onFault = (event: Event) => {
      const detail = (event as CustomEvent<{ where?: string; message?: string }>).detail;
      setLine(`${detail?.where ?? "error"}: ${detail?.message ?? "logged"}`);
    };
    window.addEventListener("tomato-fault", onFault);
    return () => window.removeEventListener("tomato-fault", onFault);
  }, []);
  if (!line) return null;
  return (
    <div className="fixed inset-x-3 top-3 z-[80] grid gap-2 rounded-2xl bg-clay p-4 text-bg">
      <p className="text-base font-semibold">Error logged</p>
      <p className="text-sm">{line}</p>
      <button
        type="button"
        className="min-h-11 rounded-full bg-bg px-4 text-sm text-fg"
        onClick={() => {
          const text = faultText();
          const save = (window as unknown as { Tomato?: { save?: (name: string, body: string) => void } }).Tomato?.save;
          if (save) save("error.log", text);
          else {
            const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "error.log";
            link.click();
            URL.revokeObjectURL(url);
          }
        }}
      >
        Save error.log
      </button>
    </div>
  );
}

class Guard extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : "The screen failed." };
  }
  componentDidCatch(err: unknown) {
    recordFault("screen", err);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-4 px-5 py-10">
        <p className="text-2xl text-fg">The screen stopped.</p>
        <p className="text-sm text-clay">{this.state.error}</p>
      </main>
    );
  }
}

function PinGate() {
  const unlockPin = useFlyingTomato((s) => s.unlockPin);
  const unlockBio = useFlyingTomato((s) => s.unlockBio);
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const previous = (window as unknown as { __tomatoBio?: (keyHex?: string) => void }).__tomatoBio;
    (window as unknown as { __tomatoBio?: (keyHex?: string) => void }).__tomatoBio = (keyHex) => unlockBio(keyHex);
    return () => {
      (window as unknown as { __tomatoBio?: (keyHex?: string) => void }).__tomatoBio = previous;
    };
  }, [unlockBio]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-6">
      <h1 className="text-3xl font-semibold text-fg">Screen lock</h1>
      <p className="text-sm text-muted">The 6-digit PIN and the password open this phone. They are not the 24 words, and they are not a wallet key. A new install still needs the words you wrote down.</p>
      <input
        value={pin}
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        placeholder="6-digit PIN"
        onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
        className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
      />
      <input
        value={password}
        type="password"
        autoComplete="current-password"
        placeholder="Screen password"
        onChange={(event) => setPassword(event.target.value)}
        className="min-h-12 rounded-full border border-line bg-bg px-4 text-fg"
      />
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      <button
        type="button"
        disabled={busy || pin.length !== 6 || password.trim().length < 8}
        className="min-h-12 rounded-full bg-clove px-4 text-ink"
        onClick={() => {
          setBusy(true);
          setError("");
          void unlockPin(pin, password)
            .catch((err) => setError(err instanceof Error ? err.message : "The lock was refused."))
            .finally(() => setBusy(false));
        }}
      >
        Unlock
      </button>
      <button
        type="button"
        className="min-h-12 rounded-full bg-raised px-4 text-fg"
        onClick={() => {
          const native = (window as unknown as { Tomato?: { bioUnlock?: () => void } }).Tomato;
          if (native?.bioUnlock) native.bioUnlock();
          else setError("Fingerprint is available on the phone build.");
        }}
      >
        Fingerprint
      </button>
    </main>
  );
}

/** Drop the cover's flat black field so overlapping tomatoes stay round. Interior dark pixels (eyes, open smile) stay. */
function cutBlackField(image: HTMLImageElement): HTMLCanvasElement | null {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) return null;
  const board = document.createElement("canvas");
  board.width = w;
  board.height = h;
  const g = board.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(image, 0, 0);
  let frame: ImageData;
  try {
    frame = g.getImageData(0, 0, w, h);
  } catch {
    return null;
  }
  const d = frame.data;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const isField = (i: number) => {
    const o = i * 4;
    return d[o] + d[o + 1] + d[o + 2] < 36;
  };
  const push = (i: number) => {
    if (seen[i] || !isField(i)) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }
  while (stack.length) {
    const i = stack.pop();
    if (i === undefined) break;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x + 1 < w) push(i + 1);
    if (y > 0) push(i - w);
    if (y + 1 < h) push(i + w);
    if (x > 0 && y > 0) push(i - w - 1);
    if (x + 1 < w && y > 0) push(i - w + 1);
    if (x > 0 && y + 1 < h) push(i + w - 1);
    if (x + 1 < w && y + 1 < h) push(i + w + 1);
  }
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) d[i * 4 + 3] = 0;
  }
  g.putImageData(frame, 0, 0);
  return board;
}

export function TomatoSplash() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    type Drop = { x: number; y: number; vx: number; vy: number; r: number; life: number };
    const tomatoes = Array.from({ length: 16 }, (_, i) => ({
      x: 70 + (i % 4) * 80,
      y: 90 + Math.floor(i / 4) * 150,
      vx: (Math.random() - 0.5) * 16,
      vy: (Math.random() - 0.5) * 16,
      r: 26 + (i % 5) * 7,
      spin: Math.random() * 6,
      squish: 1,
      grin: 0.22 + (i % 3) * 0.18,
      cool: 0,
    }));
    const drops: Drop[] = [];
    let raf = 0;
    const burst = (x: number, y: number) => {
      for (let n = 0; n < 12; n++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * 9;
        drops.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: 3 + Math.random() * 9,
          life: 1,
        });
      }
    };
    const sprite = new Image();
    let plate: CanvasImageSource | null = null;
    sprite.onload = () => {
      plate = cutBlackField(sprite) ?? sprite;
    };
    sprite.src = coverUrl;
    const draw = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
      for (const tomato of tomatoes) {
        tomato.x += tomato.vx;
        tomato.y += tomato.vy;
        tomato.spin += tomato.vx * 0.012;
        tomato.squish += (1 - tomato.squish) * 0.18;
        tomato.cool = Math.max(0, tomato.cool - 1);
        if (tomato.x < tomato.r || tomato.x > width - tomato.r) {
          tomato.vx *= -1;
          tomato.squish = 0.5;
          burst(tomato.x, tomato.y);
        }
        if (tomato.y < tomato.r || tomato.y > height - tomato.r) {
          tomato.vy *= -1;
          tomato.squish = 0.5;
          burst(tomato.x, tomato.y);
        }
      }
      for (let i = 0; i < tomatoes.length; i++) {
        for (let j = i + 1; j < tomatoes.length; j++) {
          const a = tomatoes[i];
          const b = tomatoes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 1;
          if (dist >= a.r + b.r) continue;
          const nx = dx / dist;
          const ny = dy / dist;
          const push = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (push > 0) {
            a.vx -= push * nx;
            a.vy -= push * ny;
            b.vx += push * nx;
            b.vy += push * ny;
          }
          const overlap = a.r + b.r - dist;
          a.x -= nx * overlap * 0.5;
          a.y -= ny * overlap * 0.5;
          b.x += nx * overlap * 0.5;
          b.y += ny * overlap * 0.5;
          if (a.cool === 0 && b.cool === 0) {
            a.squish = 0.55;
            b.squish = 0.55;
            a.cool = 10;
            b.cool = 10;
            burst((a.x + b.x) / 2, (a.y + b.y) / 2);
          }
        }
      }
      for (const drop of drops) {
        drop.x += drop.vx;
        drop.y += drop.vy;
        drop.vy += 0.18;
        drop.life -= 0.018;
        ctx.globalAlpha = Math.max(0, drop.life);
        ctx.fillStyle = drop.r > 7 ? "#c81e12" : "#ff4b3a";
        ctx.beginPath();
        ctx.ellipse(drop.x, drop.y, drop.r, drop.r * 0.72, drop.vx, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (let i = drops.length - 1; i >= 0; i--) if (drops[i].life <= 0) drops.splice(i, 1);
      if (drops.length > 360) drops.splice(0, drops.length - 360);
      for (const tomato of tomatoes) {
        ctx.save();
        ctx.translate(tomato.x, tomato.y);
        ctx.rotate(tomato.spin);
        ctx.scale(1 / tomato.squish, tomato.squish);
        if (plate) {
          const side = tomato.r * 4.5;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(plate, -side / 2, -side * 0.551, side, side);
        } else {
          ctx.fillStyle = "#e10600";
          ctx.beginPath();
          ctx.ellipse(0, tomato.r * 0.12, tomato.r, tomato.r * 0.92, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#3cb043";
          ctx.beginPath();
          ctx.ellipse(0, -tomato.r * 0.72, tomato.r * 0.28, tomato.r * 0.22, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#1a120f";
          ctx.beginPath();
          ctx.arc(-tomato.r * 0.28, tomato.r * 0.05, tomato.r * 0.1, 0, Math.PI * 2);
          ctx.arc(tomato.r * 0.28, tomato.r * 0.05, tomato.r * 0.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      raf = requestAnimationFrame(draw);
    };
    const fit = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    fit();
    window.addEventListener("resize", fit);
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, []);
  return (
    <main className="tomato-splash">
      <canvas ref={ref} className="absolute inset-0 h-dvh w-full" />
      <p>Flying Tomato</p>
    </main>
  );
}

function Shell() {
  const view = useFlyingTomato((s) => s.view);
  const desk = useDesk();
  const setView = useFlyingTomato((s) => s.setView);
  const profile = useFlyingTomato((s) => s.profile);
  const pinLock = useFlyingTomato((s) => s.pinLock);
  const notice = useFlyingTomato((s) => s.notice);
  const clearNotice = useFlyingTomato((s) => s.clearNotice);
  const pulse = useFlyingTomato((s) => s.pulse);
  const refresh = useFlyingTomato((s) => s.refresh);
  const invites = useFlyingTomato((s) => s.invites);
  const answer = useFlyingTomato((s) => s.answer);
  const incoming = invites.filter((invite) => invite.to === profile?.address && !invite.answer);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const here = NAV.findIndex((item) => (item.desk ? view === "identity" && desk === item.desk : view === item.id && !item.desk));
  const place = (index: number) => {
    const item = NAV[index];
    if (item) openNav(item, setView);
  };
  useEffect(() => {
    pulse();
    const id = window.setInterval(pulse, 4000);
    const stop = subscribePresence(refresh);
    // Something came straight from another phone: read it now, not at the next pulse.
    const now = () => pulse();
    window.addEventListener("tomato-inbound", now);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("tomato-inbound", now);
      stop();
    };
  }, [pulse, refresh]);
  return (
    <div className="min-h-dvh max-w-full overflow-x-clip bg-bg text-fg md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="hidden border-r border-line md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:gap-1 md:p-4">
        <p className="px-3 py-2 text-2xl font-semibold">Flying Tomato</p>
        <p className="px-3 pb-4 font-mono text-xs text-muted">{profile ? `@${profile.handle}` : ""}</p>
        {NAV.map((item) => (
          <NavButton
            key={item.label}
            item={item}
            active={item.desk ? view === "identity" && desk === item.desk : view === item.id}
            onClick={() => openNav(item, setView)}
          />
        ))}
        <button type="button" onClick={pinLock} className="mt-auto min-h-12 rounded-full px-3 text-left text-sm text-muted">
          Lock
        </button>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-bg px-4 py-3">
          <div className="min-w-0">
            <p className="text-xl font-medium leading-none">{NAV[here]?.label || profile?.displayName || "Flying Tomato"}</p>
            <p className="mt-1 truncate text-xs text-muted">{profile ? `@${profile.handle}` : ""}</p>
          </div>
          <button type="button" onClick={pinLock} className="min-h-11 rounded-full px-4 text-base font-medium text-clove md:hidden">
            Lock
          </button>
        </header>
        <LinkAsk />
        {notice ? (
          <div className="flex items-start gap-3 border-b border-line bg-raised px-4 py-3 text-sm text-fg">
            <p className="min-w-0 flex-1">{notice}</p>
            <button type="button" aria-label="Dismiss" onClick={clearNotice} className="text-muted">
              <X className="size-4" />
            </button>
          </div>
        ) : null}
        {incoming.map((invite) => (
          <div key={invite.id} className="flex flex-wrap items-center gap-3 border-b border-line bg-raised px-4 py-3">
            <p className="min-w-0 flex-1 text-sm text-fg">
              {invite.stage === "keys"
                ? `Key change requested from ${invite.fromName}. Accept?`
                : `${invite.fromName} says hello. Can we chat?`}
            </p>
            <Button onClick={() => answer(invite.id, "yes")}>Yes</Button>
            <Button variant="quiet" onClick={() => answer(invite.id, "no")}>No</Button>
            <Button
              variant="danger"
              onClick={() => {
                setBlocked(invite.from, true);
                answer(invite.id, "no");
              }}
            >
              Block
            </Button>
          </div>
        ))}
        <CallBanner onOpen={() => setView("voice")} />
        <main
          className="dock-pad mx-auto w-full max-w-3xl px-4 py-4 md:pb-10"
          onPointerDown={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest("input, textarea, select, button, a, label")) {
              touch.current = null;
              return;
            }
            touch.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => {
            const from = touch.current;
            touch.current = null;
            if (!from) return;
            const dx = event.clientX - from.x;
            const dy = event.clientY - from.y;
            if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy)) return;
            place(here + (dx < 0 ? 1 : -1));
          }}
        >
          {view === "mail" ? <MailView /> : null}
          <div className={view === "voice" ? "" : "hidden"}>
            <Voice />
          </div>
          {view === "discover" ? <Discover /> : null}
          {view === "route" ? <RouteLab /> : null}
          {view === "identity" ? <Identity /> : null}
          {view === "forum" ? <ForumView /> : null}
          {view === "market" ? <MarketView /> : null}
          {view === "wiki" ? <WikiView /> : null}
          {view === "sites" ? <DappBrowser /> : null}
          {view === "node" ? <SeedAdmin /> : null}
          {view === "alerts" ? <AlertsView /> : null}
          <Web3Host />
          <AlertWatch />
        </main>
        <CallDock />
        <nav className="dock fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-bg md:hidden">
          {NAV.map((item) => (
            <button
              key={item.label}
              type="button"
              data-nav=""
              onClick={() => openNav(item, setView)}
              className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-[10px] leading-none ${item.desk ? (view === "identity" && desk === item.desk ? "text-clove" : "text-muted") : view === item.id ? "text-clove" : "text-muted"}`}
            >
              <item.icon className="size-5" />
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}

function LinkAsk() {
  const secrets = useFlyingTomato((s) => s.secrets);
  const introduce = useFlyingTomato((s) => s.introduce);
  const [link, setLink] = useState<{ u: string; p: string; n: string; i: string } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    const read = (raw: string) => {
      if (raw.includes("://phantom")) {
        void finishPhantomRedirect(raw)
          .then((address) => window.dispatchEvent(new CustomEvent("tomato-phantom", { detail: address })))
          .catch(() => undefined);
        return;
      }
      if (/^dins:/i.test(raw.trim())) {
        // dins://name.tomato from another app or a page: land on the person in People, where it resolves.
        const query = raw.trim();
        sessionStorage.setItem("tomato.search", query);
        window.dispatchEvent(new CustomEvent("tomato-search", { detail: query }));
        useFlyingTomato.getState().setView("discover");
        return;
      }
      const parsed = parseInviteLink(raw);
      if (!parsed) return;
      sessionStorage.setItem("tomato.search", parsed.query);
      window.dispatchEvent(new CustomEvent("tomato-search", { detail: parsed.query }));
      useFlyingTomato.getState().setView("mail");
      setLink(parsed);
      setNote("");
    };
    const waiting = sessionStorage.getItem("tomato.link");
    if (waiting) {
      sessionStorage.removeItem("tomato.link");
      read(waiting);
    }
    (window as unknown as { __tomatoOpen?: (raw: string) => void }).__tomatoOpen = read;
    (window as unknown as { __i2pInbound?: (line: string) => void }).__i2pInbound = (line) => {
      const text = String(line).slice(0, 240);
      if (text) useFlyingTomato.setState({ notice: text });
    };
  }, []);
  if (!link) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line bg-raised px-4 py-3">
      <p className="min-w-0 flex-1 text-sm text-fg">
        @{link.u}
        {link.p ? ` · ${link.p}` : ""}. Is this the person you expected?
        {note ? ` ${note}` : ""}
      </p>
      <Button
        onClick={() => {
          if (!secrets) {
            sessionStorage.setItem(
              "tomato.link",
              `flyingtomato://add?u=${link.u}&p=${link.p}&n=${link.n}${link.i ? `&i=${encodeURIComponent(link.i)}` : ""}`,
            );
            setNote("Open your account first.");
            return;
          }
          const want = link.p.replace(/\D/g, "");
          let wantToken = "";
          try {
            wantToken = want ? tokens("p", want).token : "";
          } catch {
            setNote("That number is not a Flying Tomato number.");
            return;
          }
          const viaContainers = () =>
          void searchDirectory(link.u).then((rows) => {
            const hit = rows.find((row) => row.handle.toLowerCase() === link.u.toLowerCase());
            if (!hit) {
              setNote("That name is not online.");
              return;
            }
            // the container never holds numbers, so compare blinded tokens: the card's against the link's
            const theirs = cardFor(hit.address)?.tp;
            if (wantToken && theirs && theirs !== wantToken) {
              setNote("That number does not match this name.");
              return;
            }
            touchSeen(hit.address, hit.at);
            void introduce(hit.address, hit.displayName || link.n);
            setLink(null);
          });
          // Phone to phone first: the link carries the inviter's own I2P address, so no container is needed.
          if (link.i && canSayDirect()) {
            setNote("Reaching that phone directly.");
            void exchangeCards(link.i)
              .then((card) => {
                if (card.handle !== link.u.toLowerCase().replace(/^@/, "") || (wantToken && card.tp !== wantToken)) {
                  setNote("That phone answered with a different name or number.");
                  return;
                }
                const address = `${card.handle}@flyingtomato`;
                touchSeen(address, Date.now());
                void introduce(address, card.displayName || link.n);
                setLink(null);
              })
              .catch((err: unknown) => {
                setNote(`${err instanceof Error ? err.message : "That phone did not answer."} Trying containers.`);
                viaContainers();
              });
            return;
          }
          viaContainers();
        }}
      >
        Yes
      </Button>
      <Button variant="quiet" onClick={() => setLink(null)}>
        No
      </Button>
    </div>
  );
}

function NavButton({
  item,
  active,
  onClick,
}: {
  item: (typeof NAV)[number];
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm ${active ? "bg-raised text-clove" : "text-muted"}`}
    >
      <Icon className="size-4" />
      {item.label}
    </button>
  );
}
