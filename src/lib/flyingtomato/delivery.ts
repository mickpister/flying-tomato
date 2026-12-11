const RECEIPTS = "flyingtomato.receipts.v1";
const SEEN = "flyingtomato.seen.v1";
const OPENER = "flyingtomato.opener.v1";
const NEWS = "flyingtomato.news.v1";

function readMap(key: string): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, number>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function markReceipt(id: string) {
  const map = readMap(RECEIPTS);
  map[id] = Date.now();
  localStorage.setItem(RECEIPTS, JSON.stringify(map));
}

export function hasReceipt(id: string): boolean {
  return readMap(RECEIPTS)[id] != null;
}

export function touchSeen(address: string, at = Date.now()) {
  const map = readMap(SEEN);
  map[address] = at;
  localStorage.setItem(SEEN, JSON.stringify(map));
}

export function seenAt(address: string): number {
  return readMap(SEEN)[address] ?? 0;
}

export function setOpener(address: string, who: "me" | "them") {
  const map = JSON.parse(localStorage.getItem(OPENER) ?? "{}") as Record<string, string>;
  if (!map[address]) map[address] = who;
  localStorage.setItem(OPENER, JSON.stringify(map));
}

export function opener(address: string): "me" | "them" | null {
  const map = JSON.parse(localStorage.getItem(OPENER) ?? "{}") as Record<string, string>;
  return map[address] === "them" ? "them" : map[address] === "me" ? "me" : null;
}

export function pushNews(text: string) {
  const list = JSON.parse(localStorage.getItem(NEWS) ?? "[]") as string[];
  list.push(text);
  localStorage.setItem(NEWS, JSON.stringify(list.slice(-20)));
}

export function takeNews(): string | null {
  const list = JSON.parse(localStorage.getItem(NEWS) ?? "[]") as string[];
  const next = list.shift() ?? null;
  localStorage.setItem(NEWS, JSON.stringify(list));
  return next;
}
