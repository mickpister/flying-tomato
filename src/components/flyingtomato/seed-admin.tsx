import { useState } from "react";
import { noteSeed } from "@/lib/flyingtomato/alive";
import { listingStatus } from "@/lib/flyingtomato/directory";
import { addSeed, removeSeed, readSeeds } from "@/lib/flyingtomato/seeds";
import { VERSION } from "@/lib/flyingtomato/node-link";
import { DirectCard } from "./direct-card";
import { Button, Card } from "./ui";

type Status = { online?: boolean; budget?: number; used?: number; files?: number; dest?: string; at?: number; error?: string; bytes?: number; data?: string };

function bridge() {
  return (window as unknown as { Tomato?: { dinsAdmin?: (dest: string, path: string, body: string) => string } }).Tomato;
}

export function SeedAdmin() {
  const [dest, setDest] = useState("");
  const [token, setToken] = useState("");
  const [gigs, setGigs] = useState("10");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [mirror, setMirror] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [seedsNow, setSeedsNow] = useState(() => readSeeds());

  async function call(path: string, body: Record<string, unknown>) {
    const native = bridge();
    if (!native?.dinsAdmin) {
      setNote("This phone cannot reach a container yet.");
      return null;
    }
    const text = native.dinsAdmin(dest.trim(), path, JSON.stringify({ token: token.trim(), ...body }));
    try {
      const parsed = JSON.parse(text) as Status;
      if (parsed.budget && parsed.dest) noteSeed({ dest: parsed.dest, at: parsed.at || Date.now(), budget: parsed.budget, used: parsed.used || 0, files: parsed.files || 0 });
      setStatus(parsed);
      setNote(
        parsed.error
          || (parsed.data ? "Restored from the private backup on this container." : "")
          || (parsed.bytes && !parsed.dest ? "Private backup stored on this container. It was not published." : "")
          || (parsed.online ? "Container is seeding. It counts as online." : "Budget saved. It counts once the budget is above zero and the destination is up."),
      );
      return parsed;
    } catch {
      setNote(text || "The container did not answer.");
      return null;
    }
  }

  return (
    <div className="grid gap-3">
      <Card>
        <h1 className="text-xl text-fg">Container {VERSION}</h1>
        <p className="mt-1 text-sm text-muted">
          A container you leave running is a peer. Files you seed stay on DINS. A private backup, if you elect one, stays on that container only. It is not published, and no other person learns where it sits.
        </p>
      </Card>
      <DirectCard />
      <Card>
        <label className="block text-sm text-fg">
          Destination
          <textarea value={dest} onChange={(event) => setDest(event.target.value)} rows={3} className="mt-1 w-full rounded-2xl border border-line bg-raised px-3 py-2 text-sm" />
        </label>
        <label className="mt-3 block text-sm text-fg">
          Admin token
          <input value={token} onChange={(event) => setToken(event.target.value)} className="mt-1 w-full rounded-full border border-line bg-raised px-3 py-2 text-sm" />
        </label>
        <label className="mt-3 block text-sm text-fg">
          Disk to seed, in GB
          <input value={gigs} onChange={(event) => setGigs(event.target.value)} inputMode="decimal" className="mt-1 w-full rounded-full border border-line bg-raised px-3 py-2 text-sm" />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => void call("/v1/seed/budget", { bytes: Math.round(Number(gigs) * 1024 * 1024 * 1024) })}>Set disk</Button>
          <Button variant="quiet" onClick={() => void call("/v1/seed/list", {})}>
            Refresh
          </Button>
        </div>
        {status ? (
          <p className="mt-3 text-sm text-fg">
            {status.online ? "Online" : "Not seeding"} · {status.files ?? 0} files · {status.used ?? 0} bytes of {status.budget ?? 0}
          </p>
        ) : null}
        {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
      </Card>
      <Card>
        <h2 className="text-base text-fg">Finding people</h2>
        <p className="mt-1 text-sm text-muted">
          People are found and introduced through containers over I2P, never through a public server. Add the container above, or a community one, and this phone lists itself there if you chose to be listed.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            onClick={() => {
              setNote(addSeed(dest) ? "This container now carries your introductions." : "That is not a container destination.");
              setSeedsNow(readSeeds());
            }}
          >
            Use this container
          </Button>
        </div>
        {seedsNow.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No container is set. People with your invite link can still reach this phone directly, but searching by name needs a container.</p>
        ) : (
          <ul className="mt-2 grid gap-1 text-sm text-fg">
            {seedsNow.map((seed) => (
              <li key={seed.dest} className="flex items-center justify-between gap-2">
                <span>{seed.label}</span>
                {seed.own ? (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      removeSeed(seed.dest);
                      setSeedsNow(readSeeds());
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm text-muted">
          {(() => {
            const now = listingStatus();
            if (!now.at) return "Not published yet.";
            if (now.reachable > 0) return `${now.listed ? "Listed" : "Private"} on ${now.reachable} of ${now.asked} containers.`;
            return now.error ?? "No container answered.";
          })()}
        </p>
      </Card>
      <Card>
        <label className="block text-sm text-fg">
          File name
          <input value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-full border border-line bg-raised px-3 py-2 text-sm" />
        </label>
        <label className="mt-3 flex items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={mirror} onChange={(event) => setMirror(event.target.checked)} />
          Also keep a private backup on this container
        </label>
        <input
          type="file"
          className="mt-3 block text-sm"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
              const bytes = new Uint8Array(reader.result as ArrayBuffer);
              let binary = "";
              for (const byte of bytes) binary += String.fromCharCode(byte);
              const data = btoa(binary);
              const label = name || file.name;
              void call("/v1/seed/file", { name: label, data }).then(() => {
                if (mirror) void call("/v1/seed/mirror", { name: label, data });
              });
            };
            reader.readAsArrayBuffer(file);
          }}
        />
        <div className="mt-3">
          <Button variant="quiet" onClick={() => void call("/v1/seed/restore", { name })}>
            Restore private backup
          </Button>
        </div>
      </Card>
    </div>
  );
}
