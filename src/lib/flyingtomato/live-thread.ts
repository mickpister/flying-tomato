import { openHybrid, sealHybrid } from "./crypto";
import { publishDrop, publishLine, publishLive, pullLines, pullLive, pullRoomDrops, type LiveCard, type LiveLine } from "./directory";
import { readBook } from "./phonebook";

const KEY = "tomato.threads.v1";
const SIZES = [8, 32, 128, 256] as const;
const STALE_MS = 20_000;
const MIME = new Set(["image/jpeg", "image/png", "image/webp", "text/plain", "application/pdf"]);

export type ThreadFile = { name: string; mime: string; body: string };
export type ThreadLine = { id: string; from: string; at: number; text: string; parent?: string; file?: ThreadFile };
export type ThreadRoom = {
  id: string;
  title: string;
  visibility: "public" | "private";
  sizeMb: (typeof SIZES)[number];
  host: string;
  hostAddress: string;
  xPub: string;
  kemPub: string;
  lines: ThreadLine[];
};

type VaultFile = { v: 1; rooms: ThreadRoom[] };

export function roomSizes(): readonly number[] {
  return SIZES;
}

export function fresh(at: number, now = Date.now()): boolean {
  return now - at < STALE_MS;
}

function keepLine(row: unknown): ThreadLine | null {
  if (!row || typeof row !== "object") return null;
  const line = row as ThreadLine;
  if (typeof line.id !== "string" || typeof line.from !== "string" || typeof line.text !== "string") return null;
  const file = line.file;
  if (file && (typeof file.body !== "string" || !MIME.has(file.mime) || file.body.length > 200_000)) return null;
  return {
    id: line.id.slice(0, 40),
    from: line.from.slice(0, 40),
    at: typeof line.at === "number" ? line.at : Date.now(),
    text: line.text.slice(0, 2000),
    parent: typeof line.parent === "string" ? line.parent.slice(0, 40) : undefined,
    file: file ? { name: file.name.slice(0, 80), mime: file.mime, body: file.body } : undefined,
  };
}

function keepRoom(row: unknown): ThreadRoom | null {
  if (!row || typeof row !== "object") return null;
  const room = row as ThreadRoom;
  if (room.visibility !== "public" && room.visibility !== "private") return null;
  if (!SIZES.includes(room.sizeMb)) return null;
  if (!room.id || !room.host) return null;
  const lines = Array.isArray(room.lines) ? room.lines.map(keepLine).filter((line): line is ThreadLine => line != null) : [];
  return {
    id: String(room.id).slice(0, 40),
    title: String(room.title ?? "").slice(0, 80),
    visibility: room.visibility,
    sizeMb: room.sizeMb,
    host: String(room.host).slice(0, 40),
    hostAddress: String(room.hostAddress ?? "").slice(0, 80),
    xPub: String(room.xPub ?? "").slice(0, 200),
    kemPub: String(room.kemPub ?? "").slice(0, 200),
    lines,
  };
}

export function loadRooms(): ThreadRoom[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}") as VaultFile;
    if (parsed?.v !== 1 || !Array.isArray(parsed.rooms)) return [];
    return parsed.rooms.map(keepRoom).filter((room): room is ThreadRoom => room != null);
  } catch {
    return [];
  }
}

export function saveRooms(rooms: ThreadRoom[]) {
  const file: VaultFile = { v: 1, rooms: rooms.map(keepRoom).filter((room): room is ThreadRoom => room != null) };
  localStorage.setItem(KEY, JSON.stringify(file));
}

export function usedBytes(room: ThreadRoom): number {
  return room.lines.reduce((sum, line) => sum + line.text.length + (line.file?.body.length ?? 0), 0);
}

export function fits(room: ThreadRoom, extra: number): boolean {
  return usedBytes(room) + extra <= room.sizeMb * 1024 * 1024;
}

export function putLine(room: ThreadRoom, line: ThreadLine): ThreadRoom {
  const clean = keepLine(line);
  if (!clean) throw new Error("That message is not a chat line.");
  const bytes = clean.text.length + (clean.file?.body.length ?? 0);
  if (!fits(room, bytes)) throw new Error(`The ${room.sizeMb} MB container you are seeding is full.`);
  if (room.lines.some((item) => item.id === clean.id)) return room;
  return { ...room, lines: [...room.lines, clean] };
}

export function upsert(room: ThreadRoom) {
  const rooms = loadRooms().filter((item) => item.id !== room.id);
  rooms.push(keepRoom(room) as ThreadRoom);
  saveRooms(rooms);
}

export async function seed(edSecretHex: string, room: ThreadRoom): Promise<void> {
  const card: LiveCard = {
    v: 1,
    id: room.id,
    title: room.title,
    visibility: room.visibility,
    sizeMb: room.sizeMb,
    host: room.host,
    hostAddress: room.hostAddress,
    xPub: room.xPub,
    kemPub: room.kemPub,
  };
  await publishLive(edSecretHex, room.visibility === "private" ? { ...card, title: "" } : card);
}

export async function liveRooms(): Promise<(LiveCard & { at: number })[]> {
  const rows = await pullLive();
  return rows.filter((row) => fresh(row.at));
}

export function visiblePrivate(host: string, mine: string): boolean {
  if (host === mine) return true;
  return readBook().some((card) => card.handle === host);
}

export async function sayPublic(edSecretHex: string, room: ThreadRoom, from: string, text: string, file?: ThreadFile, parent?: string): Promise<ThreadRoom> {
  const line: ThreadLine = { id: Math.random().toString(16).slice(2, 10), from, at: Date.now(), text, parent, file };
  const next = putLine(room, line);
  const wire: LiveLine = { v: 1, id: line.id, room: room.id, from, text: line.text, parent, file: line.file };
  await publishLine(edSecretHex, wire);
  upsert(next);
  return next;
}

export async function sayPrivate(
  edSecretHex: string,
  room: ThreadRoom,
  from: string,
  text: string,
  file: ThreadFile | undefined,
  mine: { address: string; xPub: string; kemPub: string; xSecret: string; kemSecret: string },
): Promise<ThreadRoom> {
  if (!mine.xPub || !mine.kemPub) throw new Error("The vault is locked.");
  const line: ThreadLine = { id: Math.random().toString(16).slice(2, 10), from, at: Date.now(), text, file };
  const next = putLine(room, line);
  const payload = JSON.stringify({ thread: room.id, from, text: line.text, file: line.file });
  const targets =
    room.host === from
      ? readBook().map((card) => ({ address: card.address, xPub: card.xPub, kemPub: card.kemPub }))
      : [{ address: room.hostAddress, xPub: room.xPub, kemPub: room.kemPub }];
  for (const target of targets) {
    if (!target.address || !target.xPub || !target.kemPub) continue;
    const envelope = sealHybrid(payload, target.xPub, target.kemPub);
    await publishDrop(edSecretHex, target.address, JSON.stringify({ thread: room.id, envelope }));
  }
  upsert(next);
  return next;
}

export async function takePublic(room: ThreadRoom): Promise<ThreadRoom> {
  const remote = await pullLines(room.id);
  let next = room;
  for (const line of remote) {
    if (next.lines.some((item) => item.id === line.id)) continue;
    try {
      next = putLine(next, { id: line.id, from: line.from, at: Date.now(), text: line.text, parent: line.parent, file: line.file });
    } catch {
      break;
    }
  }
  if (next !== room) upsert(next);
  return next;
}

export async function takePrivate(room: ThreadRoom, mine: { address: string; xSecret: string; kemSecret: string }): Promise<ThreadRoom> {
  const bodies = await pullRoomDrops(mine.address, room.id);
  let next = room;
  for (const body of bodies) {
    try {
      const parsed = JSON.parse(body) as { thread?: string; envelope?: Parameters<typeof openHybrid>[0] };
      if (parsed.thread !== room.id || !parsed.envelope) continue;
      const opened = JSON.parse(openHybrid(parsed.envelope, mine.xSecret, mine.kemSecret)) as { from?: string; text?: string; file?: ThreadFile };
      if (!opened.from || typeof opened.text !== "string") continue;
      const id = `${opened.from}:${opened.text.slice(0, 24)}:${opened.file?.name ?? ""}`;
      if (next.lines.some((item) => item.id === id)) continue;
      next = putLine(next, { id, from: opened.from, at: Date.now(), text: opened.text, file: opened.file });
    } catch {
      // a drop for someone else, or the container is full
    }
  }
  if (next !== room) upsert(next);
  return next;
}
