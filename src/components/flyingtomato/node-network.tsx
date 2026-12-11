import { useState } from "react";
import { boundSelf } from "@/lib/flyingtomato/directory";
import { entries } from "@/lib/flyingtomato/keyring";
import { readSeeds } from "@/lib/flyingtomato/seeds";
import { ageWords, canEditJoin, challengeSeed, lookupSealedKeys, publishSealedKeys, joinStatus, knownNode, nodeReport, syncNow, type NetStatus, type NodeReport, type SeedCheck } from "@/lib/flyingtomato/fullnode";
import { Button, Card } from "./ui";

const short = (s: string) => (s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s);

/**
 * The container as a node of the network: how long it has been up, its epoch, whether it proved it is seeded, and
 * whether it runs alone or joined with other containers. The join list is the operator's, edited with the admin token.
 */
export function NodeNetwork({ dest, token }: { dest: string; token: string }) {
  const where = dest.trim();
  const [report, setReport] = useState<NodeReport | null>(() => (where ? knownNode(where).report ?? null : null));
  const [seed, setSeed] = useState<SeedCheck | null>(() => (where ? knownNode(where).seed ?? null : null));
  const [net, setNet] = useState<NetStatus | null>(null);
  const [peer, setPeer] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(label: string, work: () => Promise<string>) {
    if (!where) {
      setNote("Enter your container's destination above first.");
      return;
    }
    setBusy(true);
    setNote(label);
    try {
      setNote(await work());
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The container did not answer.");
    } finally {
      setBusy(false);
    }
  }

  const needToken = () => {
    if (!canEditJoin(where, token)) throw new Error("The join list is the owner's. Enter the admin token above, or register this phone as the owner.");
    return token.trim();
  };

  return (
    <Card>
      <h2 className="text-base text-fg">This container on the network</h2>
      <p className="mt-1 text-sm text-muted">
        Containers recognise each other by a node key whose first start and rotating epoch keys are signed in one chain. Joined containers copy each other's public key-exchange records over I2P, so introductions keep working when any one phone or container is off. Phone to phone stays first.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run("Checking the container's chain…", async () => {
          const r = await nodeReport(where);
          setReport(r);
          return r.ok ? "Chain checked on this phone." : `This container's identity did not check: ${r.reason}`;
        })}>
          Check node
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => void run("Asking for random cells it claims to hold…", async () => {
          const s = await challengeSeed(where);
          setSeed(s);
          return s.ok ? `Seeded: ${s.checked} random cells answered correctly in ${(s.ms / 1000).toFixed(1)} s.` : `Not seeded: ${s.reason}`;
        })}>
          Check seeding
        </Button>
      </div>
      {report ? (
        report.ok ? (
          <ul className="mt-3 grid gap-1 text-sm text-fg">
            <li>
              {report.firstSeenAt !== null
                ? `First seen by its peers ${new Date(report.firstSeenAt).toLocaleDateString()} (${ageWords(Date.now() - report.firstSeenAt)}, counted by ${report.observedBy} peer${report.observedBy === 1 ? "" : "s"})`
                : "Not yet seen by any joined peer"}
            </li>
            <li className="text-muted">Its own claim: started {new Date(report.genesisAt).toLocaleDateString()} ({ageWords(report.ageMs)})</li>
            <li>Epoch {report.epoch}</li>
            <li>Node {short(report.nodePub)} · child {short(report.child)}</li>
            <li>
              {report.mode === "joined" ? `Joined with ${report.peers} peer${report.peers === 1 ? "" : "s"}` : "Standalone"}
              {report.listed > report.peers ? ` · ${report.listed - report.peers} listed not reached yet` : ""}
              {report.pending ? ` · ${report.pending} asking to join` : ""}
            </li>
            <li>
              Network started {new Date(report.networkGenesisAt).toLocaleDateString()}
              {report.networkGenesisChecked ? " (checked)" : " (only this container's own start could be checked)"}
            </li>
            {report.networkId ? <li>Network id {short(report.networkId)}</li> : null}
            <li>{report.records} shared records · {report.pieces} pieces, {report.cells} cells held</li>
          </ul>
        ) : (
          <p className="mt-3 text-sm text-clay">Identity did not check: {report.reason}</p>
        )
      ) : null}
      {seed ? (
        <p className={`mt-2 text-sm ${seed.ok ? "text-fg" : "text-clay"}`}>
          {seed.ok ? "Seeded" : "Not seeded"} · checked {new Date(seed.at).toLocaleString()}
          {seed.ok ? "" : ` · ${seed.reason} A container that is not seeded is not used to register names.`}
        </p>
      ) : null}

      <h3 className="mt-4 text-sm text-fg">Join list</h3>
      <p className="mt-1 text-sm text-muted">Peer containers this one joins, by their I2P destination. Leave it empty, or switch to standalone, to run alone.</p>
      <label className="mt-2 block text-sm text-fg">
        Peer destination
        <textarea value={peer} onChange={(event) => setPeer(event.target.value)} rows={2} className="mt-1 w-full rounded-2xl border border-line bg-raised px-3 py-2 text-sm" />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run("Adding…", async () => {
          const s = await joinStatus(where, needToken(), { add: peer.replace(/\s+/g, "") });
          setNet(s);
          setPeer("");
          return "Added. The container pulls from it on its next round, or press Sync now.";
        })}>
          Add peer
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => void run("Reading the join list…", async () => {
          setNet(await joinStatus(where, needToken()));
          return "";
        })}>
          Show list
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => void run("Pulling records from the listed peers…", async () => {
          const s = await syncNow(where, needToken());
          setNet(s);
          return s.mode === "joined" ? `Joined with ${s.peers} of ${s.listed} listed peers.` : "Standalone: no listed peer answered.";
        })}>
          Sync now
        </Button>
        {net ? (
          <Button variant="quiet" disabled={busy} onClick={() => void run("Saving…", async () => {
            const s = await joinStatus(where, needToken(), { standalone: !net.standalone });
            setNet(s);
            return s.standalone ? "Standalone: this container no longer pulls from peers." : "Joining again with the listed peers.";
          })}>
            {net.standalone ? "Join the listed peers" : "Run standalone"}
          </Button>
        ) : null}
      </div>
      {net ? (
        <div className="mt-2 text-sm text-fg">
          <p>{net.mode === "joined" ? `Joined · ${net.peers} of ${net.listed} peers answering` : net.standalone ? "Standalone (switched off)" : "Standalone"} · {net.records} shared records</p>
          {net.list.length === 0 ? <p className="text-muted">No peers listed.</p> : null}
          <ul className="mt-1 grid gap-1">
            {net.list.map((row) => (
              <li key={row.dest} className="flex items-center justify-between gap-2">
                <span>
                  {short(row.dest)} · {row.ok ? `node ${short(row.nodePub ?? "")}, epoch ${row.n ?? 0}` : row.error ? `not reached: ${row.error}` : "not reached yet"}
                  {row.seeded ? (row.seeded.ok ? " · seeded" : " · not seeded") : ""}
                  {row.ok && !row.mutual ? " · has not listed this container back" : ""}
                </span>
                <Button variant="quiet" disabled={busy} onClick={() => void run("Removing…", async () => {
                  setNet(await joinStatus(where, needToken(), { remove: row.dest }));
                  return "Removed from the join list.";
                })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          {net.pending.length ? (
            <>
              <p className="mt-2 text-muted">Asking to join (add one to accept):</p>
              <ul className="grid gap-1">
                {net.pending.map((row) => (
                  <li key={row.nodePub} className="flex items-center justify-between gap-2">
                    <span>node {short(row.nodePub)}</span>
                    <Button variant="quiet" disabled={busy} onClick={() => void run("Adding…", async () => {
                      setNet(await joinStatus(where, needToken(), { add: row.dest }));
                      return "Added to the join list.";
                    })}>
                      Accept
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
      <KeyServer dest={where} />
    </Card>
  );
}

/**
 * The key server: this person's public keys, sealed under their @name and number, kept by every joined container.
 * Only someone who already knows the name or number can find and open them. Certificates go only if chosen.
 */
function KeyServer({ dest }: { dest: string }) {
  const [withCerts, setWithCerts] = useState(false);
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<string>) {
    if (!dest) {
      setNote("Enter your container's destination above first.");
      return;
    }
    setBusy(true);
    try {
      setNote(await work());
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The container did not answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <h3 className="text-sm text-fg">Key server</h3>
      <p className="mt-1 text-sm text-muted">
        Your public keys, sealed under your @name and your number, on every joined container. Nobody can list them; only someone who already knows your name or number can open them.
      </p>
      <label className="mt-2 flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={withCerts} onChange={(event) => setWithCerts(event.target.checked)} />
        Include the certificates my contacts signed for me (it shows who vouched for you to anyone who knows your name)
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(async () => {
          const self = boundSelf();
          if (!self) throw new Error("Open your account first.");
          const certs = withCerts ? entries().map((e) => e.received).filter(Boolean) : [];
          const card = { handle: self.handle, displayName: self.displayName, edPub: self.edPub, xPub: self.xPub, kemPub: self.kemPub };
          const put = await publishSealedKeys(dest, self, { card, certs });
          return `Sealed keys published under ${put === 2 ? "your @name and your number" : "your @name"}${certs.length ? `, with ${certs.length} certificate${certs.length === 1 ? "" : "s"}` : ""}.`;
        })}>
          Publish my sealed keys
        </Button>
      </div>
      <label className="mt-3 block text-sm text-fg">
        Look up keys by @name or number
        <input value={who} onChange={(event) => setWho(event.target.value)} className="mt-1 w-full rounded-full border border-line bg-raised px-3 py-2 text-sm" />
      </label>
      <div className="mt-2">
        <Button variant="quiet" disabled={busy || !who.trim()} onClick={() => void run(async () => {
          const digits = who.replace(/\D/g, "");
          const byNumber = digits.length >= 10 && !/[a-z]/i.test(who.replace(/^@/, ""));
          const found = await lookupSealedKeys([dest, ...readSeeds().map((s) => s.dest).filter((d) => d !== dest)], byNumber ? "p" : "h", byNumber ? digits : who.trim().replace(/^@/, "").toLowerCase());
          if (!found) return "No sealed keys under that name or number on your containers.";
          const certs = Array.isArray(found.payload.certs) ? found.payload.certs.length : 0;
          return `Opened: key ${short(found.edPub)}${certs ? `, with ${certs} certificate${certs === 1 ? "" : "s"}` : ""}.`;
        })}>
          Look up
        </Button>
      </div>
      {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
    </div>
  );
}
