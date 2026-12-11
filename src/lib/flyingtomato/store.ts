import { create } from "zustand";
import {
  b64ToBytes,
  bytesToB64,
  certUsable,
  contentHash,
  endpointUnsigned,
  fingerprint,
  newId,
  normalizeMnemonic,
  openHybrid,
  openRoot,
  openVault,
  pickPath,
  rootUnsigned,
  sealHybrid,
  sealVault,
  signCert,
  signStatement,
  utf8,
  verifyCert,
  verifyChain,
  walkGarlic,
  wrapGarlic,
  generateAgreement,
  identityFromPhrase,
  generateRsa4096,
  openAes,
  sealAes,
  hexToBytes,
  wrapRoot,
} from "./crypto";
import { bindIdentity, fetchFileFrom, lastNoteRoute, shareFileTo, commitmentMatches, keyCommitment, publishDrop, publishNote, publishPresence, pullSignedDrops, pullNotes, syncListing, unbindIdentity, type PresenceHit } from "./directory";
import { hasReceipt, markReceipt, opener, pushNews, setOpener, takeNews, touchSeen } from "./delivery";
import { createDirectoryContent, createMesh, isLabAddress } from "./mesh";
import { announce, answerInvite as markInvite, askInvite, isPrivate, postDrop, readAnnouncements, readInvites, restoreDrops, silence, takeDrops, type Announcement, type Invite } from "./presence";
import { claimHandle, formatPhone, readBook, upsertBook } from "./phonebook";
import { imposterLine, signRoll, systemLine, verifyRoll } from "./keyroll";
import { childBytes, phoneFromMnemonic } from "./seed";
import { anchorAddress } from "./direct";
import { i2pInfo, i2pKeysFrom } from "./i2pkey";
import { keepRead } from "./keep";
import { BACKUP_INFO, bindBackupKey, unbindBackupKey } from "./backup";
import { RSAC_INFO, bindRsacKey, unbindRsacKey } from "./rsac";
import { KEYRING_INFO, acceptCertOfMe, awaitingTheirCert, bindKeyring, entryFor, removeEntry, signContact, standing, unbindKeyring } from "./keyring";
import { closeStreamsWith } from "./stream";
import { cardFor } from "./rollup";
import { isFileRef, openFile, type FileRef } from "./files";
import { deriveRecord, importRecord, openWalletDat, sealWalletDat, sendNative, type PaymentProof, type WalletHistory } from "./wallets";
import { rebindThisPhone, assertExportOnPhone, assertLocalVault } from "./vault";
import { hasPinBox, openPinBox, openPinKey, pinBoxIsOld, pinWaitMs, savePinBox, type PinVerifier } from "./pin";
import { openRatchet, sealRatchet } from "./ratchet";
import type {
  AuditEvent,
  Certificate,
  ChatMessage,
  Circle,
  CircleEpoch,
  Peer,
  Phase,
  Post,
  Profile,
  Relay,
  RelaySettings,
  SessionSecrets,
  StoredLetter,
  Thread,
  ViewId,
} from "./types";

const VAULT_KEY = "flyingtomato.vault.v1";
const DIR_KEY = "flyingtomato.dir.v1";
const MESH_KEY = "flyingtomato.mesh.v1";
let pinHold: SessionSecrets | null = null;

type Directory = {
  certs: Certificate[];
  audit: AuditEvent[];
  letters: StoredLetter[];
  circles: Circle[];
  posts: Post[];
  channels: ReturnType<typeof createDirectoryContent>["channels"];
  trusted: string[];
  settings: RelaySettings;
  profile: Profile | null;
  roster: string[];
  activePeer: string | null;
  pin?: PinVerifier;
  walletDat?: string;
  ratchetDat?: string;
};

type MeshFile = {
  relays: Relay[];
  peers: Peer[];
};

type State = {
  phase: Phase;
  hasVault: boolean;
  view: ViewId;
  notice: string | null;
  secrets: SessionSecrets | null;
  profile: Profile | null;
  peers: Peer[];
  relays: Relay[];
  certs: Certificate[];
  audit: AuditEvent[];
  letters: StoredLetter[];
  circles: Circle[];
  channels: Directory["channels"];
  posts: Post[];
  threads: Thread[];
  activeThread: string | null;
  roster: string[];
  activePeer: string | null;
  invites: Invite[];
  settings: RelaySettings;
  chainOk: boolean | null;
  backupDue: boolean;
  setView: (view: ViewId) => void;
  setActiveThread: (id: string | null) => void;
  clearNotice: () => void;
  boot: () => Promise<void>;
  establish: (
    input: { mnemonic: string; keyring: string; tunnel: string; handle: string; displayName: string },
    onStatus: (status: string) => void,
  ) => Promise<void>;
  unseal: (mnemonic: string, keyring: string, onStatus: (status: string) => void) => Promise<void>;
  lock: () => void;
  discard: () => void;
  sendDirect: (address: string, body: string) => Promise<void>;
  approvePeer: (address: string) => void;
  createCircle: (name: string, members: string[]) => void;
  sendCircle: (circleId: string, body: string) => void;
  removeMember: (circleId: string, address: string) => void;
  rotateDevice: (tunnel: string, device: string) => Promise<void>;
  revokeCert: (tunnel: string, serial: string) => Promise<void>;
  revealMnemonic: (tunnel: string) => Promise<string>;
  publish: (channelId: string, title: string, body: string) => void;
  setRelay: (patch: Partial<RelaySettings>) => void;
  pulse: () => void;
  refresh: () => void;
  reach: (address: string) => void;
  authorize: (address: string) => void;
  introduce: (address: string, name: string) => Promise<void>;
  setRoster: (roster: string[]) => void;
  focus: (address: string) => void;
  answer: (id: string, answer: "yes" | "no") => void;
  sendFile: (threadId: string, file: { name: string; mime: string; data: string }, caption: string) => Promise<void>;
  /** Any size: sealed here, fetched by the contact's phone over a stream. Groups still use sendFile. */
  shareFile: (threadId: string, file: { name: string; mime: string; bytes: Uint8Array }, caption: string) => Promise<void>;
  setPin: (pin: string, password: string) => Promise<void>;
  pinLock: () => void;
  /** Withdraws this phone's signature from a contact: tells them, drops both certificates, closes their streams. */
  revokeContact: (address: string) => Promise<void>;
  unlockPin: (pin: string, password: string) => Promise<void>;
  unlockBio: (keyHex?: string) => void;
  confirmVault: (phrase: string, keyring: string, pin: string) => Promise<void>;
  addWallet: (chain: import("./chains").ChainId) => void;
  importPrivateKey: (hex: string) => string;
  dismissBackup: () => void;
  authorizeExport: (phrase: string, keyring: string, pin: string) => Promise<string>;
  sendToHandle: (chain: import("./chains").ChainId, handle: string, amount: string, from?: string) => Promise<string>;
  sendToAddress: (chain: import("./chains").ChainId, to: string, amount: string, from?: string) => Promise<string>;
  importWalletDat: (file: string) => void;
  exportWalletDat: () => string;
  noteProof: (proof: PaymentProof) => void;
  listWallets: () => import("./wallets").WalletRecord[];
};

function readJson<T>(key: string): T | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

function loadMesh(): MeshFile {
  const existing = readJson<MeshFile>(MESH_KEY);
  const fresh = createMesh();
  const peers = (existing?.peers ?? []).filter((peer) => !isLabAddress(peer.address) && peer.lab !== true);
  if (!peers.some((peer) => peer.address === "bob@flyingtomato")) {
    const bob = fresh.peers.find((peer) => peer.address === "bob@flyingtomato");
    if (bob) peers.push(bob);
  }
  const mesh = { relays: existing?.relays?.length ? existing.relays : fresh.relays, peers };
  writeJson(MESH_KEY, mesh);
  return mesh;
}

function emptyDirectory(): Directory {
  const content = createDirectoryContent();
  return {
    certs: [],
    audit: [],
    letters: [],
    circles: [],
    posts: content.posts,
    channels: content.channels,
    trusted: [],
    settings: { enabled: false, bandwidthKbps: 256, storageMb: 128 },
    profile: null,
    roster: [],
    activePeer: null,
  };
}

function pickRecord<T extends { chain: string; address: string; account: number }>(records: T[], chain: string, from?: string): T | undefined {
  const mine = records.filter((item) => item.chain === chain);
  if (from) return mine.find((item) => item.address.toLowerCase() === from.toLowerCase());
  return [...mine].sort((a, b) => a.account - b.account)[0];
}

function loadDirectory(): Directory {
  return readJson<Directory>(DIR_KEY) ?? emptyDirectory();
}

function saveDirectory(dir: Directory) {
  writeJson(DIR_KEY, dir);
}

function profileFrom(secrets: SessionSecrets): Profile {
  const rootFingerprint = fingerprint(b64ToBytes(secrets.rsaSpki));
  return {
    address: `${secrets.handle}@flyingtomato`,
    handle: secrets.handle,
    displayName: secrets.displayName,
    rootFingerprint,
    deviceFingerprint: fingerprint(hexToBytes(secrets.edPub)),
    agreementFingerprint: fingerprint(hexToBytes(secrets.xPub + secrets.kemPub)),
    phone: phoneFromMnemonic(secrets.mnemonic, secrets.keyring),
  };
}

function audit(event: string, detail: string): AuditEvent {
  return { id: newId(6), at: Date.now(), event, detail };
}

function currentEpoch(circle: Circle): CircleEpoch {
  return circle.epochs[circle.epochs.length - 1];
}

function buildThreads(
  secrets: SessionSecrets,
  peers: Peer[],
  letters: StoredLetter[],
  circles: Circle[],
): Thread[] {
  const me = `${secrets.handle}@flyingtomato`;
  const threads = new Map<string, Thread>();
  const ensure = (id: string, kind: Thread["kind"], title: string, subtitle: string) => {
    const found = threads.get(id);
    if (found) return found;
    const created: Thread = { id, kind, title, subtitle, messages: [] };
    threads.set(id, created);
    return created;
  };
  for (const peer of peers.filter((item) => item.trusted)) {
    const card = readBook().find((item) => item.address === peer.address);
    ensure(peer.address, "direct", peer.name, card ? formatPhone(card.phone) : peer.address);
  }
  for (const circle of circles) {
    const epoch = currentEpoch(circle);
    ensure(circle.id, "circle", circle.name, `${epoch.members.length} members · epoch ${epoch.n}`);
  }
  const epochKey = (circle: Circle, n: number) => circle.epochs.find((epoch) => epoch.n === n)?.keyHex;
  for (const letter of letters) {
    if (letter.system) {
      const thread = threads.get(letter.thread) ?? ensure(letter.thread, "direct", letter.thread, "");
      thread.messages.push({
        id: letter.id,
        from: letter.from,
        body: letter.system,
        at: letter.at,
        outgoing: false,
        hops: [],
        system: true,
      });
      continue;
    }
    let body = letter.plain ?? "[seal failed]";
    if (!letter.plain) {
    try {
      if (letter.kind === "direct") {
        const env = letter.from === me ? letter.selfCopy : letter.envelope;
        if (!env) throw new Error("missing envelope");
        body = openHybrid(env, secrets.xSecret, secrets.kemSecret);
      } else {
        const circle = circles.find((item) => item.id === letter.thread);
        const keyHex = circle && letter.groupEpoch ? epochKey(circle, letter.groupEpoch) : undefined;
        if (!keyHex || !letter.groupNonce || !letter.groupCt) throw new Error("missing epoch");
        const plain = utf8(openAes(hexToBytes(keyHex), letter.groupNonce, letter.groupCt));
        body = plain.startsWith("msg|") ? plain.slice(4) : plain;
      }
    } catch {
      body = "[seal failed]";
    }
    }
    const thread = threads.get(letter.thread);
    if (!thread) continue;
    const shown = present(body);
    const message: ChatMessage = {
      id: letter.id,
      from: letter.from,
      body: shown.body,
      at: letter.at,
      outgoing: letter.from === me,
      hops: letter.hops,
      epoch: letter.groupEpoch,
      file: shown.file,
      fileRef: shown.fileRef,
    };
    thread.messages.push(message);
  }
  for (const thread of threads.values()) {
    thread.messages.sort((a, b) => a.at - b.at);
  }
  return [...threads.values()];
}

async function checkChain(certs: Certificate[], spkiB64: string): Promise<boolean> {
  return verifyChain(certs, spkiB64);
}

function peerFromCard(card: Announcement): Peer {
  return {
    address: card.address,
    name: card.displayName,
    role: "Handset",
    about: "Announced on this mesh with their own agreement keys.",
    trusted: true,
    xSecret: "",
    xPub: card.xPub,
    kemSecret: "",
    kemPub: card.kemPub,
    edPub: card.edPub,
  };
}

function withCard(peers: Peer[], card: Announcement): Peer[] {
  const rest = peers.filter((peer) => peer.address !== card.address);
  return [...rest, peerFromCard(card)];
}

function publicCard(secrets: SessionSecrets): Announcement {
  const phone = phoneFromMnemonic(secrets.mnemonic, secrets.keyring);
  return {
    address: `${secrets.handle}@flyingtomato`,
    handle: secrets.handle,
    displayName: secrets.displayName,
    xPub: secrets.xPub,
    kemPub: secrets.kemPub,
    edPub: secrets.edPub,
    phone,
    roll: 1,
    root: fingerprint(b64ToBytes(secrets.rsaSpki)),
    rollSig: signRoll(secrets.edSecret, phone, 1, secrets.xPub, secrets.kemPub),
    at: Date.now(),
    listed: !isPrivate(),
  };
}

// ------------------------------------------------- circles, phone to phone

/** What members are sent: the circle with every epoch's wraps, never a group key in the clear. */
function circleShare(circle: Circle): string {
  return JSON.stringify({ ft: "circle-v1", id: circle.id, name: circle.name, epochs: circle.epochs.map(({ keyHex: _k, ...rest }) => rest) });
}

function shareCircle(secrets: SessionSecrets, circle: Circle) {
  const me = `${secrets.handle}@flyingtomato`;
  const latest = circle.epochs[circle.epochs.length - 1];
  const body = circleShare(circle);
  for (const member of latest?.members ?? []) {
    if (member === me || isLabAddress(member)) continue;
    void publishDrop(secrets.edSecret, member, body).catch(() => undefined);
  }
}

/**
 * A circle definition or a circle letter from another member's phone. True when the drop was one (taken or refused);
 * false sends it on to the mail reader. The sender is the key that signed the wire item, and it must be a signed
 * contact who is a member of that circle.
 */
function takeCircleDrop(set: (partial: Partial<State>) => void, get: () => State, secrets: SessionSecrets, body: string, signer: string): boolean {
  let parsed: { ft?: unknown; id?: unknown; name?: unknown; epochs?: unknown; letter?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  if (parsed.ft !== "circle-v1" && parsed.ft !== "circle-letter-v1") return false;
  const me = `${secrets.handle}@flyingtomato`;
  const sender = get().peers.find((peer) => peer.trusted && peer.edPub === signer && entryFor(peer.address)?.edPub === signer);
  if (!sender) return true;
  const { circles, letters, peers } = get();
  if (parsed.ft === "circle-v1") {
    if (typeof parsed.id !== "string" || !/^circle-[0-9a-f]{1,32}$/.test(parsed.id) || typeof parsed.name !== "string" || !Array.isArray(parsed.epochs)) return true;
    const known = circles.find((item) => item.id === parsed.id);
    const knownTop = known?.epochs[known.epochs.length - 1];
    if (knownTop && !knownTop.members.includes(sender.address)) return true;
    const epochs: CircleEpoch[] = [...(known?.epochs ?? [])];
    for (const raw of parsed.epochs as Omit<CircleEpoch, "keyHex">[]) {
      if (!raw || typeof raw.n !== "number" || !Array.isArray(raw.members) || !Array.isArray(raw.wraps)) continue;
      if (epochs.some((item) => item.n === raw.n) || !raw.members.includes(sender.address) || !raw.members.includes(me)) continue;
      const wrap = raw.wraps.find((item) => item.address === me);
      if (!wrap) continue;
      try {
        const opened = openHybrid(wrap.envelope, secrets.xSecret, secrets.kemSecret);
        const m = /^group-key\|(\d+)\|([0-9a-f]{64})$/.exec(opened);
        if (!m || Number(m[1]) !== raw.n) continue;
        epochs.push({ n: raw.n, members: raw.members.map(String), wraps: raw.wraps, keyHex: m[2] as string });
      } catch {
        continue;
      }
    }
    if (!epochs.length || epochs.length === (known?.epochs.length ?? 0)) return true;
    epochs.sort((a, b) => a.n - b.n);
    const circle: Circle = { id: parsed.id, name: known?.name ?? parsed.name.slice(0, 60), epochs };
    const next = known ? circles.map((item) => (item.id === circle.id ? circle : item)) : [...circles, circle];
    const dir = loadDirectory();
    dir.circles = next;
    saveDirectory(dir);
    if (!known) pushNews(`${sender.name} added you to the circle ${circle.name}.`);
    set({ circles: next, threads: buildThreads(secrets, peers, letters, next) });
    return true;
  }
  const letter = parsed.letter as StoredLetter | undefined;
  if (!letter || letter.kind !== "circle" || letter.from !== sender.address || typeof letter.id !== "string") return true;
  const circle = circles.find((item) => item.id === letter.thread);
  const epoch = circle?.epochs.find((item) => item.n === letter.groupEpoch);
  if (!circle || !epoch || !epoch.members.includes(sender.address)) return true;
  if (letters.some((item) => item.id === letter.id)) return true;
  const clean: StoredLetter = { id: letter.id, kind: "circle", thread: circle.id, from: sender.address, to: circle.id, at: Number(letter.at) || Date.now(), hops: [], groupEpoch: epoch.n, groupNonce: String(letter.groupNonce), groupCt: String(letter.groupCt) };
  const next = [...letters, clean];
  const dir = loadDirectory();
  dir.letters = next;
  saveDirectory(dir);
  set({ letters: next, threads: buildThreads(secrets, peers, next, circles) });
  return true;
}

// A "ready" note can be lost. While a contact's signature of this phone has not arrived, this phone sends its own
// again every ten minutes, a dozen times at most, marked "again" so the other side answers with theirs.
const READY_KEY = "flyingtomato.ready.resend.v1";
const READY_EVERY_MS = 10 * 60 * 1000;
const READY_TRIES = 12;

function readyLog(): Record<string, number> {
  return readJson<Record<string, number>>(READY_KEY) ?? {};
}

function noteReady(key: string, at = Date.now()) {
  const log = readyLog();
  log[key] = at;
  if (!key.startsWith("reply|")) log[`n|${key}`] = (log[`n|${key}`] ?? 0) + 1;
  const keys = Object.keys(log);
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete log[k];
  writeJson(READY_KEY, log);
}

function resendReady(secrets: SessionSecrets, me: string, now = Date.now()) {
  const log = readyLog();
  for (const row of awaitingTheirCert()) {
    if (now - row.at < READY_EVERY_MS) continue;
    if (now - (log[row.address] ?? 0) < READY_EVERY_MS || (log[`n|${row.address}`] ?? 0) >= READY_TRIES) continue;
    noteReady(row.address, now);
    void publishNote(secrets.edSecret, { type: "ready", from: me, fromName: secrets.displayName, to: row.address, cert: row.issued, again: true });
  }
}

function onceNote(id: string, send: () => void) {
  const key = "flyingtomato.sentnotes.v1";
  const sent = new Set<string>(readJson<string[]>(key) ?? []);
  if (sent.has(id)) return;
  sent.add(id);
  writeJson(key, [...sent].slice(-200));
  send();
}

/** Which phrase-derived address is in use. 0 is the one the 24 words alone bring back; Renew on the Node screen bumps it. */
export const I2P_INDEX_KEY = "flyingtomato.i2p.index.v1";
let sessionOpenFor = "";

function closeSession() {
  sessionOpenFor = "";
  unbindKeyring();
  unbindBackupKey();
  unbindRsacKey();
  unbindIdentity();
}

/**
 * Gives the router this phone's address as derived from the recovery phrase, like the phone number and the keys.
 * The router keeps it in app-private storage and rebuilds its session only if it changed.
 */
export function anchorFromPhrase(secrets: Pick<SessionSecrets, "mnemonic" | "keyring">): string {
  const index = keepRead<number>(I2P_INDEX_KEY, 0, (v): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1000);
  const material = childBytes(secrets.mnemonic, secrets.keyring, i2pInfo(index), 96);
  try {
    return anchorAddress(i2pKeysFrom(material).priv);
  } catch {
    return "refused";
  } finally {
    material.fill(0);
  }
}

function announceSecrets(secrets: SessionSecrets) {
  const root = fingerprint(b64ToBytes(secrets.rsaSpki));
  const phone = phoneFromMnemonic(secrets.mnemonic, secrets.keyring);
  const roll = 1;
  let wallets: { chain: string; address: string; account: number }[] = [];
  try {
    const dir = loadDirectory();
    if (dir.walletDat) {
      wallets = openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat).records.map((record) => ({
        chain: record.chain,
        address: record.address,
        account: record.account,
      }));
    }
  } catch {
    wallets = [];
  }
  announce({
    address: `${secrets.handle}@flyingtomato`,
    handle: secrets.handle,
    displayName: secrets.displayName,
    xPub: secrets.xPub,
    kemPub: secrets.kemPub,
    edPub: secrets.edPub,
    phone,
    roll,
    root,
    rollSig: signRoll(secrets.edSecret, phone, roll, secrets.xPub, secrets.kemPub),
    wallets,
    listed: !isPrivate(),
  });
  // Containers over I2P: bind this identity, then keep its listing and its beat current.
  bindIdentity(
    { handle: secrets.handle, displayName: secrets.displayName, phone, edSecret: secrets.edSecret, edPub: secrets.edPub, xPub: secrets.xPub, kemPub: secrets.kemPub, root },
    { xSecret: secrets.xSecret, kemSecret: secrets.kemSecret },
  );
  if (sessionOpenFor !== secrets.edPub) {
    // Once per sign-in: both derive keys from the phrase, which is too slow for every pulse.
    sessionOpenFor = secrets.edPub;
    anchorFromPhrase(secrets);
    const ringKey = childBytes(secrets.mnemonic, secrets.keyring, KEYRING_INFO);
    try {
      bindKeyring(ringKey, { edSecret: secrets.edSecret, edPub: secrets.edPub, xPub: secrets.xPub, kemPub: secrets.kemPub, handle: secrets.handle });
    } finally {
      ringKey.fill(0);
    }
    const backupKey = childBytes(secrets.mnemonic, secrets.keyring, BACKUP_INFO);
    bindBackupKey(backupKey);
    backupKey.fill(0);
    // The owner key for the person's own container (RSAC). Only its public half ever leaves the phone.
    const rsacKey = childBytes(secrets.mnemonic, secrets.keyring, RSAC_INFO);
    bindRsacKey(rsacKey);
    rsacKey.fill(0);
    // Contacts accepted before the keyring existed are signed into it once, so calls and files reach them too.
    for (const peer of loadMesh().peers) {
      if (!peer.trusted || isLabAddress(peer.address) || !peer.edPub || !peer.xPub || !peer.kemPub || entryFor(peer.address)) continue;
      signContact(peer.address, { edPub: peer.edPub, xPub: peer.xPub, kemPub: peer.kemPub, handle: peer.address.replace(/@flyingtomato$/, "") });
    }
  }
  void syncListing(!isPrivate());
  if (!isPrivate()) {
    const hit: PresenceHit = {
      address: `${secrets.handle}@flyingtomato`,
      handle: secrets.handle,
      displayName: secrets.displayName,
      phone,
      at: Date.now(),
      commitment: keyCommitment(secrets.xPub, secrets.kemPub, secrets.edPub),
    };
    void publishPresence(secrets.edSecret, hit);
  }
}

function reconcile(secrets: SessionSecrets, peers: Peer[], letters: StoredLetter[]) {
  const me = `${secrets.handle}@flyingtomato`;
  let nextPeers = peers;
  let nextLetters = letters;
  for (const card of readAnnouncements()) {
    if (card.address === me || !card.phone || !card.root || card.roll == null || !card.rollSig) continue;
    if (!verifyRoll(card.edPub, card.phone, card.roll, card.xPub, card.kemPub, card.rollSig)) continue;
    const result = upsertBook({
      phone: card.phone,
      handle: card.handle,
      displayName: card.displayName,
      address: card.address,
      xPub: card.xPub,
      kemPub: card.kemPub,
      edPub: card.edPub,
      root: card.root,
      roll: card.roll,
    });
    if (result.imposter) {
      const id = `imposter-${card.address}`;
      if (!nextLetters.some((letter) => letter.id === id)) {
        nextLetters = [
          ...nextLetters,
          {
            id,
            kind: "direct",
            thread: card.address,
            from: "system",
            to: me,
            at: Date.now(),
            hops: [],
            system: imposterLine(card.handle, card.phone),
          },
        ];
      }
      continue;
    }
    const known = nextPeers.find((peer) => peer.address === card.address && peer.trusted);
    if (!known) continue;
    if (known.xPub === card.xPub && known.kemPub === card.kemPub) continue;
    askInvite({
      id: `keys-${card.address}-${card.roll}`,
      from: card.address,
      fromName: card.displayName,
      to: me,
      stage: "keys",
      card,
    });
    if (result.phoneChanged) {
      const id = `phone-${card.root}`;
      if (!nextLetters.some((letter) => letter.id === id)) {
        nextLetters = [
          ...nextLetters,
          {
            id,
            kind: "direct",
            thread: card.address,
            from: "system",
            to: me,
            at: Date.now(),
            hops: [],
            system: `Phone book number is now ${formatPhone(card.phone)}. Same recovery phrase.`,
          },
        ];
      }
    }
  }
  return { peers: nextPeers, letters: nextLetters };
}

function ensureWalletDat(mnemonic: string, keyring: string, existing?: string): { file: string; added: boolean } {
  let history: WalletHistory = { v: 1, records: [] };
  let added = false;
  if (existing) {
    try {
      history = openWalletDat(mnemonic, keyring, existing);
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes("wallet factor")) throw err;
      history = { v: 1, records: [] };
      added = true;
    }
  }
  return { file: sealWalletDat(mnemonic, keyring, history), added };
}

function settleRatchet(secrets: SessionSecrets, peers: Peer[], letters: StoredLetter[]) {
  const dir = loadDirectory();
  let blob = dir.ratchetDat;
  let dirty = false;
  const me = `${secrets.handle}@flyingtomato`;
  const next = letters.map((letter) => {
    if (letter.plain || letter.system || letter.from === me || !letter.envelope) return letter;
    let body = "";
    try {
      body = openHybrid(letter.envelope, secrets.xSecret, secrets.kemSecret);
    } catch {
      return letter;
    }
    if (!body.startsWith("dr1:")) return letter;
    const peer = peers.find((item) => item.address === letter.from);
    if (!peer?.xPub) return letter;
    try {
      const opened = openRatchet(secrets.mnemonic, secrets.keyring, blob, peer.address, secrets.xSecret, secrets.xPub, peer.xPub, body);
      blob = opened.blob;
      dirty = true;
      return { ...letter, plain: opened.text };
    } catch {
      dirty = true;
      return { ...letter, plain: "[ratchet failed]" };
    }
  });
  if (dirty) {
    dir.ratchetDat = blob;
    dir.letters = next;
    saveDirectory(dir);
  }
  return next;
}

function absorbMailbox(secrets: SessionSecrets, peers: Peer[], letters: StoredLetter[]) {
  const me = `${secrets.handle}@flyingtomato`;
  const drops = takeDrops(me);
  if (drops.length === 0) return { peers, letters };
  const failed = [];
  let nextPeers = peers;
  const nextLetters = [...letters];
  for (const drop of drops) {
    try {
      openHybrid(drop.envelope, secrets.xSecret, secrets.kemSecret);
    } catch {
      failed.push(drop);
      continue;
    }
    const card = readAnnouncements().find((item) => item.address === drop.from);
    if (card) nextPeers = withCard(nextPeers, card);
    nextLetters.push({
      id: drop.id,
      kind: "direct",
      thread: drop.from,
      from: drop.from,
      to: me,
      at: drop.at,
      hops: drop.hops,
      envelope: drop.envelope,
    });
    onceNote(`rcpt-out-${drop.id}`, () => {
      void publishNote(secrets.edSecret, {
        type: "receipt",
        from: me,
        fromName: secrets.displayName,
        to: drop.from,
        id: drop.id,
      });
    });
  }
  restoreDrops(failed);
  return { peers: nextPeers, letters: nextLetters };
}

/**
 * A contact's file starts coming as soon as its letter is read, with no tap: an accepted contact is accepted for
 * files too. A failed fetch is tried again a minute later while the app is open.
 */
const fetchTried = new Map<string, number>();
function autoFetch(threads: { id: string; messages: ChatMessage[] }[]): void {
  for (const thread of threads) {
    for (const message of thread.messages) {
      const ref = message.fileRef;
      if (!ref || message.outgoing) continue;
      if (Date.now() - (fetchTried.get(ref.id) ?? 0) < 60_000) continue;
      fetchTried.set(ref.id, Date.now());
      void openFile(ref).then((have) => {
        if (!have) void fetchFileFrom(thread.id, ref).catch(() => undefined);
      });
    }
  }
}

function present(body: string): { body: string; file?: ChatMessage["file"]; fileRef?: FileRef } {
  const refMark = "flyingtomato-fileref\n";
  const refAt = body.indexOf(refMark);
  if (refAt >= 0) {
    try {
      const ref = JSON.parse(body.slice(refAt + refMark.length)) as unknown;
      if (isFileRef(ref)) return { body: body.slice(0, refAt).trim() || ref.name, fileRef: ref };
    } catch {
      // fall through to plain text
    }
    return { body };
  }
  const marker = "flyingtomato-file\n";
  const at = body.indexOf(marker);
  if (at < 0) return { body };
  const head = body.slice(0, at).trim();
  try {
    const parsed = JSON.parse(body.slice(at + marker.length)) as { name?: string; mime?: string; data?: string };
    if (!parsed.name || !parsed.mime || !parsed.data) return { body };
    return { body: head || parsed.name, file: { name: parsed.name, mime: parsed.mime, data: parsed.data } };
  } catch {
    return { body };
  }
}

/** The keys in a chat card must be the keys this phone already verified for that name, through a container or a swap. */
function sameAsFound(card: Announcement): boolean {
  const found = cardFor(card.address);
  return !found || (found.edPub === card.edPub && found.xPub === card.xPub && found.kemPub === card.kemPub);
}

function rememberPeer(set: (partial: Record<string, unknown>) => void, get: () => State, card: Announcement): boolean {
  const secrets = get().secrets;
  if (!secrets || isLabAddress(card.address)) return false;
  const hit = readAnnouncements().find((item) => item.address === card.address);
  const presence: PresenceHit | undefined = hit
    ? { address: hit.address, handle: hit.handle, displayName: hit.displayName, at: hit.at, commitment: keyCommitment(hit.xPub, hit.kemPub, hit.edPub) }
    : undefined;
  if (!commitmentMatches(card, presence) || !verifyRoll(card.edPub, card.phone ?? "", card.roll ?? 0, card.xPub, card.kemPub, card.rollSig ?? "")) return false;
  if (!sameAsFound(card)) return false;
  // A contact already in the keyring keeps its key: a different one comes back to the person as a key change.
  if (!signContact(card.address, { edPub: card.edPub, xPub: card.xPub, kemPub: card.kemPub, handle: card.handle })) return false;
  const { peers, relays, letters, circles, roster } = get();
  const nextPeers = withCard(peers, card).map((peer) => (peer.address === card.address ? { ...peer, trusted: true } : peer));
  writeJson(MESH_KEY, { relays, peers: nextPeers });
  const nextRoster = roster.includes(card.address) ? roster : [...roster, card.address];
  const dir = loadDirectory();
  dir.roster = nextRoster;
  dir.activePeer = card.address;
  dir.trusted = nextPeers.filter((peer) => peer.trusted).map((peer) => peer.address);
  saveDirectory(dir);
  for (const invite of readInvites()) {
    if (invite.from === card.address && !invite.answer) markInvite(invite.id, "yes");
  }
  set({
    peers: nextPeers,
    roster: nextRoster,
    activePeer: card.address,
    invites: readInvites(),
    threads: buildThreads(secrets, nextPeers, letters, circles),
    activeThread: card.address,
    view: "mail",
    notice: `${card.displayName} accepted. The chat is open.`,
  });
  return true;
}

function zero(bytes: Uint8Array) {
  bytes.fill(0);
}

let bootPromise: Promise<void> | null = null;

function carryStore() {
  if (typeof localStorage === "undefined") return;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith("allium.")) keys.push(key);
  }
  for (const key of keys) {
    const next = `flyingtomato.${key.slice("allium.".length)}`;
    if (localStorage.getItem(next) == null) {
      const value = localStorage.getItem(key);
      if (value != null) localStorage.setItem(next, value);
    }
  }
}

export const useFlyingTomato = create<State>((set, get) => ({
  phase: "boot",
  hasVault: false,
  view: "mail",
  notice: null,
  secrets: null,
  profile: null,
  peers: [],
  relays: [],
  certs: [],
  audit: [],
  letters: [],
  circles: [],
  channels: [],
  posts: [],
  threads: [],
  activeThread: null,
  roster: [],
  activePeer: null,
  invites: [],
  settings: { enabled: false, bandwidthKbps: 256, storageMb: 128 },
  chainOk: null,
  backupDue: false,
  setView: (view) => set({ view }),
  setActiveThread: (activeThread) => set({ activeThread }),
  clearNotice: () => set({ notice: null }),
  boot: () => {
    if (!bootPromise) {
      bootPromise = (async () => {
        try {
          carryStore();
          const mesh = loadMesh();
        const dir = loadDirectory();
        const hasVault = readJson<unknown>(VAULT_KEY) !== null;
        set({
          phase: hasVault && dir.pin && hasPinBox() ? "pin" : "locked",
          hasVault,
          peers: mesh.peers,
          relays: mesh.relays,
          certs: dir.certs,
          audit: dir.audit,
          letters: dir.letters,
          circles: dir.circles,
          channels: dir.channels,
          posts: dir.posts,
          settings: dir.settings,
          profile: dir.profile,
        });
        } catch (err) {
        set({
          phase: "locked",
          hasVault: false,
          notice: err instanceof Error ? err.message : "The folder did not open.",
        });
        }
      })();
    }
    return bootPromise;
  },
  establish: async (input, onStatus) => {
    const handle = input.handle.trim().toLowerCase();
    const displayName = input.displayName.trim();
    if (!/^[a-z][a-z0-9-]{2,20}$/.test(handle)) {
      throw new Error("The handle must be 3–21 letters, starting with a letter.");
    }
    const mesh = loadMesh();
    if (isLabAddress(`${handle}@flyingtomato`)) {
      throw new Error("That handle is a lab stand-in, not a handset you can claim.");
    }
    if (input.tunnel.trim().length < 12 || !/\d/.test(input.tunnel)) {
      throw new Error("Use a tunnel passphrase of at least 12 characters, including a digit. It must not be the word phrase.");
    }
    if (
      normalizeMnemonic(input.tunnel) === normalizeMnemonic(input.mnemonic) ||
      normalizeMnemonic(input.tunnel) === normalizeMnemonic(input.keyring)
    ) {
      throw new Error("The tunnel passphrase must not be the word phrase or the reversal keyring.");
    }
    onStatus("Cutting the RSA-4096 root");
    const rsa = await generateRsa4096();
    const rootFp = fingerprint(rsa.spki);
    onStatus("Signing the root and this device");
    const endpoint = identityFromPhrase(input.mnemonic, input.keyring);
    const rootCert = await signCert(
      rootUnsigned(`${displayName} <${handle}@flyingtomato>`, rsa.spki, rootFp),
      rsa.pkcs8,
    );
    const deviceCert = await signCert(
      endpointUnsigned(`${displayName} <${handle}@flyingtomato>`, "This handset", endpoint.edPub, rootFp),
      rsa.pkcs8,
    );
    onStatus("Deriving the tunnel key");
    const wrapped = await wrapRoot(input.tunnel, rsa.pkcs8);
    zero(rsa.pkcs8);
    onStatus("Sealing the folder with Argon2id");
    const secrets: SessionSecrets = {
      mnemonic: normalizeMnemonic(input.mnemonic),
      keyring: normalizeMnemonic(input.keyring),
      handle,
      displayName,
      vaultSalt: newId(16),
      ...endpoint,
      ...wrapped,
      rsaSpki: bytesToB64(rsa.spki),
    };
    const vault = await sealVault(secrets);
    const profile = profileFrom(secrets);
    claimHandle({
      handle,
      phone: phoneFromMnemonic(secrets.mnemonic, secrets.keyring),
      root: profile.rootFingerprint,
      edPub: secrets.edPub,
    });
    const dir = loadDirectory();
    dir.certs = [rootCert, deviceCert];
    dir.profile = profile;
    dir.trusted = mesh.peers.filter((peer) => peer.trusted).map((peer) => peer.address);
    dir.audit = [audit("root-created", "RSA-4096 root signed itself and the handset subordinate. CA on the subordinate is false.")];
    dir.letters = [];
    dir.circles = [];
    const wallets = ensureWalletDat(secrets.mnemonic, secrets.keyring);
    dir.walletDat = wallets.file;
    saveDirectory(dir);
    writeJson(VAULT_KEY, vault);
    announceSecrets(secrets);
    rebindThisPhone();
    const threads = buildThreads(secrets, mesh.peers, [], []);
    set({
      phase: "ready",
      hasVault: true,
      secrets,
      profile,
      peers: mesh.peers,
      relays: mesh.relays,
      certs: dir.certs,
      audit: dir.audit,
      letters: [],
      circles: [],
      channels: dir.channels,
      posts: dir.posts,
      settings: dir.settings,
      threads,
      chainOk: true,
      backupDue: wallets.added,
      roster: [],
      activePeer: null,
      invites: readInvites(),
      notice: "Root sealed. Ordinary mail will not ask for the tunnel passphrase.",
      view: "mail",
    });
  },
  unseal: async (mnemonic, keyring, onStatus) => {
    const vault = readJson<Parameters<typeof openVault>[2]>(VAULT_KEY);
    if (!vault) throw new Error("There is no sealed folder on this device.");
    onStatus("Deriving the vault key");
    const secrets = await openVault(mnemonic, keyring, vault);
    const mesh = loadMesh();
    const dir = loadDirectory();
    onStatus("Checking the certificate chain");
    const chainOk = await checkChain(dir.certs, secrets.rsaSpki);
    const event = audit("vault-unsealed", "Subordinate keys loaded. Root private key stayed inside the tunnel.");
    dir.audit = [...dir.audit, event].slice(-40);
    dir.profile = profileFrom(secrets);
    const wallets = ensureWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat);
    dir.walletDat = wallets.file;
    let notice: string | null = null;
    try {
      claimHandle({
        handle: dir.profile.handle,
        phone: phoneFromMnemonic(secrets.mnemonic, secrets.keyring),
        root: dir.profile.rootFingerprint,
        edPub: secrets.edPub,
      });
    } catch (err) {
      notice = err instanceof Error ? err.message : "The @name could not be claimed.";
    }
    saveDirectory(dir);
    announceSecrets(secrets);
    rebindThisPhone();
    const absorbed = absorbMailbox(secrets, mesh.peers, dir.letters);
    const reconciled = reconcile(secrets, absorbed.peers, absorbed.letters);
    const settled = settleRatchet(secrets, reconciled.peers, reconciled.letters);
    if (reconciled.peers !== mesh.peers) writeJson(MESH_KEY, { relays: mesh.relays, peers: reconciled.peers });
    if (settled !== dir.letters) {
      dir.letters = settled;
      saveDirectory(dir);
    }
    set({
      phase: "ready",
      hasVault: true,
      secrets,
      profile: dir.profile,
      peers: reconciled.peers,
      relays: mesh.relays,
      certs: dir.certs,
      audit: dir.audit,
      letters: settled,
      circles: dir.circles,
      channels: dir.channels,
      posts: dir.posts,
      settings: dir.settings,
      threads: buildThreads(secrets, reconciled.peers, settled, dir.circles),
      roster: dir.roster ?? [],
      activePeer: dir.activePeer ?? null,
      invites: readInvites(),
      chainOk,
      backupDue: wallets.added,
      notice: notice ?? (chainOk ? null : "The certificate chain failed verification."),
      view: "mail",
    });
  },
  lock: () => {
    pinHold = null;
    const address = get().profile?.address;
    if (address) silence(address);
    closeSession();
    set({
      phase: "locked",
      secrets: null,
      threads: [],
      activeThread: null,
      chainOk: null,
      backupDue: false,
      notice: null,
      view: "mail",
    });
  },
  discard: () => {
    pinHold = null;
    const address = get().profile?.address;
    if (address) silence(address);
    closeSession();
    localStorage.removeItem(VAULT_KEY);
    const mesh = loadMesh();
    const content = createDirectoryContent();
    const dir = emptyDirectory();
    dir.channels = content.channels;
    dir.posts = content.posts;
    saveDirectory(dir);
    set({
      phase: "locked",
      hasVault: false,
      secrets: null,
      profile: null,
      certs: [],
      audit: [],
      letters: [],
      circles: [],
      posts: content.posts,
      channels: content.channels,
      threads: [],
      settings: dir.settings,
      peers: mesh.peers,
      relays: mesh.relays,
      notice: "The folder on this device was discarded. The words, if you still have them, open nothing here.",
    });
  },
  sendDirect: async (address, body) => {
    const { secrets, peers, relays, letters, circles } = get();
    if (!secrets) throw new Error("The vault is locked.");
    const text = body.trim();
    if (!text) return;
    const peer = peers.find((item) => item.address === address && item.trusted);
    if (!peer) throw new Error("That endpoint is not approved.");
    const declined = readInvites().find((item) => item.from === `${secrets.handle}@flyingtomato` && item.to === address && item.answer === "no");
    if (declined) throw new Error(`${peer.name} declined.`);
    const me = `${secrets.handle}@flyingtomato`;
    const path = pickPath(relays, 3);
    const stored = loadDirectory();
    let wire = text;
    let ratchetDat = stored.ratchetDat;
    if (!peer.xSecret) {
      const sealed = sealRatchet(secrets.mnemonic, secrets.keyring, ratchetDat, address, secrets.xSecret, secrets.xPub, peer.xPub, text);
      wire = sealed.payload;
      ratchetDat = sealed.blob;
    }
    const envelope = sealHybrid(wire, peer.xPub, peer.kemPub);
    const walked = walkGarlic(wrapGarlic(JSON.stringify(envelope), path), path);
    const returned = JSON.parse(walked.plaintext) as typeof envelope;
    const selfCopy = sealHybrid(text, secrets.xPub, secrets.kemPub);
    const hops = path.map((hop) => hop.name);
    const letterId = newId(6);
    if (!peer.xSecret || !peer.kemSecret) {
      // The chat shows this letter's delivery state (deliveryState); a failure is kept there, not thrown away here.
      void publishDrop(secrets.edSecret, address, JSON.stringify({ id: letterId, from: me, hops, envelope: returned })).catch(() => undefined);
      const outgoing: StoredLetter = {
        id: letterId,
        kind: "direct",
        thread: address,
        from: me,
        to: address,
        at: Date.now(),
        hops,
        selfCopy,
        envelope: returned,
      };
      const nextLetters = [...letters, outgoing];
      const dir = loadDirectory();
      dir.letters = nextLetters;
      if (!peer.xSecret) dir.ratchetDat = ratchetDat;
      saveDirectory(dir);
      set({
        letters: nextLetters,
        threads: buildThreads(secrets, peers, nextLetters, circles),
        activeThread: address,
        notice: `Sealed for ${peer.name}. Their handset can open it. This device does not invent a reply.`,
      });
      return;
    }
    const seen = openHybrid(returned, peer.xSecret, peer.kemSecret);
    if (seen !== wire) throw new Error("The recipient key could not open the peeled letter.");
    const outgoing: StoredLetter = {
      id: newId(6),
      kind: "direct",
      thread: address,
      from: me,
      to: address,
      at: Date.now(),
      hops: path.map((hop) => hop.name),
      selfCopy,
      envelope,
    };
    if (text.includes("flyingtomato-file\n") || text.includes("allium-file\n")) {
      const nextLetters = [...letters, outgoing];
      const dir = loadDirectory();
      dir.letters = nextLetters;
      saveDirectory(dir);
      set({
        letters: nextLetters,
        threads: buildThreads(secrets, peers, nextLetters, circles),
        activeThread: address,
        notice: null,
      });
      return;
    }
    const nextLetters = [...letters, outgoing];
    const dir = loadDirectory();
    dir.letters = nextLetters;
    saveDirectory(dir);
    set({
      letters: nextLetters,
      threads: buildThreads(secrets, peers, nextLetters, circles),
      activeThread: address,
      notice: null,
    });
  },
  approvePeer: (address) => {
    const { secrets, peers, letters, circles } = get();
    if (!secrets) return;
    const nextPeers = peers.map((peer) => (peer.address === address ? { ...peer, trusted: true } : peer));
    writeJson(MESH_KEY, { relays: get().relays, peers: nextPeers });
    const dir = loadDirectory();
    dir.trusted = nextPeers.filter((peer) => peer.trusted).map((peer) => peer.address);
    const event = audit("introduction-accepted", `${address} can now receive sealed letters.`);
    dir.audit = [...dir.audit, event].slice(-40);
    saveDirectory(dir);
    set({
      peers: nextPeers,
      audit: dir.audit,
      threads: buildThreads(secrets, nextPeers, letters, circles),
      notice: `${address} is approved. Compare the fingerprint before you send anything sensitive.`,
    });
  },
  createCircle: (name, members) => {
    const { secrets, peers, circles, letters } = get();
    if (!secrets) return;
    const me = `${secrets.handle}@flyingtomato`;
    const chosen = peers.filter((peer) => members.includes(peer.address) && peer.trusted);
    if (!name.trim() || chosen.length === 0) {
      set({ notice: "A circle needs a name and at least one approved member." });
      return;
    }
    const keyHex = newId(32);
    const epoch: CircleEpoch = {
      n: 1,
      members: [me, ...chosen.map((peer) => peer.address)],
      keyHex,
      wraps: [me, ...chosen.map((peer) => peer.address)].map((address) => {
        const dest =
          address === me
            ? secrets
            : chosen.find((peer) => peer.address === address);
        if (!dest) throw new Error("missing member");
        return { address, envelope: sealHybrid(`group-key|1|${keyHex}`, dest.xPub, dest.kemPub) };
      }),
    };
    const circle: Circle = { id: `circle-${newId(4)}`, name: name.trim(), epochs: [epoch] };
    const next = [...circles, circle];
    const dir = loadDirectory();
    dir.circles = next;
    dir.roster = chosen.map((peer) => peer.address);
    dir.activePeer = chosen[0]?.address ?? null;
    dir.audit = [...dir.audit, audit("circle-formed", `${circle.name} epoch 1. Historical mail is not granted to later members.`)].slice(-40);
    saveDirectory(dir);
    shareCircle(secrets, circle);
    for (const peer of chosen) {
      if (!isLabAddress(peer.address) && peer.xSecret === "") {
        askInvite({
          id: `${me}->${peer.address}`,
          from: me,
          fromName: secrets.displayName,
          to: peer.address,
        });
      }
    }
    set({
      circles: next,
      audit: dir.audit,
      roster: dir.roster,
      activePeer: dir.activePeer,
      invites: readInvites(),
      threads: buildThreads(secrets, peers, letters, next),
      activeThread: circle.id,
      view: "mail",
      notice: null,
    });
  },
  sendCircle: (circleId, body) => {
    const { secrets, peers, circles, letters } = get();
    if (!secrets) return;
    const text = body.trim();
    if (!text) return;
    const circle = circles.find((item) => item.id === circleId);
    if (!circle) return;
    const epoch = currentEpoch(circle);
    const sealed = sealAes(hexToBytes(epoch.keyHex), new TextEncoder().encode(`msg|${text}`));
    const letter: StoredLetter = {
      id: newId(6),
      kind: "circle",
      thread: circleId,
      from: `${secrets.handle}@flyingtomato`,
      to: circleId,
      at: Date.now(),
      hops: [],
      groupEpoch: epoch.n,
      groupNonce: sealed.nonce,
      groupCt: sealed.ct,
    };
    const nextLetters = [...letters, letter];
    const dir = loadDirectory();
    dir.letters = nextLetters;
    saveDirectory(dir);
    // Each member's own phone gets the sealed letter, straight over I2P first; a container only if their phone is off.
    const body2 = JSON.stringify({ ft: "circle-letter-v1", letter });
    for (const member of epoch.members) {
      if (member === letter.from || isLabAddress(member)) continue;
      void publishDrop(secrets.edSecret, member, body2).catch(() => undefined);
    }
    set({
      letters: nextLetters,
      threads: buildThreads(secrets, peers, nextLetters, circles),
      activeThread: circleId,
    });
  },
  removeMember: (circleId, address) => {
    const { secrets, peers, circles, letters } = get();
    if (!secrets) return;
    const circle = circles.find((item) => item.id === circleId);
    if (!circle) return;
    const epoch = currentEpoch(circle);
    const members = epoch.members.filter((member) => member !== address);
    if (members.length < 2) {
      set({ notice: "A circle needs you and at least one other member." });
      return;
    }
    const keyHex = newId(32);
    const n = epoch.n + 1;
    const nextEpoch: CircleEpoch = {
      n,
      members,
      keyHex,
      wraps: members.map((member) => {
        const dest = member === `${secrets.handle}@flyingtomato` ? secrets : peers.find((peer) => peer.address === member);
        if (!dest) throw new Error("missing member");
        return { address: member, envelope: sealHybrid(`group-key|${n}|${keyHex}`, dest.xPub, dest.kemPub) };
      }),
    };
    const nextCircles = circles.map((item) =>
      item.id === circleId ? { ...item, epochs: [...item.epochs, nextEpoch] } : item,
    );
    const dir = loadDirectory();
    dir.circles = nextCircles;
    dir.audit = [...dir.audit, audit("circle-rotated", `${address} was removed. Epoch ${n} is not wrapped to them.`)].slice(-40);
    saveDirectory(dir);
    const rotated = nextCircles.find((item) => item.id === circleId);
    if (rotated) shareCircle(secrets, rotated);
    set({
      circles: nextCircles,
      audit: dir.audit,
      threads: buildThreads(secrets, peers, letters, nextCircles),
      notice: `${address} cannot open epoch ${n}. Earlier epochs were not re-encrypted.`,
    });
  },
  rotateDevice: async (tunnel, device) => {
    const { secrets } = get();
    if (!secrets) throw new Error("The vault is locked.");
    const label = device.trim() || "Replacement handset";
    const pkcs8 = await openRoot(tunnel, secrets);
    try {
      const endpoint = generateAgreement();
      const retired = get().certs.map((cert) =>
        cert.purpose === "endpoint" && cert.status === "active" ? { ...cert, status: "retired" as const } : cert,
      );
      const issued = await signCert(
        endpointUnsigned(`${secrets.displayName} <${secrets.handle}@flyingtomato>`, label, endpoint.edPub, fingerprint(b64ToBytes(secrets.rsaSpki))),
        pkcs8,
      );
      const nextSecrets: SessionSecrets = { ...secrets, ...endpoint };
      writeJson(VAULT_KEY, await sealVault(nextSecrets));
      const certs = [...retired, issued];
      const dir = loadDirectory();
      dir.certs = certs;
      dir.profile = profileFrom(nextSecrets);
      dir.audit = [...dir.audit, audit("subordinate-rotated", `${label} is active. The previous endpoint certificate was retired after the new one verified.`)].slice(-40);
      saveDirectory(dir);
      const chainOk = await checkChain(certs, nextSecrets.rsaSpki);
      set({
        secrets: nextSecrets,
        certs,
        profile: dir.profile,
        audit: dir.audit,
        chainOk,
        notice: "Replacement certificate is active. The previous endpoint key was dropped from the folder.",
      });
    } finally {
      zero(pkcs8);
    }
  },
  revokeCert: async (tunnel, serial) => {
    const { secrets, certs } = get();
    if (!secrets) throw new Error("The vault is locked.");
    const target = certs.find((cert) => cert.serial === serial);
    if (!target || target.purpose === "root") throw new Error("The root certificate is not revoked from this screen.");
    const pkcs8 = await openRoot(tunnel, secrets);
    let signature = "";
    try {
      signature = await signStatement(pkcs8, `revoke|${serial}`);
    } finally {
      zero(pkcs8);
    }
    const next = certs.map((cert) => (cert.serial === serial ? { ...cert, status: "revoked" as const } : cert));
    const dir = loadDirectory();
    dir.certs = next;
    dir.audit = [
      ...dir.audit,
      audit("subordinate-revoked", `Serial ${serial} refused for new sessions. Root signature ${signature.slice(0, 16)}.`),
    ].slice(-40);
    saveDirectory(dir);
    set({
      certs: next,
      audit: dir.audit,
      chainOk: await checkChain(next, secrets.rsaSpki),
      notice: "Revoked. A signature can still be checked, and the status check still fails.",
    });
  },
  revealMnemonic: async () => {
    throw new Error("The recovery phrase is shown only while the folder is created. It is not displayed again.");
  },
  publish: (channelId, title, body) => {
    const { secrets, posts } = get();
    if (!secrets) return;
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) return;
    const author = `${secrets.handle}@flyingtomato`;
    const post: Post = {
      id: newId(6),
      channelId,
      title: cleanTitle,
      body: cleanBody,
      author,
      at: Date.now(),
      hash: contentHash(author, cleanTitle, cleanBody),
    };
    const next = [...posts, post];
    const dir = loadDirectory();
    dir.posts = next;
    saveDirectory(dir);
    set({ posts: next, notice: "Published to the public index. This is not private mail." });
  },
  setRelay: (patch) => {
    const settings = { ...get().settings, ...patch };
    const dir = loadDirectory();
    dir.settings = settings;
    if (patch.enabled !== undefined) {
      dir.audit = [
        ...dir.audit,
        audit(patch.enabled ? "relay-on" : "relay-off", "Relay participation does not change the messaging identity."),
      ].slice(-40);
    }
    saveDirectory(dir);
    set({ settings, audit: dir.audit });
  },
  pulse: () => {
    const secrets = get().secrets;
    if (secrets) {
      announceSecrets(secrets);
      const me = `${secrets.handle}@flyingtomato`;
      resendReady(secrets, me);
      void pullNotes(me).then((notes) => {
        const rank: Record<string, number> = { hello: 0, "hello-yes": 1, keys: 2, ready: 3, "no-chat": 4, "no-keys": 4, receipt: 5 };
        notes.sort((a, b) => (rank[a.type] ?? 9) - (rank[b.type] ?? 9));
        for (const note of notes) {
          if (note.type === "hello") {
            setOpener(note.from, "them");
            touchSeen(note.from);
            askInvite({ id: `hello-${note.from}`, from: note.from, fromName: note.fromName, to: me, stage: "hello" });
          } else if (note.type === "hello-yes") {
            onceNote(`keys-out-${note.from}`, () => {
              void publishNote(secrets.edSecret, {
                type: "keys",
                from: me,
                fromName: secrets.displayName,
                to: note.from,
                card: publicCard(secrets),
              });
            });
          } else if (note.type === "keys" && note.card) {
            const known = opener(note.from);
            if ((known === "me" || known === "them") && rememberPeer(set, get, note.card)) {
              onceNote(`keys-out-${note.from}`, () => {
                void publishNote(secrets.edSecret, {
                  type: "keys",
                  from: me,
                  fromName: secrets.displayName,
                  to: note.from,
                  card: publicCard(secrets),
                });
              });
              onceNote(`ready-out-${note.from}`, () => {
                void publishNote(secrets.edSecret, { type: "ready", from: me, fromName: secrets.displayName, to: note.from, cert: entryFor(note.from)?.issued });
              });
            } else {
              askInvite({
                id: `keys-${note.from}-${note.card.roll ?? 0}`,
                from: note.from,
                fromName: note.fromName,
                to: me,
                stage: "keys",
                card: note.card,
              });
            }
          } else if (note.type === "no-chat") {
            pushNews(`${note.fromName} declined the chat.`);
          } else if (note.type === "no-keys") {
            pushNews(`${note.fromName} declined the key exchange.`);
          } else if (note.type === "revoke") {
            // Only the key on file for that contact may withdraw: a note from anyone else changes nothing.
            const row = entryFor(note.from);
            if (row && note.signer === row.edPub) {
              removeEntry(note.from);
              closeStreamsWith(note.from);
              const peers = get().peers.map((peer) => (peer.address === note.from ? { ...peer, trusted: false } : peer));
              writeJson(MESH_KEY, { relays: get().relays, peers });
              set({ peers, threads: buildThreads(secrets, peers, get().letters, get().circles) });
              pushNews(`${note.fromName} withdrew their signature. The chat is closed until you both say yes again.`);
            }
          } else if (note.type === "ready") {
            touchSeen(note.from);
            const wasMutual = standing(note.from) === "mutual";
            if (note.cert) acceptCertOfMe(note.from, note.cert);
            // They are still waiting for this phone's signature: send it again, at most every ten minutes.
            if (note.again && entryFor(note.from)) {
              const answered = readyLog()[`reply|${note.from}`] ?? 0;
              if (Date.now() - answered > READY_EVERY_MS) {
                noteReady(`reply|${note.from}`);
                void publishNote(secrets.edSecret, { type: "ready", from: me, fromName: secrets.displayName, to: note.from, cert: entryFor(note.from)?.issued });
              }
            }
            if (wasMutual) continue;
            const seated = get().peers.find((peer) => peer.address === note.from && peer.trusted);
            if (seated) {
              const { letters, circles } = get();
              set({
                view: "mail",
                activeThread: note.from,
                threads: buildThreads(secrets, get().peers, letters, circles),
                notice: `${note.fromName} accepted. The chat is open.`,
              });
            } else {
              pushNews(`${note.fromName} accepted. The chat is open.`);
            }
          } else if (note.type === "receipt" && note.id) {
            markReceipt(note.id);
          }
        }
        get().refresh();
        autoFetch(get().threads);
      });
      void pullSignedDrops(me).then((rows) => {
        for (const { body, signer } of rows) {
          try {
            if (takeCircleDrop(set, get, secrets, body, signer)) continue;
            const parsed = JSON.parse(body) as { id?: string; from?: string; hops?: string[]; envelope?: Announcement };
            if (!parsed.from || !parsed.envelope) continue;
            touchSeen(parsed.from);
            postDrop({
              id: parsed.id || newId(6),
              from: parsed.from,
              to: me,
              at: Date.now(),
              hops: parsed.hops ?? [],
              envelope: parsed.envelope as never,
            });
          } catch {
            // skip a drop this phone cannot read
          }
        }
        get().refresh();
      });
    }
    get().refresh();
  },
  refresh: () => {
    const secrets = get().secrets;
    if (!secrets) {
      set({ invites: readInvites() });
      return;
    }
    const { peers, letters, circles, relays } = get();
    const absorbed = absorbMailbox(secrets, peers, letters);
    const reconciled = reconcile(secrets, absorbed.peers, absorbed.letters);
    const settled = settleRatchet(secrets, reconciled.peers, reconciled.letters);
    if (reconciled.peers !== peers) writeJson(MESH_KEY, { relays, peers: reconciled.peers });
    if (settled !== letters) {
      const dir = loadDirectory();
      dir.letters = settled;
      saveDirectory(dir);
    }
    const changed = reconciled.peers !== peers || settled !== letters;
    const news = takeNews();
    set({
      ...(changed
        ? {
            peers: reconciled.peers,
            letters: settled,
            threads: buildThreads(secrets, reconciled.peers, settled, circles),
          }
        : {}),
      invites: readInvites(),
      ...(news ? { notice: news } : {}),
    });
  },
  reach: (address) => {
    get().authorize(address);
  },
  introduce: async (address, name) => {
    const secrets = get().secrets;
    if (!secrets) return;
    if (isLabAddress(address)) {
      set({ notice: "Bob Example is not online. Search a real @name." });
      return;
    }
    const me = `${secrets.handle}@flyingtomato`;
    setOpener(address, "me");
    const sent = await publishNote(secrets.edSecret, { type: "hello", from: me, fromName: secrets.displayName, to: address });
    set({
      notice: sent
        ? lastNoteRoute() === "phone"
          ? `Hello delivered to ${name}'s phone. Waiting for them to accept a chat.`
          : `Hello left for ${name} with a container. They see it when their phone is on.`
        : `Hello to ${name} did not reach their phone or a container. Try again when they are online.`,
    });
  },
  authorize: (address) => {
    const { secrets, peers, relays, letters, circles, roster } = get();
    if (!secrets) return;
    const me = `${secrets.handle}@flyingtomato`;
    if (address === me) return;
    const card = readAnnouncements().find((item) => item.address === address);
    const existing = peers.find((peer) => peer.address === address);
    let nextPeers = peers;
    if (card && !isLabAddress(address)) nextPeers = withCard(peers, card);
    else if (existing) nextPeers = peers.map((peer) => (peer.address === address ? { ...peer, trusted: true } : peer));
    else return;
    if (nextPeers !== peers) writeJson(MESH_KEY, { relays, peers: nextPeers });
    const nextRoster = roster.includes(address) ? roster : [...roster, address];
    const dir = loadDirectory();
    dir.roster = nextRoster;
    dir.activePeer = address;
    dir.trusted = nextPeers.filter((peer) => peer.trusted).map((peer) => peer.address);
    saveDirectory(dir);
    if (!isLabAddress(address)) {
      askInvite({ id: `${me}->${address}`, from: me, fromName: secrets.displayName, to: address });
    }
    set({
      peers: nextPeers,
      roster: nextRoster,
      activePeer: address,
      invites: readInvites(),
      threads: buildThreads(secrets, nextPeers, letters, circles),
      activeThread: address,
      view: "mail",
    });
  },
  setRoster: (roster) => {
    const activePeer = roster.at(-1) ?? null;
    const dir = loadDirectory();
    dir.roster = roster;
    dir.activePeer = activePeer;
    saveDirectory(dir);
    set({ roster, activePeer });
  },
  focus: (address) => {
    const dir = loadDirectory();
    dir.activePeer = address;
    saveDirectory(dir);
    set({ activePeer: address });
  },
  answer: (id, choice) => {
    const invite = readInvites().find((item) => item.id === id);
    markInvite(id, choice);
    const secrets = get().secrets;
    if (!secrets || !invite) {
      set({ invites: readInvites(), notice: null });
      return;
    }
    const me = `${secrets.handle}@flyingtomato`;
    if (choice === "no") {
      void publishNote(secrets.edSecret, {
        type: invite.stage === "keys" ? "no-keys" : "no-chat",
        from: me,
        fromName: secrets.displayName,
        to: invite.from,
      });
      set({ invites: readInvites(), notice: invite.stage === "keys" ? "You declined the key exchange." : "You declined the chat." });
      return;
    }
    if (invite.stage === "keys" && invite.card) {
      const hit = readAnnouncements().find((item) => item.address === invite.from);
      const presence: PresenceHit | undefined = hit
        ? {
            address: hit.address,
            handle: hit.handle,
            displayName: hit.displayName,
            at: hit.at,
            commitment: keyCommitment(hit.xPub, hit.kemPub, hit.edPub),
          }
        : undefined;
      if (!commitmentMatches(invite.card, presence) || !verifyRoll(invite.card.edPub, invite.card.phone ?? "", invite.card.roll ?? 0, invite.card.xPub, invite.card.kemPub, invite.card.rollSig ?? "")) {
        set({ invites: readInvites(), notice: "Those keys did not check out. Nothing was saved." });
        return;
      }
      // The person said yes to these keys, so they replace whatever was on file, and are signed afresh.
      const cert = signContact(invite.from, { edPub: invite.card.edPub, xPub: invite.card.xPub, kemPub: invite.card.kemPub, handle: invite.card.handle }, { replace: true });
      const { peers, relays, letters, circles, roster } = get();
      const nextPeers = withCard(peers, invite.card).map((peer) => (peer.address === invite.from ? { ...peer, trusted: true } : peer));
      writeJson(MESH_KEY, { relays, peers: nextPeers });
      const nextRoster = roster.includes(invite.from) ? roster : [...roster, invite.from];
      const dir = loadDirectory();
      dir.roster = nextRoster;
      dir.activePeer = invite.from;
      saveDirectory(dir);
      set({
        peers: nextPeers,
        roster: nextRoster,
        activePeer: invite.from,
        threads: buildThreads(secrets, nextPeers, letters, circles),
        activeThread: invite.from,
        invites: readInvites(),
        notice: `You accepted @${invite.card.handle}. The chat is open.`,
        view: "mail",
      });
      void publishNote(secrets.edSecret, { type: "ready", from: me, fromName: secrets.displayName, to: invite.from, cert: cert ?? undefined });
      return;
    }
    const card = publicCard(secrets);
    void publishNote(secrets.edSecret, { type: "hello-yes", from: me, fromName: secrets.displayName, to: invite.from });
    void publishNote(secrets.edSecret, { type: "keys", from: me, fromName: secrets.displayName, to: invite.from, card });
    set({ invites: readInvites(), notice: `You accepted ${invite.fromName}. Their keys open the chat on both phones.` });
  },
  sendFile: async (threadId, file, caption) => {
    if (file.data.length > 1_600_000) throw new Error("That file is over the 1 MB mesh limit.");
    const payload = `${caption.trim() ? `${caption.trim()}\n` : ""}flyingtomato-file\n${JSON.stringify(file)}`;
    if (get().circles.some((circle) => circle.id === threadId)) {
      get().sendCircle(threadId, payload);
      return;
    }
    await get().sendDirect(threadId, payload);
  },
  shareFile: async (threadId, file, caption) => {
    if (get().circles.some((circle) => circle.id === threadId)) {
      let bin = "";
      for (let i = 0; i < file.bytes.length; i += 0x8000) bin += String.fromCharCode(...file.bytes.subarray(i, i + 0x8000));
      await get().sendFile(threadId, { name: file.name, mime: file.mime, data: btoa(bin) }, caption);
      return;
    }
    const ref = await shareFileTo(threadId, file.bytes, file.name, file.mime);
    await get().sendDirect(threadId, `${caption.trim() ? `${caption.trim()}\n` : ""}flyingtomato-fileref\n${JSON.stringify(ref)}`);
  },
  setPin: async (pin, password) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const keyHex = await savePinBox(pin, password, secrets);
    const native = (globalThis as unknown as { Tomato?: { saveLockKey?: (hex: string) => void } }).Tomato;
    native?.saveLockKey?.(keyHex);
    const dir = loadDirectory();
    dir.pin = { salt: "screen", hash: "v2", fails: 0 };
    saveDirectory(dir);
    set({ notice: "Screen lock saved. Next time use the 6-digit PIN and the password. The 24 words are not asked again on this phone." });
  },
  revokeContact: async (address) => {
    const secrets = get().secrets;
    if (!secrets || !entryFor(address)) return;
    const me = `${secrets.handle}@flyingtomato`;
    const name = get().peers.find((peer) => peer.address === address)?.name ?? address;
    // Told first, while their key is still on file to send to; then both certificates go and their streams close.
    await publishNote(secrets.edSecret, { type: "revoke", from: me, fromName: secrets.displayName, to: address }).catch(() => undefined);
    removeEntry(address);
    closeStreamsWith(address);
    const peers = get().peers.map((peer) => (peer.address === address ? { ...peer, trusted: false } : peer));
    writeJson(MESH_KEY, { relays: get().relays, peers });
    set({ peers, threads: buildThreads(secrets, peers, get().letters, get().circles), notice: `Your signature for ${name} is withdrawn. Calls and files with them are closed.` });
  },
  pinLock: () => {
    const secrets = get().secrets;
    const dir = loadDirectory();
    if (!secrets || !dir.pin || !hasPinBox()) {
      set({ notice: "Set a 6-digit PIN and a screen password first. That lock is not the wallet." });
      return;
    }
    pinHold = secrets;
    // Locked means locked everywhere: the keyring closes and the phone stops answering pings as present.
    closeSession();
    set({ phase: "pin", secrets: null, threads: [], activeThread: null, notice: null });
  },
  unlockPin: async (pin, password) => {
    const dir = loadDirectory();
    if (!dir.pin || !hasPinBox()) {
      set({ phase: "locked" });
      return;
    }
    const waitMs = (dir.pin.until ?? 0) - Date.now();
    if (waitMs > 0) throw new Error(`Too many wrong tries. Try again in ${Math.ceil(waitMs / 1000)} seconds.`);
    const wasOld = pinBoxIsOld();
    const opened = await openPinBox<SessionSecrets>(pin, password);
    if (!opened) {
      dir.pin.fails += 1;
      const wait = pinWaitMs(dir.pin.fails);
      dir.pin.until = wait ? Date.now() + wait : undefined;
      saveDirectory(dir);
      throw new Error(wait ? `Wrong PIN or password. Try again in ${Math.ceil(wait / 1000)} seconds.` : "Wrong PIN or password.");
    }
    dir.pin.fails = 0;
    dir.pin.until = undefined;
    saveDirectory(dir);
    if (wasOld) {
      // Re-seal an older box with the stretched key, and hand the fingerprint unlock the new key.
      const keyHex = await savePinBox(pin, password, opened);
      (globalThis as unknown as { Tomato?: { saveLockKey?: (hex: string) => void } }).Tomato?.saveLockKey?.(keyHex);
    }
    const secrets = opened;
    pinHold = opened;
    const mesh = loadMesh();
    announceSecrets(secrets);
    const absorbed = absorbMailbox(secrets, mesh.peers, dir.letters);
    const reconciled = reconcile(secrets, absorbed.peers, absorbed.letters);
    const settled = settleRatchet(secrets, reconciled.peers, reconciled.letters);
    if (reconciled.peers !== mesh.peers) writeJson(MESH_KEY, { relays: mesh.relays, peers: reconciled.peers });
    if (settled !== dir.letters) {
      dir.letters = settled;
      saveDirectory(dir);
    }
    set({
      phase: "ready",
      secrets,
      profile: dir.profile,
      peers: reconciled.peers,
      relays: mesh.relays,
      letters: settled,
      circles: dir.circles,
      threads: buildThreads(secrets, reconciled.peers, settled, dir.circles),
      notice: null,
      view: "mail",
    });
  },
  unlockBio: (keyHex) => {
    const dir = loadDirectory();
    const secrets = (keyHex ? openPinKey<SessionSecrets>(keyHex) : null) ?? pinHold;
    if (!secrets) {
      set({ notice: "Fingerprint is available after the screen lock is saved on this phone." });
      return;
    }
    pinHold = null;
    announceSecrets(secrets);
    const mesh = loadMesh();
    const absorbed = absorbMailbox(secrets, mesh.peers, dir.letters);
    const reconciled = reconcile(secrets, absorbed.peers, absorbed.letters);
    const settled = settleRatchet(secrets, reconciled.peers, reconciled.letters);
    if (reconciled.peers !== mesh.peers) writeJson(MESH_KEY, { relays: mesh.relays, peers: reconciled.peers });
    if (settled !== dir.letters) {
      dir.letters = settled;
      saveDirectory(dir);
    }
    set({
      phase: "ready",
      secrets,
      profile: dir.profile,
      peers: reconciled.peers,
      relays: mesh.relays,
      letters: settled,
      circles: dir.circles,
      threads: buildThreads(secrets, reconciled.peers, settled, dir.circles),
      notice: null,
      view: "mail",
    });
  },
  confirmVault: async (phrase, keyring, pin) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    if (normalizeMnemonic(phrase) !== secrets.mnemonic || normalizeMnemonic(keyring) !== secrets.keyring) {
      throw new Error("Those words do not match this phone.");
    }
    const dir = loadDirectory();
    if (dir.pin && !hasPinBox()) throw new Error("Set the screen lock again. The old PIN is not this lock.");
  },
  addWallet: (chain) => {
    const secrets = get().secrets;
    if (!secrets) return;
    const dir = loadDirectory();
    const history = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    const account = history.records.filter((item) => item.chain === chain).length;
    history.records.push(deriveRecord(secrets.mnemonic, secrets.keyring, chain, account));
    dir.walletDat = sealWalletDat(secrets.mnemonic, secrets.keyring, history);
    saveDirectory(dir);
    announceSecrets(secrets);
    set({
      backupDue: true,
      notice: `Added ${chain} account ${account}. Save the new history file. The phrase did not change.`,
    });
  },
  importPrivateKey: (hex) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const dir = loadDirectory();
    const history = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    const record = importRecord(history, hex);
    history.records.push(record);
    dir.walletDat = sealWalletDat(secrets.mnemonic, secrets.keyring, history);
    saveDirectory(dir);
    announceSecrets(secrets);
    set({
      backupDue: true,
      notice: `Imported ${record.address}. It is inside the wallet file, not in the phrase. Save the file or this key cannot be recovered.`,
    });
    return record.address;
  },
  dismissBackup: () => {
    set({
      backupDue: false,
      notice: "The new address stays on this device only until you download the history file.",
    });
  },
  authorizeExport: async (phrase, keyring, pin) => {
    assertLocalVault();
    assertExportOnPhone();
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    if (normalizeMnemonic(phrase) !== secrets.mnemonic || normalizeMnemonic(keyring) !== secrets.keyring) {
      throw new Error("The recovery phrase and the reversal keyring do not match this folder.");
    }
    const dir = loadDirectory();
    if (!dir.walletDat) throw new Error("There is no wallet history yet.");
    set({ backupDue: false });
    return dir.walletDat;
  },
  sendToHandle: async (chain, handle, amount, from) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const card = readAnnouncements().find((item) => item.handle === handle.replace(/^@/, "").toLowerCase());
    if (!card?.wallets?.length) throw new Error("That person has not published a wallet on this mesh.");
    const choices = card.wallets.filter((item) => item.chain === chain);
    if (!choices.length) throw new Error(`@${card.handle} has no ${chain} address published.`);
    const destination = choices.reduce((latest, item) => (item.account > latest.account ? item : latest));
    const dir = loadDirectory();
    const history = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    const mine = pickRecord(history.records, chain, from);
    if (!mine) throw new Error("Generate your own address on that chain first.");
    return sendNative(secrets.mnemonic, secrets.keyring, mine, destination.address, amount);
  },
  sendToAddress: async (chain, to, amount, from) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const dir = loadDirectory();
    const history = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    const mine = pickRecord(history.records, chain, from);
    if (!mine) throw new Error("Generate your own address on that chain first.");
    return sendNative(secrets.mnemonic, secrets.keyring, mine, to, amount);
  },
  importWalletDat: (file) => {
    assertLocalVault();
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const incoming = openWalletDat(secrets.mnemonic, secrets.keyring, file);
    const dir = loadDirectory();
    const current = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    const records = [...current.records];
    for (const record of incoming.records) {
      if (!records.some((item) => item.chain === record.chain && item.account === record.account)) records.push(record);
    }
    const proofs = [...(current.proofs ?? [])];
    for (const proof of incoming.proofs ?? []) {
      if (!proofs.some((item) => item.tx === proof.tx)) proofs.push(proof);
    }
    dir.walletDat = sealWalletDat(secrets.mnemonic, secrets.keyring, { v: 1, records, proofs });
    saveDirectory(dir);
    rebindThisPhone();
    set({ notice: "Wallet history merged. Each address was checked against the phrase and its own factor." });
  },
  exportWalletDat: () => {
    assertLocalVault();
    assertExportOnPhone();
    const dir = loadDirectory();
    if (!dir.walletDat) throw new Error("There is no wallet history yet.");
    return dir.walletDat;
  },
  noteProof: (proof) => {
    const secrets = get().secrets;
    if (!secrets) throw new Error("The vault is locked.");
    const dir = loadDirectory();
    const history = dir.walletDat ? openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat) : { v: 1 as const, records: [] };
    history.proofs = [...(history.proofs ?? []), proof];
    dir.walletDat = sealWalletDat(secrets.mnemonic, secrets.keyring, history);
    saveDirectory(dir);
  },
  listWallets: () => {
    const secrets = get().secrets;
    if (!secrets) return [];
    const dir = loadDirectory();
    if (!dir.walletDat) return [];
    return openWalletDat(secrets.mnemonic, secrets.keyring, dir.walletDat).records;
  },
}));

export function memberCanOpen(circle: Circle, epochN: number, peer: Peer | SessionSecrets, address: string): boolean {
  const epoch = circle.epochs.find((item) => item.n === epochN);
  const wrap = epoch?.wraps.find((item) => item.address === address);
  if (!epoch || !wrap) return false;
  if ("xSecret" in peer && !peer.xSecret) return true;
  try {
    const opened = openHybrid(wrap.envelope, peer.xSecret, peer.kemSecret);
    return opened === `group-key|${epochN}|${epoch.keyHex}`;
  } catch {
    return false;
  }
}

export { certUsable };
