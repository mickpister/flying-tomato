import { useEffect, useState } from "react";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { seedExempt, writeSeedCert, type SeedCert } from "@/lib/flyingtomato/seed-cert";
import { payInternalEth, payInternalSol, proveSol, THREAD_LAMPORTS, threadQuote } from "@/lib/flyingtomato/forum";
import { isAdminAddress, openMetaMaskSend, openNetworkSolanaPay, readLinked } from "@/lib/flyingtomato/external-wallets";
import { readBalance } from "@/lib/flyingtomato/wallets";
import { exportContainer, writeContainer } from "@/lib/flyingtomato/container";
import { listShops } from "@/lib/flyingtomato/market";
import { BackupOffer, MetaMaskIcon, PayChoice, PhantomIcon, TomatoMark } from "./pay-gate";
import {
  liveRooms,
  loadRooms,
  roomSizes,
  sayPrivate,
  sayPublic,
  seed,
  takePrivate,
  takePublic,
  upsert,
  usedBytes,
  visiblePrivate,
  type ThreadRoom,
} from "@/lib/flyingtomato/live-thread";
import { Button, Card } from "./ui";

const MIME = new Set(["image/jpeg", "image/png", "image/webp", "text/plain", "application/pdf"]);

export function ForumView() {
  const secrets = useFlyingTomato((s) => s.secrets);
  const addWallet = useFlyingTomato((s) => s.addWallet);
  const [mine, setMine] = useState<ThreadRoom[]>(() => loadRooms());
  const [open, setOpen] = useState<ThreadRoom[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [sizeMb, setSizeMb] = useState(32);
  const [fee, setFee] = useState("Starting a public thread costs 0.05 SOL, or the same value in ETH.");
  const [gap, setGap] = useState("No Solana wallet on this phone. No Ethereum wallet on this phone.");
  const [outside, setOutside] = useState(true);
  const [missing, setMissing] = useState({ sol: true, eth: true });
  const [offer, setOffer] = useState<{ sizeMb: number; tx: string } | null>(null);
  const [linked, setLinked] = useState(readLinked);
  const [text, setText] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [certText, setCertText] = useState("");
  const [seeding, setSeeding] = useState<string | null>(null);
  const room = mine.find((item) => item.id === current) ?? null;
  const handle = secrets?.handle ?? "";
  const present = room
    ? [...new Set([...(seeding === room.id ? [room.host] : []), ...room.lines.filter((line) => Date.now() - line.at < 20_000).map((line) => line.from)])]
    : [];

  function remember(next: ThreadRoom) {
    upsert(next);
    setMine(loadRooms());
  }

  useEffect(() => {
    if (!secrets || !seeding) return;
    const room = loadRooms().find((item) => item.id === seeding);
    if (!room) return;
    const beat = () => void seed(secrets.edSecret, room).catch(() => undefined);
    beat();
    const timer = window.setInterval(beat, 8000);
    return () => window.clearInterval(timer);
  }, [secrets, seeding]);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const rows = await liveRooms().catch(() => []);
      if (stop) return;
      setOpen(rows.filter((row) => row.visibility === "public" || visiblePrivate(row.host, handle)) as unknown as ThreadRoom[]);
      if (!secrets || !current) return;
      const local = loadRooms().find((item) => item.id === current);
      if (!local) return;
      const next =
        local.visibility === "public"
          ? await takePublic(local).catch(() => local)
          : await takePrivate(local, { address: `${secrets.handle}@flyingtomato`, xSecret: secrets.xSecret, kemSecret: secrets.kemSecret }).catch(() => local);
      if (!stop) remember(next);
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 8000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [secrets, current, handle]);

  useEffect(() => {
    void threadQuote().then((quote) => setFee(quote.text)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let stop = false;
    const look = async () => {
      const wallets = useFlyingTomato.getState().listWallets();
      const sol = wallets.find((item) => item.chain === "sol");
      const eth = wallets.find((item) => item.chain === "eth");
      const now = readLinked();
      if (!stop) setLinked(now);
      const lines: string[] = [];
      let local = Boolean(sol && isAdminAddress(sol.address));
      if (!sol) lines.push("No Solana wallet on this phone.");
      else if (!isAdminAddress(sol.address)) {
        try {
          const bal = await readBalance("sol", sol.address);
          if (bal.units < THREAD_LAMPORTS) lines.push("Solana balance is 0.");
          else local = true;
        } catch {
          lines.push("Solana balance did not answer.");
        }
      }
      if (!eth) lines.push("No Ethereum wallet on this phone.");
      else {
        try {
          const bal = await readBalance("eth", eth.address);
          const quote = await threadQuote().catch(() => null);
          if (!quote || bal.units < quote.ethWei) lines.push("Ethereum balance is 0.");
          else local = true;
        } catch {
          lines.push("Ethereum balance did not answer.");
        }
      }
      if (!stop) {
        setOutside(!local);
        setMissing({ sol: !sol, eth: !eth });
        setGap(local ? "" : lines.join(" "));
      }
    };
    void look();
    window.addEventListener("tomato-phantom", look);
    return () => {
      stop = true;
      window.removeEventListener("tomato-phantom", look);
    };
  }, [secrets]);

  useEffect(() => {
    const openDraft = (event: Event) => {
      if (!secrets) return;
      const detail = String((event as CustomEvent).detail ?? "");
      if (detail.length < 60) return;
      const raw = sessionStorage.getItem("tomato.thread.draft");
      if (!raw) return;
      const spec = JSON.parse(raw) as { title?: string; sizeMb?: number };
      const payer = readLinked().phantom;
      if (!spec.title || !payer) return;
      void proveSol(detail, payer)
        .then(() => {
          sessionStorage.removeItem("tomato.thread.draft");
          const next: ThreadRoom = {
            id: Math.random().toString(16).slice(2, 10),
            title: spec.title!,
            visibility: "public",
            sizeMb: (spec.sizeMb ?? 32) as ThreadRoom["sizeMb"],
            host: secrets.handle,
            hostAddress: `${secrets.handle}@flyingtomato`,
            xPub: secrets.xPub,
            kemPub: secrets.kemPub,
            lines: [],
          };
          sealAndOffer(next, detail);
        })
        .catch((err) => setNote(err instanceof Error ? err.message : "The network address has not received the payment."));
    };
    window.addEventListener("tomato-phantom", openDraft);
    return () => window.removeEventListener("tomato-phantom", openDraft);
  }, [secrets]);

  function sealAndOffer(next: ThreadRoom, tx: string) {
    remember(next);
    if (secrets) writeContainer(secrets.mnemonic, secrets.keyring, listShops(secrets.mnemonic, secrets.keyring));
    setCurrent(next.id);
    setSeeding(next.id);
    setTitle("");
    setOffer({ sizeMb: next.sizeMb, tx });
    setNote("");
  }

  function downloadOffer() {
    if (!secrets || !offer) return;
    const file = exportContainer(secrets.mnemonic, secrets.keyring);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([file], { type: "application/json" }));
    link.download = `thread-${offer.sizeMb}mb.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setOffer(null);
    setNote("Backup saved. You are responsible for keeping that file.");
  }

  async function createRoom() {
    if (!secrets) {
      setNote("Open the account first.");
      return;
    }
    const clean = title.trim();
    if (!clean) {
      setNote("Name the thread.");
      return;
    }
    setNote("");
    if (seedExempt(secrets.handle)) {
      sealAndOffer(
        {
          id: Math.random().toString(16).slice(2, 10),
          title: clean,
          visibility: "public",
          sizeMb: sizeMb as ThreadRoom["sizeMb"],
          host: secrets.handle,
          hostAddress: `${secrets.handle}@flyingtomato`,
          xPub: secrets.xPub,
          kemPub: secrets.kemPub,
          lines: [],
        },
        "seed",
      );
      return;
    }
    let tx = "";
    try {
      const wallets = useFlyingTomato.getState().listWallets();
      const sol = wallets.find((item) => item.chain === "sol");
      const eth = wallets.find((item) => item.chain === "eth");
      if (sol && isAdminAddress(sol.address)) {
        tx = "admin";
      } else if (sol) {
        const bal = await readBalance("sol", sol.address);
        if (bal.units >= THREAD_LAMPORTS) tx = await payInternalSol(secrets.mnemonic, secrets.keyring, sol);
      }
      if (!tx && eth) {
        const bal = await readBalance("eth", eth.address);
        const quote = await threadQuote();
        if (bal.units >= quote.ethWei) tx = await payInternalEth(secrets.mnemonic, secrets.keyring, eth, quote.ethWei);
      }
      if (!tx) {
        if (!sol && !eth) setNote("No Solana or Ethereum wallet on this phone. Pay with Phantom or MetaMask.");
        else setNote("This phone's wallet does not cover the fee. Pay with Phantom or MetaMask.");
        return;
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The post fee was not paid, so the thread was not opened.");
      return;
    }
    sealAndOffer(
      {
        id: Math.random().toString(16).slice(2, 10),
        title: clean,
        visibility: "public",
        sizeMb: sizeMb as ThreadRoom["sizeMb"],
        host: secrets.handle,
        hostAddress: `${secrets.handle}@flyingtomato`,
        xPub: secrets.xPub,
        kemPub: secrets.kemPub,
        lines: [],
      },
      tx,
    );
  }

  async function send(file?: { name: string; mime: string; body: string }) {
    if (!secrets || !room) return;
    setNote("");
    try {
      const next =
        room.visibility === "public"
          ? await sayPublic(secrets.edSecret, room, secrets.handle, text.trim(), file, reply ?? undefined)
          : await sayPrivate(secrets.edSecret, room, secrets.handle, text.trim(), file, { address: `${secrets.handle}@flyingtomato`, xPub: secrets.xPub, kemPub: secrets.kemPub, xSecret: secrets.xSecret, kemSecret: secrets.kemSecret });
      remember(next);
      setText("");
      setReply(null);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The line was not sent.");
    }
  }

  return (
    <div className="grid gap-3">
      <Card>
        <h1 className="text-xl text-fg">Threads</h1>
        <p className="mt-1 text-sm text-muted">
          {secrets && seedExempt(secrets.handle)
            ? "This phone holds a Flying Tomato full-node certificate. Threads on your own container do not pay the network fee."
            : `A thread is a public room, not a conversation between two people. Two people talk in Chats, and that stays between them. A thread stays up only while the phone that started it is online. Starting one costs 0.05 SOL, paid to the network address. ${fee}`}
        </p>
        {secrets && !seedExempt(secrets.handle) ? (
          <div className="mt-3 grid gap-2">
            <textarea
              value={certText}
              onChange={(event) => setCertText(event.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="Paste the full-node certificate"
              className="rounded-2xl border border-line bg-raised px-3 py-3 text-sm text-fg"
            />
            <Button
              variant="quiet"
              onClick={() => {
                try {
                  writeSeedCert(JSON.parse(certText) as SeedCert, secrets.handle);
                  setCertText("");
                  setNote("Full node saved. Your container does not pay the thread or shop fee.");
                } catch (err) {
                  setNote(err instanceof Error ? err.message : "That certificate was refused.");
                }
              }}
            >
              Save full-node certificate
            </Button>
          </div>
        ) : null}
      </Card>
      <Card>
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Thread name"
          className="min-h-11 w-full rounded-full border border-line bg-bg px-3 text-sm text-fg"
        />
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {roomSizes().map((size) => (
            <Button key={size} variant={sizeMb === size ? "primary" : "quiet"} onClick={() => setSizeMb(size)}>
              {size} MB
            </Button>
          ))}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-xs uppercase tracking-wide text-muted">Invoice</p>
          <div className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-sm text-fg">Public thread, {sizeMb} MB</span>
            <span className="text-sm text-fg">0.05 SOL</span>
          </div>
          <p className="mt-1 text-right text-xs text-muted">{fee}</p>
          <p className="mt-3 text-center text-sm text-fg">Pay now</p>
          <div className="mt-2 flex gap-2">
            <PayChoice label="Flying Tomato" mark={<TomatoMark />} onClick={() => void createRoom()} />
            <PayChoice
              label="Phantom"
              mark={<PhantomIcon bare />}
              onClick={() => {
                if (!title.trim()) {
                  setNote("Name the thread first.");
                  return;
                }
                openNetworkSolanaPay(THREAD_LAMPORTS, "Public thread");
                setNote("Phantom is opening a payment to the network address. It builds the transaction. This phone does not.");
              }}
            />
            <PayChoice
              label="MetaMask"
              mark={<MetaMaskIcon bare />}
              onClick={() => {
                if (!title.trim()) {
                  setNote("Name the thread first.");
                  return;
                }
                sessionStorage.setItem("tomato.thread.draft", JSON.stringify({ title: title.trim(), sizeMb }));
                void threadQuote()
                  .then((quote) => {
                    openMetaMaskSend(quote.ethWei);
                    setNote("MetaMask is opening. Confirm the Ethereum payment. It matches 0.05 SOL.");
                  })
                  .catch((err) => setNote(err instanceof Error ? err.message : "MetaMask did not open."));
              }}
            />
          </div>
        </div>
        {note ? <p className="mt-3 text-center text-sm text-muted">{note}</p> : null}
      </Card>
      {offer ? (
        <BackupOffer
          title="Payment received"
          body={`The network address received the fee. Your ${offer.sizeMb} MB encrypted container is ready. It holds this thread. Download it now, or skip.`}
          onDownload={downloadOffer}
          onSkip={() => {
            setOffer(null);
            setNote("Skipped. You are responsible for downloading a backup later.");
          }}
        />
      ) : null}
      {mine.map((item) => (
        <Card key={item.id}>
          <button type="button" className="w-full text-left" onClick={() => setCurrent(item.id)}>
            <p className="text-lg text-fg">{item.title}</p>
            <p className="text-xs text-muted">
              {item.visibility} · {item.sizeMb} MB · {(usedBytes(item) / (1024 * 1024)).toFixed(2)} MB used · {seeding === item.id ? "seeding" : "down"}
            </p>
          </button>
          {item.host === handle ? (
            <div className="mt-2 flex justify-center">
              <Button variant="quiet" onClick={() => setSeeding(seeding === item.id ? null : item.id)}>
                {seeding === item.id ? "Take it down" : "Bring it back"}
              </Button>
            </div>
          ) : null}
        </Card>
      ))}
      {open
        .filter((item) => !mine.some((local) => local.id === item.id))
        .map((item) => (
          <Card key={item.id}>
            <button
              type="button"
              className="w-full text-left"
              onClick={() => {
                remember(item);
                setCurrent(item.id);
              }}
            >
              <p className="text-lg text-fg">{item.title}</p>
              <p className="text-xs text-muted">
                @{item.host} is online · {item.visibility} · {item.sizeMb} MB
              </p>
            </button>
          </Card>
        ))}
      {room ? (
        <Card>
          <h2 className="text-lg text-fg">{room.title}</h2>
          <p className="text-xs text-muted">
            {room.host === handle
              ? seeding === room.id
                ? "You are seeding this."
                : "This thread is down until you bring it back."
              : open.some((item) => item.id === room.id)
                ? `@${room.host} is online.`
                : `@${room.host} is offline. The thread is down.`}
          </p>
          <div className="mt-3 grid gap-2">
            <p className="text-xs text-muted">
              Here now: {present.length ? present.map((name) => `@${name}`).join(", ") : "nobody is typing"}
            </p>
            {room.lines.filter((line) => !line.parent).map((line) => (
              <ThreadPost key={line.id} line={line} lines={room.lines} mine={handle} onReply={setReply} />
            ))}
          </div>
          {reply ? (
            <p className="mt-2 text-xs text-muted">
              Replying to @{room.lines.find((line) => line.id === reply)?.from}.{" "}
              <button type="button" className="underline" onClick={() => setReply(null)}>Cancel</button>
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={reply ? "Reply" : "Message"}
              className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-bg px-3 text-sm text-fg"
            />
            <Button onClick={() => void send()} disabled={!text.trim()}>
              Send
            </Button>
            <label className="grid min-h-11 cursor-pointer place-items-center rounded-full border border-line px-3 text-xs text-fg">
              File
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,text/plain,application/pdf"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (!MIME.has(file.type) || file.size > 150_000) {
                    setNote("Use a photo, a text file, or a PDF under 150 KB.");
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    const raw = String(reader.result ?? "");
                    const body = raw.slice(raw.indexOf(",") + 1);
                    void send({ name: file.name, mime: file.type, body });
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function ThreadPost({
  line,
  lines,
  mine,
  onReply,
  depth = 0,
}: {
  line: import("@/lib/flyingtomato/live-thread").ThreadLine;
  lines: import("@/lib/flyingtomato/live-thread").ThreadLine[];
  mine: string;
  onReply: (id: string) => void;
  depth?: number;
}) {
  const replies = lines.filter((item) => item.parent === line.id);
  return (
    <div className="rounded-2xl border border-line px-3 py-2" style={{ marginLeft: Math.min(depth, 4) * 12 }}>
      <p className="text-xs text-muted">@{line.from}</p>
      {line.text ? <p className={`text-sm ${line.from === mine ? "text-leaf" : "text-sea"}`}>{line.text}</p> : null}
      {line.file && line.file.mime.startsWith("image/") ? (
        <img src={`data:${line.file.mime};base64,${line.file.body}`} alt={line.file.name} className="mt-1 max-h-48 rounded-xl" />
      ) : null}
      {line.file && !line.file.mime.startsWith("image/") ? <p className="text-xs text-muted">{line.file.name}</p> : null}
      <button type="button" className="mt-1 text-xs text-muted underline" onClick={() => onReply(line.id)}>
        Reply
      </button>
      {replies.map((item) => (
        <div key={item.id} className="mt-2">
          <ThreadPost line={item} lines={lines} mine={mine} onReply={onReply} depth={depth + 1} />
        </div>
      ))}
    </div>
  );
}
