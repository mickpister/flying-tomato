export type CallStage = "idle" | "full" | "bubble";

let stage: CallStage = "idle";
let who = "";
const listeners = new Set<() => void>();

export function setCallStage(next: CallStage, name?: string) {
  stage = next;
  if (next === "idle") who = "";
  else if (name) who = name;
  for (const listener of listeners) listener();
}

export function readCallStage(): { stage: CallStage; who: string } {
  return { stage, who };
}

export function subscribeCallStage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
