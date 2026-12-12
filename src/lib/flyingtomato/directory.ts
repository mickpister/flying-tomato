import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { verifyRoll, verifyRoll2 } from "./keyroll";
import { readBook } from "./phonebook";
import { assertClear, phraseMaterial } from "./vault";
import { openBulb } from "./pch";
import { offerOf, type Contributor } from "./storm";
import { orderBound, type BookOrder } from "./book";
import { readBlocked, type Announcement } from "./presence";
import { sealHybrid, openHybrid } from "./crypto";
import { pushNews } from "./delivery";
import { DISCOVERY } from "./contract.mjs";
import { homeSeeds } from "./seeds";
import { TransportError } from "./transport";
import { beat, buildCard, cardFor, commitmentOf, find, openSignedCard, publish, rememberCard, signCard, type Card, type Outcome, type Self } from "./rollup";
import { directEnabled, installInbound, myDestination, pingPeer, sayDirect, setPresent, type PingResult } from "./direct";
import { answerAsk, findViaContacts, gossipEnabled } from "./gossip";
import { keepRead, keepWrite } from "./keep";
import { consistent, entries as keyringEntries, entryFor } from "./keyring";
import { adoptStream, checkHello, openStream, signHello, type Stream } from "./stream";
import { mayFetch, offer, receive, sealFile, serve, transferState, type FileRef } from "./files";
import { MAX_SEATS, RelayRefused, TOO_MANY, joinRelay, newTicket, seatPass, type RelayLink } from "./relay";
import type { CallPhase, CallRoute, CallStatus, CallVia } from "./callstatus";
import { acceptDirect, pull as pullMailbox, send as sendMailbox, type Item, type Peer, type SelfKeys } from "./notes";
import { anonBeat } from "./fullnode";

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
  /** decline and busy answer an offer; they were added after 0.01 and older phones ignore them. */
  kind: "offer" | "answer" | "frame" | "hangup" | "decline" | "busy" | "rejoin" | "seat" | "rekey";
  from: string;
  /** An address, or "*" for everyone in a group call. */
  to: string;
  /** A group call's id. */
  group?: string;
  /** A group's (or relayed call's) people in seat order, host first. Only inside sealed invites and streams. */
  members?: string[];
  /** The relay room, on an offer that goes through a container. Only inside a sealed invite. */
  via?: CallVia;
  /** On "seat": the seat handed on and who now holds it. */
  seat?: number;
  member?: string;
  /** On "rekey": the re-key number. Delivered to this phone's call screen with `key`, the new call key (hex). */
  epoch?: number;
  key?: string;
  /** On "decline" of a rejoin: why, in words the call screen shows. */
  reason?: string;
  /** This phone only: which path to try. Never sent. */
  prefer?: "direct" | "relay";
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
  type: "hello" | "hello-yes" | "keys" | "no-chat" | "no-keys" | "ready" | "receipt" | "revoke";
  from: string;
  fromName: string;
  to: string;
  id?: string;
  card?: Announcement;
  /** The sender's public discovery card, so the person who answers knows which container reaches them. No phone number. */
  peer?: Card;
  /** On "ready": the sender's signature over the receiver's keys (keyring.ts). */
  cert?: unknown;
  /** On "ready": true when it is sent again because the other side's certificate never arrived. */
  again?: boolean;
  /** Set on arrival, never sent: the key that signed the wire item this note came in. */
  signer?: string;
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

/**
 * Decision D2. The relay code below speaks to public servers from this phone's own address, so it is closed.
 * It stays in the file, unchanged, so the logical model is intact, and so a build for a closed test network
 * can open it on purpose. There is no screen, setting or link that turns it on.
 */
export function legacyClearnet(): boolean {
  return false;
}

let closedCalls = 0;
const closedFeatures = new Set<string>();

/** What the person is told when a feature that has not moved to containers yet is asked to run. */
export function networkNotice(): string | null {
  if (closedCalls === 0) return null;
  return "Forum threads, shops, rooms and calls between phones are paused. They need a container over I2P, and this phone will not reach for the open internet instead.";
}

function relayCall(kind: "pub" | "req", payload: unknown, ms = 4500): Promise<unknown[]> {
  if (!legacyClearnet()) {
    closedCalls += 1;
    closedFeatures.add(kind);
    return Promise.resolve([]);
  }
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
  // Listing now goes through syncListing (containers over I2P). This relay path is closed.
  if (!legacyClearnet()) return;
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

export async function publishNote(edSecretHex: string, note: NetNote): Promise<boolean> {
  if (!legacyClearnet()) return sendNote(note);
  assertClear(JSON.stringify(note));
  const event = signedEvent(
    edSecretHex,
    NOTE_KIND,
    [["d", note.to], ["t", "flying-tomato-note"]],
    JSON.stringify(note),
  );
  await relayCall("pub", event);
  return true;
}

async function searchDirectoryClearnet(query: string): Promise<PresenceHit[]> {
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
  if (!legacyClearnet()) return receiveNotes(address);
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
  if (!legacyClearnet()) {
    assertClear(body);
    const id = dropIdOf(body);
    setState(id, { state: "waiting", tries: 0, at: Date.now() });
    await deliver(id, to, body);
    const now = deliveryState(id);
    if (now?.state === "failed") throw new TransportError("refused", now.error ?? "It was not sent.");
    return;
  }
  assertClear(body);
  const event = signedEvent(edSecretHex, DROP_KIND, [["d", to], ["t", "flying-tomato-mail"]], body);
  await relayCall("pub", event);
}

/** Drops with the key that signed each wire item, for readers that must know who sent them (circle letters). */
export async function pullSignedDrops(address: string): Promise<{ body: string; signer: string }[]> {
  if (legacyClearnet()) return (await pullDrops(address)).map((body) => ({ body, signer: "" }));
  return receiveDropItems(address).then((items) => items.map((item) => ({ body: item.body, signer: item.from })));
}

export async function pullDrops(address: string): Promise<string[]> {
  if (!legacyClearnet()) return (await receiveDropItems(address)).map((item) => item.body);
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

function ensureCallSockets() {
  if (!callSelf) return;
  if (!legacyClearnet()) {
    closedCalls += 1;
    return;
  }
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
  if (!legacyClearnet()) {
    void sendCall(packet);
    return;
  }
  rememberPacket(packet);
  for (const [url, socket] of callSockets) flushCall(url, socket);
}


// ===========================================================================
// Containers over I2P. Everything below is the live path. The relay code above is closed (see legacyClearnet).
// ===========================================================================

type Bound = { self: Self; keys: SelfKeys };
let bound: Bound | null = null;
/** This phone's public key, kept so a note that arrives while the screen is locked can still be checked and held. */
const ME_KEY = "flyingtomato.direct.me.v1";

/** The card as it goes out right now: with this phone's own address when direct reach is on. */
function liveSelf(self: Self): Self {
  const direct = myDestination();
  return direct ? { ...self, direct } : { ...self, direct: undefined };
}

/** Tells the screen something arrived, so it reads at once instead of at the next pulse. */
function wake(): void {
  try {
    globalThis.dispatchEvent?.(new Event("tomato-inbound"));
  } catch {
    // no event target outside a page
  }
}

// Answers other phones from the moment the page loads, signed in or not.
// ------------------------------------------------------------- block list

/** Keys of everyone on the block list, from their card, the keyring or the phone book. */
function blockedKeys(): Set<string> {
  const out = new Set<string>();
  for (const address of readBlocked()) {
    const key = cardFor(address)?.edPub ?? entryFor(address)?.edPub ?? readBook().find((row) => row.address === address)?.edPub;
    if (key) out.add(key);
  }
  return out;
}

/** True for a blocked @address or a blocked person's signing key. Every inbound path asks this first. */
export function isBlocked(who: string): boolean {
  if (!who) return false;
  if (who.includes("@")) return readBlocked().includes(who);
  return blockedKeys().has(who);
}

const fromOf = (raw: unknown): string => (raw && typeof raw === "object" && typeof (raw as { from?: unknown }).from === "string" ? (raw as { from: string }).from : "");

installInbound({
  present: () => bound !== null,
  hello: (handle) => !isBlocked(`${handle}@flyingtomato`),
  wire: (raw) => {
    if (isBlocked(fromOf(raw))) return false;
    const me = bound?.self.edPub ?? keepRead<string>(ME_KEY, "", (v): v is string => typeof v === "string");
    const kept = acceptDirect(raw, me);
    if (kept) {
      lastPump = 0; // read it now rather than after the throttle
      wake();
    }
    return kept;
  },
  stream: (raw, id) => {
    if (!bound) return false;
    const hello = checkHello(raw, bound.self.edPub);
    if (!hello) return false;
    // Only someone both phones signed for may hold a stream open to this phone.
    const contact = keyringEntries().find((row) => row.edPub === hello.from);
    if (!contact || isBlocked(contact.address) || isBlocked(contact.edPub)) return false;
    if (hello.purpose === "call") {
      attachCall(adoptStream(id, contact.address, "call"));
      wake();
      return true;
    }
    if (hello.purpose === "fetch" && hello.subject && mayFetch(hello.subject, hello.from)) {
      void serve(adoptStream(id, contact.address, "fetch"), hello.subject, hello.from);
      return true;
    }
    return false;
  },
  ask: (raw) => (isBlocked(fromOf(raw)) ? null : answerAsk(raw, bound ? liveSelf(bound.self) : null)),
  card: (raw) => {
    if (!bound) return null;
    const card = openSignedCard(raw);
    if (!card || card.edPub === bound.self.edPub) return null;
    if (isBlocked(`${card.handle}@flyingtomato`) || isBlocked(card.edPub)) return null;
    if (!consistent(`${card.handle}@flyingtomato`, card)) return null; // a contact's key never changes by a swap
    if (!rememberCard(card, { pin: true })) return null;
    tell(`@${card.handle} swapped keys with you directly.`);
    wake();
    return signCard(buildCard(liveSelf(bound.self)), bound.self.edSecret);
  },
});

/** Called with the unlocked identity. The directory never keeps the recovery phrase, only what a card and a note need. */
export function bindIdentity(self: Self, keys: Pick<SelfKeys, "xSecret" | "kemSecret">): void {
  bound = { self, keys: { edSecret: self.edSecret, edPub: self.edPub, xSecret: keys.xSecret, kemSecret: keys.kemSecret } };
  keepWrite(ME_KEY, self.edPub);
  setPresent(true);
}

/** The signed-in identity as a card would carry it now (with the direct address when on), or null when signed out. */
export function boundSelf(): Self | null {
  return bound ? liveSelf(bound.self) : null;
}

export function unbindIdentity(): void {
  bound = null;
  setPresent(false);
  listing = { published: false, listed: null, key: "", lastBeat: 0, lastPublish: 0, busy: false };
  queues.notes.length = 0;
  queues.drops.length = 0;
  lastPump = 0;
}

const sealer = {
  seal: (plain: string, xPub: string, kemPub: string) => sealHybrid(plain, xPub, kemPub),
  open: (envelope: unknown, xSecret: string, kemSecret: string) => openHybrid(envelope as Parameters<typeof openHybrid>[0], xSecret, kemSecret),
};

// ------------------------------------------------------------------ listing

type Listing = { published: boolean; listed: boolean | null; key: string; lastBeat: number; lastPublish: number; busy: boolean };
let listing: Listing = { published: false, listed: null, key: "", lastBeat: 0, lastPublish: 0, busy: false };
let lastOutcome: (Outcome & { at: number; listed: boolean }) | null = null;
const REPUBLISH_MS = 20 * 60 * 1000;
let anonAt = 0;

/** What the screens show. Honest about whether anyone can find this phone right now. */
export function listingStatus(): { reachable: number; asked: number; listed: boolean | null; error?: string; at: number } {
  return { reachable: lastOutcome?.reached ?? 0, asked: lastOutcome?.asked ?? 0, listed: listing.listed, error: lastOutcome?.error, at: lastOutcome?.at ?? 0 };
}

/**
 * Keeps this phone's record on its containers. Listed: published, then a signed beat every DISCOVERY.beatMs so
 * "online" means online. Private: published once with sealed copies only, with no beat and no roster entry.
 * Safe to call as often as the pulse does. It does nothing until something is due.
 */
export async function syncListing(listed: boolean): Promise<void> {
  if (!bound || listing.busy) return;
  const now = Date.now();
  const key = `${listed ? 1 : 0}|${homeSeeds().join(",")}|${myDestination()}`;
  const mustPublish = !listing.published || listing.key !== key || now - listing.lastPublish > REPUBLISH_MS;
  const mustBeat = listed && now - listing.lastBeat > DISCOVERY.beatMs;
  // A private phone counts toward "online" with an anonymous beat that names nobody and changes every epoch.
  if (!listed && listing.published && now - anonAt > DISCOVERY.beatMs) {
    anonAt = now;
    void anonBeat(bound.self.edSecret).catch(() => undefined);
  }
  if (!mustPublish && !mustBeat) return;
  listing.busy = true;
  try {
    let out: Outcome;
    if (mustPublish) {
      out = await publish(liveSelf(bound.self), listed);
      if (out.reached > 0) listing = { ...listing, published: true, listed, key, lastPublish: now, lastBeat: now };
    } else {
      const b = await beat(bound.self);
      out = b;
      if (b.republish) listing.published = false;
      else if (b.reached > 0) listing.lastBeat = now;
    }
    lastOutcome = { ...out, at: Date.now(), listed };
  } catch (err) {
    lastOutcome = { reached: 0, asked: 0, error: err instanceof Error ? err.message : "The container did not answer.", at: Date.now(), listed };
  } finally {
    listing.busy = false;
  }
}

// ------------------------------------------------------------------- search

let lastSearch: { error?: string; asked: number; reached: number } = { asked: 0, reached: 0 };

export function searchStatus(): { error?: string; asked: number; reached: number } {
  return lastSearch;
}

export async function searchDirectory(query: string): Promise<PresenceHit[]> {
  const needle = query.trim().toLowerCase().replace(/^@/, "");
  const digits = phoneDigits(query);
  const hits: PresenceHit[] = [];
  if (needle || digits.length >= 4) {
    try {
      const result = await find(query);
      lastSearch = { error: result.error, asked: result.asked, reached: result.reached };
      for (const row of result.found) {
        rememberCard(row.card);
        const hit: PresenceHit & { listed?: boolean } = {
          address: `${row.card.handle}@flyingtomato`,
          handle: row.card.handle,
          displayName: row.card.displayName,
          at: Date.now() - row.ageMs,
          commitment: commitmentOf(row.card.xPub, row.card.kemPub, row.card.edPub),
        };
        if (!row.listed) hit.listed = false;
        if (!hits.some((item) => item.address === hit.address)) hits.push(hit);
      }
    } catch (err) {
      lastSearch = { error: err instanceof Error ? err.message : "The search did not finish.", asked: 0, reached: 0 };
    }
    // No container, or none had them: ask mutual contacts, if this person turned that on.
    if (hits.length === 0 && bound && gossipEnabled() && (needle.length >= 3 || digits.length >= 10)) {
      try {
        for (const card of await findViaContacts(query, liveSelf(bound.self))) {
          rememberCard(card);
          const address = `${card.handle}@flyingtomato`;
          if (!hits.some((item) => item.address === address)) hits.push({ address, handle: card.handle, displayName: card.displayName, at: Date.now(), commitment: commitmentOf(card.xPub, card.kemPub, card.edPub) });
        }
        if (hits.length) lastSearch = { asked: lastSearch.asked, reached: lastSearch.reached };
      } catch {
        // a contact that does not answer is not an error on this screen
      }
    }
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

// -------------------------------------------------------------------- notes

function peerFor(address: string): Peer | null {
  const card = cardFor(address);
  if (card) return { edPub: card.edPub, xPub: card.xPub, kemPub: card.kemPub, home: card.home.length ? card.home : homeSeeds(), direct: card.direct };
  // Someone already in the phone book or seen on this device: same containers as ours is the best guess.
  const booked = readBook().find((item) => item.address === address);
  if (booked?.edPub && booked.xPub && booked.kemPub) return { edPub: booked.edPub, xPub: booked.xPub, kemPub: booked.kemPub, home: homeSeeds() };
  return null;
}

function tell(text: string) {
  try {
    pushNews(text);
  } catch {
    // the notice is a courtesy; the failure is still returned to the caller
  }
}

let lastNote: "phone" | "container" | null = null;

/** Where the last note went: straight to the other phone, or to a container to wait for it. */
export function lastNoteRoute(): "phone" | "container" | null {
  return lastNote;
}

async function sendNote(note: NetNote): Promise<boolean> {
  lastNote = null;
  if (!bound) return false;
  let peer = peerFor(note.to);
  if (!peer) {
    // A name seen on the online list has no card on this phone yet. An exact lookup fetches and checks it.
    try {
      const handle = note.to.replace(/@flyingtomato$/, "");
      const result = await find(handle);
      const hit = result.found.find((row) => row.card.handle === handle);
      if (hit) {
        rememberCard(hit.card);
        peer = peerFor(note.to);
      }
    } catch {
      peer = null;
    }
  }
  if (!peer) {
    tell("That person's keys are not on this phone yet. Search their @name again.");
    return false;
  }
  try {
    const body = JSON.stringify({ ...note, peer: note.peer ?? buildCard(liveSelf(bound.self)) });
    assertClear(body);
    const out = await sendMailbox(bound.keys, peer, "n", body, sealer);
    lastNote = out.posted > 0 ? (out.direct ? "phone" : "container") : null;
    if (out.posted === 0) {
      tell(out.error ? `The note did not reach that phone or a container: ${out.error}` : "The note did not reach that phone or a container.");
      return false;
    }
    return true;
  } catch (err) {
    tell(err instanceof Error ? err.message : "The note was not sent.");
    return false;
  }
}

async function sendDrop(to: string, body: string): Promise<"phone" | "container"> {
  if (!bound) throw new TransportError("unreachable", "Open your account first.");
  const peer = peerFor(to);
  if (!peer) throw new TransportError("refused", "That person's keys are not on this phone yet.");
  const out = await sendMailbox(bound.keys, peer, "d", body, sealer);
  if (out.posted === 0) throw new TransportError("unreachable", out.error ?? "The message did not reach that phone or a container.");
  return out.direct ? "phone" : "container";
}

// ------------------------------------------------------------------ outbox

/**
 * Every outgoing message and file has a delivery state the chat can show, and nothing is dropped quietly:
 * a send that cannot get through now waits here and is tried again, until it lands or a week has passed.
 */
export type DeliveryState = { state: "phone" | "container" | "waiting" | "failed"; error?: string; tries?: number; at: number };
type Pending = { id: string; to: string; body: string; at: number; tries: number; next: number; error?: string };

const OUTBOX_KEY = "flyingtomato.outbox.v1";
const STATES_KEY = "flyingtomato.delivery.v1";
const OUTBOX_CHARS = 6_000_000;
const OUTBOX_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const isPendingList = (v: unknown): v is Pending[] => Array.isArray(v) && v.every((x) => isRecordLike(x) && typeof (x as Pending).id === "string" && typeof (x as Pending).body === "string");
const isStates = (v: unknown): v is Record<string, DeliveryState> => isRecordLike(v);
function isRecordLike(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function dropIdOf(body: string): string {
  try {
    const id = (JSON.parse(body) as { id?: unknown }).id;
    if (typeof id === "string" && id) return id.slice(0, 64);
  } catch {
    // not JSON: fall through
  }
  return bytesToHex(sha256(utf8ToBytes(body))).slice(0, 16);
}

function setState(id: string, row: DeliveryState): void {
  const map = keepRead<Record<string, DeliveryState>>(STATES_KEY, {}, isStates);
  map[id] = row;
  const keys = Object.keys(map);
  if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete map[k];
  keepWrite(STATES_KEY, map);
}

export function deliveryState(id: string): DeliveryState | null {
  return keepRead<Record<string, DeliveryState>>(STATES_KEY, {}, isStates)[id] ?? null;
}

/** How long to wait before the next try: 15 s, doubling, at most 10 minutes. */
const backoff = (tries: number) => Math.min(10 * 60 * 1000, 15_000 * 2 ** Math.max(0, tries - 1));

function queue(id: string, to: string, body: string, error: string): void {
  const box = keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).filter((row) => row.id !== id);
  const prior = keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).find((row) => row.id === id);
  const tries = (prior?.tries ?? 0) + 1;
  box.push({ id, to, body, at: prior?.at ?? Date.now(), tries, next: Date.now() + backoff(tries), error });
  const chars = box.reduce((n, row) => n + row.body.length, 0);
  if (chars > OUTBOX_CHARS || !keepWrite(OUTBOX_KEY, box)) {
    setState(id, { state: "failed", error: "This phone has no room to keep it for a later try.", at: Date.now() });
    return;
  }
  setState(id, { state: "waiting", error, tries, at: Date.now() });
}

async function deliver(id: string, to: string, body: string): Promise<void> {
  try {
    const where = await sendDrop(to, body);
    keepWrite(OUTBOX_KEY, keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).filter((row) => row.id !== id));
    setState(id, { state: where, at: Date.now() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "It did not get through.";
    if (err instanceof TransportError && err.kind === "refused") {
      // Not a matter of waiting: too large for every path, or no keys. Said once, plainly, and not retried.
      keepWrite(OUTBOX_KEY, keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).filter((row) => row.id !== id));
      setState(id, { state: "failed", error: message, at: Date.now() });
      return;
    }
    queue(id, to, body, message);
  }
}

let flushing = false;

/** Tries what is due. Runs from the receive loop, so the outbox moves whenever the app is open. */
export async function flushOutbox(force = false): Promise<void> {
  if (!bound || flushing) return;
  flushing = true;
  try {
    const now = Date.now();
    for (const row of keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList)) {
      if (now - row.at > OUTBOX_DAYS_MS) {
        keepWrite(OUTBOX_KEY, keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).filter((r) => r.id !== row.id));
        setState(row.id, { state: "failed", error: "It could not be delivered for a week.", at: now });
        continue;
      }
      if (force || row.next <= now) await deliver(row.id, row.to, row.body);
    }
  } finally {
    flushing = false;
  }
}

/** "Send now" on a waiting message, or "Try again" on a failed one that is still on this phone. */
export async function sendNow(id: string): Promise<void> {
  const row = keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).find((r) => r.id === id);
  if (!row) return;
  setState(id, { state: "waiting", tries: row.tries, at: Date.now() });
  await deliver(row.id, row.to, row.body);
}

export function outboxHas(id: string): boolean {
  return keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).some((row) => row.id === id);
}

export function outboxCount(): number {
  return keepRead<Pending[]>(OUTBOX_KEY, [], isPendingList).length;
}

// ------------------------------------------------------------- phone to phone

/**
 * Both phones learn each other's keys in one round trip, with no container: this phone's signed card goes out and the
 * other phone's signed card comes back. `target` is a full destination or the .b32.i2p name an invite link carries.
 */
export async function exchangeCards(target: string): Promise<Card> {
  if (!bound) throw new TransportError("refused", "Open your account first.");
  if (!directEnabled()) throw new TransportError("refused", "Direct phone-to-phone reach is off on the Node screen.");
  const mine = signCard(buildCard(liveSelf(bound.self)), bound.self.edSecret);
  assertClear(mine);
  const reply = await sayDirect(target, `FT1 card ${mine}`);
  if (reply === "FT1 away") throw new TransportError("unreachable", "That phone is on, but nobody is signed in.");
  if (!reply.startsWith("FT1 card ")) throw new TransportError("unreachable", "That phone did not answer.");
  let raw: unknown;
  try {
    raw = JSON.parse(reply.slice(9));
  } catch {
    throw new TransportError("bad-reply", "That phone's card was not readable.");
  }
  const card = openSignedCard(raw);
  if (!card) throw new TransportError("bad-reply", "That phone's card did not check.");
  if (!consistent(`${card.handle}@flyingtomato`, card)) throw new TransportError("refused", `@${card.handle} answered with keys that differ from the ones you both signed.`);
  if (!rememberCard(card, { pin: true })) throw new TransportError("refused", `A different key is already known for @${card.handle}.`);
  return card;
}

// -------------------------------------------------------------- calls

/*
 * A call goes phone to phone when it can: one stream per contact, opened on the offer and kept for the call. When the
 * other phone has no direct address, or does not answer, and this phone has a container, the call goes through the
 * container's relay instead (relay.ts): the offer travels as a sealed note (direct first, mailbox fallback) carrying
 * the room's ticket and key, and every later packet is sealed for the room before the container forwards it.
 *
 * Group calls (up to MAX_SEATS people, host included) are forwarded, never mixed: each sender's frame goes to every
 * other person, through the container's room when there is one, and otherwise through the host's phone, which relays
 * only between its own keyring contacts. Each phone mixes what it hears itself.
 *
 * Every call has a status the call screen shows (callstatus.ts): connecting, ringing, connected (direct or relayed),
 * no direct address, declined, busy, container full, group full, did not connect, ended.
 */

const callStreams = new Map<string, Stream>();
const callOpening = new Map<string, CallPacket[]>();

type Leg = { peer: string; route?: CallRoute; via?: CallVia; relay?: RelayLink; seatOf?: string[] };
/** One-to-one calls by the other person's address. */
const legs = new Map<string, Leg>();
/**
 * A group call. `members` is seat order (host at 0); a seat rotates: when someone leaves or drops it frees, and the
 * host or a seated member hands it to whoever asks to come back (rejoin). `everyone` is who was ever in the call.
 */
type Group = {
  id: string;
  host: string;
  members: string[];
  everyone: Set<string>;
  via?: CallVia;
  relay?: RelayLink;
  route?: CallRoute;
  /** The call key (hex), kept so a rejoining person can be given it sealed for them. */
  key?: string;
  /** Relayed: seats occupied now, as the container reports them. */
  present: Set<number>;
  /** People who hung up or declined. */
  away: Set<string>;
  /** Seats handed out and not yet taken, with when. */
  pending: Map<number, number>;
  /** Re-key counter: a re-key with a number not above this one is old and ignored. */
  epoch: number;
};
const groups = new Map<string, Group>();
/** Groups this phone left, so it can ask to come back. */
const pastGroups = new Map<string, { host: string; members: string[]; route?: CallRoute }>();

/** A group carried by the host's phone, with no container, holds at most this many people. */
export const STAR_MAX = 4;
export const STAR_FULL = `A group call without a container holds up to ${STAR_MAX} people, you included, because everyone's audio goes through your phone. Add a container on the Node screen for up to ${MAX_SEATS}.`;

type Ejected = (edPub: string, root?: string) => boolean;
let ejectedCheck: Ejected = () => false;
/** Lets the network's signed ejection records (agent "names") decide who may not rejoin a call. */
export function setEjectedCheck(fn: Ejected | null): void {
  ejectedCheck = fn ?? (() => false);
}

/** Why someone may not come back into a call: blocked here (by address or by the same root key), or ejected. */
function rejoinBar(address: string): string | null {
  const blocked = readBlocked();
  const card = cardFor(address);
  if (blocked.includes(address)) return "The host does not let you back into this call.";
  if (card?.root && blocked.some((other) => cardFor(other)?.root === card.root)) return "The host does not let you back into this call.";
  if (card && ejectedCheck(card.edPub, card.root)) return "You were removed from the network, so you cannot rejoin this call.";
  return null;
}

const statusListeners = new Set<() => void>();
const statuses = new Map<string, CallStatus>();

function setStatus(key: string, next: Omit<CallStatus, "key" | "at">): void {
  statuses.set(key, { key, at: Date.now(), ...next });
  for (const fn of statusListeners) fn();
}

/** The status of the call with one person (their address) or one group (its id). */
export function callStatus(key: string): CallStatus | null {
  return statuses.get(key) ?? null;
}

export function callStatuses(): CallStatus[] {
  return [...statuses.values()].sort((a, b) => b.at - a.at);
}

export function subscribeCallStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

/** Forgets a finished call's status, when the person dismisses it. */
export function clearCallStatus(key: string): void {
  if (statuses.delete(key)) for (const fn of statusListeners) fn();
}

function inCallWithOther(peer: string): boolean {
  for (const row of statuses.values()) {
    if (row.key === peer) continue;
    if (row.phase === "connected" || ((row.phase === "ringing" || row.phase === "connecting") && row.outgoing)) return true;
  }
  return false;
}

/** The containers a relayed call may use, in the order this phone asks them. */
function relayHomes(): string[] {
  return homeSeeds();
}

function sealedLine(packet: CallPacket): string {
  const { prefer: _prefer, ...wire } = packet;
  void _prefer;
  return JSON.stringify(wire);
}

function attachCall(stream: Stream): void {
  callStreams.get(stream.peer)?.close();
  callStreams.set(stream.peer, stream);
  // The call's jitter buffer plans from this round trip. Not at once: a stream the other phone opened is handed to
  // the native reader only after this handler has answered, and a write before that would end it.
  const first = setTimeout(() => stream.ping(), 300);
  (first as unknown as { unref?: () => void }).unref?.();
  const pinger = setInterval(() => (stream.closed ? clearInterval(pinger) : stream.ping()), 5000);
  (pinger as unknown as { unref?: () => void }).unref?.(); // never keeps a test process alive
  stream.listen(
    (line) => {
      if (!line.startsWith("FT1 call ")) return;
      try {
        const packet = JSON.parse(line.slice(9)) as CallPacket;
        if (packet.from !== stream.peer) {
          // Only the host of a group this phone is in may pass on another member's packet.
          const g = packet.group ? groups.get(packet.group) : undefined;
          if (!g || g.host !== stream.peer || !g.members.includes(packet.from)) return;
        }
        if (packet.group && packet.kind === "offer" && packet.from === stream.peer) {
          if (!legs.has(packet.from)) legs.set(packet.from, { peer: packet.from, route: "direct" });
        } else if (!packet.group && packet.kind === "offer") {
          legs.set(packet.from, { peer: packet.from, route: "direct" });
        }
        // a group host passes each member's packet on to the others (star, when there is no container)
        const g = packet.group ? groups.get(packet.group) : undefined;
        if (g && g.host === callSelf && !g.relay && packet.from === stream.peer && packet.to === "*") {
          for (const member of g.members) {
            if (member === callSelf || member === packet.from) continue;
            callStreams.get(member)?.send(`FT1 call ${sealedLine(packet)}`);
          }
        }
        deliverCall(packet);
      } catch {
        // a line this phone cannot read
      }
    },
    () => {
      clearInterval(pinger);
      if (callStreams.get(stream.peer) === stream) callStreams.delete(stream.peer);
    },
  );
}

/** Opens the call stream to a contact, or throws with what the call screen should say. */
async function openDirect(to: string): Promise<Stream> {
  if (!bound) throw new TransportError("refused", "Open your account first.");
  const open = callStreams.get(to);
  if (open && !open.closed) return open;
  const contact = entryFor(to);
  const dest = cardFor(to)?.direct;
  if (!contact) throw new TransportError("refused", "Calls go to contacts whose keys you both signed.");
  if (!dest) throw new TransportError("refused", "That contact's phone has no direct address yet.");
  const stream = await openStream(dest, signHello(bound.self.edSecret, bound.self.edPub, contact.edPub, "call"), to);
  attachCall(stream);
  return stream;
}

/** Packets on an existing direct stream. Audio before the stream is up is dropped, as on any live call. */
async function sendCallDirect(packet: CallPacket): Promise<void> {
  if (!bound) return;
  const to = packet.to;
  const open = callStreams.get(to);
  if (open && !open.closed) {
    open.send(`FT1 call ${sealedLine(packet)}`);
    if (packet.kind === "hangup" || packet.kind === "decline" || packet.kind === "busy") open.close();
    return;
  }
  if (packet.kind === "frame" || packet.kind === "hangup") {
    if (callOpening.has(to) && packet.kind !== "frame") callOpening.get(to)!.push(packet);
    return;
  }
  const waiting = callOpening.get(to);
  if (waiting) {
    waiting.push(packet);
    return;
  }
  callOpening.set(to, [packet]);
  try {
    const stream = await openDirect(to);
    for (const item of callOpening.get(to) ?? []) stream.send(`FT1 call ${sealedLine(item)}`);
  } catch (err) {
    tell(err instanceof Error ? `The call did not connect: ${err.message}` : "The call did not connect.");
  } finally {
    callOpening.delete(to);
  }
}

/** A sealed note carrying a call packet: straight to the phone when it answers, else to its containers' mailbox. */
async function sendInvite(to: string, packet: CallPacket): Promise<void> {
  if (!bound) throw new TransportError("refused", "Open your account first.");
  const peer = peerFor(to);
  if (!peer) throw new TransportError("refused", "That person's keys are not on this phone yet.");
  const body = JSON.stringify({ type: "call", packet: JSON.parse(sealedLine(packet)) });
  assertClear(body);
  const out = await sendMailbox(bound.keys, peer, "n", body, sealer);
  if (out.posted === 0) throw new TransportError("unreachable", out.error ?? "The invite did not reach that phone or a container.");
}

/** A call note out of the mailbox or the direct inbox: kept only from a signed contact who is who the packet says. */
function takeInvite(item: Item): boolean {
  let raw: unknown;
  try {
    raw = JSON.parse(item.body);
  } catch {
    return false;
  }
  const body = raw as { type?: unknown; packet?: CallPacket };
  if (!body || body.type !== "call" || !body.packet || typeof body.packet.from !== "string") return false;
  const contact = entryFor(body.packet.from);
  if (!contact || contact.edPub !== item.from) return true; // a call note, but not from the contact it names: dropped
  const packet = body.packet;
  if (packet.kind === "offer" && packet.via && !packet.group) legs.set(packet.from, { peer: packet.from, route: "relayed", via: packet.via, seatOf: packet.members });
  deliverCall(packet);
  return true;
}

function relayLine(seatOf: string[] | undefined, from: number, plain: string): void {
  try {
    const packet = JSON.parse(plain) as CallPacket;
    // the room key proves the sender is in the call; the seat must belong to the person the packet names
    if (!seatOf || seatOf[from] !== packet.from) return;
    deliverCall(packet);
  } catch {
    // a line this phone cannot read
  }
}

/** Opens a room on the first container that has a slot. Throws the last refusal when every one is full. */
async function openRoom(seats: number, seatOf: () => string[] | undefined, onEnd: () => void, onSeat: (seat: number, here: boolean) => void = () => undefined): Promise<RelayLink> {
  let last: unknown = new RelayRefused("refused", "There is no container to carry the call.");
  for (const dest of relayHomes()) {
    try {
      const ticket = newTicket(dest, seats);
      return await joinRelay(ticket, 0, (from, plain) => relayLine(seatOf(), from, plain), onSeat, onEnd);
    } catch (err) {
      last = err;
      if (err instanceof RelayRefused && err.reason === "too-many") break;
    }
  }
  throw last;
}

function failWith(key: string, err: unknown, base: Omit<CallStatus, "key" | "at" | "phase">): void {
  if (err instanceof RelayRefused && (err.reason === "full" || err.reason === "too-many")) {
    setStatus(key, { ...base, phase: err.reason === "full" ? "full" : "too-many", message: err.message });
    return;
  }
  setStatus(key, { ...base, phase: "failed", message: err instanceof Error ? err.message : "The call did not connect." });
}

async function placeOffer(packet: CallPacket): Promise<void> {
  const to = packet.to;
  const prefer = packet.prefer;
  forgetSeen(to);
  legs.get(to)?.relay?.close();
  legs.delete(to);
  setStatus(to, { phase: "connecting", outgoing: true });
  const dest = cardFor(to)?.direct;
  const homes = relayHomes();
  if (prefer !== "relay" && dest) {
    try {
      const stream = await openDirect(to);
      legs.set(to, { peer: to, route: "direct" });
      stream.send(`FT1 call ${sealedLine(packet)}`);
      setStatus(to, { phase: "ringing", route: "direct", outgoing: true });
      return;
    } catch (err) {
      if (prefer === "direct" || homes.length === 0) {
        failWith(to, err, { outgoing: true, route: "direct" });
        return;
      }
    }
  }
  if (homes.length === 0 || prefer === "direct") {
    setStatus(to, { phase: "no-direct", outgoing: true, message: "Their phone has no direct address yet, and you have no container to relay the call." });
    return;
  }
  const seatOf = [callSelf, to];
  let relay: RelayLink;
  try {
    relay = await openRoom(2, () => seatOf, () => {
      if (legs.get(to)?.relay === relay) legs.delete(to);
    });
  } catch (err) {
    failWith(to, err, { outgoing: true, route: "relayed" });
    return;
  }
  legs.set(to, { peer: to, route: "relayed", relay, seatOf });
  try {
    await sendInvite(to, { ...packet, via: seatPass(relay.ticket, 1), members: seatOf });
    setStatus(to, { phase: "ringing", route: "relayed", outgoing: true });
  } catch (err) {
    relay.close();
    legs.delete(to);
    failWith(to, err, { outgoing: true, route: "relayed" });
  }
}

/** Sends a packet for a relayed one-to-one call, joining the room first when this phone was invited to it. */
async function sendRelayed(leg: Leg, packet: CallPacket): Promise<void> {
  if (!leg.relay || leg.relay.closed) {
    if (!leg.via) return;
    try {
      const seatOf = leg.seatOf;
      leg.relay = await joinRelay(leg.via, leg.via.seat, (from, plain) => relayLine(seatOf, from, plain));
    } catch (err) {
      failWith(leg.peer, err, { outgoing: false, route: "relayed" });
      return;
    }
  }
  const seat = leg.seatOf?.indexOf(packet.to) ?? -1;
  if (seat < 0) return;
  leg.relay.send(seat, sealedLine(packet));
  if (packet.kind === "hangup" || packet.kind === "decline" || packet.kind === "busy") {
    leg.relay.close();
    legs.delete(leg.peer);
  }
}

// ---------------------------------------------------------------- groups

/**
 * Starts a group call. Through a container it holds up to MAX_SEATS people, host included; carried by this phone with
 * no container, up to STAR_MAX. `offers` holds one offer per person, each carrying the call key sealed for them, and
 * `key` is that call key (hex), kept so someone who drops can be let back in. Too many people are refused plainly,
 * before anything is sent.
 */
export async function placeGroupCall(members: string[], offers: Record<string, CallPacket>, prefer?: "direct" | "relay", key?: string): Promise<string> {
  const others = [...new Set(members)].filter((m) => m !== callSelf);
  const id = bytesToHex(randomBytes(16));
  const count = others.length + 1;
  const base = { group: true, members: count, outgoing: true };
  if (count > MAX_SEATS) {
    setStatus(id, { ...base, phase: "too-many", message: `${TOO_MANY} You picked ${count} people, counting yourself.` });
    throw new RelayRefused("too-many", TOO_MANY);
  }
  if (others.length < 2) throw new TransportError("refused", "A group call is three or more people. Call one person directly.");
  const viaContainer = prefer !== "direct" && relayHomes().length > 0;
  if (!viaContainer && count > STAR_MAX) {
    setStatus(id, { ...base, phase: "too-many", route: "direct", message: `${STAR_FULL} You picked ${count}.` });
    throw new RelayRefused("too-many", STAR_FULL);
  }
  const order = [callSelf, ...others];
  const group: Group = { id, host: callSelf, members: order, everyone: new Set(order), key, present: new Set([0]), away: new Set(), pending: new Map(), epoch: 0 };
  groups.set(id, group);
  setStatus(id, { ...base, phase: "connecting" });
  if (viaContainer) {
    try {
      group.relay = await openRoom(order.length, () => order, () => undefined, (seat, here) => seatMoved(group, seat, here));
      group.via = seatPass(group.relay.ticket, 0);
      group.route = "relayed";
    } catch (err) {
      const full = err instanceof RelayRefused && err.reason === "full";
      if (prefer === "relay" || !full || count > STAR_MAX) {
        failWith(id, err, { ...base, route: "relayed" });
        groups.delete(id);
        return id;
      }
      // the container is full and the group is small enough: carry it through this phone instead
    }
  }
  let reached = 0;
  for (const [seat, member] of order.entries()) {
    if (seat === 0) continue;
    const offer: CallPacket = { ...offers[member]!, from: callSelf, to: member, group: id, members: order, ...(group.relay ? { via: seatPass(group.relay.ticket, seat) } : {}) };
    try {
      if (group.relay) await sendInvite(member, offer);
      else (await openDirect(member)).send(`FT1 call ${sealedLine(offer)}`);
      reached += 1;
    } catch {
      // someone who cannot be reached is simply not in the call; the others still are
    }
  }
  group.route = group.relay ? "relayed" : "direct";
  if (reached === 0) {
    group.relay?.close();
    groups.delete(id);
    setStatus(id, { ...base, phase: group.relay ? "failed" : "no-direct", route: group.route, message: "Nobody in the group could be reached." });
    return id;
  }
  setStatus(id, { ...base, phase: "ringing", route: group.route, joined: 1 });
  return id;
}

/** The members of a group call this phone is in, host first. */
export function groupMembers(id: string): string[] {
  return groups.get(id)?.members.slice() ?? pastGroups.get(id)?.members.slice() ?? [];
}

/** Keeps the call key of a group this phone answered, so it too can let someone back in. */
export function setGroupKey(id: string, key: string): void {
  const g = groups.get(id);
  if (g) g.key = key;
}

function seatMoved(g: Group, seat: number, here: boolean): void {
  if (seat >= (g.relay?.seats ?? MAX_SEATS)) return; // the container cannot invent seats the room does not have
  if (here) {
    g.present.add(seat);
    g.pending.delete(seat);
  } else {
    g.present.delete(seat);
    // someone left or dropped: whoever hands out seats now makes fresh keys for the people still seated
    if (issuer(g)) void rekey(g);
  }
}

/** Tells this phone's call screen the group's call key changed. Never sent anywhere. */
function announceKey(g: Group, from: string): void {
  if (!g.key) return;
  const local: CallPacket = { kind: "rekey", from, to: callSelf, group: g.id, key: g.key, epoch: g.epoch };
  for (const listener of callListeners) listener(local);
}

/**
 * Fresh call and room keys after someone leaves or is refused, sealed only to the people still in the call, so a
 * person who left cannot read what is said afterwards even if the container passes it to them. A person let back in
 * gets the keys current at that moment inside their seat grant.
 */
async function rekey(g: Group): Promise<void> {
  if (!g.key || groups.get(g.id) !== g) return;
  const epoch = g.epoch + 1;
  const call = bytesToHex(randomBytes(32));
  const room = g.relay ? bytesToHex(randomBytes(32)) : undefined;
  const plain = JSON.stringify({ call, room, epoch });
  // who is still here: seated people through a container, people not away on the host's phone
  const stay: [number, string][] = g.relay
    ? [...g.present].filter((seat) => seat !== g.relay!.seat).map((seat) => [seat, g.members[seat] ?? ""] as [number, string])
    : g.members.map((m, i) => [i, m] as [number, string]).filter(([, m]) => m !== callSelf && !g.away.has(m));
  for (const [seat, member] of stay) {
    const card = cardFor(member);
    if (!card) continue; // without their card this phone cannot seal for them; the next re-key by the host will
    const packet: CallPacket = { kind: "rekey", from: callSelf, to: member, group: g.id, epoch, envelope: sealHybrid(plain, card.xPub, card.kemPub), nonce: bytesToHex(randomBytes(8)) };
    // sealed under the old room key as well, and addressed to that one seat
    if (g.relay) g.relay.send(seat, sealedLine(packet));
    else callStreams.get(member)?.send(`FT1 call ${sealedLine(packet)}`);
  }
  g.epoch = epoch;
  g.key = call;
  if (room && g.relay) {
    g.relay.setKey(room);
    if (g.via) g.via = { ...g.via, key: room };
  }
  announceKey(g, callSelf);
}

/** Takes a re-key meant for this phone from someone in the call. */
function takeRekey(g: Group, packet: CallPacket): void {
  if (!bound || typeof packet.epoch !== "number" || packet.epoch <= g.epoch || !packet.envelope) return;
  let keys: { call?: unknown; room?: unknown; epoch?: unknown };
  try {
    keys = JSON.parse(openHybrid(packet.envelope as Parameters<typeof openHybrid>[0], bound.keys.xSecret, bound.keys.kemSecret));
  } catch {
    return;
  }
  if (typeof keys.call !== "string" || !/^[0-9a-f]{64}$/.test(keys.call) || keys.epoch !== packet.epoch) return;
  g.epoch = packet.epoch;
  g.key = keys.call;
  if (typeof keys.room === "string" && /^[0-9a-f]{64}$/.test(keys.room) && g.relay) {
    g.relay.setKey(keys.room);
    if (g.via) g.via = { ...g.via, key: keys.room };
  }
  announceKey(g, packet.from);
}

/** The group's current keys and re-key number, as this phone holds them. */
export function groupKeys(id: string): { call?: string; room?: string; epoch: number } | null {
  const g = groups.get(id);
  return g ? { call: g.key, room: g.relay?.ticket.key, epoch: g.epoch } : null;
}

/** Whether this phone hands out seats right now: the host when it is in the call, else the lowest seated member. */
function issuer(g: Group): boolean {
  const mine = g.members.indexOf(callSelf);
  if (!g.relay) return g.host === callSelf;
  if (g.present.has(0)) return mine === 0;
  return mine >= 0 && mine === Math.min(...g.present);
}

/** A free seat for someone coming back: their old one when it is free, else the lowest free one. */
function freeSeat(g: Group, address: string, now = Date.now()): number {
  for (const [seat, at] of g.pending) if (now - at > 90_000) g.pending.delete(seat);
  const old = g.members.indexOf(address);
  const free = (s: number) => !g.present.has(s) && !g.pending.has(s);
  const seats = g.relay?.seats ?? STAR_MAX;
  if (old > 0 && old < seats && free(old)) return old;
  for (let s = 1; s < seats; s++) if (free(s)) return s;
  return -1;
}

const refuse = (g: Group, to: string, reason: string) => {
  void sendInvite(to, { kind: "decline", from: callSelf, to, group: g.id, reason, nonce: bytesToHex(randomBytes(8)) }).catch(() => undefined);
  void rekey(g); // whoever was refused may still hold an older key
};

/** Lets someone who left back in, when they are not barred and a seat is free. */
async function letBackIn(g: Group, address: string): Promise<void> {
  const bar = rejoinBar(address);
  if (bar) return refuse(g, address, bar);
  const card = cardFor(address);
  if (!g.key || !card) return refuse(g, address, "This phone cannot let you back in. Ask the host.");
  const envelope = sealHybrid(g.key, card.xPub, card.kemPub);
  if (g.relay && !g.relay.closed) {
    const seat = freeSeat(g, address);
    if (seat < 0) return refuse(g, address, "Every seat in this call is taken. Try again when someone leaves.");
    const token = g.relay.issue(seat);
    g.pending.set(seat, Date.now());
    g.members[seat] = address;
    g.everyone.add(address);
    // everyone else learns who holds the seat, sealed under the room key so the container cannot fake it
    g.relay.send("*", sealedLine({ kind: "seat", from: callSelf, to: "*", group: g.id, seat, member: address, nonce: bytesToHex(randomBytes(8)) }));
    const offer: CallPacket = { kind: "offer", from: callSelf, to: address, fromName: "", envelope, group: g.id, members: g.members.slice(), via: seatPass(g.relay.ticket, seat, token), epoch: g.epoch };
    await sendInvite(address, offer).catch(() => undefined);
    return;
  }
  // carried by the host's phone: at most STAR_MAX people at once, the host and the person coming back included
  const others = g.members.filter((m) => m !== callSelf && m !== address && !g.away.has(m));
  if (others.length + 2 > STAR_MAX) return refuse(g, address, `Every place in this call is taken. ${STAR_FULL}`);
  g.away.delete(address);
  if (!g.members.includes(address)) g.members.push(address);
  g.everyone.add(address);
  try {
    const offer: CallPacket = { kind: "offer", from: callSelf, to: address, fromName: "", envelope, group: g.id, members: g.members.slice() };
    (await openDirect(address)).send(`FT1 call ${sealedLine(offer)}`);
    for (const member of g.members) {
      if (member === callSelf || member === address || g.away.has(member)) continue;
      callStreams.get(member)?.send(`FT1 call ${sealedLine({ kind: "seat", from: callSelf, to: "*", group: g.id, seat: g.members.indexOf(address), member: address, nonce: bytesToHex(randomBytes(8)) })}`);
    }
  } catch {
    g.away.add(address);
  }
}

/**
 * Asks to come back into a group call this phone left or dropped out of. The host, or a seated member when the host is
 * away, hands over a fresh one-time seat. The answer is an offer (it rings, and the call screen picks it up) or a
 * decline that says why.
 */
export async function rejoinGroup(id: string): Promise<void> {
  const past = pastGroups.get(id);
  if (!past) throw new TransportError("refused", "This phone was not in that call.");
  setStatus(id, { phase: "connecting", group: true, members: past.members.length, outgoing: true, route: past.route });
  const asks = past.route === "relayed" ? past.members.filter((m) => m !== callSelf) : [past.host];
  let sent = 0;
  for (const to of asks) {
    try {
      await sendInvite(to, { kind: "rejoin", from: callSelf, to, group: id, nonce: bytesToHex(randomBytes(8)) });
      sent += 1;
    } catch {
      // that one did not answer; another seated person can still let this phone back in
    }
  }
  if (sent === 0) setStatus(id, { phase: "failed", group: true, members: past.members.length, outgoing: true, route: past.route, message: "Nobody in the call could be reached." });
  else setStatus(id, { phase: "ringing", group: true, members: past.members.length, outgoing: true, route: past.route, message: "Asked to be let back in." });
}

/** Groups this phone left and may ask to rejoin. */
export function pastGroupIds(): string[] {
  return [...pastGroups.keys()];
}

function leaveGroup(g: Group, phase: CallPhase, message?: string): void {
  g.relay?.close();
  groups.delete(g.id);
  pastGroups.set(g.id, { host: g.host, members: g.members.slice(), route: g.route });
  if (pastGroups.size > 20) pastGroups.delete(pastGroups.keys().next().value as string);
  setStatus(g.id, { phase, group: true, members: g.members.length, route: g.route, ...(message ? { message } : {}) });
}

async function sendGroup(packet: CallPacket): Promise<void> {
  const g = groups.get(packet.group ?? "");
  if (!g) return;
  if (g.via && (!g.relay || g.relay.closed)) {
    try {
      const members = g.members;
      g.relay = await joinRelay(g.via, g.via.seat, (from, plain) => relayLine(members, from, plain), (seat, here) => seatMoved(g, seat, here));
      g.present = new Set(g.relay.present);
      g.via = { ...g.via, token: undefined }; // spent: a reconnect needs a fresh seat
      g.route = "relayed";
    } catch (err) {
      failWith(g.id, err, { group: true, members: g.members.length, route: "relayed" });
      return;
    }
  }
  const line = sealedLine(packet);
  if (g.relay) {
    const seat = packet.to === "*" ? "*" : g.members.indexOf(packet.to);
    if (seat === -1) return;
    g.relay.send(seat, line);
  } else if (g.host === callSelf) {
    for (const member of g.members) {
      if (member === callSelf || g.away.has(member) || (packet.to !== "*" && packet.to !== member)) continue;
      callStreams.get(member)?.send(`FT1 call ${line}`);
    }
  } else {
    // a member without a container sends everything to the host, who passes it on
    let stream = callStreams.get(g.host);
    if (!stream || stream.closed) {
      try {
        stream = await openDirect(g.host);
      } catch {
        return;
      }
    }
    stream.send(`FT1 call ${line}`);
  }
  if (packet.kind === "answer") setStatus(g.id, { phase: "connected", group: true, members: g.members.length, route: g.route, outgoing: false, joined: Math.max(2, g.present.size) });
  const leaving = packet.kind === "hangup" || packet.kind === "decline";
  if (leaving && (packet.to === "*" || g.host !== callSelf)) leaveGroup(g, packet.kind === "decline" ? "declined" : "ended");
}

/** What arrives for this phone's calls, from any path, after its sender has been checked. */
function noteArrival(packet: CallPacket): boolean {
  const g = packet.group ? groups.get(packet.group) : undefined;
  if (packet.group) {
    if (packet.kind === "offer" && !g && packet.to === callSelf && Array.isArray(packet.members)) {
      const n = packet.members.length;
      if (n > MAX_SEATS || (!packet.via && n > STAR_MAX)) return false;
      const host = pastGroups.get(packet.group)?.host ?? packet.members[0]!;
      if (!packet.members.includes(packet.from)) return false;
      const seat = packet.via?.seat ?? packet.members.indexOf(callSelf);
      if (packet.members[seat] !== callSelf) return false;
      groups.set(packet.group, {
        id: packet.group,
        host,
        members: packet.members.slice(),
        everyone: new Set(packet.members),
        via: packet.via,
        route: packet.via ? "relayed" : "direct",
        present: new Set(),
        away: new Set(),
        pending: new Map(),
        epoch: typeof packet.epoch === "number" ? packet.epoch : 0,
      });
      const back = pastGroups.delete(packet.group);
      setStatus(packet.group, { phase: "ringing", group: true, members: n, outgoing: false, route: packet.via ? "relayed" : "direct", ...(back ? { message: "You were let back in." } : {}) });
      return true;
    }
    if (!g) {
      // a refusal of this phone's request to come back
      const past = pastGroups.get(packet.group);
      if (past && packet.kind === "decline" && packet.to === callSelf) {
        setStatus(packet.group, { phase: "declined", group: true, members: past.members.length, outgoing: true, route: past.route, message: packet.reason ?? "You were not let back in." });
      }
      return false;
    }
    if (packet.kind === "rejoin") {
      if (packet.to !== callSelf || !g.everyone.has(packet.from)) return false;
      if (issuer(g)) void letBackIn(g, packet.from);
      return false;
    }
    if (!g.members.includes(packet.from)) return false;
    if (packet.kind === "rekey") {
      if (packet.to === callSelf) takeRekey(g, packet);
      return false;
    }
    if (packet.kind === "seat") {
      // only someone already seated may hand a seat on; the line was sealed under the room key (or came from the host)
      if (typeof packet.seat !== "number" || typeof packet.member !== "string" || packet.seat < 0 || packet.seat >= MAX_SEATS) return false;
      g.members[packet.seat] = packet.member;
      g.everyone.add(packet.member);
      g.away.delete(packet.member);
      return false;
    }
    const row = statuses.get(g.id);
    if (packet.kind === "answer") {
      g.away.delete(packet.from);
      setStatus(g.id, { phase: "connected", group: true, members: g.members.length, route: g.route, outgoing: row?.outgoing, joined: (row?.joined ?? 1) + 1 });
    }
    // Without a container the host's phone carries the call, so its hang-up ends it. Through a container the host's
    // seat just frees like anyone's, and the others carry on.
    if (packet.kind === "hangup" && packet.from === g.host && packet.to === "*" && !g.relay && !g.via) {
      leaveGroup(g, "ended");
      return true;
    }
    if (packet.kind === "hangup" || packet.kind === "decline") {
      g.away.add(packet.from);
      if (!g.relay && issuer(g)) void rekey(g); // the host's phone carries the call: it re-keys for those still in it
    }
    return true;
  }
  const leg = legs.get(packet.from);
  const route = leg?.route;
  if (packet.kind === "offer") {
    if (inCallWithOther(packet.from)) {
      // already on a call: say so, and do not ring
      pushCall({ kind: "busy", from: callSelf, to: packet.from });
      return false;
    }
    setStatus(packet.from, { phase: "ringing", route: packet.via ? "relayed" : (route ?? "direct"), outgoing: false });
  }
  if (packet.kind === "answer") setStatus(packet.from, { phase: "connected", route: route ?? "direct", outgoing: true });
  const end = (phase: CallPhase) => {
    leg?.relay?.close();
    legs.delete(packet.from);
    setStatus(packet.from, { phase, route, outgoing: statuses.get(packet.from)?.outgoing });
  };
  if (packet.kind === "decline") end("declined");
  if (packet.kind === "busy") end("busy");
  if (packet.kind === "hangup") end("ended");
  return true;
}

/** Forgets which packets of an earlier call with this person (or group) were seen, so a new call starts clean. */
function forgetSeen(key: string): void {
  for (const seen of [...callSeen]) if (seen.startsWith(`${key}|`) && !seen.includes("|offer:")) callSeen.delete(seen);
}

/** Hands a checked packet to the call screen. Exactly-once per packet key within one call. */
function deliverCall(packet: CallPacket) {
  if (!packet?.kind || packet.from === callSelf) return;
  const forGroup = packet.to === "*" && !!packet.group && !!groups.get(packet.group)?.members.includes(packet.from);
  if (packet.to !== callSelf && !forGroup) return;
  // An offer is one call: anything still remembered from an earlier call with the same person is forgotten.
  if (packet.kind === "offer") forgetSeen(packet.group ?? packet.from);
  const once = packet.kind === "offer" ? `:${packet.via?.token ?? packet.via?.ticket ?? JSON.stringify(packet.envelope ?? "").slice(0, 96)}` : packet.nonce && packet.kind !== "frame" ? `:${packet.nonce}` : "";
  const key = `${packet.group ?? packet.from}|${packetKey(packet)}${once}`;
  if (callSeen.has(key)) return;
  callSeen.add(key);
  if (callSeen.size > 400) {
    const first = callSeen.values().next().value;
    if (first) callSeen.delete(first);
  }
  if (!noteArrival(packet)) return;
  for (const listener of callListeners) listener(packet);
}

async function sendCall(packet: CallPacket): Promise<void> {
  if (!bound) return;
  if (packet.group) return sendGroup(packet);
  if (packet.kind === "offer") return placeOffer(packet);
  const leg = legs.get(packet.to);
  if (packet.kind === "answer") setStatus(packet.to, { phase: "connected", route: leg?.route ?? "direct", outgoing: false });
  if (packet.kind === "hangup" || packet.kind === "decline") {
    setStatus(packet.to, { phase: packet.kind === "decline" ? "declined" : "ended", route: leg?.route, outgoing: statuses.get(packet.to)?.outgoing });
  }
  if (leg && leg.route === "relayed") return sendRelayed(leg, packet);
  if (packet.kind === "hangup" || packet.kind === "decline" || packet.kind === "busy") legs.delete(packet.to);
  return sendCallDirect(packet);
}

/** The measured round-trip time of the call with this person (or group), for the jitter buffer. 0 until measured. */
export function callRtt(key: string): number {
  const leg = legs.get(key);
  const g = groups.get(key);
  const stream = leg?.relay?.stream ?? g?.relay?.stream ?? callStreams.get(key) ?? (g ? callStreams.get(g.host) : undefined);
  return stream?.rtt ?? 0;
}

/** Reads the mailbox now rather than at the next pulse, so a relayed call's invite rings sooner. */
export async function pollCalls(): Promise<void> {
  lastPump = 0;
  await pump();
}

// -------------------------------------------------------------- files

/** Seals a file for a contact and lets that contact, and no one else, fetch it from this phone. */
export async function shareFileTo(address: string, bytes: Uint8Array, name: string, mime: string): Promise<FileRef> {
  const contact = entryFor(address);
  if (!contact) throw new TransportError("refused", "Files go to contacts whose keys you both signed.");
  const ref = await sealFile(bytes, name, mime);
  offer(ref.id, contact.edPub);
  return ref;
}

const fetching = new Map<string, Promise<boolean>>();

/** Pulls a file a contact sent, over a stream to their phone. One fetch per file at a time. */
export function fetchFileFrom(address: string, ref: FileRef): Promise<boolean> {
  const running = fetching.get(ref.id);
  if (running) return running;
  const job = (async () => {
    if (!bound) return false;
    const contact = entryFor(address);
    const dest = cardFor(address)?.direct;
    if (!contact || !dest) throw new TransportError("refused", "That contact's phone has no direct address yet.");
    const stream = await openStream(dest, signHello(bound.self.edSecret, bound.self.edPub, contact.edPub, "fetch", ref.id), address);
    return receive(stream, ref);
  })().finally(() => fetching.delete(ref.id));
  fetching.set(ref.id, job);
  return job;
}

export { transferState };

/** Whether someone is signed in on that phone right now, asked of the phone itself. */
export async function pingAddress(address: string): Promise<PingResult | "no-direct"> {
  const card = cardFor(address);
  if (!card?.direct) return "no-direct";
  return pingPeer(card.direct);
}

const queues = { notes: [] as Item[], drops: [] as Item[] };
let pumping = false;
let lastPump = 0;
const PUMP_MS = 7000;

/** One mailbox read feeds both queues, so reading notes can never swallow a mail drop or the other way round. */
let inflight: Promise<void> | null = null;

async function pump(): Promise<void> {
  // Notes and drops are read in the same pulse: the second caller waits for the first read instead of finding
  // an empty queue and leaving its items for the next pulse.
  if (inflight) return inflight;
  if (!bound || pumping || Date.now() - lastPump < PUMP_MS) return;
  inflight = pumpOnce().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function pumpOnce(): Promise<void> {
  if (!bound) return;
  pumping = true;
  void flushOutbox();
  try {
    const got = await pullMailbox(bound.keys, sealer);
    lastPump = Date.now();
    for (const item of got.items) {
      if (item.kind === "n" && takeInvite(item)) continue; // a call invite rings now; it is not a note
      (item.kind === "n" ? queues.notes : queues.drops).push(item);
    }
  } catch {
    lastPump = Date.now();
  } finally {
    pumping = false;
  }
}

async function receiveNotes(address: string): Promise<NetNote[]> {
  await pump();
  const items = queues.notes.splice(0);
  const notes: NetNote[] = [];
  for (const item of items) {
    try {
      if (phraseMaterial(item.body)) continue;
      const note = JSON.parse(item.body) as NetNote;
      if (note?.to !== address || !note.from || !note.type) continue;
      if (isBlocked(note.from) || isBlocked(item.from)) continue;
      note.signer = item.from;
      const peer = note.peer;
      if (peer) {
        // The card must be the sender's own: same key as the signed wire item, and its roll must check.
        if (peer.edPub !== item.from || `${peer.handle}@flyingtomato` !== note.from) continue;
        if (!verifyRoll2(peer.edPub, peer.tp, peer.roll, peer.xPub, peer.kemPub, peer.rollSig2)) continue;
        rememberCard(peer);
      }
      if (note.type === "keys" && note.card) {
        const card = note.card;
        if (!card.rollSig || card.roll == null || !card.phone) continue;
        if (!verifyRoll(card.edPub, card.phone, card.roll, card.xPub, card.kemPub, card.rollSig)) continue;
        if (card.address !== note.from || card.edPub !== item.from) continue;
      }
      notes.push(note);
    } catch {
      // skip a note this phone cannot read
    }
  }
  return notes;
}

/** The room a drop belongs to, when it is a line for a private room rather than mail. */
function roomOf(body: string): string | null {
  try {
    const thread = (JSON.parse(body) as { thread?: unknown }).thread;
    return typeof thread === "string" && thread ? thread : null;
  } catch {
    return null;
  }
}

/**
 * Mail and private-room lines share one read, but each reader takes only its own: the chat used to drain
 * every drop and discard room lines, and a room used to discard mail and other rooms' lines.
 */
async function receiveDropItems(address: string): Promise<Item[]> {
  await pump();
  void address;
  const mine: Item[] = [];
  const keep: Item[] = [];
  for (const item of queues.drops.splice(0)) {
    if (phraseMaterial(item.body)) continue;
    if (isBlocked(item.from)) continue;
    if (roomOf(item.body)) keep.push(item);
    else mine.push(item);
  }
  queues.drops.push(...keep.slice(-500));
  return mine;
}

/** Lines for one private room, left for the room's own reader. Other rooms' lines and mail stay queued. */
export async function pullRoomDrops(address: string, room: string): Promise<string[]> {
  if (legacyClearnet()) return pullDrops(address);
  await pump();
  const mine: string[] = [];
  const keep: Item[] = [];
  for (const item of queues.drops.splice(0)) {
    if (isBlocked(item.from)) continue;
    if (roomOf(item.body) === room) mine.push(item.body);
    else keep.push(item);
  }
  queues.drops.push(...keep);
  return mine;
}
