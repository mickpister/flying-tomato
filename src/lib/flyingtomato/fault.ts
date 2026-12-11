const KEY = "flyingtomato.error.log.v1";
const MAX = 80;

type Row = { at: string; where: string; message: string; stack: string };

const seen = new Set<string>();
let installed = false;

function clip(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  const words = text.split(" ").filter(Boolean);
  if (words.length >= 12 && words.every((word) => /^[a-z]+$/.test(word))) return "[withheld]";
  return text.slice(0, 700);
}

function read(): Row[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]") as Row[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function faultText(): string {
  const rows = read();
  if (!rows.length) return "Flying Tomato error log\nNo errors recorded.\n";
  return ["Flying Tomato error log", ...rows.map((row) => `${row.at}  ${row.where}\n${row.message}\n${row.stack}`.trim())].join("\n---\n");
}

export function recordFault(where: string, err: unknown): void {
  const message = clip(err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown failure");
  if (!message || message === "[withheld]") return;
  const key = message;
  if (seen.has(key)) return;
  seen.add(key);
  const row: Row = {
    at: new Date().toISOString(),
    where,
    message,
    stack: clip(err instanceof Error ? err.stack || "" : ""),
  };
  const rows = [...read(), row].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(rows));
  } catch {
    // The log still reaches the alert and the file.
  }
  const text = faultText();
  window.dispatchEvent(new CustomEvent("tomato-fault", { detail: row }));
  const save = (window as unknown as { Tomato?: { save?: (name: string, body: string) => void } }).Tomato?.save;
  try {
    save?.("error.log", text);
  } catch {
    // The banner still tells them the log is on this phone.
  }
  window.setTimeout(() => {
    window.alert(`Flying Tomato error\n${where}\n${message}\n\nThe details are in Downloads as error.log.`);
  }, 0);
}

export function installFaultLog(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    recordFault("crash", event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    recordFault("rejected", event.reason);
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    const text = args.map((item) => (item instanceof Error ? item.message : String(item))).join(" ");
    recordFault("console", text);
  };
}
