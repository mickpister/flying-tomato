import { useEffect, useState } from "react";
import { useFlyingTomato, memberCanOpen } from "@/lib/flyingtomato/store";
import { formatPhone } from "@/lib/flyingtomato/phonebook";
import type { ChatFile, Circle, Peer } from "@/lib/flyingtomato/types";
import { isOnline, readAnnouncements, readBlocked } from "@/lib/flyingtomato/presence";
import { hasReceipt, opener, seenAt } from "@/lib/flyingtomato/delivery";
import { deliveryState, fetchFileFrom, outboxHas, sendNow, transferState } from "@/lib/flyingtomato/directory";
import { openFile, type FileRef } from "@/lib/flyingtomato/files";
import { storageRoom } from "@/lib/flyingtomato/blobstore";
import { standing } from "@/lib/flyingtomato/keyring";
import { PeopleSearch } from "./people";
import { Composer } from "./composer";
import { Button, Card, TextField, clock } from "./ui";
import "./signal.css";

export function MailView() {
  const threads = useFlyingTomato((s) => s.threads);
  const activeThread = useFlyingTomato((s) => s.activeThread);
  const setActiveThread = useFlyingTomato((s) => s.setActiveThread);
  const peers = useFlyingTomato((s) => s.peers);
  const circles = useFlyingTomato((s) => s.circles);
  const secrets = useFlyingTomato((s) => s.secrets);
  const profile = useFlyingTomato((s) => s.profile);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [circleName, setCircleName] = useState("");
  const [showCircle, setShowCircle] = useState(false);
  const sendDirect = useFlyingTomato((s) => s.sendDirect);
  const sendCircle = useFlyingTomato((s) => s.sendCircle);
  const shareFile = useFlyingTomato((s) => s.shareFile);
  const createCircle = useFlyingTomato((s) => s.createCircle);
  const removeMember = useFlyingTomato((s) => s.removeMember);
  const approvePeer = useFlyingTomato((s) => s.approvePeer);
  const roster = useFlyingTomato((s) => s.roster);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      if (sessionStorage.getItem("tomato.search")) {
        setReading(false);
        return;
      }
    } catch {
      // sessionStorage unavailable
    }
    if (activeThread && threads.some((item) => item.id === activeThread)) setReading(true);
    else setReading(false);
  }, [activeThread, threads]);
  useEffect(() => {
    const show = () => setReading(false);
    window.addEventListener("tomato-search", show);
    return () => window.removeEventListener("tomato-search", show);
  }, []);

  const thread = threads.find((item) => item.id === activeThread) ?? null;
  const pending = peers.filter((peer) => !peer.trusted);
  const circle = circles.find((item) => item.id === thread?.id);

  async function submit(text: string) {
    if (!thread) return;
    setBusy(true);
    setError("");
    try {
      if (thread.kind === "direct") await sendDirect(thread.id, text);
      else sendCircle(thread.id, text);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The letter was not sent.");
    } finally {
      setBusy(false);
    }
  }

  function sendPicked(file: File) {
    if (!thread) return;
    setBusy(true);
    setError("");
    void (async () => {
      // The only limit is this phone's free space: the file is kept sealed here until the contact's phone takes it.
      const room = await storageRoom();
      if (room !== null && file.size * 2 > room) throw new Error(`${file.name} needs about ${Math.ceil((file.size * 2) / 1e6)} MB free; this phone has ${Math.floor(room / 1e6)} MB.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      await shareFile(thread.id, { name: file.name, mime: file.type || "application/octet-stream", bytes }, "");
    })()
      .catch((err) => setError(err instanceof Error ? err.message : "The file was not sent."))
      .finally(() => setBusy(false));
  }

  const openChat = reading && thread != null;

  return (
    <div className="sig-app">
      <div className={openChat ? "sig-list is-closed" : "sig-list"}>
        <div className="sig-head">
          <div>
            <p className="sig-phone">{profile?.phone ? formatPhone(profile.phone) : profile ? `@${profile.handle}` : ""}</p>
          </div>
          <Button variant="quiet" onClick={() => setShowCircle((value) => !value)}>
            Circle
          </Button>
        </div>
        <div className="p-2">
          <PeopleSearch />
        </div>
        {pending.map((peer) => (
          <Card key={peer.address} className="mb-3">
            <p className="text-sm text-fg">{peer.name} is waiting for approval.</p>
            <p className="mt-1 text-xs text-muted">{peer.about}</p>
            <Button className="mt-3" onClick={() => approvePeer(peer.address)}>
              Approve {peer.address}
            </Button>
          </Card>
        ))}
        {showCircle ? (
          <Card className="mb-3">
            <TextField label="Circle name" value={circleName} onChange={(e) => setCircleName(e.target.value)} />
            <p className="mt-2 text-xs text-muted">Selected people are already authorized for mail and calls.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {roster.map((address) => {
                const peer = peers.find((item) => item.address === address);
                return (
                  <span key={address} className="rounded-full border border-clove px-3 py-1 text-sm text-fg">
                    {peer?.name ?? address}
                  </span>
                );
              })}
            </div>
            <Button
              className="mt-3"
              disabled={roster.length === 0}
              onClick={() => {
                const names = roster.map((address) => peers.find((peer) => peer.address === address)?.name ?? address);
                createCircle(circleName.trim() || names.join(", "), roster);
                setReading(true);
                setShowCircle(false);
                setCircleName("");
              }}
            >
              Use this circle
            </Button>
          </Card>
        ) : null}
        <ul>
          {threads.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  setActiveThread(item.id);
                  setReading(true);
                }}
                className={item.id === activeThread ? "sig-row is-active" : "sig-row"}
              >
                <span className="sig-avatar" style={{ boxShadow: `inset 0 0 0 3px ${readBlocked().includes(item.id) ? "#ff4b3a" : readAnnouncements().some((card) => card.address === item.id && isOnline(card.at)) ? "#3dd68c" : "#f5c542"}` }}>{item.title.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="sig-name">{item.title}</span>
                  <span className="sig-preview">{item.messages.at(-1)?.body ?? item.subtitle}</span>
                </span>
                <span className="sig-time">{item.messages.at(-1) ? clock(item.messages.at(-1)!.at) : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {openChat && thread ? (
        <div className="sig-thread">
          <div className="flex h-full min-h-0 flex-col">
            <div className="sig-head">
              <button type="button" className="sig-back" onClick={() => setReading(false)}>
                ‹
              </button>
              <span className="sig-avatar">{thread.title.slice(0, 1).toUpperCase()}</span>
              <div>
                <strong>{thread.title}</strong>
                <p className="sig-phone">{thread.subtitle}</p>
                {circle ? null : <Signed address={thread.id} />}
              </div>
            </div>
            {circle && secrets ? <EpochNote circle={circle} peers={peers.filter((p) => p.trusted)} /> : null}
            <div className="sig-log">
              {thread.messages.length === 0 ? (
                <p className="sig-system">No messages yet.</p>
              ) : (
                thread.messages.map((message) =>
                  message.system ? (
                    <p key={message.id} className="sig-system">
                      {message.body}
                    </p>
                  ) : (
                    <div
                      key={message.id}
                      className={`sig-bubble ${message.outgoing ? "mine" : "theirs"} ${
                        (message.outgoing ? opener(thread.id) !== "them" : opener(thread.id) === "them") ? "req" : "res"
                      }`}
                    >
                      {message.body ? <p>{message.body}</p> : null}
                      {message.file ? <Attachment file={message.file} light /> : null}
                      {message.fileRef ? <SharedFile fileRef={message.fileRef} from={thread.id} outgoing={message.outgoing} /> : null}
                      <p className="sig-meta">
                        {clock(message.at)}
                        {message.outgoing ? <Delivery id={message.id} online={isOnline(seenAt(thread.id))} /> : null}
                      </p>
                    </div>
                  ),
                )
              )}
            </div>
            {circle ? (
              <div className="flex flex-wrap gap-2 px-3">
                {circle.epochs.at(-1)?.members
                  .filter((address) => address !== `${secrets?.handle}@flyingtomato`)
                  .map((address) => (
                    <Button key={address} variant="quiet" onClick={() => removeMember(circle.id, address)}>
                      Remove {address}
                    </Button>
                  ))}
              </div>
            ) : null}
            <Composer disabled={busy} onSend={(text) => void submit(text)} onFile={sendPicked} />
            {error ? <p className="px-3 pb-2 text-sm text-clay">{error}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Whether both phones have signed each other's keys for this chat. */
function Signed({ address }: { address: string }) {
  const level = standing(address);
  if (level === "none") return null;
  return <p className="sig-phone">{level === "mutual" ? "Keys signed by both of you" : "You signed their keys · waiting for theirs"}</p>;
}

/** Where an outgoing message is, from this phone's own records: the other side's receipt, or how far it got. */
function Delivery({ id, online }: { id: string; online: boolean }) {
  const [busy, setBusy] = useState(false);
  if (hasReceipt(id)) return <> · Delivered</>;
  const row = deliveryState(id);
  if (!row) return <>{online ? " · Not confirmed" : " · Not confirmed yet"}</>;
  if (row.state === "phone") return <> · Reached their phone</>;
  if (row.state === "container") return <> · Held for them by a container</>;
  if (row.state === "waiting" && !row.tries) return <> · Sending</>;
  const label = row.state === "failed" ? ` · Not sent${row.error ? `: ${row.error}` : ""}` : ` · Waiting to send${row.tries ? ` (try ${row.tries})` : ""}`;
  return (
    <>
      {label}
      {row.state === "waiting" || outboxHas(id) ? (
        <button
          type="button"
          className="ml-2 underline"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void sendNow(id).finally(() => setBusy(false));
          }}
        >
          {busy ? "Sending" : row.state === "failed" ? "Try again" : "Send now"}
        </button>
      ) : null}
    </>
  );
}

/** A file sent by reference: opened from this phone's file store, or fetched from the sender's phone with progress. */
function SharedFile({ fileRef, from, outgoing }: { fileRef: FileRef; from: string; outgoing: boolean }) {
  const [url, setUrl] = useState("");
  const [tick, setTick] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let made = "";
    void openFile(fileRef).then((bytes) => {
      if (!alive || !bytes) return;
      made = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: fileRef.mime }));
      setUrl(made);
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [fileRef, tick]);
  useEffect(() => {
    if (url) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [url]);
  const moving = transferState(fileRef.id);
  const size = fileRef.size >= 1e6 ? `${(fileRef.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(fileRef.size / 1e3))} KB`;
  if (url) {
    return (
      <div className="mt-2">
        {fileRef.mime.startsWith("image/") ? <img src={url} alt={fileRef.name} className="sig-file max-h-64" /> : null}
        <a href={url} download={fileRef.name} className="mt-1 block text-xs underline">
          {fileRef.name} · {size}
        </a>
        {outgoing && moving?.state === "sending" ? (
          <p className="text-xs">Sending {moving.have} of {moving.of} · {Math.round(moving.bytesPerSecond / 1000)} KB/s</p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="mt-2 text-xs">
      <p>
        {fileRef.name} · {size}
      </p>
      {moving?.state === "receiving" ? (
        <p>
          Receiving {moving.have} of {moving.of} · {Math.round(moving.bytesPerSecond / 1000)} KB/s
        </p>
      ) : moving?.state === "failed" || error ? (
        <p>
          {error || moving?.error}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setError("");
              void fetchFileFrom(from, fileRef)
                .then(() => setTick((n) => n + 1))
                .catch((err: unknown) => setError(err instanceof Error ? err.message : "It did not come through."));
            }}
          >
            Try again
          </button>
        </p>
      ) : (
        <p>Waiting for the sender's phone.</p>
      )}
    </div>
  );
}

function Attachment({ file, light }: { file: ChatFile; light: boolean }) {
  const href = `data:${file.mime};base64,${file.data}`;
  return (
    <div className="mt-2">
      {file.mime.startsWith("image/") ? (
        <img src={href} alt={file.name} className="sig-file max-h-64" />
      ) : null}
      <a href={href} download={file.name} className={`mt-1 block text-xs underline ${light ? "text-ink" : "text-clove"}`}>
        {file.name}
      </a>
    </div>
  );
}
function EpochNote({ circle, peers }: { circle: Circle; peers: Peer[] }) {
  const secrets = useFlyingTomato((s) => s.secrets);
  if (!secrets) return null;
  const epoch = circle.epochs.at(-1);
  if (!epoch) return null;
  const lines = peers.map((peer) => {
    const open = memberCanOpen(circle, epoch.n, peer, peer.address);
    return `${peer.name} ${open ? "can open" : "cannot open"} epoch ${epoch.n}`;
  });
  const self = memberCanOpen(circle, epoch.n, secrets, `${secrets.handle}@flyingtomato`);
  return (
    <p className="mt-2 text-xs text-muted">
      You {self ? "can" : "cannot"} open the current key. {lines.join(". ")}.
    </p>
  );
}
