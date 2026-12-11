export const NODE_ID: number;
export const EPOCH_MS: number;
export const NODE_SKEW_MS: number;
export const SEED_LIMIT_MS: number;
export const SEED_CELLS: number;
export const NODE_CLOVE: number;
export const BIND_CLOVE: number;

export type Genesis = { v: 1; nodePub: string; child: string; at: number; sig: string };
export type Epoch = { v: 1; nodePub: string; n: number; epochPub: string; start: number; prev: string; sig: string };
export type Chain = { genesis: Genesis; epochs: Epoch[] };
export type ChainCheck =
  | { ok: true; reason: ""; nodePub: string; child: string; genesisAt: number; n: number; epochPub: string; epochStart: number; ageMs: number }
  | { ok: false; reason: string };
export type NodeClove = { nodePub: string; child: string; n: number; epochPub: string; ts: number };
export type Seen = { node: string; at: number; sig: string };

export const nodeLines: {
  genesis(g: Omit<Genesis, "sig" | "v">): string;
  epoch(e: Omit<Epoch, "sig" | "v">): string;
  clove(c: NodeClove, digest: string): string;
  seen(id: string, at: number): string;
};
export function nodeChildOf(nodePub: string): string;
export function recordHash(value: unknown): string;
export function verifyLine(line: string, sigHex: string, pubHex: string): boolean;
export function makeGenesis(nodeSecret: string, nodePub: string, at: number): Genesis;
export function makeEpoch(nodeSecret: string, nodePub: string, prev: Genesis | Epoch, n: number, epochPub: string, start: number): Epoch;
export function verifyChain(chain: unknown, now?: number): ChainCheck;
export function chainExtends(shorter: Chain, longer: Chain): boolean;
export function bindClove(body: unknown): { type: number; body: Uint8Array };
export function sealNodeBulb(identity: { nodePub: string; n: number; epochPub: string; epochSecret: string }, cloves?: { type: number; body: Uint8Array }[], ts?: number): Uint8Array;
export function isNodeBulb(bytes: Uint8Array): boolean;
export function openNodeBulb(bytes: Uint8Array, chain?: Chain | null, now?: number): { node: NodeClove; cloves: { type: number; body: Uint8Array }[] };
export function openBoundBulb(hexBulb: string, body: unknown, chain?: Chain | null, now?: number): NodeClove;
export function seedAnswer(nonceHex: string, cell: Uint8Array): string;
export function cellName(id: string, stripe: number, shard: number): string;
export function parseCellName(name: string): { id: string; stripe: number; shard: number } | null;
export function checkSeedAnswers(
  args: { nonce: string; names: string[]; answers: unknown; elapsedMs: number; limitMs?: number },
  truth: (name: string) => Uint8Array | null,
): { ok: boolean; checked: number; wrong: number; late: boolean; reason: string };
export function verifyRecord(kind: string, body: unknown, now?: number): boolean;
export function discBody(r: Record<string, unknown>): Record<string, unknown>;
export function makeSeen(nodeSecret: string, nodePub: string, id: string, at: number): Seen;
export function seenOk(seen: unknown, id: string, now?: number): boolean;
export function firstSeen<T extends { id: string; seen: Seen }>(a: T, b: T): T;
