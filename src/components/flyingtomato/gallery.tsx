import { useEffect, useState } from "react";
import { CHAINS, type ChainId } from "@/lib/flyingtomato/chains";
import { boundContext, handshake, handshakeOk } from "@/lib/flyingtomato/escrow";
import { fetchGallery, type Piece } from "@/lib/flyingtomato/gallery";
import { Button, Card } from "./ui";

const ARCHIVE = "tomato.gallery.archive";

function readArchive(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ARCHIVE) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function Gallery({
  rows,
  phone,
  handle,
  edSecret,
}: {
  rows: { chain: ChainId; address: string }[];
  phone?: string;
  handle?: string;
  edSecret?: string;
}) {
  const [pieces, setPieces] = useState<(Piece & { bound: boolean })[]>([]);
  const [note, setNote] = useState("");
  const [archive, setArchive] = useState<string[]>(() => readArchive());
  const [isolated, setIsolated] = useState(false);
  const [front, setFront] = useState(true);

  useEffect(() => {
    let stop = false;
    setNote(rows.length ? "Reading receipts." : "");
    void fetchGallery(rows)
      .then((next) => {
        if (stop) return;
        const bound = next.map((piece) => {
          if (!phone || !handle || !edSecret) return { ...piece, bound: false };
          try {
            const context = boundContext("receipt", [piece.chain, piece.id, piece.owner]);
            const card = handshake(phone, handle, edSecret, context);
            return { ...piece, bound: handshakeOk(card, context) };
          } catch {
            return { ...piece, bound: false };
          }
        });
        setPieces(bound);
        setNote(bound.length ? "" : "No receipts on the wallets you opened.");
      })
      .catch(() => {
        if (!stop) setNote("The receipt feed did not answer.");
      });
    return () => {
      stop = true;
    };
  }, [rows.map((row) => `${row.chain}:${row.address}`).join("|"), phone, handle, edSecret]);

  function keep(id: string, archived: boolean) {
    const next = archived ? [...archive.filter((item) => item !== id), id] : archive.filter((item) => item !== id);
    setArchive(next);
    localStorage.setItem(ARCHIVE, JSON.stringify(next));
  }

  const shown = pieces
    .filter((piece) => (isolated ? archive.includes(piece.id) : !archive.includes(piece.id)))
    .sort((a, b) => (front ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)));

  return (
    <Card>
      <h2 className="text-2xl text-fg">Entities</h2>
      <p className="mt-1 text-sm text-muted">Only a receipt the chain still assigns to one of your addresses is shown.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant={isolated ? "quiet" : "primary"} onClick={() => setIsolated(false)}>
          Gallery
        </Button>
        <Button variant={isolated ? "primary" : "quiet"} onClick={() => setIsolated(true)}>
          Archive
        </Button>
        <Button variant="quiet" onClick={() => setFront((value) => !value)}>
          {front ? "Front first" : "Back first"}
        </Button>
      </div>
      {note ? <p className="mt-3 text-sm text-muted">{note}</p> : null}
      <ul className="mt-3 grid gap-3">
        {shown.map((piece) => {
          const chain = CHAINS.find((item) => item.id === piece.chain);
          return (
            <li key={piece.id} className="rounded-2xl bg-raised p-3">
              {piece.image ? <img src={piece.image} alt="" className="mb-2 h-36 w-full rounded-xl object-cover" /> : null}
              <p className="text-sm text-fg">{piece.name}</p>
              <p className="text-xs text-muted">
                {chain?.name ?? piece.chain} · {piece.kind}
                {piece.bound ? " · bound to this phone" : ""}
              </p>
              <Button variant="quiet" className="mt-2" onClick={() => keep(piece.id, !archive.includes(piece.id))}>
                {archive.includes(piece.id) ? "Return to gallery" : "Archive"}
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
