import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { readCallStage, setCallStage, subscribeCallStage } from "@/lib/flyingtomato/callstage";
import { bytesToHex, destroyMediaSession, hexToBytes, openAes, openHybrid, sealAes, sealHybrid, type MediaSession } from "@/lib/flyingtomato/crypto";
import { sealBulb } from "@/lib/flyingtomato/pch";
import { ingest, phoneCanSeed, stripe, takePacked, unpackFrames } from "@/lib/flyingtomato/swarm";
import { postCall, subscribeCall, attachCallUplink, deliverRemote, type CallWire } from "@/lib/flyingtomato/callbus";
import { joinCallRelay, pushCall, searchDirectory } from "@/lib/flyingtomato/directory";
import { isLabAddress } from "@/lib/flyingtomato/mesh";
import { openOpusLink, RING_AUDIO, type OpusLink, type RingMode } from "@/lib/flyingtomato/opus";
import { publishStorm, pullStorm } from "@/lib/flyingtomato/directory";
import { contributionKbps, bandwidthBulb, noteBytes, readVoice, remember, resetStorm, voiceBulb, voicePlan } from "@/lib/flyingtomato/storm";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { Button, Card } from "./ui";

type Packet = { seq: number; bytes: number; ok: boolean; remote: boolean };

type Live = {
  ctx: AudioContext;
  nodes: AudioNode[];
  proc: ScriptProcessorNode;
  session: MediaSession;
  uplink: OpusLink;
  downlink: OpusLink;
  raf: number;
  stream?: MediaStream;
  remote: string;
  me: string;
  pending: Int16Array;
  inbound: Uint8Array[];
  remotePcm: Int16Array;
  remoteRead: number;
  monitor: Int16Array;
  monitorRead: number;
  heardRemote: boolean;
};

export function CallBanner({ onOpen }: { onOpen: () => void }) {
  const secrets = useFlyingTomato((s) => s.secrets);
  const [offer, setOffer] = useState<Extract<CallWire, { kind: "offer" }> | null>(null);
  useEffect(() => {
    return subscribeCall((message) => {
      const me = secrets ? `${secrets.handle}@flyingtomato` : "";
      if (!me) return;
      if (message.kind === "offer" && message.to === me) setOffer(message);
      if (message.kind === "hangup" && message.to === me) setOffer(null);
    });
  }, [secrets]);
  useEffect(() => {
    if (!secrets) return;
    const me = `${secrets.handle}@flyingtomato`;
    attachCallUplink((message) => pushCall(message));
    const stop = joinCallRelay(secrets.edSecret, me, (packet) => deliverRemote(packet as CallWire));
    return () => {
      attachCallUplink(null);
      stop();
    };
  }, [secrets]);
  if (!offer) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line bg-raised px-4 py-3">
      <p className="min-w-0 flex-1 text-sm text-fg">{offer.fromName} is calling.</p>
      <Button
        onClick={() => {
          sessionStorage.setItem("tomato.call.pickup", "1");
          onOpen();
        }}
      >
        Answer
      </Button>
    </div>
  );
}

export function Voice() {
  const peers = useFlyingTomato((s) => s.peers);
  const roster = useFlyingTomato((s) => s.roster);
  const activePeer = useFlyingTomato((s) => s.activePeer);
  const focus = useFlyingTomato((s) => s.focus);
  const introduce = useFlyingTomato((s) => s.introduce);
  const secrets = useFlyingTomato((s) => s.secrets);
  const trusted = peers.filter((peer) => peer.trusted && !isLabAddress(peer.address) && peer.name !== "Bob Example");
  const circle = roster.length > 0 ? trusted.filter((peer) => roster.includes(peer.address)) : trusted;
  const peer = circle.find((item) => item.address === activePeer) ?? circle[0];
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState<"tone" | "mic">("tone");
  const [plan, setPlan] = useState(voicePlan);
  const mode: RingMode = plan.mode;
  const [packets, setPackets] = useState<Packet[]>([]);
  const [wiped, setWiped] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [who, setWho] = useState("");
  const [error, setError] = useState("");
  const [offer, setOffer] = useState<Extract<CallWire, { kind: "offer" }> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveRef = useRef<Live | null>(null);
  const earlyFrames = useRef<Extract<CallWire, { kind: "frame" }>[]>([]);
  const me = secrets ? `${secrets.handle}@flyingtomato` : "";

  useEffect(() => {
    resetStorm();
    let stop = false;
    const tick = () => {
      if (!me) return;
      const mine = { id: me, kbps: contributionKbps() };
      remember(mine);
      if (!stop) setPlan(voicePlan());
      if (!secrets) return;
      void publishStorm(secrets.edSecret, bandwidthBulb(mine)).catch(() => undefined);
      void pullStorm()
        .then((rows) => {
          if (stop) return;
          for (const row of rows) remember(row);
          setPlan(voicePlan());
        })
        .catch(() => undefined);
    };
    tick();
    const id = window.setInterval(tick, 8000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [me, secrets]);

  useEffect(() => {
    return subscribeCall((message) => {
      if (!me) return;
      if (message.kind === "offer" && message.to === me) setOffer(message);
      if (message.kind === "hangup" && (message.to === me || message.from === me)) {
        stop(liveRef);
        setRunning(false);
        setCallStage("idle");
        setWiped(true);
        setOffer(null);
      }
      const live = liveRef.current;
      if (message.kind === "frame" && message.to === me) {
        if (live && message.from === live.remote) live.inbound.push(new TextEncoder().encode(`${message.nonce}|${message.ct}`));
        else {
          earlyFrames.current.push(message);
          if (earlyFrames.current.length > 12) earlyFrames.current.shift();
        }
      }
    });
  }, [me]);

  useEffect(() => {
    const id = window.setInterval(() => {
      let flag = "";
      try {
        flag = sessionStorage.getItem("tomato.call.hangup") || "";
        if (flag === "1") sessionStorage.removeItem("tomato.call.hangup");
      } catch {
        flag = "";
      }
      if (flag !== "1") return;
      const live = liveRef.current;
      if (live) postCall({ kind: "hangup", from: live.me, to: live.remote });
      stop(liveRef);
      setRunning(false);
      setCallStage("idle");
      setWiped(true);
      setHearing(false);
    }, 300);
    return () => window.clearInterval(id);
  }, []);

  function begin(kind: "tone" | "mic", remote: string, key: Uint8Array) {
    setError("");
    setWiped(false);
    setHearing(false);
    setPackets([]);
    void (async () => {
      try {
        stop(liveRef);
        const uplink = await openOpusLink(mode);
        const downlink = await openOpusLink(mode);
        const ctx = new AudioContext({ sampleRate: 48_000 });
        const session: MediaSession = { key, seq: 0 };
        const proc = ctx.createScriptProcessor(2048, 1, 1);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        const outGain = ctx.createGain();
        outGain.gain.value = 0.9;
        const nodes: AudioNode[] = [proc, analyser, outGain];
        let stream: MediaStream | undefined;
        if (kind === "mic") {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const mic = ctx.createMediaStreamSource(stream);
          mic.connect(proc);
          nodes.push(mic);
        } else {
          const osc = ctx.createOscillator();
          const mod = ctx.createOscillator();
          const modGain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = 174;
          mod.frequency.value = 3;
          modGain.gain.value = 28;
          mod.connect(modGain);
          modGain.connect(osc.frequency);
          osc.connect(proc);
          osc.start();
          mod.start();
          nodes.push(osc, mod, modGain);
        }
        proc.connect(analyser);
        analyser.connect(outGain);
        outGain.connect(ctx.destination);
        const live: Live = {
          ctx,
          nodes,
          proc,
          session,
          uplink,
          downlink,
          raf: 0,
          stream,
          remote,
          me,
          pending: new Int16Array(0),
          inbound: [],
          remotePcm: new Int16Array(0),
          remoteRead: 0,
          monitor: new Int16Array(0),
          monitorRead: 0,
          heardRemote: false,
        };
        liveRef.current = live;
        for (const message of earlyFrames.current) {
          if (message.to === me && message.from === remote) {
            live.inbound.push(new TextEncoder().encode(`${message.nonce}|${message.ct}`));
          }
        }
        earlyFrames.current = [];
        let ticks = 0;
        proc.onaudioprocess = (event) => {
          const current = liveRef.current;
          if (!current) return;
          const input = event.inputBuffer.getChannelData(0);
          const samples = resample(input, current.ctx.sampleRate, 48_000);
          const pcm = new Int16Array(samples.length);
          for (let i = 0; i < samples.length; i++) {
            const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
            pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
          }
          current.pending = concat(current.pending, pcm);
          while (current.pending.length >= current.uplink.frameSamples) {
            const frame = current.pending.slice(0, current.uplink.frameSamples);
            current.pending = current.pending.slice(current.uplink.frameSamples);
            try {
              const plan = voicePlan();
              const nextRate = RING_AUDIO[plan.mode].bitrate;
              if (current.uplink.bitrate !== nextRate) current.uplink.setBitrate(nextRate);
              const opus = current.uplink.encode(frame);
              const row = { id: current.me, kbps: contributionKbps() };
              remember(row);
              const bulb = voiceBulb(opus, row);
              noteBytes(bulb.byteLength);
              const sealed = sealAes(current.session.key, bulb);
              const seq = current.session.seq;
              current.session.seq += 1;
              const packed = takePacked(current.remote, opus, ticks > 0 && ticks % 12 === 0);
              if (packed) {
                const sealedPack = sealAes(current.session.key, packed);
                const nonce = hexToBytes(sealedPack.nonce);
                const hidden = hexToBytes(sealedPack.ct);
                const payload = new Uint8Array(nonce.length + hidden.length);
                payload.set(nonce, 0);
                payload.set(hidden, nonce.length);
                const cells = stripe(payload);
                for (const cell of cells) {
                  postCall({
                    kind: "frame",
                    from: current.me,
                    to: current.remote,
                    seq,
                    nonce: "swarm",
                    ct: bytesToHex(cell),
                  });
                }
                if (secrets) {
                  void phoneCanSeed().then((seeding) => {
                    if (!seeding) return;
                    for (const cell of cells) {
                      void publishStorm(secrets.edSecret, sealBulb([{ type: 3, body: cell }])).catch(() => undefined);
                    }
                  });
                }
              }
              const opened = openAes(current.session.key, sealed.nonce, sealed.ct);
              const heard = current.uplink.decode(readVoice(opened).opus);
              current.monitor = concat(current.monitor, heard);
              ticks += 1;
              if (ticks % 4 === 0) {
                setPackets((list) => [...list.slice(-4), { seq, bytes: opus.byteLength, ok: true, remote: false }]);
              }
            } catch {
              setPackets((list) => [...list.slice(-4), { seq: current.session.seq, bytes: 0, ok: false, remote: false }]);
            }
          }
          const waiting = current.inbound.splice(0);
          for (const item of waiting) {
            const text = new TextDecoder().decode(item);
            if (text.startsWith("swarm|")) {
              try {
                const payload = ingest(hexToBytes(text.slice(6)));
                if (!payload || payload.length < 13) continue;
                const opened = openAes(current.session.key, bytesToHex(payload.subarray(0, 12)), bytesToHex(payload.subarray(12)));
                for (const frame of unpackFrames(opened)) {
                  const heard = current.downlink.decode(frame);
                  current.remotePcm = concat(current.remotePcm, heard);
                }
                if (!current.heardRemote) {
                  current.heardRemote = true;
                  setHearing(true);
                }
              } catch {
                setPackets((list) => [...list.slice(-4), { seq: 0, bytes: 0, ok: false, remote: true }]);
              }
              continue;
            }
            const split = text.indexOf("|");
            if (split < 0) continue;
            try {
              const raw = openAes(current.session.key, text.slice(0, split), text.slice(split + 1));
              const packet = readVoice(raw);
              if (packet.offer) remember(packet.offer);
              noteBytes(raw.byteLength);
              const heard = current.downlink.decode(packet.opus);
              current.remotePcm = concat(current.remotePcm, heard);
              if (!current.heardRemote) {
                current.heardRemote = true;
                setHearing(true);
              }
              if (ticks % 4 === 0) {
                setPackets((list) => [...list.slice(-4), { seq: 0, bytes: packet.opus.byteLength, ok: true, remote: true }]);
              }
            } catch {
              setPackets((list) => [...list.slice(-4), { seq: 0, bytes: 0, ok: false, remote: true }]);
            }
          }
          const output = event.outputBuffer.getChannelData(0);
          if (!current.heardRemote) {
            output.fill(0);
          } else {
            const sourcePcm = current.remotePcm;
            const read = current.remoteRead;
            const floats = new Float32Array(sourcePcm.length - read);
            for (let i = 0; i < floats.length; i++) floats[i] = (sourcePcm[read + i] ?? 0) / 0x8000;
            const played = resample(floats, 48_000, current.ctx.sampleRate);
            const count = Math.min(output.length, played.length);
            for (let i = 0; i < output.length; i++) output[i] = i < count ? (played[i] ?? 0) : 0;
            current.remoteRead += Math.round((count * 48_000) / current.ctx.sampleRate);
          }
          compact(current);
        };
        const bins = new Uint8Array(analyser.frequencyBinCount);
        const draw = () => {
          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d");
          if (canvas && context) {
            analyser.getByteFrequencyData(bins);
            context.clearRect(0, 0, canvas.width, canvas.height);
            const gap = 4;
            const width = (canvas.width - gap * bins.length) / bins.length;
            context.fillStyle = getComputedStyle(canvas).color;
            for (let i = 0; i < bins.length; i++) {
              const height = ((bins[i] ?? 0) / 255) * canvas.height;
              context.fillRect(i * (width + gap), canvas.height - height, width, height);
            }
          }
          if (liveRef.current) liveRef.current.raf = requestAnimationFrame(draw);
        };
        live.raf = requestAnimationFrame(draw);
        setSource(kind);
        setRunning(true);
        setCallStage("full", peer?.name || "Call");
      } catch (err) {
        setError(err instanceof Error ? err.message : "The call did not start.");
        setRunning(false);
        setCallStage("idle");
      }
    })();
  }

  function placeCall(kind: "tone" | "mic") {
    if (!secrets || !peer) {
      setError("Select a person first.");
      return;
    }
    const key = crypto.getRandomValues(new Uint8Array(32));
    const envelope = sealHybrid(bytesToHex(key), peer.xPub, peer.kemPub);
    postCall({
      kind: "offer",
      from: me,
      to: peer.address,
      fromName: secrets.displayName,
      envelope,
    });
    begin(kind, peer.address, key);
  }

  function answer(kind: "tone" | "mic") {
    if (!secrets || !offer) return;
    try {
      const opened = openHybrid(offer.envelope, secrets.xSecret, secrets.kemSecret);
      const key = hexToBytes(opened);
      postCall({ kind: "answer", from: me, to: offer.from });
      setOffer(null);
      begin(kind, offer.from, key);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The call key did not open.");
    }
  }

  useEffect(() => {
    if (!offer || sessionStorage.getItem("tomato.call.pickup") !== "1") return;
    sessionStorage.removeItem("tomato.call.pickup");
    answer("mic");
  }, [offer]);

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-3xl text-fg">Calls</h1>
        <p className="mt-1 text-sm text-muted">Pick up, talk, hang up. The call finds its own speed.</p>
      </div>
      {offer ? (
        <Card>
          <p className="text-sm text-fg">{offer.fromName} is calling.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => answer("mic")}>Pick up</Button>
            <Button
              variant="danger"
              onClick={() => {
                postCall({ kind: "hangup", from: me, to: offer.from });
                setOffer(null);
              }}
            >
              Hang up
            </Button>
          </div>
        </Card>
      ) : null}
      <Card>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">Call someone</span>
          <input
            value={who}
            onChange={(event) => setWho(event.target.value)}
            placeholder="@name or phone number"
            className="min-h-12 w-full rounded-xl border border-line bg-bg px-3 text-fg"
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="quiet"
            onClick={() => {
              const needle = who.trim().toLowerCase().replace(/^@/, "");
              if (!needle) return;
              const known = trusted.find(
                (item) => item.name.toLowerCase().includes(needle) || item.address.toLowerCase().includes(needle),
              );
              if (known) {
                focus(known.address);
                setError("");
                return;
              }
              void searchDirectory(who.trim())
                .then(async (hits) => {
                  const hit = hits[0];
                  if (!hit) {
                    setError("No one by that name or number.");
                    return;
                  }
                  const already = trusted.find((item) => item.address === hit.address);
                  if (already) {
                    focus(already.address);
                    setError("");
                    return;
                  }
                  await introduce(hit.address, hit.displayName);
                  setError(`Hello sent to ${hit.displayName}. The call works after they accept.`);
                })
                .catch(() => setError("The directory did not answer."));
            }}
          >
            Find
          </Button>
        </div>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">Accepted people</span>
          {circle.length === 0 ? (
            <p className="text-sm text-muted">No one has accepted yet. Find them by @name or phone, and wait for yes.</p>
          ) : (
          <select
            value={peer?.address ?? ""}
            onChange={(event) => focus(event.target.value)}
            className="min-h-12 w-full rounded-xl border border-line bg-bg px-3 text-fg"
          >
            {circle.map((item) => (
              <option key={item.address} value={item.address}>
                {item.name}
              </option>
            ))}
          </select>
          )}
        </label>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button disabled={running || !peer} onClick={() => placeCall("mic")}>
            Call
          </Button>
          <Button
            variant="danger"
            disabled={!running}
            onClick={() => {
              const live = liveRef.current;
              if (live) postCall({ kind: "hangup", from: live.me, to: live.remote });
              stop(liveRef);
              setRunning(false);
              setCallStage("idle");
              setWiped(true);
              setHearing(false);
            }}
          >
            Hang up
          </Button>
        </div>
        {error ? <p className="mt-3 text-sm text-clay">{error}</p> : null}
        <p className="mt-3 text-sm text-muted">
          {plan.people} {plan.people === 1 ? "phone is" : "phones are"} contributing {plan.kbps} kbps on this network, separate from I2P. This call uses {RING_AUDIO[mode].label}.
        </p>
        {hearing ? <p className="mt-3 text-sm text-fg">Receiving their Opus packets.</p> : null}
        {running && !hearing ? <p className="mt-3 text-sm text-muted">Calling. You hear them when they pick up.</p> : null}
        {wiped ? <p className="mt-3 text-sm text-muted">The call key was wiped.</p> : null}
      </Card>
      <canvas ref={canvasRef} width={640} height={96} className="h-24 w-full rounded-2xl border border-line bg-surface text-clove" />
    </div>
  );
}

function concat(left: Int16Array, right: Int16Array): Int16Array {
  const next = new Int16Array(left.length + right.length);
  next.set(left);
  next.set(right, left.length);
  return next;
}

export function CallDock() {
  const snap = useSyncExternalStore(subscribeCallStage, readCallStage, readCallStage);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (snap.stage === "idle") {
      setSeconds(0);
      return;
    }
    const id = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [snap.stage]);
  if (snap.stage === "idle") return null;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const hang = () => {
    try {
      sessionStorage.setItem("tomato.call.hangup", "1");
    } catch {
      // the call screen can still close
    }
    setCallStage("idle");
  };
  if (snap.stage === "bubble") {
    return (
      <button
        type="button"
        onClick={() => setCallStage("full")}
        className="fixed bottom-24 right-4 z-40 grid h-16 w-16 place-items-center rounded-full bg-clove text-sm text-white shadow-lg"
      >
        {clock}
      </button>
    );
  }
  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-between bg-neutral-950 px-6 py-10 text-white">
      <button type="button" onClick={() => setCallStage("bubble")} className="self-end text-sm text-white/70">
        Shrink
      </button>
      <div className="text-center">
        <p className="text-3xl">{snap.who || "Call"}</p>
        <p className="mt-2 text-white/70">{clock}</p>
      </div>
      <button type="button" onClick={hang} className="h-16 w-16 rounded-full bg-red-600 text-sm">
        End
      </button>
    </div>
  );
}

function compact(live: Live) {
  if (live.monitorRead > 48000) {
    live.monitor = live.monitor.slice(live.monitorRead);
    live.monitorRead = 0;
  }
  if (live.remoteRead > 48000) {
    live.remotePcm = live.remotePcm.slice(live.remoteRead);
    live.remoteRead = 0;
  }
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to || input.length === 0) return input;
  const length = Math.max(1, Math.round((input.length * to) / from));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = (i * from) / to;
    const index = Math.floor(x);
    const next = Math.min(index + 1, input.length - 1);
    const mix = x - index;
    out[i] = (input[index] ?? 0) * (1 - mix) + (input[next] ?? 0) * mix;
  }
  return out;
}

function stop(liveRef: { current: Live | null }) {
  const live = liveRef.current;
  if (!live) return;
  cancelAnimationFrame(live.raf);
  live.proc.onaudioprocess = null;
  for (const node of live.nodes) {
    try {
      if ("stop" in node && typeof node.stop === "function") node.stop();
    } catch {
      /* already stopped */
    }
    try {
      node.disconnect();
    } catch {
      /* already disconnected */
    }
  }
  live.stream?.getTracks().forEach((track) => track.stop());
  void live.ctx.close();
  live.uplink.close();
  live.downlink.close();
  destroyMediaSession(live.session);
  liveRef.current = null;
}
