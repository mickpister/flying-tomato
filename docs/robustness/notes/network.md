# network: full nodes that recognise each other, join, and keep the key exchange

Owner of: node genesis and epochs, the node clove in PCH bulbs, the seeding proof, joining and record
propagation between containers, and the phone's container relay fallback.

## Shared module: nodeid.mjs (byte-identical in both repos)

Container: `nodeid.mjs` at the repo root. Phone: `src/lib/flyingtomato/nodeid.mjs` (+ `nodeid.d.mts`).
Pure functions, noble only. A test in each repo proves the two copies match.

- `EPOCH_MS` (7 days), `NODE_CLOVE` (PCH clove type 5), `BIND_CLOVE` (type 6).
- `nodeChildOf(nodePub)`: SHA-512 over "allium/node/v1", a zero byte and the node key. The node's child hash.
- `makeGenesis(nodeSecret, nodePub, at)`, `makeEpoch(nodeSecret, nodePub, prev, n, epochPub, start)`.
- `verifyChain(chain, now)` -> `{ ok, reason, nodePub, child, genesisAt, n, epochPub, ageMs }`.
  chain = `{ genesis, epochs: [...] }`. Genesis signed by the node key; epoch n signed by the node key,
  `prev` = recordHash of epoch n-1 (or of the genesis for n = 0), starts at least `EPOCH_MS - skew` apart,
  never before the genesis, never in the future. Any tampered field refuses the chain.
- `recordHash(value)`: sha256 hex of canon(value). Content address of every exchanged record.
- `sealNodeBulb(identity, cloves, ts)` / `openNodeBulb(bytes, chain?, now)`: a PCH bulb (unchanged header,
  PCH_NET, magic) whose first clove is NODE: `{ nodePub, child, n, epochPub, ts, sig }`, signed by the
  current EPOCH key over the node line and a digest of every other clove. With a chain, the epoch key must be
  the chain's epoch n.
- `bindClove(body)`: clove type 6 holding sha256(canon(body)), so a JSON request is bound to a node bulb.
- `seedAnswer(nonceHex, cellBytes)`: sha256(nonce || cell) hex. `checkSeedAnswers(...)`: see below.
- `verifyRecord(kind, body)` for built-in kinds: "disc" (listed discovery record), "keys" (signed key card),
  "chain" (epoch chain). Other kinds come from a registry on the container (names registers "name").
- `seenLine(id, at)`: the line a node signs with its long-term key when it first accepts a record.

## Container routes (no new route; new body modes and fields)

- `GET /v1/card` adds `child`, `genesis`, `epoch` (current epoch record), `bulb` (hex NODE bulb, fresh).
  `GET /v1/card?chain=1` adds `chain` (genesis + all epochs).
- `GET /v1/health` adds `node: { child, genesisAt, n, ageMs }`, `net: { mode: "standalone" | "joined",
  peers, listed, pending, genesis: { nodePub, at } }`, `seed: { pieces, cells, intact }`.
- `POST /v1/storm`: a bulb whose first clove is NODE is checked; reply adds `node: { nodePub, n, known }`.
  A NODE clove that does not verify is refused.
- `POST /v1/discover` new modes:
  - `join`  `{ hello, chain, dest }` -> `{ chain, dest, hello, joined }`. hello = NODE bulb bound to the body.
  - `have`  `{ since }` -> `{ ids: [{ id, kind }], next }`. Public records only. Private sealed records never.
  - `get`   `{ ids }` -> `{ records: [{ kind, body, seen }] }`.
  - `chain` `{ nodePub }` -> `{ chain }` for any node this container holds a verified chain for.
  - `peers` `{ token, add?, remove?, standalone? }` (admin) -> join list and status.
  - `sync`  `{ token }` (admin) -> runs one pull round now.
- `POST /v1/seed/list` new modes (no admin token):
  - `claims` `{ cursor? }` -> `{ nodePub, pieces: [{ id, cells: [names] }], total, next }`.
  - `challenge` `{ nonce, cells: [names <= 16] }` -> `{ answers: [hex | null], hello }`.
  A challenger measures the round trip (limit `SEED_LIMIT_MS`), then verifies each answer against the piece
  (its own copy, or fetched with GET /v1/swarm/:id afterwards: sha256(payload) must equal the piece id and the
  cells are re-striped). Fail = "not seeded".
- `POST /v1/mailbox` new mode `relay` `{ wire, direct?, home? }`: the container delivers a signed wire item
  for a phone it serves (the sender has a record or key card here): first straight to `direct` over I2P
  ("FT1 wire"), then into the recipient's home containers' mailboxes. Reply `{ relayed: "direct" | "mailbox" | false }`.

## Container exports for other agents (server.mjs)

- `registerKind(kind, { verify(body) -> boolean, key(body) -> string, ts(body) -> number })`: a record kind
  that federation will exchange. `key` is the conflict key (e.g. a name). On a conflict the record first
  seen (earliest `seen.at`, signed by the accepting node) wins; tie: smaller id. Same key, same owner: newer ts.
- `publishRecord(kind, body)`: put a verified record into the exchange store (stamped seen by this node).
- `peerSeeded(nodePub)` -> `{ ok, at } | null`: the last seeding challenge this node ran on that peer.
  Agent "names": register names only through nodes where this is ok (or the node itself).
- `setDialer({ http(dest, method, path, body), line(dest, text) })`: tests replace the SAM dialer.

## Phone module: src/lib/flyingtomato/fullnode.ts

- `nodeReport(dest)`: card + chain + health, verified: age, epoch, child, seeded, standalone/joined, peers.
- `challengeSeed(dest)`: runs the seeding challenge from the phone.
- `relayWire(text, peer)`: used by notes.send after direct fails and before mailbox posting.
- Node screen (seed-admin.tsx) shows the result and the operator's join list.
