import { useEffect, useState, type FormEvent } from "react";
import { boundSelf } from "@/lib/flyingtomato/directory";
import {
  checkMyName,
  claimName,
  conflictText,
  containerInfo,
  dateText,
  describeContainer,
  forgetMyName,
  myNames,
  normName,
  openSite,
  parseDins,
  resolveName,
  type ContainerInfo,
  type MyName,
  type Resolution,
  type SitePage,
} from "@/lib/flyingtomato/names";
import { readSeeds } from "@/lib/flyingtomato/seeds";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { NAMES } from "@/lib/flyingtomato/contract.mjs";
import { Button, Card } from "./ui";

const STATE_COLOR: Record<string, string> = { accepted: "#3dd68c", pending: "#f5c542", taken: "#ff4b3a", full: "#ff4b3a", lost: "#ff4b3a", elsewhere: "#a1a1a6", error: "#ff4b3a" };

/** Claim dins://name.tomato through your own containers, and see the names you hold. On the People screen. */
export function NamesPanel() {
  const [draft, setDraft] = useState("");
  const [boxes, setBoxes] = useState<ContainerInfo[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [mine, setMine] = useState<MyName[]>(() => myNames());

  const own = readSeeds().filter((s) => s.own);
  const ownKey = own.map((s) => s.dest).join(",");
  useEffect(() => {
    let stop = false;
    void Promise.all(own.map((s) => containerInfo(s.dest))).then((rows) => {
      if (stop) return;
      setBoxes(rows);
      setChosen(rows.filter((r) => !r.error && r.left > 0).map((r) => r.dest));
    });
    return () => {
      stop = true;
    };
    // own is derived from ownKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownKey]);

  let clean = "";
  let fault = "";
  if (draft.trim()) {
    try {
      clean = normName(draft);
    } catch (err) {
      fault = err instanceof Error ? err.message : "That name is not usable.";
    }
  }

  async function claim(event: FormEvent) {
    event.preventDefault();
    const self = boundSelf();
    if (!self) return setNote("Sign in first.");
    if (!clean) return setNote(fault || "Type a name first.");
    if (chosen.length === 0) return setNote("Pick a container with names left.");
    setBusy(true);
    setNote("");
    try {
      const row = await claimName(self, clean, { dests: chosen, site: site.trim() || undefined });
      setNote(row.rows.map((r) => r.text).join(" "));
      setMine(myNames());
      setBoxes(await Promise.all(own.map((s) => containerInfo(s.dest))));
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The claim did not go through.");
    } finally {
      setBusy(false);
    }
  }

  async function check(name: string) {
    const self = boundSelf();
    if (!self) return;
    setBusy(true);
    try {
      await checkMyName(self, name);
      setMine(myNames());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-lg text-fg">Your dins name</h2>
      <p className="mt-1 text-sm text-muted">
        Claim a name like dins://plane.tomato so people can type it and land on you. The container stores a blinded token and your signed binding, never the name in clear and never your private key. Each container accepts only {NAMES.perNode} names in total. If two people claim the same name, the one first seen keeps it.
      </p>
      {own.length === 0 ? <p className="mt-3 text-sm text-clay">You have no container of your own yet. Add one on the Node screen to claim a name.</p> : null}
      <ul className="mt-3 grid gap-2">
        {boxes.map((box) => (
          <li key={box.dest} className="rounded-xl border border-line bg-bg px-3 py-2">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5"
                disabled={Boolean(box.error) || box.left <= 0}
                checked={chosen.includes(box.dest)}
                onChange={(event) => setChosen((prev) => (event.target.checked ? [...prev, box.dest] : prev.filter((d) => d !== box.dest)))}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-fg">
                  {box.label} · {box.error ? "not answering" : `${box.left} of ${box.limit} names left`} · {box.mode === "joined" ? `joined ${box.joined}` : "stands alone"}
                </span>
                <span className="block text-xs text-muted">{describeContainer(box)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <form onSubmit={claim} className="mt-3 grid gap-2">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">Name</span>
          <span className="flex items-center gap-1">
            <span className="text-sm text-muted">dins://</span>
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="plane"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-base text-fg outline-none"
            />
            <span className="text-sm text-muted">.tomato</span>
          </span>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">Your dins site (optional)</span>
          <input
            value={site}
            onChange={(event) => setSite(event.target.value.toLowerCase())}
            autoCapitalize="none"
            placeholder="a site name you published"
            className="min-h-12 w-full rounded-xl border border-line bg-bg px-3 text-base text-fg outline-none"
          />
        </label>
        {fault ? <p className="text-sm text-clay">{fault}</p> : null}
        <Button type="submit" disabled={busy || !clean || chosen.length === 0}>
          {busy ? "Working…" : clean ? `Claim dins://${clean}.tomato` : "Claim a name"}
        </Button>
      </form>
      {note ? <p className="mt-2 text-sm text-fg">{note}</p> : null}
      <h3 className="mt-4 text-sm font-medium text-fg">Names you hold</h3>
      {mine.length === 0 ? <p className="mt-1 text-sm text-muted">None yet.</p> : null}
      <ul className="mt-2 grid gap-2">
        {mine.map((row) => (
          <li key={row.name} className="rounded-xl border border-line bg-bg px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 font-mono text-sm text-fg">dins://{row.name}.tomato</span>
              <button type="button" className="text-sm text-clove" disabled={busy} onClick={() => void check(row.name)}>
                Check
              </button>
              <button
                type="button"
                className="text-xs text-muted"
                onClick={() => {
                  forgetMyName(row.name);
                  setMine(myNames());
                }}
              >
                Forget
              </button>
            </div>
            <ul className="mt-1 grid gap-1">
              {row.rows.map((r) => (
                <li key={r.dest} className="text-xs" style={{ color: STATE_COLOR[r.state] ?? "#a1a1a6" }}>
                  {r.text}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** One resolved dins name in People search: the person, how we know, any conflict, and their site. */
export function DinsAnswer({ query }: { query: string }) {
  const introduce = useFlyingTomato((s) => s.introduce);
  const [state, setState] = useState<{ found: Resolution | null; text: string; busy: boolean }>({ found: null, text: "", busy: true });
  const [page, setPage] = useState<SitePage | null | "none">(null);
  useEffect(() => {
    let stop = false;
    setState({ found: null, text: "", busy: true });
    setPage(null);
    const self = boundSelf();
    void resolveName(query, { self })
      .then((out) => !stop && setState({ found: out.found, text: out.text, busy: false }))
      .catch((err) => !stop && setState({ found: null, text: err instanceof Error ? err.message : "That name did not resolve.", busy: false }));
    return () => {
      stop = true;
    };
  }, [query]);
  const parsed = parseDins(query);
  if (state.busy) return <p className="mt-2 text-sm text-muted">Looking up dins://{parsed?.name}.tomato on your containers.</p>;
  const found = state.found;
  if (!found) return <p className="mt-2 text-sm text-muted">{state.text}</p>;
  const me = boundSelf()?.edPub;
  const how = {
    container: `Checked on ${found.reached} of your container${found.asked === 1 ? "" : "s"} just now${found.firstSeen ? `; first seen ${dateText(found.firstSeen)}` : ""}.`,
    cache: "From this phone's memory of names it resolved before.",
    self: "This is your own name.",
    keyring: "From your keyring: someone you exchanged keys with.",
    cards: "From your card book.",
    book: "From your phone book.",
  }[found.source];
  const conflict = conflictText(found, me);
  return (
    <div className="mt-2 grid gap-2 rounded-xl border border-line bg-surface px-3 py-2">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-fg">{found.displayName}</span>
          <span className="font-mono text-xs text-muted">dins://{found.name}.tomato{found.card ? ` · @${found.card.handle}` : ""}</span>
        </span>
        {found.address && found.source !== "self" ? (
          <button type="button" className="text-sm text-clove" onClick={() => void introduce(found.address!, found.displayName)}>
            Say hello
          </button>
        ) : null}
        <button
          type="button"
          className="text-sm text-clove"
          onClick={() => {
            setPage(null);
            void openSite(found).then((p) => setPage(p ?? "none"));
          }}
        >
          Site
        </button>
      </div>
      <p className="text-xs text-muted">{how}</p>
      {found.card?.direct ? <p className="text-xs text-muted">Their phone takes direct I2P streams.</p> : null}
      {conflict ? <p className="text-xs text-clay">{conflict}</p> : null}
      {page === "none" ? <p className="text-xs text-muted">{found.displayName} has no dins site on your containers.</p> : null}
      {page && page !== "none" ? <SiteText page={page} /> : null}
    </div>
  );
}

export function SiteText({ page }: { page: SitePage }) {
  return (
    <article className="rounded-xl border border-line bg-bg p-3">
      <h3 className="text-base text-fg">{page.title}</h3>
      <p className="mt-1 text-xs text-muted">dins site {page.name}, published by the name's owner.</p>
      <p className="mt-2 text-sm whitespace-pre-wrap text-fg">{page.text || "This site has no text."}</p>
    </article>
  );
}

/** The browser's address field with a dins:// address: the site if the name points to one, else the person. */
export function DinsVisit({ address, onPerson }: { address: string; onPerson: (query: string) => void }) {
  const [state, setState] = useState<{ text: string; page: SitePage | null }>({ text: "Looking up the name on your containers.", page: null });
  useEffect(() => {
    let stop = false;
    void (async () => {
      const out = await resolveName(address, { self: boundSelf() });
      if (stop) return;
      if (!out.found) return setState({ text: out.text, page: null });
      const page = await openSite(out.found);
      if (stop) return;
      if (page) return setState({ text: conflictText(out.found, boundSelf()?.edPub), page });
      onPerson(`dins://${out.found.name}.tomato`);
    })().catch((err) => !stop && setState({ text: err instanceof Error ? err.message : "That name did not resolve.", page: null }));
    return () => {
      stop = true;
    };
  }, [address, onPerson]);
  return (
    <div className="grid gap-2">
      {state.text ? <p className="text-sm text-muted">{state.text}</p> : null}
      {state.page ? <SiteText page={state.page} /> : null}
    </div>
  );
}
