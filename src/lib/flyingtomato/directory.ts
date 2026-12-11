import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { verifyRoll } from "./keyroll";
import { readBook } from "./phonebook";
import { assertClear, phraseMaterial } from "./vault";
import { openBulb } from "./pch";
import { offerOf, type Contributor } from "./storm";
import { orderBound, type BookOrder } from "./book";
import type { Announcement } from "./presence";

const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];
const PRESENCE_KIND = 30420;
const NOTE_KIND = 30421;
const DROP_KIND = 30422;
const BOOK_KIND = 30423;
const FORUM_KIND = 30424;
const LIVE_KIND = 30425;
const LINE_KIND = 30426;
const MARKET_KIND = 30427;
const STORM_KIND = 30428;
const CALL_KIND = 30429;

export type CallPacket = {
  kind: "offer" | "answer" | "frame" | "hangup";
  from: string;
  to: string;
  fromName?: string;
  envelope?: unknown;
  seq?: number;
  nonce?: string;
  ct?: string;
};

export type PresenceHit = {
  address: string;
  handle: string;
  displayName: string;
  phone?: string;
  at: number;
  commitment: string;
};

export type NetNote = {
  type: "hello" | "hello-yes" | "keys" | "no-chat" | "no-keys" | "ready" | "receipt";
  from: string;
  fromName: string;
  to: string;
  id?: string;
  card?: Announcement;
};

function nostrSecret(edSecretHex: string): Uint8Array {
  return sha256(utf8ToBytes(`flying-tomato-dir-v1:${edSecretHex}`));
}

export function keyCommitment(xPub: string, kemPub: string, edPub: string): string {
  return bytesToHex(sha256(utf8ToBytes(`${xPub}|${kemPub}|${edPub}`)));
}

function eventId(pub: string, created: number, kind: number, tags: string[][], content: string): Uint8Array {
  return sha256(utf8ToBytes(JSON.stringify([0, pub, created, kind, tags, content])));
}

function signedEvent(edSecretHex: string, kind: number, tags: string[][], content: string) {
  const secret = nostrSecret(edSecretHex);
  const pub = bytesToHex(schnorr.getPublicKey(secret));
  const created_at = Math.floor(Date.now() / 1000);
  const idBytes = eventId(pub, created_at, kind, tags, content);
  const sig = bytesToHex(schnorr.sign(idBytes, secret));
  return { id: bytesToHex(idBytes), pubkey: pub, created_at, kind, tags, content, sig };
}

function relayCall(kind: "pub" | "req", payload: unknown, ms = 4500): Promise<unknown[]> {
  if (kind === "pub") assertClear(JSON.stringify(payload));
  const found: unknown[] = [];
  return new Promise((resolve) => {
    let open = 0;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve(found);
    };
    const timer = setTimeout(done, ms);
    for (const url of RELAYS) {
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        continue;
      }
      open += 1;
      const sub = `ft${Math.random().toString(16).slice(2, 8)}`;
      socket.onopen = () => {
        if (kind === "pub") socket.send(JSON.stringify(["EVENT", payload]));
        else socket.send(JSON.stringify(["REQ", sub, payload]));
      };
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as unknown[];
          if (msg[0] === "EVENT" && msg[2]) found.push(msg[2]);
          if (msg[0] === "EOSE" || msg[0] === "OK") {
            socket.close();
          }
        } catch {
          // ignore a bad relay frame
        }
      };
      const close = () => {
        open -= 1;
        if (open <= 0) {
          clearTimeout(timer);
          done();
        }
      };
      socket.onerror = () => socket.close();
      socket.onclose = close;
    }
    if (open === 0) done();
  });
}

function phoneDigits(value: string | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function matchesQuery(handle: string, displayName: string, phone: string | undefined, needle: string, digits: string): boolean {
  const normalized = handle.toLowerCase();
  const name = (displayName || "").toLowerCase();
  const cardPhone = phoneDigits(phone);
  const phoneMatch =
    digits.length >= 4 && cardPhone.length >= 4 && (cardPhone.includes(digits) || digits.includes(cardPhone));
  if (!needle) return true;
  return normalized === needle || name.includes(needle) || phoneMatch;
}

function readEvent(raw: unknown): { tags: string[][]; content: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as { tags?: unknown; content?: unknown };
  if (typeof event.content !== "string" || !Array.isArray(event.tags)) return null;
  const tags = event.tags.filter((tag): tag is string[] => Array.isArray(tag) && tag.every((part) => typeof part === "string"));
  return { tags, content: event.content };
}

function handleRungs(handle: string): string[] {
  const hex = bytesToHex(sha256(utf8ToBytes(handle.trim().toLowerCase().replace(/^@/, ""))));
  const rungs: string[] = [];
  for (let size = 2; size <= 32; size *= 2) rungs.push(hex.slice(0, size));
  return rungs;
}

export async function publishPresence(
  edSecretHex: string,
  hit: PresenceHit,
): Promise<void> {
  assertClear(JSON.stringify(hit));
  const digits = phoneDigits(hit.phone);
  const event = signedEvent(
    edSecretHex,
    PRESENCE_KIND,
    [["d", hit.handle], ["t", "flying-tomato"], ...handleRungs(hit.handle).map((rung) => ["p", rung]), ...(digits ? [["t", digits]] : [])],
    JSON.stringify(hit),
  );
  await relayCall("pub", event);
}

export async function publishNote(edSecretHex: string, note: NetNote): Promise<void> {
  assertClear(JSON.stringify(note));
  const event = signedEvent(
    edSecretHex,
    NOTE_KIND,
    [["d", note.to], ["t", "flying-tomato-note"]],
    JSON.stringify(note),
  );
  await relayCall("pub", event);
}

export async function searchDirectory(query: string): Promise<PresenceHit[]> {
  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const digits = phoneDigits(query);
  const filters: Record<string, unknown>[] = [];
  if (needle && digits.length < 6) {
    filters.push({ kinds: [PRESENCE_KIND], "#d": [needle], limit: 5 });
    for (const rung of handleRungs(needle).slice(-3)) filters.push({ kinds: [PRESENCE_KIND], "#p": [rung], limit: 8 });
  }
  if (digits.length >= 4) filters.push({ kinds: [PRESENCE_KIND], "#t": [digits], limit: 5 });
  if (filters.length === 0) return [];
  const groups = await Promise.all(filters.map((filter) => relayCall("req", filter, 2500)));
  const hits: PresenceHit[] = [];
  for (const raw of groups.flat()) {
    const event = readEvent(raw);
    if (!event) continue;
    try {
      const hit = JSON.parse(event.content) as PresenceHit;
      if (!hit?.handle || !hit.address || !hit.commitment) continue;
      if ((hit as PresenceHit & { listed?: boolean }).listed === false) continue;
      if (!matchesQuery(hit.handle, hit.displayName, hit.phone, needle, digits)) continue;
      if (!hits.some((item) => item.address === hit.address)) hits.push(hit);
    } catch {
      // skip an unreadable card
    }
  }
  if (needle || digits.length >= 4) {
    for (const card of readBook()) {
      if (!card.address || !card.handle) continue;
      if (!matchesQuery(card.handle, card.displayName, card.phone, needle, digits)) continue;
      if (hits.some((item) => item.address === card.address)) continue;
      hits.push({
        address: card.address,
        handle: card.handle,
        displayName: card.displayName,
        phone: card.phone,
        at: Date.now(),
        commitment: keyCommitment(card.xPub, card.kemPub, card.edPub),
      });
    }
  }
  return hits.sort((a, b) => b.at - a.at);
}

export async function pullNotes(address: string): Promise<NetNote[]> {
  const rows = await relayCall("req", { kinds: [NOTE_KIND], "#d": [address], limit: 30 });
  const notes: NetNote[] = [];
  for (const raw of rows) {
    const event = readEvent(raw);
    if (!event) continue;
    try {
      const note = JSON.parse(event.content) as NetNote;
      if (phraseMaterial(event.content)) continue;
      if (note?.to !== address || !note.from || !note.type) continue;
      if (note.type === "keys" && note.card) {
        const card = note.card;
        if (!card.rollSig || card.roll == null || !card.phone) continue;
        if (!verifyRoll(card.edPub, card.phone, card.roll, card.xPub, card.kemPub, card.rollSig)) continue;
        if (card.address !== note.from) continue;
      }
      notes.push(note);
    } catch {
      // skip
    }
  }
  return notes;
}

export async function publishDrop(edSecretHex: string, to: string, body: string): Promise<void> {
  assertClear(body);
  const event = signedEvent(edSecretHex, DROP_KIND, [["d", to], ["t", "flying-tomato-mail"]], body);
  await relayCall("pub", event);
}

export async function pullDrops(address: string): Promise<string[]> {
  const rows = await relayCall("req", { kinds: [DROP_KIND], "#d": [address], limit: 20 });
  const bodies: string[] = [];
  for (const raw of rows) {
    const event = readEvent(raw);
    if (event && !phraseMaterial(event.content)) bodies.push(event.content);
  }
  return bodies;
}

export async function publishBook(edSecretHex: string, order: BookOrder): Promise<void> {
  assertClear(JSON.stringify(order));
  const event = signedEvent(edSecretHex, BOOK_KIND, [["d", order.chain], ["t", "flying-tomato-book"]], JSON.stringify(order));
  await relayCall("pub", event);
}

export async function pullBook(): Promise<BookOrder[]> {
  const rows = await relayCall("req", { kinds: [BOOK_KIND], "#t": ["flying-tomato-book"], limit: 40 }, 2500);
  const orders: BookOrder[] = [];
  for (const raw of rows) {
    const event = readEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const order = JSON.parse(event.content) as BookOrder;
      if (!order?.commitment || !order.address || !order.amountS || !order.chain || !order.handshake) continue;
      if (!orderBound(order)) continue;
      if (!orders.some((item) => item.commitment === order.commitment)) orders.push(order);
    } catch {
      // skip an unreadable order
    }
  }
  return orders;
}

export type ForumWire = {
  v: 1;
  handle: string;
  title: string;
  body: string;
  chain: "sol" | "eth" | "admin";
  payer: string;
  tx: string;
  wei?: string;
  adminSig?: string;
};

export type ForumPost = ForumWire & { id: string; at: number; pubkey: string };

function verifyRelayEvent(raw: unknown): { id: string; pubkey: string; created_at: number; content: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as { id?: unknown; pubkey?: unknown; created_at?: unknown; kind?: unknown; tags?: unknown; content?: unknown; sig?: unknown };
  if (typeof event.id !== "string" || typeof event.pubkey !== "string" || typeof event.content !== "string" || typeof event.sig !== "string") return null;
  if (typeof event.created_at !== "number" || typeof event.kind !== "number" || !Array.isArray(event.tags)) return null;
  const tags = event.tags.filter((tag): tag is string[] => Array.isArray(tag) && tag.every((part) => typeof part === "string"));
  const idBytes = eventId(event.pubkey, event.created_at, event.kind, tags, event.content);
  if (bytesToHex(idBytes) !== event.id) return null;
  try {
    if (!schnorr.verify(hexToBytes(event.sig), idBytes, hexToBytes(event.pubkey))) return null;
  } catch {
    return null;
  }
  return { id: event.id, pubkey: event.pubkey, created_at: event.created_at, content: event.content };
}

export async function publishForum(edSecretHex: string, card: ForumWire): Promise<void> {
  assertClear(JSON.stringify(card));
  const event = signedEvent(edSecretHex, FORUM_KIND, [["t", "flying-tomato-forum"], ["d", card.handle]], JSON.stringify(card));
  await relayCall("pub", event);
}

export async function pullForum(): Promise<ForumPost[]> {
  const rows = await relayCall("req", { kinds: [FORUM_KIND], "#t": ["flying-tomato-forum"], limit: 40 }, 2500);
  const posts: ForumPost[] = [];
  for (const raw of rows) {
    const event = verifyRelayEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const card = JSON.parse(event.content) as ForumWire;
      if (card?.v !== 1 || !card.handle || !card.title || !card.body || !card.chain || !card.payer) continue;
      if (posts.some((item) => item.id === event.id || (card.tx && item.tx === card.tx && card.chain !== "admin"))) continue;
      posts.push({ ...card, id: event.id, at: event.created_at * 1000, pubkey: event.pubkey });
    } catch {
      // skip
    }
  }
  return posts.sort((a, b) => b.at - a.at);
}

export type LiveCard = {
  v: 1;
  id: string;
  title: string;
  visibility: "public" | "private";
  sizeMb: number;
  host: string;
  hostAddress: string;
  xPub: string;
  kemPub: string;
};

export type LiveLine = {
  v: 1;
  id: string;
  room: string;
  from: string;
  text: string;
  parent?: string;
  file?: { name: string; mime: string; body: string };
};

function cleanLive(raw: unknown): LiveCard | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as LiveCard;
  if (row.v !== 1 || !row.id || !row.host || !row.hostAddress) return null;
  if (row.visibility !== "public" && row.visibility !== "private") return null;
  if (row.sizeMb !== 8 && row.sizeMb !== 32 && row.sizeMb !== 128 && row.sizeMb !== 256) return null;
  return {
    v: 1,
    id: String(row.id).slice(0, 40),
    title: String(row.title ?? "").slice(0, 80),
    visibility: row.visibility,
    sizeMb: row.sizeMb,
    host: String(row.host).slice(0, 40),
    hostAddress: String(row.hostAddress).slice(0, 80),
    xPub: String(row.xPub ?? "").slice(0, 200),
    kemPub: String(row.kemPub ?? "").slice(0, 200),
  };
}

export async function publishLive(edSecretHex: string, card: LiveCard): Promise<void> {
  const clean = cleanLive(card);
  if (!clean) throw new Error("The thread settings are not valid.");
  assertClear(JSON.stringify(clean));
  const event = signedEvent(edSecretHex, LIVE_KIND, [["t", "flying-tomato-live"], ["d", clean.id]], JSON.stringify(clean));
  await relayCall("pub", event);
}

export async function pullLive(): Promise<(LiveCard & { at: number })[]> {
  const rows = await relayCall("req", { kinds: [LIVE_KIND], "#t": ["flying-tomato-live"], limit: 40 }, 2500);
  const rooms: (LiveCard & { at: number })[] = [];
  for (const raw of rows) {
    const event = verifyRelayEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const card = cleanLive(JSON.parse(event.content));
      if (!card) continue;
      const prior = rooms.find((item) => item.id === card.id);
      if (prior && prior.at >= event.created_at * 1000) continue;
      if (prior) rooms.splice(rooms.indexOf(prior), 1);
      rooms.push({ ...card, at: event.created_at * 1000 });
    } catch {
      // skip
    }
  }
  return rooms;
}

export async function publishLine(edSecretHex: string, line: LiveLine): Promise<void> {
  if (line.v !== 1 || !line.room || !line.from) throw new Error("The line is not valid.");
  const text = line.text.slice(0, 2000);
  const file = line.file && line.file.body.length <= 200_000 ? { name: line.file.name.slice(0, 80), mime: line.file.mime, body: line.file.body } : undefined;
  const body = JSON.stringify({ v: 1, id: line.id, room: line.room, from: line.from, parent: line.parent, text, file });
  assertClear(body);
  const event = signedEvent(edSecretHex, LINE_KIND, [["t", "flying-tomato-line"], ["d", line.room]], body);
  await relayCall("pub", event);
}

export async function pullLines(room: string): Promise<LiveLine[]> {
  const rows = await relayCall("req", { kinds: [LINE_KIND], "#d": [room], limit: 40 }, 2500);
  const lines: LiveLine[] = [];
  for (const raw of rows) {
    const event = verifyRelayEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const line = JSON.parse(event.content) as LiveLine;
      if (line?.v !== 1 || line.room !== room || !line.from || !line.id) continue;
      if (line.file && !["image/jpeg", "image/png", "image/webp", "text/plain", "application/pdf"].includes(line.file.mime)) continue;
      if (!lines.some((item) => item.id === line.id)) lines.push(line);
    } catch {
      // skip
    }
  }
  return lines;
}

export type MarketCard = {
  v: 1;
  id: string;
  host: string;
  child: string;
  title: string;
  items: { id: string; name: string; kind: "digital" | "physical"; price: string; unit: "SOL" | "ETH"; image: string }[];
};

function cleanMarket(raw: unknown): MarketCard | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as MarketCard;
  if (row.v !== 1 || !row.id || !row.host || !row.child || !Array.isArray(row.items) || row.items.length > 15) return null;
  const items = row.items.slice(0, 15).map((item) => ({
    id: String(item.id).slice(0, 40),
    name: String(item.name).slice(0, 80),
    kind: item.kind === "physical" ? "physical" as const : "digital" as const,
    price: String(item.price).slice(0, 32),
    unit: item.unit === "ETH" ? "ETH" as const : "SOL" as const,
    image: String(item.image).slice(0, 64),
  }));
  return { v: 1, id: String(row.id).slice(0, 40), host: String(row.host).slice(0, 40), child: String(row.child).slice(0, 128), title: String(row.title).slice(0, 80), items };
}

export async function publishMarket(edSecretHex: string, card: MarketCard): Promise<void> {
  const clean = cleanMarket(card);
  if (!clean) throw new Error("The marketplace card is not valid.");
  assertClear(JSON.stringify(clean));
  const event = signedEvent(edSecretHex, MARKET_KIND, [["t", "flying-tomato-market"], ["d", clean.host]], JSON.stringify(clean));
  await relayCall("pub", event);
}

export async function pullMarket(): Promise<(MarketCard & { at: number })[]> {
  const rows = await relayCall("req", { kinds: [MARKET_KIND], "#t": ["flying-tomato-market"], limit: 40 }, 2500);
  const shops: (MarketCard & { at: number })[] = [];
  for (const raw of rows) {
    const event = verifyRelayEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const card = cleanMarket(JSON.parse(event.content));
      if (!card) continue;
      const prior = shops.find((item) => item.id === card.id);
      if (prior && prior.at >= event.created_at * 1000) continue;
      if (prior) shops.splice(shops.indexOf(prior), 1);
      shops.push({ ...card, at: event.created_at * 1000 });
    } catch {
      // skip
    }
  }
  return shops;
}

export async function publishStorm(edSecretHex: string, bulb: Uint8Array): Promise<void> {
  const cloves = openBulb(bulb);
  for (const clove of cloves) assertClear(new TextDecoder().decode(clove.body));
  const content = bytesToHex(bulb);
  assertClear(content);
  const event = signedEvent(edSecretHex, STORM_KIND, [["t", "flying-tomato-storm"]], content);
  await relayCall("pub", event);
}

export async function pullStorm(): Promise<Contributor[]> {
  const rows = await relayCall("req", { kinds: [STORM_KIND], "#t": ["flying-tomato-storm"], limit: 40 }, 2500);
  const found: Contributor[] = [];
  for (const raw of rows) {
    const event = verifyRelayEvent(raw);
    if (!event || phraseMaterial(event.content)) continue;
    try {
      const offer = offerOf(openBulb(hexToBytes(event.content)));
      if (!offer || found.some((item) => item.id === offer.id)) continue;
      found.push({ id: offer.id, kbps: Math.max(0, Math.min(256, Math.round(offer.kbps))) });
    } catch {
      // a packet from another network, or not a PCH bulb
    }
  }
  return found;
}

export function commitmentMatches(card: Announcement, hit?: PresenceHit): boolean {
  if (!hit) return true;
  return hit.commitment === keyCommitment(card.xPub, card.kemPub, card.edPub);
}

type CallListener = (packet: CallPacket) => void;
const callListeners = new Set<CallListener>();
const callSockets = new Map<string, WebSocket>();
const callQueue = new Map<string, CallPacket>();
const callSent = new Map<string, Set<string>>();
const callSeen = new Set<string>();
let callSecretHex = "";
let callSelf = "";

function callRelays(): string[] {
  const extra = (globalThis as { __FT_CALL_RELAYS?: string[] }).__FT_CALL_RELAYS;
  return extra && extra.length > 0 ? extra : RELAYS;
}

function packetKey(packet: CallPacket): string {
  if (packet.kind === "frame") return `frame:${packet.from}:${packet.to}:${packet.seq ?? 0}`;
  return `${packet.kind}:${packet.from}:${packet.to}`;
}

function rememberPacket(packet: CallPacket) {
  if (packet.kind === "hangup") {
    for (const [key, item] of callQueue) {
      if (item.kind === "hangup") continue;
      const same =
        (item.from === packet.from && item.to === packet.to) ||
        (item.from === packet.to && item.to === packet.from);
      if (same) callQueue.delete(key);
    }
  }
  const key = packetKey(packet);
  if (packet.kind === "frame" && !callQueue.has(key)) {
    const frames = [...callQueue.keys()].filter((item) => item.startsWith("frame:"));
    if (frames.length >= 12) callQueue.delete(frames[0]);
  }
  callQueue.set(key, packet);
}

function sendPacket(socket: WebSocket, url: string, packet: CallPacket) {
  if (!callSecretHex || socket.readyState !== WebSocket.OPEN) return;
  const key = packetKey(packet);
  let sent = callSent.get(url);
  if (!sent) {
    sent = new Set();
    callSent.set(url, sent);
  }
  if (sent.has(key)) return;
  const content = JSON.stringify(packet);
  assertClear(content);
  const event = signedEvent(callSecretHex, CALL_KIND, [["d", packet.to], ["t", "flying-tomato-call"]], content);
  socket.send(JSON.stringify(["EVENT", event]));
  sent.add(key);
}

function flushCall(url: string, socket: WebSocket) {
  for (const packet of callQueue.values()) sendPacket(socket, url, packet);
}

function deliverCall(packet: CallPacket) {
  if (!packet?.kind || packet.to !== callSelf || packet.from === callSelf) return;
  const key = packetKey(packet);
  if (callSeen.has(key)) return;
  callSeen.add(key);
  if (callSeen.size > 400) {
    const first = callSeen.values().next().value;
    if (first) callSeen.delete(first);
  }
  for (const listener of callListeners) listener(packet);
}

function ensureCallSockets() {
  if (!callSelf) return;
  for (const url of callRelays()) {
    const existing = callSockets.get(url);
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) continue;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      continue;
    }
    callSockets.set(url, socket);
    socket.onopen = () => {
      socket.send(JSON.stringify(["REQ", "ftcall", { kinds: [CALL_KIND], "#d": [callSelf] }]));
      flushCall(url, socket);
    };
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as unknown[];
        if (msg[0] !== "EVENT") return;
        const body = msg[2] as { content?: string } | undefined;
        if (!body?.content || phraseMaterial(body.content)) return;
        deliverCall(JSON.parse(body.content) as CallPacket);
      } catch {
        // skip a frame this phone cannot read
      }
    };
    let ended = false;
    const shut = () => {
      if (ended) return;
      ended = true;
      if (callSockets.get(url) === socket) callSockets.delete(url);
      callSent.delete(url);
      if (callListeners.size > 0) globalThis.setTimeout(ensureCallSockets, 800);
    };
    socket.onerror = () => {
      if (ended) return;
      shut();
      try {
        socket.close();
      } catch {
        // the socket is already closed
      }
    };
    socket.onclose = shut;
  }
}

export function joinCallRelay(edSecretHex: string, me: string, onPacket: CallListener): () => void {
  callSecretHex = edSecretHex;
  callSelf = me;
  callListeners.add(onPacket);
  ensureCallSockets();
  return () => {
    callListeners.delete(onPacket);
  };
}

export function pushCall(packet: CallPacket) {
  if (!callSecretHex) return;
  rememberPacket(packet);
  for (const [url, socket] of callSockets) flushCall(url, socket);
}
