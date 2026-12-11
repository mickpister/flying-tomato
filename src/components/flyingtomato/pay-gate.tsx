import type { ReactNode } from "react";
import { Button, Card } from "./ui";

export function PayChoice({
  label,
  mark,
  onClick,
}: {
  label: string;
  mark: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="grid min-h-20 min-w-0 flex-1 justify-items-center gap-1 rounded-2xl bg-bg px-1 py-2">
      {mark}
      <span className="text-center text-xs leading-tight text-fg">{label}</span>
    </button>
  );
}

export function TomatoMark() {
  return <span className="grid size-10 place-items-center rounded-xl bg-[#e10600] text-xl">🍅</span>;
}

export function MetaMaskIcon({ onClick, bare = false }: { onClick?: () => void; bare?: boolean }) {
  const mark = (
    <span className="grid size-10 place-items-center rounded-xl bg-[#F6851B]">
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
        <path fill="#E2761B" d="M4 5l8 6 2-5.5L4 5z" />
        <path fill="#E4761B" d="M20 5l-6.2.5 2 5.5L20 5z" />
        <path fill="#763D16" d="M7 12l-1 5 6-2-5-3z" />
        <path fill="#763D16" d="M17 12l-5 3 6 2-1-5z" />
        <path fill="#F6851B" d="M12 11 4 5l3 7 5-1zM12 11l5-1 3-5-8 6z" />
      </svg>
    </span>
  );
  if (bare) return mark;
  return (
    <button type="button" aria-label="MetaMask" onClick={onClick} className="grid w-16 justify-items-center gap-1">
      {mark}
      <span className="text-[10px] text-muted">MetaMask</span>
    </button>
  );
}

export function PhantomIcon({ onClick, bare = false }: { onClick?: () => void; bare?: boolean }) {
  const mark = (
    <span className="grid size-10 place-items-center rounded-xl bg-[#AB9FF2]">
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
        <path fill="#2D1B69" d="M7 8c0-3 2-5 5-5s5 2 5 5v2h1c1 0 2 1 2 2v5c0 3-2 5-5 5h-6c-3 0-5-2-5-5v-5c0-1 1-2 2-2h1V8z" />
        <circle cx="10" cy="12" r="1.1" fill="#fff" />
        <circle cx="14" cy="12" r="1.1" fill="#fff" />
      </svg>
    </span>
  );
  if (bare) return mark;
  return (
    <button type="button" aria-label="Phantom" onClick={onClick} className="grid w-16 justify-items-center gap-1">
      {mark}
      <span className="text-[10px] text-muted">Phantom</span>
    </button>
  );
}

export function BackupOffer({
  title,
  body,
  onDownload,
  onSkip,
}: {
  title: string;
  body: string;
  onDownload: () => void;
  onSkip: () => void;
}) {
  return (
    <Card>
      <h2 className="text-lg text-fg">{title}</h2>
      <p className="mt-2 text-sm text-muted">{body}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Button onClick={onDownload}>Download backup now</Button>
        <Button variant="quiet" onClick={onSkip}>
          Skip
        </Button>
      </div>
      <p className="mt-3 text-center text-xs text-muted">If you skip, you are responsible for keeping a backup. A new phone cannot restore this without that file, the 24 words, and wallet.dat.</p>
    </Card>
  );
}
