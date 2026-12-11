/**
 * What this phone knows about full nodes (containers), checked by the phone itself:
 *
 *   nodeReport      the container's genesis and epoch chain (verified here), how long it has been up, its epoch, the
 *                   node clove in its PCH bulb, standalone or joined and with how many peers, the network genesis.
 *   challengeSeed   asks random cells the container claims to hold, times the answers, then checks them against the
 *                   pieces themselves (a piece is trusted only when it hashes to its id). Fail = "not seeded".
 *   relayWire       when a contact cannot be reached phone to phone, this phone's own containers carry the signed,
 *                   sealed wire item for it. Phone to phone stays first; this is a fallback and an accelerator.
 *   join list       the operator's list of peer containers, edited with the admin token.
 *
 * Everything goes through transport.ts, over I2P, to the container's destination. Nothing here opens a socket.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { isRecord, keepRead, keepWrite } from "./keep.ts";
import { SEED_CELLS, checkSeedAnswers, openBoundBulb, openNodeBulb, parseCellName, verifyChain, type Chain } from "./nodeid.mjs";
import { capAsk, registeredNode } from "./rsac.ts";
import { readSeeds } from "./seeds.ts";
import { readCell, recover, stripe } from "./swarmcore.mjs";
import { ask } from "./transport.ts";

const KEY = "flyingtomato.fullnode.v1";

export type SeedCheck = { ok: boolean; reason: string; checked: number; ms: number; at: number };
export type NodeReport = {
  dest: string;
  ok: boolean;
  reason: string;
  nodePub: string;
  child: string;
  genesisAt: number;
  ageMs: number;
  epoch: number;
  mode: "standalone" | "joined";
  peers: number;
  listed: number;
  pending: number;
  records: number;
  networkGenesisAt: number;
  networkGenesisChecked: boolean;
  pieces: number;
  cells: number;
  at: number;
};
export type Known = { report?: NodeReport; seed?: SeedCheck };

type Card = { edPub?: string; child?: string; bulb?: string; chain?: Chain };
type Health = {
  node?: { n?: number };
  net?: { mode?: string; peers?: number; listed?: number; pending?: number; records?: number; genesis?: { nodePub?: string; at?: number } };
  seed?: { pieces?: number; cells?: number };
};

function readAll(): Record<string, Known> {
  return keepRead<Record<string, Known>>(KEY, {}, isRecord as (v: unknown) => v is Record<string, Known>);
}

function remember(dest: string, patch: Known) {
  const all = readAll();
  all[dest] = { ...(all[dest] ?? {}), ...patch };
  keepWrite(KEY, all);
}

export function knownNode(dest: string): Known {
  return readAll()[dest] ?? {};
}

/** Containers whose seeding this phone checked itself and saw pass within `maxAgeMs`. Agent "names" registers only there. */
export function seededNodes(maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now()): string[] {
  return Object.entries(readAll())
    .filter(([, k]) => k.seed?.ok && now - k.seed.at < maxAgeMs)
    .map(([dest]) => dest);
}

const chains = new Map<string, Chain>();

/** Reads the container's chain and status, and checks the chain and its PCH node bulb here. */
export async function nodeReport(dest: string, now = Date.now()): Promise<NodeReport> {
  const card = (await ask(dest, "GET", "/v1/card?chain=1")) as Card;
  const health = (await ask(dest, "GET", "/v1/health")) as Health;
  const v = verifyChain(card.chain, now);
  let ok = v.ok && v.nodePub === card.edPub;
  let reason = v.ok ? (ok ? "" : "The chain belongs to another node key.") : v.reason;
  if (ok) {
    try {
      const opened = openNodeBulb(hexToBytes(String(card.bulb ?? "")), card.chain, now);
      if (opened.node.nodePub !== card.edPub) throw new Error("The bulb names another node.");
      chains.set(dest, card.chain as Chain);
    } catch (err) {
      ok = false;
      reason = `The container's PCH node clove did not check: ${(err as Error).message}`;
    }
  }
  const net = health.net ?? {};
  let netAt = Number(net.genesis?.at) || 0;
  let netChecked = false;
  if (ok && v.ok) {
    if (net.genesis?.nodePub === v.nodePub) netChecked = netAt === v.genesisAt;
    else if (net.genesis?.nodePub) {
      try {
        const got = (await ask(dest, "POST", "/v1/discover", { mode: "chain", nodePub: net.genesis.nodePub })) as { chain?: Chain };
        const g = verifyChain(got.chain, now);
        netChecked = g.ok && g.nodePub === net.genesis.nodePub && g.genesisAt === netAt;
      } catch {
        netChecked = false;
      }
    }
    if (!netChecked) netAt = v.genesisAt; // only what this phone verified is shown
  }
  const report: NodeReport = {
    dest,
    ok,
    reason,
    nodePub: v.ok ? v.nodePub : "",
    child: v.ok ? v.child : "",
    genesisAt: v.ok ? v.genesisAt : 0,
    ageMs: v.ok ? v.ageMs : 0,
    epoch: v.ok ? v.n : -1,
    mode: net.mode === "joined" ? "joined" : "standalone",
    peers: Number(net.peers) || 0,
    listed: Number(net.listed) || 0,
    pending: Number(net.pending) || 0,
    records: Number(net.records) || 0,
    networkGenesisAt: netAt,
    networkGenesisChecked: netChecked,
    pieces: Number(health.seed?.pieces) || 0,
    cells: Number(health.seed?.cells) || 0,
    at: now,
  };
  remember(dest, { report });
  return report;
}

/** The cells of one piece, rebuilt from the piece: trusted only when the payload hashes to the piece id. */
function truthOf(cellsHex: unknown, id: string): Map<string, Uint8Array> | null {
  try {
    if (!Array.isArray(cellsHex)) return null;
    const payload = recover(cellsHex.map((h) => hexToBytes(String(h))));
    if (!payload || bytesToHex(sha256(payload)) !== id) return null;
    const out = new Map<string, Uint8Array>();
    for (const c of stripe(payload)) {
      const p = readCell(c);
      out.set(`${id}-${p.stripe}-${p.shard}`, c);
    }
    return out;
  } catch {
    return null;
  }
}

/** Runs the seeding challenge from this phone. `clock` is for tests. */
export async function challengeSeed(dest: string, clock: () => number = () => Date.now()): Promise<SeedCheck> {
  const at = Date.now();
  const done = (row: Omit<SeedCheck, "at">): SeedCheck => {
    const seed = { ...row, at };
    remember(dest, { seed });
    return seed;
  };
  const claims = (await ask(dest, "POST", "/v1/seed/list", { mode: "claims" })) as { pieces?: { id?: string; cells?: string[] }[] };
  const all = (claims.pieces ?? []).flatMap((p) => (Array.isArray(p.cells) ? p.cells.map(String) : [])).filter((n) => parseCellName(n));
  if (!all.length) return done({ ok: false, reason: "This container holds no swarm cells yet.", checked: 0, ms: 0 });
  const names: string[] = [];
  const pool = [...all];
  while (names.length < Math.min(SEED_CELLS, 8) && pool.length) names.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0] as string);
  const nonce = bytesToHex(randomBytes(16));
  const t0 = clock();
  const reply = (await ask(dest, "POST", "/v1/seed/list", { mode: "challenge", nonce, cells: names }, { retries: 0 })) as { nonce?: string; answers?: unknown; hello?: string };
  const ms = clock() - t0;
  if (reply.nonce !== nonce) return done({ ok: false, reason: "The container answered another challenge.", checked: 0, ms });
  const chain = chains.get(dest);
  if (chain) {
    try {
      openBoundBulb(String(reply.hello ?? ""), { nonce: reply.nonce, answers: reply.answers }, chain);
    } catch {
      return done({ ok: false, reason: "The answers were not signed by this container's current epoch key.", checked: 0, ms });
    }
  }
  const truths = new Map<string, Map<string, Uint8Array>>();
  for (const id of new Set(names.map((n) => parseCellName(n)!.id))) {
    try {
      const got = (await ask(dest, "GET", `/v1/swarm/${id}`)) as { cells?: unknown };
      const t = truthOf(got.cells, id);
      if (t) truths.set(id, t);
    } catch {
      // unknown: counted as not held below
    }
  }
  const truth = (name: string) => truths.get(parseCellName(name)!.id)?.get(name) ?? null;
  const verdict = checkSeedAnswers({ nonce, names, answers: reply.answers, elapsedMs: ms }, truth);
  const unknown = names.filter((n) => !truth(n)).length;
  const ok = verdict.ok && unknown === 0;
  return done({ ok, reason: ok ? "" : verdict.reason || `${unknown} cells could not be rebuilt from the pieces they claim.`, checked: verdict.checked, ms });
}

// ------------------------------------------------------------- join list

export type PeerRow = { dest: string; nodePub?: string; ok?: boolean; error?: string; n?: number; genesisAt?: number; mutual?: boolean; seeded?: { ok: boolean; reason?: string } | null };
export type NetStatus = { mode: "standalone" | "joined"; standalone: boolean; peers: number; listed: number; list: PeerRow[]; pending: { nodePub: string; dest: string; at: number }[]; records: number };

/** The join list is the owner's: the admin token, or this phone's owner capability (scope "join") once it is registered. */
export function canEditJoin(dest: string, token: string): boolean {
  return !!token.trim() || !!registeredNode(dest.trim());
}

async function owner(dest: string, token: string, body: Record<string, unknown>, timeoutMs = 90_000): Promise<NetStatus> {
  if (token.trim()) return (await ask(dest, "POST", "/v1/discover", { ...body, token: token.trim() }, { timeoutMs, retries: 0 })) as NetStatus;
  return capAsk<NetStatus>(dest, "join", "POST", "/v1/discover", body);
}

export function joinStatus(dest: string, token: string, change: { add?: string; remove?: string; standalone?: boolean } = {}): Promise<NetStatus> {
  return owner(dest, token, { mode: "peers", ...change });
}

export function syncNow(dest: string, token: string): Promise<NetStatus> {
  return owner(dest, token, { mode: "sync" }, 600_000);
}

// ------------------------------------------------------------------- relay

/** This phone's own containers: the ones it added itself, not community ones. */
export function ownContainers(): string[] {
  return readSeeds()
    .filter((s) => s.own)
    .map((s) => s.dest);
}

export type Relayed = { via: string; how: "direct" | "mailbox" };

/**
 * Hands one signed wire item to this phone's own containers to carry: to the contact's phone (`direct`), else into
 * the contact's own containers (`home`). Returns how it went, or null when no container of ours could carry it.
 */
export async function relayWire(text: string, peer: { direct?: string; home: string[] }, dests = ownContainers()): Promise<Relayed | null> {
  let wire: unknown;
  try {
    wire = JSON.parse(text);
  } catch {
    return null;
  }
  for (const dest of dests.slice(0, 3)) {
    try {
      const out = (await ask(dest, "POST", "/v1/mailbox", { mode: "relay", wire, direct: peer.direct, home: peer.home.slice(0, 3) }, { retries: 0, timeoutMs: 45_000 })) as { relayed?: unknown };
      if (out.relayed === "direct" || out.relayed === "mailbox") return { via: dest, how: out.relayed };
    } catch {
      // that container is down or refused: the next one, then the phone's own mailbox posts
    }
  }
  return null;
}

// ------------------------------------------------------------------- words

export function ageWords(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"}`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"}`;
}
