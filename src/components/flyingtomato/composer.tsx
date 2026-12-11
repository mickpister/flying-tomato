import { useRef, useState, type ChangeEvent } from "react";

export function Composer({
  disabled,
  onSend,
  onFile,
}: {
  disabled?: boolean;
  onSend: (text: string) => void;
  onFile: (file: File) => void;
}) {
  const [draft, setDraft] = useState("");
  const [sheet, setSheet] = useState(false);
  const [warn, setWarn] = useState("");
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    // No fixed cap: the chat checks this phone's free space, and the file goes phone to phone at the path's speed.
    setWarn(file.size > 0 ? "" : "That file is empty.");
    if (file.size === 0) return;
    onFile(file);
    setSheet(false);
  }

  return (
    <>
      {warn ? <p className="px-3 pb-1 text-xs text-muted">{warn}</p> : null}
      {sheet ? (
        <div className="sig-sheet">
          <button type="button" disabled={disabled} onClick={() => photoRef.current?.click()}>
            Photo
          </button>
          <button type="button" disabled={disabled} onClick={() => fileRef.current?.click()}>
            File
          </button>
        </div>
      ) : null}
      <form
        className="sig-compose"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if (!text) return;
          onSend(text);
          setDraft("");
        }}
      >
        <input ref={photoRef} type="file" accept="image/*" hidden disabled={disabled} onChange={onPick} />
        <input ref={fileRef} type="file" accept="*/*" hidden disabled={disabled} onChange={onPick} />
        <button className="sig-plus" type="button" disabled={disabled} onClick={() => setSheet((open) => !open)}>
          +
        </button>
        <input
          className="sig-input"
          type="text"
          placeholder="Message"
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button className="sig-send" type="submit" disabled={disabled} aria-label="Send">
          ↑
        </button>
      </form>
    </>
  );
}
