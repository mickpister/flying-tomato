import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createMnemonic, mnemonicState, normalizeMnemonic, readRecoverySheet, recoverySheet } from "@/lib/flyingtomato/crypto";
import { anchorAllows, bindAnchor, holdPhrase, readDeviceAnchor, releaseAnchor } from "@/lib/flyingtomato/vault";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { recordFault } from "@/lib/flyingtomato/fault";
import { Button, Card, TextField } from "./ui";
import { TomatoSplash } from "./app";

type Step = "intro" | "gather" | "words" | "quiz" | "tunnel" | "import";

/** Foreground quiet time before the opening ceremony returns to the start. Time spent away does not count. */
const IDLE_MS = 7.5 * 60 * 1000;
const DRAFT_KEY = "flyingtomato.ceremony.draft.v1";

type Draft = {
  step: Step;
  phrase: string;
  keyring: string;
  handle: string;
  displayName: string;
  tunnel: string;
  tunnelAgain: string;
  quiz: number[];
  answers: string[];
  imported: boolean;
  entropyAck: boolean;
  discardAck: boolean;
  at: number;
};

const STEPS: Step[] = ["intro", "gather", "words", "quiz", "tunnel", "import"];

function stores(): Storage[] {
  const found: Storage[] = [];
  if (typeof localStorage !== "undefined") found.push(localStorage);
  if (typeof sessionStorage !== "undefined") found.push(sessionStorage);
  return found;
}

function meaningful(draft: Draft): boolean {
  return Boolean(
    draft.phrase.trim() ||
      (draft.keyring ?? "").trim() ||
      draft.handle.trim() ||
      draft.displayName.trim() ||
      draft.tunnel ||
      draft.tunnelAgain ||
      draft.quiz.length ||
      draft.step !== "intro",
  );
}

function readDraft(): Draft | null {
  for (const store of stores()) {
    try {
      const raw = store.getItem(DRAFT_KEY);
      if (!raw) continue;
      const draft = JSON.parse(raw) as Draft;
      if (!STEPS.includes(draft.step) || typeof draft.at !== "number") continue;
      if (!meaningful(draft)) continue;
      return draft;
    } catch {
      // Storage can be blocked. Try the other store.
    }
  }
  return null;
}

function writeDraft(draft: Draft) {
  const raw = JSON.stringify(draft);
  for (const store of stores()) {
    try {
      store.setItem(DRAFT_KEY, raw);
    } catch {
      // Ignore a full or blocked store.
    }
  }
}

function publicDraft(draft: Draft): Draft {
  const showing = draft.step === "words" || draft.step === "import";
  return {
    ...draft,
    phrase: showing ? draft.phrase : "",
    keyring: showing ? draft.keyring : "",
    quiz: [],
    answers: ["", "", ""],
  };
}

function clearDraft() {
  for (const store of stores()) {
    try {
      store.removeItem(DRAFT_KEY);
    } catch {
      // Ignore a blocked store.
    }
  }
}

function EntropyGather({ onReady }: { onReady: (pool: Uint8Array) => void }) {
  const pad = useRef<HTMLDivElement>(null);
  const pool = useRef<Uint8Array | null>(null);
  const pptr = useRef(0);
  const count = useRef(0);
  const limit = useRef(0);
  const last = useRef(0);
  const held = useRef(false);
  const done = useRef(false);
  const [percent, setPercent] = useState(0);
  const [points, setPoints] = useState<{ id: number; x: number; y: number }[]>([]);

  if (!pool.current) {
    const bytes = new Uint8Array(256);
    crypto.getRandomValues(bytes);
    pool.current = bytes;
    limit.current = 200 + bytes[11];
  }

  function mix(clientX: number, clientY: number, x: number, y: number) {
    const bytes = pool.current;
    if (!bytes || done.current) return;
    const now = Date.now();
    if (count.current > 0 && now - last.current <= 40) return;
    const mixByte = (value: number) => {
      bytes[pptr.current] ^= value & 255;
      pptr.current = (pptr.current + 1) % bytes.length;
    };
    mixByte(now);
    mixByte(now >>> 8);
    mixByte(now >>> 16);
    mixByte(now >>> 24);
    const spot = clientX * clientY;
    mixByte(spot);
    mixByte(spot >> 8);
    last.current = now;
    count.current += 1;
    const id = count.current;
    setPoints((prev) => [...prev, { id, x, y }]);
    setPercent(Math.round((count.current / limit.current) * 100));
    if (count.current >= limit.current) {
      done.current = true;
      onReady(bytes.slice());
    }
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    const rect = pad.current?.getBoundingClientRect();
    if (!rect) return;
    mix(event.clientX, event.clientY, event.clientX - rect.left, event.clientY - rect.top);
  }

  return (
    <div
      ref={pad}
      className="relative mt-4 h-[46vh] min-h-64 w-full overflow-hidden rounded-2xl bg-black"
      style={{ touchAction: "none" }}
      onPointerDown={(event) => {
        held.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        point(event);
      }}
      onPointerMove={(event) => {
        if (held.current) point(event);
      }}
      onPointerUp={() => {
        held.current = false;
      }}
      onPointerCancel={() => {
        held.current = false;
      }}
    >
      {points.map((dot) => (
        <span
          key={dot.id}
          className="absolute size-2 rounded-full"
          style={{ left: dot.x - 4, top: dot.y - 4, background: "#ff4b3a" }}
        />
      ))}
      <p className="pointer-events-none absolute inset-0 flex items-center justify-center font-display text-6xl text-white">
        {percent}%
      </p>
    </div>
  );
}

export function Ceremony() {
  const hasVault = useFlyingTomato((s) => s.hasVault);
  const profile = useFlyingTomato((s) => s.profile);
  const establish = useFlyingTomato((s) => s.establish);
  const unseal = useFlyingTomato((s) => s.unseal);
  const discard = useFlyingTomato((s) => s.discard);
  const notice = useFlyingTomato((s) => s.notice);
  useEffect(() => {
    if (!hasVault) releaseAnchor();
  }, [hasVault]);
  const [step, setStep] = useState<Step>("intro");
  const [phrase, setPhrase] = useState("");
  const [keyring, setKeyring] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [tunnel, setTunnel] = useState("");
  const [tunnelAgain, setTunnelAgain] = useState("");
  const [quiz, setQuiz] = useState<number[]>([]);
  const [answers, setAnswers] = useState<string[]>(["", "", ""]);
  const [imported, setImported] = useState(false);
  const [entropyAck, setEntropyAck] = useState(false);
  const [wroteAck, setWroteAck] = useState(false);
  const [discardAck, setDiscardAck] = useState(false);
  const [sheet, setSheet] = useState("");
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const touchedAt = useRef(Date.now());
  const keepDraft = useRef(true);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const draftRef = useRef<Draft>({
    step: "intro",
    phrase: "",
    keyring: "",
    handle: "",
    displayName: "",
    tunnel: "",
    tunnelAgain: "",
    quiz: [],
    answers: ["", "", ""],
    imported: false,
    entropyAck: false,
    discardAck: false,
    at: touchedAt.current,
  });
  draftRef.current = {
    step,
    phrase,
    keyring,
    handle,
    displayName,
    tunnel,
    tunnelAgain,
    quiz,
    answers,
    imported,
    entropyAck,
    discardAck,
    at: touchedAt.current,
  };

  const words = useMemo(() => normalizeMnemonic(phrase).split(" ").filter(Boolean), [phrase]);

  function blank() {
    keepDraft.current = false;
    clearDraft();
    setStep("intro");
    setPhrase("");
    setKeyring("");
    setHandle("");
    setDisplayName("");
    setTunnel("");
    setTunnelAgain("");
    setQuiz([]);
    setAnswers(["", "", ""]);
    setImported(false);
    setEntropyAck(false);
    setWroteAck(false);
    setDiscardAck(false);
    setError("");
    setStatus("");
  }

  useLayoutEffect(() => {
    const draft = readDraft();
    if (draft) {
      const phraseOk = mnemonicState(draft.phrase ?? "", draft.keyring ?? "") === "ok";
      const keepPhrase = phraseOk && draft.step !== "quiz";
      touchedAt.current = draft.at;
      setStep(keepPhrase ? draft.step : "intro");
      setPhrase(keepPhrase ? (draft.phrase ?? "") : "");
      setKeyring(keepPhrase ? (draft.keyring ?? "") : "");
      setSheet(keepPhrase ? recoverySheet(draft.phrase ?? "") : "");
      setHandle(draft.handle ?? "");
      setDisplayName(draft.displayName ?? "");
      setTunnel(draft.tunnel ?? "");
      setTunnelAgain(draft.tunnelAgain ?? "");
      setQuiz(Array.isArray(draft.quiz) ? draft.quiz : []);
      setAnswers(Array.isArray(draft.answers) ? draft.answers : ["", "", ""]);
      setImported(Boolean(draft.imported));
      setEntropyAck(Boolean(draft.entropyAck));
      setDiscardAck(Boolean(draft.discardAck));
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored || !keepDraft.current) return;
    writeDraft(publicDraft(draftRef.current));
  }, [
    restored,
    step,
    phrase,
    keyring,
    handle,
    displayName,
    tunnel,
    tunnelAgain,
    quiz,
    answers,
    imported,
    entropyAck,
    discardAck,
  ]);

  useEffect(() => {
    if (!restored) return;
    let timer = 0;
    let leftAt = 0;

    const flush = () => {
      if (!keepDraft.current) return;
      writeDraft(publicDraft(draftRef.current));
    };

    const arm = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      timer = window.setTimeout(() => {
        if (document.visibilityState === "hidden" || leftAt !== 0) {
          touchedAt.current = Date.now();
          leftAt = 0;
          arm();
          return;
        }
        if (busyRef.current) {
          touchedAt.current = Date.now();
          arm();
          return;
        }
        blank();
      }, IDLE_MS);
    };

    const bump = () => {
      if (document.visibilityState === "hidden") return;
      touchedAt.current = Date.now();
      keepDraft.current = true;
      leftAt = 0;
      arm();
    };

    const onHide = () => {
      leftAt = Date.now();
      window.clearTimeout(timer);
      flush();
    };

    const onShow = () => {
      leftAt = 0;
      touchedAt.current = Date.now();
      keepDraft.current = true;
      arm();
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
      else onShow();
    };

    if (document.visibilityState !== "hidden") arm();
    const events = ["pointerdown", "keydown", "input", "paste", "compositionupdate", "touchstart"] as const;
    for (const event of events) window.addEventListener(event, bump, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, bump);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
    };
  }, [restored]);

  function sealToPhone(next: string) {
    holdPhrase(next);
  }

  function takeSheet(text: string) {
    setSheet(text);
    const read = readRecoverySheet(text);
    setPhrase(read.phrase);
    setKeyring(read.keyring);
    sealToPhone(read.phrase);
  }

  async function copyPage() {
    try {
      await navigator.clipboard.writeText(recoverySheet(phrase));
      setCopied(true);
    } catch {
      setCopied(false);
      setError("The copy was blocked. Select the words in order.");
    }
  }
  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
      clearDraft();
      keepDraft.current = false;
    } catch (err) {
      recordFault("account", err);
      setError(err instanceof Error ? err.message : "The ceremony stopped.");
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  if (hasVault && step === "intro") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-5 py-10">
        <Wordmark />
        <Card>
          <p className="font-display text-2xl text-fg">The folder is sealed.</p>
          <p className="mt-2 text-sm text-muted">
            {profile ? `${profile.displayName} · ${profile.address}` : "A root is already on this device."} Enter the
            24 words in order. Leave every word exactly as it was written.
          </p>
          <label className="mt-4 block">
            <span className="mb-1.5 block text-xs font-medium text-muted">Copied page</span>
            <textarea
              value={sheet}
              onChange={(event) => takeSheet(event.target.value)}
              rows={8}
              spellCheck={false}
              autoCapitalize="none"
              placeholder="Paste the 24 words, in order"
              className="w-full rounded-2xl border border-line bg-raised px-3 py-3 text-base text-fg"
            />
          </label>
          {mnemonicState(phrase) === "ok" ? <p className="mt-3 text-sm text-fg">These words check out.</p> : null}
          {words.length === 24 && mnemonicState(phrase, keyring) === "checksum" ? (
            <p className="mt-3 text-sm text-clay">
              These words do not check. Leave every word exactly as it was written.
            </p>
          ) : null}
          {error ? <p className="mt-3 text-sm text-clay">{error}</p> : null}
          {notice ? <p className="mt-3 text-sm text-muted">{notice}</p> : null}
          <Button
            className="mt-4 w-full"
            disabled={busy || mnemonicState(phrase, keyring) !== "ok"}
            onClick={() => run(() => unseal(phrase, keyring, setStatus))}
          >
            {busy ? status || "Opening" : "Open"}
          </Button>
        </Card>
        <Card>
          <p className="text-sm text-muted">
            Discarding the folder here does not destroy a copy of the words. If this device is the only copy, the root
            is gone.
          </p>
          <label className="mt-3 flex items-start gap-3 text-sm text-fg">
            <input
              type="checkbox"
              className="mt-1 size-5 accent-clove"
              checked={discardAck}
              onChange={(event) => setDiscardAck(event.target.checked)}
            />
            I understand this device will forget the root.
          </label>
          <Button variant="danger" className="mt-4" disabled={!discardAck} onClick={() => { clearDraft(); discard(); }}>
            Discard this folder
          </Button>
        </Card>
      </main>
    );
  }

  if (step === "intro") {
    return (
      <div className="relative min-h-dvh">
        <TomatoSplash />
        <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-6">
          <Card>
            <p className="font-display text-3xl leading-tight text-fg">Create or open an account.</p>
            <p className="mt-3 text-sm text-muted">
              Twenty-four words from the standard list. You draw them by tapping and dragging until the box reads 100%. Copy copies the words only. Chat and calls need only these words. A wallet is optional.
            </p>
            <Button
              className="mt-5 w-full"
              onClick={() => {
                setError("");
                setStep("gather");
              }}
            >
              Generate the words
            </Button>
            <Button
              variant="quiet"
              className="mt-1 w-full"
              onClick={() => {
                setPhrase("");
                setKeyring("");
                setSheet("");
                setImported(true);
                setStep("import");
              }}
            >
              I already have the words
            </Button>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-6 px-5 py-10">
      <Wordmark />
      {step === "gather" ? (
        <div className="mt-auto pb-2">
          <p className="text-center text-base leading-snug text-fg">
            The words are not chosen for you. Tap and drag anywhere in the box until it reads 100%.
          </p>
          <p className="mt-2 text-center text-base leading-snug text-fg">
            Every place you touch, and the moment you touch it, is mixed into the draw.
          </p>
          <p className="mt-2 text-center text-base leading-snug text-fg">
            The draw is 24 different words from the fixed 2,048-word list, and another drawing cannot match it.
          </p>
          <EntropyGather
            onReady={(pool) => {
              const next = createMnemonic(pool);
              sealToPhone(next.phrase);
              const at = Date.now();
              touchedAt.current = at;
              keepDraft.current = true;
              setPhrase(next.phrase);
              setKeyring(next.keyring);
              setImported(false);
              setError("");
              setStep("words");
              writeDraft({
                ...draftRef.current,
                step: "words",
                phrase: next.phrase,
                keyring: next.keyring,
                imported: false,
                at,
              });
            }}
          />
        </div>
      ) : null}

      {step === "words" && hasVault && !anchorAllows(readDeviceAnchor()?.hash ?? null) ? (
        <Card>
          <p className="text-base text-fg">This phone lock does not match the one saved with the wallet.</p>
          <p className="mt-2 text-sm text-muted">
            The lock is extra. It does not replace the words or wallet.dat. A new install opens with the 24 words you wrote down, and the wallet file after the account is open.
          </p>
          <Button
            className="mt-4 w-full"
            onClick={() => {
              setError("");
              setImported(true);
              setStep("import");
            }}
          >
            Recover with the written words
          </Button>
        </Card>
      ) : null}

      {step === "words" && (!hasVault || anchorAllows(readDeviceAnchor()?.hash ?? null)) ? (
        <Card>
          <p className="text-sm text-muted">
            Write these 24 words down, in order. The numbers on the cards are not part of the phrase.
            They are locked to this phone. Nothing on this screen is sent, and another phone cannot ask for them.
          </p>
          <ol className="mt-4 grid grid-cols-2 gap-2">
            {words.map((word, index) => (
              <li key={`${word}-${index}`} className="rounded-xl border border-line bg-raised px-3 py-3">
                <span className="text-xs text-muted">{index + 1}</span>
                <p className="text-lg text-fg">{word}</p>
              </li>
            ))}
          </ol>
          <Button className="mt-4 w-full" onClick={() => void copyPage()}>
            {copied ? "Copied" : "Copy the words"}
          </Button>
          <label className="mt-4 flex items-start gap-3 text-sm text-fg">
            <input
              type="checkbox"
              className="mt-1 size-5 accent-clove"
              checked={wroteAck}
              onChange={(event) => setWroteAck(event.target.checked)}
            />
            I wrote down the 24 words in order.
          </label>
          <Button
            className="mt-3 w-full"
            disabled={!wroteAck}
            onClick={() => {
              setError("");
              setWroteAck(false);
              setStep("tunnel");
            }}
          >
            Continue
          </Button>
        </Card>
      ) : null}

      {step === "import" ? (
        <Card>
          <p className="text-sm text-muted">Paste the 24 words, in order. Numbers are ignored.</p>
          <label className="mt-4 block">
            <span className="mb-1.5 block text-xs font-medium text-muted">Copied page</span>
            <textarea
              value={sheet}
              onChange={(event) => takeSheet(event.target.value)}
              rows={8}
              spellCheck={false}
              autoCapitalize="none"
              placeholder="Paste the 24 words, in order"
              className="w-full rounded-2xl border border-line bg-raised px-3 py-3 text-base text-fg"
            />
          </label>
          {mnemonicState(phrase) === "ok" ? <p className="mt-3 text-sm text-fg">These words check out.</p> : null}
          {words.length === 24 && mnemonicState(phrase, keyring) === "checksum" ? (
            <p className="mt-3 text-sm text-clay">These words do not check. Leave every word exactly as it was written.</p>
          ) : null}
          <label className="mt-4 flex items-start gap-3 text-sm text-fg">
            <input
              type="checkbox"
              className="mt-1 size-5 accent-clove"
              checked={entropyAck}
              onChange={(event) => setEntropyAck(event.target.checked)}
            />
            I have these 24 words written down. The phone lock is not required. I can import wallet.dat after the account opens.
          </label>
          <Button
            className="mt-4 w-full"
            disabled={!entropyAck || mnemonicState(phrase, keyring) !== "ok"}
            onClick={() => setStep("tunnel")}
          >
            Continue
          </Button>
        </Card>
      ) : null}

      {step === "tunnel" ? (
        <Card>
          <p className="font-display text-2xl text-fg">Choose a name.</p>
          <p className="mt-2 text-sm text-muted">Friends find you by this @name. The 24 words stay the only thing you need to write down.</p>
          <div className="mt-4 grid gap-3">
            <TextField label="@name" value={handle} autoCapitalize="none" onChange={(e) => setHandle(e.target.value)} />
            <TextField label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </div>
          <Button
            className="mt-4 w-full"
            disabled={busy || !displayName.trim()}
            onClick={() =>
              run(async () => {
                const tunnel = `tomato-${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}1`;
                await establish(
                  { mnemonic: phrase, keyring, tunnel, handle, displayName },
                  setStatus,
                );
                const anchor = readDeviceAnchor();
                if (anchor) bindAnchor(anchor.hash);
              })
            }
          >
            {busy ? status || "Saving" : "Continue"}
          </Button>
        </Card>
      ) : null}

      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {busy && status ? <p className="text-sm text-muted">{status}</p> : null}
      {imported ? null : null}
    </main>
  );
}

function Wordmark() {
  return (
    <div>
      <p className="text-3xl font-semibold text-fg">Flying Tomato</p>
      <p className="mt-1 text-sm text-muted">Calls, chats, and an optional wallet</p>
    </div>
  );
}
