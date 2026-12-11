import { useState, type FormEvent } from "react";
import { Button, Card } from "./ui";

export function DappBrowser() {
  const [draft, setDraft] = useState("");
  const [loaded, setLoaded] = useState("");
  const [refused, setRefused] = useState(false);

  function open(event: FormEvent) {
    event.preventDefault();
    const next = httpsOnly(draft);
    if (!next) {
      setRefused(true);
      return;
    }
    setRefused(false);
    const bridge = (window as unknown as { Tomato?: { openSite?: (url: string) => void } }).Tomato;
    if (bridge?.openSite) {
      bridge.openSite(next);
      setLoaded("phone");
      return;
    }
    setLoaded(next);
  }

  return (
    <div className="grid gap-3">
      <Card>
        <h1 className="text-xl text-fg">Browser</h1>
        <p className="mt-1 text-sm text-muted">
          A site opened from this phone can ask to connect, sign, or pay. Nothing is signed until you tap Approve. Press back to leave the site.
        </p>
        <form onSubmit={open} className="mt-3 flex items-center gap-2">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            type="url"
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://"
            aria-label="URL"
            className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-base text-fg outline-none"
          />
          <Button type="submit">Go</Button>
        </form>
        {refused ? <p className="mt-2 text-sm text-clay">Only https sites open here.</p> : null}
      </Card>
      {loaded && loaded !== "phone" ? (
        <iframe
          title="Site"
          src={loaded}
          sandbox="allow-scripts allow-forms allow-same-origin"
          className="h-[70dvh] w-full rounded-2xl border border-line bg-bg"
        />
      ) : null}
    </div>
  );
}

function httpsOnly(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname) return null;
  return url.href;
}
