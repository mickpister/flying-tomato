// Calls and bandwidth: relayed calls through a container that sees only ciphertext, the measured slot cap and its
// refusal, group calls of up to 10, the call screen's states, the router's bandwidth class from measurements, and the
// jitter buffer against the fake bridge's latency, jitter and loss.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { CONTAINER, closeAll, haveNode, net, on, phone, relays } from "./support/phones.mjs";

test.after(closeAll);
const skip = haveNode ? false : "the sibling flying-tomato-node checkout is not present";
const nodeDir = path.resolve(import.meta.dirname, "../../flying-tomato-node");
const R = haveNode ? await import(pathToFileURL(path.join(nodeDir, "relay.mjs")).href) : null;

const C = haveNode ? await phone("cora") : null;
const D = haveNode ? await phone("dov") : null;
const E = haveNode ? await phone("ezra") : null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const box = { relay: null, seen: [] };

/** x knows y's card (with or without y's direct address) and both signed each other's keys. */
function contacts(x, y, direct) {
  on(x);
  x.rollup.rememberCard({ ...y.rollup.buildCard(y.self, [CONTAINER]), ...(direct ? { direct: y.dest } : {}) }, { pin: true });
  x.keyring.signContact(y.address, { edPub: y.self.edPub, xPub: y.self.xPub, kemPub: y.self.kemPub, handle: y.self.handle });
}

const heard = new Map();
if (haveNode) {
  box.relay = new R.Relay({ uploadKbps: 2000 }); // 12 slots
  relays.set(CONTAINER, box);
  for (const p of [C, D, E]) {
    on(p);
    p.signIn();
    p.seeds.addSeed(CONTAINER, "test");
    p.keyring.bindKeyring(new Uint8Array(32).fill(p.name.length + 40), { edSecret: p.self.edSecret, edPub: p.self.edPub, xPub: p.self.xPub, kemPub: p.self.kemPub, handle: p.self.handle });
    p.bw = await p.load("bandwidth.ts");
    p.jitter = await p.load("jitter.ts");
    p.relayc = await p.load("relay.ts");
    p.calls = await p.load("callstatus.ts");
    heard.set(p, []);
    p.dir.joinCallRelay(p.self.edSecret, p.address, (packet) => heard.get(p).push(packet));
  }
  // nobody publishes a direct address: every call between them must go through the container
  for (const [x, y] of [[C, D], [D, C], [C, E], [E, C], [D, E], [E, D]]) contacts(x, y, false);
}
const kinds = (p) => heard.get(p).map((x) => x.kind);

test("the measured capacity formula: min(50, floor(upload x 0.6 / 100)), 15 until measured; a room of n takes n(n-1)/2", { skip }, () => {
  assert.equal(R.slotsFor(0), 15);
  assert.equal(R.slotsFor(undefined), 15);
  assert.equal(R.slotsFor(1000), 6);
  assert.equal(R.slotsFor(2500), 15);
  assert.equal(R.slotsFor(8333), 49);
  assert.equal(R.slotsFor(100_000), 50);
  assert.equal(R.slotsFor(100), 0);
  assert.equal(R.costOf(2), 1);
  assert.equal(R.costOf(10), 45);
  assert.equal(new R.Relay().status().measured, "default");
  assert.equal(new R.Relay({ operatorKbps: 5000 }).status().slots, 30);
});

test("a relayed call: invite by sealed note, frames through the container, which sees only ciphertext", { skip }, async () => {
  on(C);
  C.dir.pushCall({ kind: "offer", from: C.address, to: D.address, fromName: "Cora", envelope: { sealed: "for dov only" } });
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "ringing"; i++) await wait(20);
  assert.deepEqual({ ...C.dir.callStatus(D.address), at: 0 }, { key: D.address, at: 0, phase: "ringing", route: "relayed", outgoing: true });
  assert.equal(box.relay.status().used, 1);
  on(D);
  await D.dir.pollCalls(); // the invite waits in dov's container mailbox
  assert.deepEqual(kinds(D), ["offer"]);
  const offer = heard.get(D)[0];
  assert.equal(offer.via.seat, 1);
  assert.deepEqual(offer.members, [C.address, D.address]);
  assert.equal(D.dir.callStatus(C.address).phase, "ringing");
  assert.equal(D.dir.callStatus(C.address).route, "relayed");
  D.dir.pushCall({ kind: "answer", from: D.address, to: C.address });
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "connected"; i++) await wait(20);
  assert.equal(C.dir.callStatus(D.address).phase, "connected");
  assert.equal(C.dir.callStatus(D.address).route, "relayed");
  const SECRET = "opus-frame-payload-that-must-stay-sealed";
  on(C);
  for (let seq = 0; seq < 10; seq++) C.dir.pushCall({ kind: "frame", from: C.address, to: D.address, seq, nonce: "n", ct: SECRET });
  on(D);
  D.dir.pushCall({ kind: "frame", from: D.address, to: C.address, seq: 0, nonce: "n", ct: SECRET });
  await wait(80);
  assert.equal(heard.get(D).filter((p) => p.kind === "frame").length, 10);
  assert.equal(heard.get(C).filter((p) => p.kind === "frame").length, 1);

  // everything the container was handed: relay lines of base64 ciphertext and pings, nothing readable
  assert.ok(box.seen.length >= 12);
  const all = box.seen.join("\n");
  for (const secret of [SECRET, "frame", "answer", "cora", "dov", "flyingtomato", C.self.edPub, D.self.edPub, offer.via.key]) {
    assert.ok(!all.includes(secret), `the container never sees ${secret.slice(0, 20)}`);
  }
  for (const line of box.seen) assert.match(line, /^FT1 (relay [0-9*] [A-Za-z0-9+/=]+|rtt-ping \d+)$/);
  // and a frame the container alters does not open: it is dropped, not played
  const tampered = box.seen.find((l) => l.startsWith("FT1 relay 1 "));
  const payload = tampered.split(" ")[3];
  on(C);
  assert.equal(C.relayc.openFrom(offer.via.key, payload.slice(0, -4) + (payload.endsWith("AAAA") ? "BBBB" : "AAAA")), null);
});

test("a full container refuses a new call in plain words and the running call is not degraded", { skip }, async () => {
  box.relay.samples = [200]; // measured: 200 kbit/s -> 1 slot, and the call above holds it
  assert.deepEqual([box.relay.status().slots, box.relay.status().free], [1, 0]);
  on(C);
  C.dir.pushCall({ kind: "offer", from: C.address, to: E.address, fromName: "Cora", envelope: {} });
  for (let i = 0; i < 100 && C.dir.callStatus(E.address)?.phase !== "full"; i++) await wait(20);
  const st = C.dir.callStatus(E.address);
  assert.equal(st.phase, "full");
  assert.equal(st.message, "This container is carrying as many calls as it can. Try a direct call or another container.");
  assert.deepEqual(C.calls.describeCall(st).actions, ["try-direct", "retry", "dismiss"]);
  assert.equal(box.relay.status().refused, 1);
  // the running call still carries every frame
  const before = heard.get(D).filter((p) => p.kind === "frame").length;
  for (let seq = 10; seq < 20; seq++) C.dir.pushCall({ kind: "frame", from: C.address, to: D.address, seq, nonce: "n", ct: "c" });
  await wait(80);
  assert.equal(heard.get(D).filter((p) => p.kind === "frame").length, before + 10);
  // "Try a direct call" with no direct address says so, plainly
  C.dir.pushCall({ kind: "offer", from: C.address, to: E.address, fromName: "Cora", envelope: {}, prefer: "direct" });
  for (let i = 0; i < 100 && C.dir.callStatus(E.address)?.phase === "full"; i++) await wait(20);
  assert.equal(C.dir.callStatus(E.address).phase, "no-direct");
  // hanging up frees the slot
  C.dir.pushCall({ kind: "hangup", from: C.address, to: D.address });
  for (let i = 0; i < 100 && box.relay.status().used > 0; i++) await wait(20);
  assert.equal(box.relay.status().used, 0);
  assert.equal(C.dir.callStatus(D.address).phase, "ended");
  box.relay.samples = [];
});

test("busy and declined reach the caller as their own states", { skip }, async () => {
  box.relay.samples = [5000];
  on(C);
  C.dir.pushCall({ kind: "offer", from: C.address, to: D.address, fromName: "Cora", envelope: {} });
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "ringing"; i++) await wait(20);
  on(D);
  await D.dir.pollCalls();
  D.dir.pushCall({ kind: "decline", from: D.address, to: C.address });
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "declined"; i++) await wait(20);
  assert.equal(C.dir.callStatus(D.address).phase, "declined");
  assert.equal(C.calls.describeCall(C.dir.callStatus(D.address)).title, "Declined");

  // dov is on a call with ezra; cora's call gets "busy" back
  on(E);
  E.dir.pushCall({ kind: "offer", from: E.address, to: D.address, fromName: "Ezra", envelope: {} });
  for (let i = 0; i < 100 && E.dir.callStatus(D.address)?.phase !== "ringing"; i++) await wait(20);
  on(D);
  await D.dir.pollCalls();
  D.dir.pushCall({ kind: "answer", from: D.address, to: E.address });
  for (let i = 0; i < 100 && E.dir.callStatus(D.address)?.phase !== "connected"; i++) await wait(20);
  on(C);
  C.dir.pushCall({ kind: "offer", from: C.address, to: D.address, fromName: "Cora", envelope: {} });
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "ringing"; i++) await wait(20);
  on(D);
  await D.dir.pollCalls();
  for (let i = 0; i < 100 && C.dir.callStatus(D.address)?.phase !== "busy"; i++) await wait(20);
  assert.equal(C.dir.callStatus(D.address).phase, "busy");
  on(E);
  E.dir.pushCall({ kind: "hangup", from: E.address, to: D.address });
  await wait(50);
});

test("group fan-out: a room of 10 carries each sender's frame to the 9 others; the 11th is refused", { skip }, async () => {
  box.relay.samples = [10_000]; // 50 slots: a room of 10 takes 45
  for (let i = 0; i < 50 && box.relay.status().used > 0; i++) await wait(20);
  assert.equal(box.relay.status().used, 0, "every earlier call gave its slots back");
  on(C);
  const t = C.relayc.newTicket(CONTAINER, 10);
  const got = Array.from({ length: 10 }, () => []);
  const links = [];
  for (let seat = 0; seat < 10; seat++) links.push(await C.relayc.joinRelay(seat === 0 ? t : C.relayc.seatPass(t, seat), seat, (from, plain) => got[seat].push(`${from}:${plain}`)));
  assert.equal(box.relay.status().used, 45);
  await assert.rejects(C.relayc.joinRelay(t, 10, () => undefined), (err) => err.reason === "too-many" && err.message === "A group call holds up to 10 people. This one is full.");
  await assert.rejects(C.relayc.joinRelay(C.relayc.newTicket(CONTAINER, 11), 0, () => undefined), /up to 10 people/);
  // a second room of 10 does not fit beside the first: refused, and the first keeps working
  await assert.rejects(C.relayc.joinRelay(C.relayc.newTicket(CONTAINER, 10), 0, () => undefined), (err) => err.reason === "full");
  for (const [seat, link] of links.entries()) link.send("*", `hello from ${seat}`);
  await wait(80);
  for (let seat = 0; seat < 10; seat++) {
    assert.equal(got[seat].length, 9, `seat ${seat} heard the 9 others`);
    assert.ok(!got[seat].some((row) => row.startsWith(`${seat}:`)), "nobody hears themself");
  }
  for (const link of links) link.close();
  await wait(30);
  assert.equal(box.relay.status().used, 0);

  // the phone refuses an 11th person before it sends anything
  const many = Array.from({ length: 10 }, (_, i) => `p${i}@flyingtomato`);
  await assert.rejects(C.dir.placeGroupCall(many, {}), /up to 10 people/);
  const st = C.dir.callStatuses().find((s) => s.phase === "too-many");
  assert.match(st.message, /You picked 11 people/);
});

async function groupOfThree(route) {
  on(C);
  const offers = Object.fromEntries([D, E].map((p) => [p.address, { kind: "offer", from: C.address, to: p.address, fromName: "Cora", envelope: {} }]));
  const id = await C.dir.placeGroupCall([D.address, E.address], offers, route === "direct" ? "direct" : undefined, CALL_KEY);
  assert.equal(C.dir.callStatus(id).phase, "ringing", JSON.stringify(C.dir.callStatus(id)));
  assert.equal(C.dir.callStatus(id).route, route === "direct" ? "direct" : "relayed");
  for (const p of [D, E]) {
    on(p);
    if (route !== "direct") await p.dir.pollCalls();
    for (let i = 0; i < 50 && !heard.get(p).some((x) => x.group === id); i++) await wait(20);
    assert.ok(heard.get(p).some((x) => x.kind === "offer" && x.group === id));
    p.dir.pushCall({ kind: "answer", from: p.address, to: "*", group: id });
  }
  await wait(100);
  assert.equal(C.dir.callStatus(id).phase, "connected");
  on(D);
  D.dir.pushCall({ kind: "frame", from: D.address, to: "*", group: id, seq: 1, nonce: "n", ct: "d" });
  on(E);
  E.dir.pushCall({ kind: "frame", from: E.address, to: "*", group: id, seq: 1, nonce: "n", ct: "e" });
  on(C);
  C.dir.pushCall({ kind: "frame", from: C.address, to: "*", group: id, seq: 1, nonce: "n", ct: "c" });
  await wait(150);
  const frames = (p) => heard.get(p).filter((x) => x.kind === "frame" && x.group === id).map((x) => x.ct).sort();
  assert.deepEqual(frames(C), ["d", "e"]);
  assert.deepEqual(frames(D), ["c", "e"]);
  assert.deepEqual(frames(E), ["c", "d"]);
  return { id, frames };
}

const CALL_KEY = "ab".repeat(32);
const frameFrom = (p, id, ct) => {
  on(p);
  p.dir.pushCall({ kind: "frame", from: p.address, to: "*", group: id, seq: 9, nonce: "n", ct });
};
/** Lets the asking phone's request and the answer travel: both may wait in a mailbox. */
async function settle(done, ...ps) {
  for (let round = 0; round < 40 && !done(); round++) {
    for (const p of ps) {
      on(p);
      await p.dir.pollCalls();
    }
    await wait(60);
  }
}

test("a group of three through the container: every frame reaches the two others; leave and rejoin; blocked, ejected and spent tokens stay out", { skip }, async () => {
  const { id, frames } = await groupOfThree("relay");
  // ezra leaves: his seat frees, and the others carry on
  on(E);
  E.dir.pushCall({ kind: "hangup", from: E.address, to: "*", group: id });
  await wait(80);
  assert.equal(E.dir.callStatus(id).phase, "ended");
  assert.deepEqual(E.calls.describeCall(E.dir.callStatus(id)).actions, ["rejoin", "dismiss"]);
  const room = [...box.relay.rooms.values()].at(-1);
  assert.deepEqual([...room.members.keys()].sort(), [0, 1]);

  // cora re-keys for those still seated: dov gets the new keys, sealed to him; ezra keeps only the old ones
  const oldRoom = heard.get(E).find((x) => x.kind === "offer" && x.group === id).via.key;
  for (let i = 0; i < 50 && D.dir.groupKeys(id)?.epoch !== 1; i++) await wait(20);
  on(C);
  const k1 = C.dir.groupKeys(id);
  on(D);
  assert.deepEqual(D.dir.groupKeys(id), k1);
  assert.equal(k1.epoch, 1);
  assert.notEqual(k1.call, CALL_KEY);
  assert.notEqual(k1.room, oldRoom);
  assert.ok(heard.get(D).some((x) => x.kind === "rekey" && x.key === k1.call), "dov's call screen got the new call key");
  assert.ok(!heard.get(E).some((x) => x.kind === "rekey"), "ezra got nothing");
  // audio sealed after he left does not open with anything he holds, at either layer
  const after = C.crypto.sealAes(C.crypto.hexToBytes(k1.call), new TextEncoder().encode("said after ezra left"));
  assert.throws(() => E.crypto.openAes(E.crypto.hexToBytes(CALL_KEY), after.nonce, after.ct));
  assert.equal(new TextDecoder().decode(D.crypto.openAes(D.crypto.hexToBytes(k1.call), after.nonce, after.ct)), "said after ezra left");
  frameFrom(D, id, "after-ezra");
  await wait(60);
  const line = box.seen.filter((l) => l.startsWith("FT1 relay * ")).at(-1).split(" ")[3];
  assert.equal(E.relayc.openFrom(oldRoom, line), null, "the container's copy does not open under the room key ezra had");
  assert.match(E.relayc.openFrom(k1.room, line), /after-ezra/);
  // the token ezra used is spent: he cannot walk back in with it
  const oldVia = heard.get(E).find((x) => x.kind === "offer" && x.group === id).via;
  await assert.rejects(E.relayc.joinRelay(oldVia, oldVia.seat, () => undefined), (err) => err.reason === "seat");

  // he asks to come back; cora (the host) hands him a fresh seat
  await E.dir.rejoinGroup(id);
  const offersTo = () => heard.get(E).filter((x) => x.kind === "offer" && x.group === id);
  await settle(() => offersTo().length > 1, C, D, E);
  const back = heard.get(E).filter((x) => x.kind === "offer" && x.group === id).at(-1);
  assert.notEqual(back.via.token, oldVia.token, "a fresh one-time token");
  assert.equal(back.via.seat, 2, "his old seat, which was free");
  // his grant carries the keys of now, sealed to him
  on(C);
  const k2 = C.dir.groupKeys(id);
  on(E);
  assert.equal(E.crypto.openHybrid(back.envelope, E.keys.xSecret, E.keys.kemSecret), k2.call);
  assert.equal(back.via.key, k2.room);
  // nobody left since the re-key, so the key he is given opens what was said in the meantime
  assert.equal(k2.call, k1.call);
  assert.equal(new TextDecoder().decode(E.crypto.openAes(E.crypto.hexToBytes(k2.call), after.nonce, after.ct)), "said after ezra left");
  on(E);
  E.dir.pushCall({ kind: "answer", from: E.address, to: "*", group: id });
  await wait(80);
  assert.deepEqual([...room.members.keys()].sort(), [0, 1, 2]);
  const before = frames(E).length;
  frameFrom(D, id, "d2");
  frameFrom(E, id, "e2");
  await wait(120);
  assert.equal(frames(E).length, before + 1);
  assert.ok(frames(D).includes("e2") && frames(C).includes("e2"));
  on(E);
  assert.equal(E.dir.groupKeys(id).epoch, k2.epoch, "the rejoined phone carries on from the current re-key");

  // the container cannot put someone in a seat: a sealed frame it replays as coming from a seat nobody handed out is
  // dropped by every phone, and a join without a token is refused
  const sealed = box.seen.filter((l) => l.startsWith("FT1 relay * ")).at(-1).split(" ")[3];
  const heardAtD = heard.get(D).length;
  room.members.get(1).send("FT1 relay-joined 5");
  room.members.get(1).send(`FT1 relay 5 ${sealed}`);
  room.members.get(1).send(`FT1 relay 0 ${sealed}`); // ezra's frame passed off as cora's
  await wait(60);
  assert.equal(heard.get(D).length, heardAtD, "nothing from a seat the phones did not hand out");
  await assert.rejects(E.relayc.joinRelay({ ...oldVia, token: undefined }, 4, () => undefined), (err) => err.reason === "seat" || err.reason === "too-many");

  // blocked by the host: ezra leaves again and is refused, in plain words
  on(E);
  E.dir.pushCall({ kind: "hangup", from: E.address, to: "*", group: id });
  await wait(60);
  on(C);
  const presence = await C.load("presence.ts");
  presence.setBlocked(E.address, true);
  on(E);
  await E.dir.rejoinGroup(id);
  await settle(() => E.dir.callStatus(id).phase === "declined", C, D, E);
  on(E);
  assert.equal(E.dir.callStatus(id).phase, "declined");
  assert.equal(E.dir.callStatus(id).message, "The host does not let you back into this call.");
  assert.equal(E.calls.describeCall(E.dir.callStatus(id)).title, "Not let back in");
  // leaving and the refusal both re-keyed: dov holds keys ezra never saw
  on(C);
  const k3 = C.dir.groupKeys(id);
  assert.ok(k3.epoch >= k2.epoch + 2, `re-keyed on leave and on refusal (${k2.epoch} -> ${k3.epoch})`);
  for (let i = 0; i < 50 && D.dir.groupKeys(id)?.epoch !== k3.epoch; i++) await wait(20);
  on(D);
  assert.deepEqual(D.dir.groupKeys(id), k3);
  on(C);
  presence.setBlocked(E.address, false);

  // ejected by the network: the same, with its own reason
  C.dir.setEjectedCheck((edPub) => edPub === E.self.edPub);
  on(E);
  await E.dir.rejoinGroup(id);
  await settle(() => E.dir.callStatus(id).phase === "declined", C, D, E);
  on(E);
  assert.equal(E.dir.callStatus(id).message, "You were removed from the network, so you cannot rejoin this call.");
  on(C);
  C.dir.setEjectedCheck(null);

  // through a container, the host's hang-up frees its seat; the others keep talking
  C.dir.pushCall({ kind: "hangup", from: C.address, to: "*", group: id });
  await wait(80);
  on(D);
  assert.equal(D.dir.callStatus(id).phase, "connected");
  D.dir.pushCall({ kind: "hangup", from: D.address, to: "*", group: id });
  await wait(60);
});

test("without a container a group holds 4 people, refused plainly before anything is sent", { skip }, async () => {
  on(C);
  const four = [D.address, E.address, "p1@flyingtomato", "p2@flyingtomato"];
  await assert.rejects(C.dir.placeGroupCall(four, {}, "direct"), /without a container holds up to 4 people/);
  const st = C.dir.callStatuses().find((s) => s.phase === "too-many" && s.route === "direct");
  assert.match(st.message, /You picked 5\./);
  assert.match(st.message, /Add a container on the Node screen for up to 10/);
});

test("a group of three with no container: the host's phone passes frames between its contacts", { skip }, async () => {
  // direct addresses now known to the host and from the members to the host
  for (const [x, y] of [[C, D], [C, E], [D, C], [E, C]]) contacts(x, y, true);
  const { id } = await groupOfThree("direct");
  // dov leaves: the host's phone re-keys for ezra only
  on(D);
  D.dir.pushCall({ kind: "hangup", from: D.address, to: C.address, group: id });
  for (let i = 0; i < 50 && E.dir.groupKeys(id)?.epoch !== 1; i++) await wait(20);
  on(C);
  const k = C.dir.groupKeys(id);
  assert.equal(k.epoch, 1);
  on(E);
  assert.equal(E.dir.groupKeys(id).call, k.call);
  assert.ok(!heard.get(D).some((x) => x.kind === "rekey" && x.group === id), "dov got no new key");
  // with no container the host's phone carries the call, so its hang-up ends it for everyone
  on(C);
  C.dir.pushCall({ kind: "hangup", from: C.address, to: "*", group: id });
  await wait(100);
  on(D);
  assert.equal(D.dir.callStatus(id).phase, "ended");
});

test("the router's bandwidth class comes from measured upload, and changes only when the class does", { skip }, () => {
  on(C);
  const bw = C.bw;
  assert.equal(bw.chooseClass(5000, 2, "L"), "L", "too few samples: no change");
  assert.equal(bw.chooseClass(200, 5, "L"), "L");
  assert.equal(bw.chooseClass(3000, 5, "L"), "O");
  assert.equal(bw.chooseClass(30_000, 5, "L"), "P");
  assert.equal(bw.chooseClass(1800, 5, "O"), "O", "inside the margin: stays");
  assert.equal(bw.chooseClass(1200, 5, "O"), "L");
  const asked = [];
  globalThis.Tomato.i2pBandwidth = (cls) => {
    asked.push(cls);
    return "changed";
  };
  bw.resetBandwidth();
  for (const kbps of [3000, 3200, 2900]) bw.noteThroughput("up", (kbps * 1000) / 8, 1_000_000);
  bw.noteThroughput("up", 10_000_000, 1000); // too short to count
  for (const kbps of [3100, 3300]) bw.noteThroughput("up", (kbps * 1000) / 8, 1_000_000);
  assert.deepEqual(asked, ["O"], "asked once, when the third sample made it O");
  assert.equal(bw.bandwidthStatus().cls, "O");
  assert.equal(bw.bandwidthStatus().applied, "O");
  assert.equal(bw.bandwidthStatus().upSamples, 5);
  delete globalThis.Tomato.i2pBandwidth;
});

test("a probe measures the container's upload (its slots) and this phone's upload, paced by acks", { skip }, async () => {
  box.relay.samples = [];
  net.latencyMs = 20;
  on(C);
  C.bw.resetBandwidth();
  const out = await C.relayc.probeContainer(CONTAINER, 120 * 1024);
  net.latencyMs = 0;
  assert.ok(out.downKbps > 0 && out.upKbps > 0, JSON.stringify(out));
  assert.equal(box.relay.status().measured, "probe");
  assert.equal(box.relay.status().uploadKbps, out.downKbps);
  assert.equal(box.relay.status().slots, R.slotsFor(out.downKbps));
  // two 20 ms legs; Date.now() and timers may each round down by a millisecond
  assert.ok(out.rttMs >= 36, `round trip ${out.rttMs} ms over a 20 ms each-way link`);
});

/** Plays a recorded arrival trace through a jitter buffer on a 20 ms clock. */
function playout(J, arrivals, rtt) {
  const buf = new J.JitterBuffer(20, rtt);
  const start = arrivals[0].at;
  const end = arrivals.at(-1).at + 3000;
  let i = 0;
  let maxTarget = 0;
  let live = null; // the stats while audio was still arriving, before the call's end drains the buffer
  for (let t = start; t <= end; t += 20) {
    while (i < arrivals.length && arrivals[i].at <= t) {
      buf.push(arrivals[i].seq, arrivals[i].seq, arrivals[i].at);
      i += 1;
    }
    buf.pop();
    if (i < arrivals.length) {
      live = buf.stats();
      maxTarget = Math.max(maxTarget, live.targetMs);
    }
  }
  return { ...buf.stats(), targetMs: live.targetMs, underruns: live.underruns, maxTarget };
}

async function trace(latencyMs, jitterMs, loss) {
  for (const [x, y] of [[C, D], [D, C]]) contacts(x, y, true);
  Object.assign(net, { latencyMs, jitterMs, loss, lossOf: (line) => line.includes('"kind":"frame"'), seed: 7 });
  heard.set(D, []);
  on(C);
  C.dir.pushCall({ kind: "offer", from: C.address, to: D.address, fromName: "Cora", envelope: {}, prefer: "direct" });
  for (let i = 0; i < 300 && C.dir.callStatus(D.address)?.phase !== "ringing"; i++) await wait(10);
  const arrivals = [];
  const sink = heard.get(D);
  const origPush = sink.push.bind(sink);
  sink.push = (p) => {
    if (p.kind === "frame") arrivals.push({ seq: p.seq, at: Date.now() });
    return origPush(p);
  };
  for (let seq = 0; seq < 120; seq++) {
    on(C);
    C.dir.pushCall({ kind: "frame", from: C.address, to: D.address, seq, nonce: "n", ct: "c" });
    await wait(20);
  }
  await wait(latencyMs + jitterMs + 200);
  on(D);
  const rtt = D.dir.callRtt(C.address) || C.dir.callRtt(D.address);
  on(C);
  C.dir.pushCall({ kind: "hangup", from: C.address, to: D.address });
  Object.assign(net, { latencyMs: 0, jitterMs: 0, loss: 0, lossOf: null });
  await wait(50);
  return { arrivals, rtt };
}

test("the jitter buffer sizes itself from the measured round trip and the link's jitter, and keeps audio flowing", { skip }, async () => {
  const fast = await trace(2, 0, 0);
  const slow = await trace(400, 300, 0.03);
  assert.ok(slow.rtt >= 800, `measured round trip ${slow.rtt} ms on a 400 ms each-way link`);
  assert.ok(slow.arrivals.length < 120 && slow.arrivals.length > 100, "some frames were lost on the way");
  const quick = playout(C.jitter, fast.arrivals, fast.rtt);
  const late = playout(C.jitter, slow.arrivals, slow.rtt);
  // the sender's 20 ms timer drifts when the machine is busy, so "small" has headroom; the slow link is what matters
  assert.ok(quick.targetMs <= 200, `a fast link keeps a small buffer (${quick.targetMs} ms)`);
  assert.ok(late.maxTarget >= Math.round(0.3 * slow.rtt), `the slow link's buffer (${late.maxTarget} ms) covers 30% of its ${slow.rtt} ms round trip`);
  assert.ok(late.maxTarget >= quick.targetMs + 150, `the slow link holds clearly more audio (${late.maxTarget} vs ${quick.targetMs} ms)`);
  const played = late.played + late.concealed;
  assert.ok(played >= 110, `nearly every frame slot was filled (${played})`);
  assert.ok(late.underruns <= 3, `few rebuffers (${late.underruns})`);
  assert.ok(late.concealed <= 10, `lost frames concealed (${late.concealed})`);
});

test("every call state has words and an action", { skip }, () => {
  on(C);
  const phases = ["idle", "connecting", "ringing", "connected", "no-direct", "declined", "busy", "full", "too-many", "failed", "ended"];
  for (const phase of phases) {
    for (const route of ["direct", "relayed"]) {
      const d = C.calls.describeCall({ phase, route, outgoing: true });
      assert.ok(d.title && d.detail && d.actions.length > 0, phase);
    }
  }
  assert.equal(C.calls.describeCall({ phase: "connected", route: "direct" }).title, "Connected directly");
  assert.equal(C.calls.describeCall({ phase: "connected", route: "relayed" }).title, "Connected through your container");
  assert.equal(C.calls.DELAY_NOTE, "Calls over I2P arrive about half a second to a second and a half late. Talk in turns.");
});
