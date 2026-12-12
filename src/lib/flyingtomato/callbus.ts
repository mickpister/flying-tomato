import type { HybridEnvelope } from "./types";
import type { CallVia } from "./callstatus";

/** Group calls name their group and members; a relayed offer carries its room. All optional and additive. */
type Extra = { group?: string; members?: string[]; via?: CallVia; prefer?: "direct" | "relay" };

export type CallWire =
  | ({ kind: "offer"; from: string; to: string; fromName: string; envelope: HybridEnvelope } & Extra)
  | ({ kind: "answer"; from: string; to: string } & Extra)
  | ({ kind: "frame"; from: string; to: string; seq: number; nonce: string; ct: string } & Extra)
  | ({ kind: "hangup"; from: string; to: string } & Extra)
  | ({ kind: "decline"; from: string; to: string } & Extra)
  | ({ kind: "busy"; from: string; to: string } & Extra)
  /** Local only: the group's call key changed (someone left). Never sent. */
  | ({ kind: "rekey"; from: string; to: string; key: string; epoch: number } & Extra);

const listeners = new Set<(message: CallWire) => void>();
let channel: BroadcastChannel | null = null;
let pendingOffer: Extract<CallWire, { kind: "offer" }> | null = null;

function fan(message: CallWire) {
  if (message.kind === "offer") pendingOffer = message;
  if (message.kind === "answer" || message.kind === "hangup" || message.kind === "decline" || message.kind === "busy") pendingOffer = null;
  for (const listener of listeners) listener(message);
}

function bus(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    channel = new BroadcastChannel("flyingtomato-call");
    channel.onmessage = (event) => {
      const message = event.data as CallWire;
      if (!message || typeof message.kind !== "string") return;
      fan(message);
    };
  }
  return channel;
}

let uplink: ((message: CallWire) => void) | null = null;

export function attachCallUplink(fn: ((message: CallWire) => void) | null) {
  uplink = fn;
}

export function postCall(message: CallWire) {
  bus()?.postMessage(message);
  uplink?.(message);
  fan(message);
}

export function deliverRemote(message: CallWire) {
  fan(message);
}

export function subscribeCall(listener: (message: CallWire) => void): () => void {
  bus();
  listeners.add(listener);
  if (pendingOffer) listener(pendingOffer);
  return () => listeners.delete(listener);
}
