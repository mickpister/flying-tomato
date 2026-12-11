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
  - `peers` `{ token | cap, add?, remove?, standalone? }` -> join list and status. Owner only:
    `assertAdmin(body, "join", at)`, so the admin token or the owner phone's RSAC capability in scope "join".
  - `sync`  `{ token | cap }` (same guard) -> runs one pull round now. Also runs every 10 minutes.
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
- `relayWire(text, peer)`: used by notes.send after direct fails and before mailbox posting (when the card has a
  direct address), and again when none of the contact's containers answered the phone. Only the phone's OWN
  containers (seeds with own = true) are asked.
- `seededNodes(maxAgeMs)`: containers this phone challenged itself and saw pass. Agent "names": use these.
- `joinStatus(dest, token, change)`, `syncNow(dest, token)`, `canEditJoin(dest, token)`: token, or `capAsk(dest,
  "join", ...)` from rsac.ts when the phone is the registered owner.
- Node screen (seed-admin.tsx) shows the result and the operator's join list.

## Names wiring (done, server.mjs)

- `names.useNetwork({ peers, push, bornAt })`: `peers` = joined peers that answered and have not failed this
  container's seeding challenge; `push` sends `name-import` to that peer over I2P at once; `bornAt` = the signed
  genesis time of the epoch chain, so names' "age" and the chain agree.
- Pull: after each peer sync (and its seeding challenge) the federation calls `afterPeer`, which pulls that peer's
  `name-export` pages and runs `names.importRecord` on each. Name records keep names' own `{ kind, body, seen }`
  format and stamp line; they do not go through the sha256 record store.
- Test: container `tests/federation.test.mjs` "names travel between joined containers that passed the seeding check".

## Decisions taken here

- Epoch length 7 days (`EPOCH_MS`). The chain only requires epochs in time order, not 7 days apart, so a container
  that lost its epoch key starts the next epoch at once. Age comes from the genesis, never from the epoch count.
- The genesis is self-asserted: a container could claim an older first start. What limits that: peers record when they
  first saw it, and a record's first-seen stamp may not predate the stamping node's genesis. Owner decision below.
- Node child hash: SHA-512("allium/node/v1" || 0 || nodePub), a different domain from the user child hash.
- NODE clove (type 5) is the first clove of a bulb; BIND clove (type 6) binds a JSON request body. PCH header,
  PCH_NET, the 512-byte cell and the 26 ROUTES are unchanged.
- Propagation is pull only: a container pulls from the peers its operator listed. A container that says hello
  without being listed is shown as "asking to join"; the operator accepts it by adding its destination.
- Conflicts: same owner, newer signed ts replaces; different owners, earliest first-seen stamp wins (stamp signed by
  the long-term key of the node that first accepted the record), tie by smaller id. A listed record that carries a
  valid supersede signature from the current holder replaces it.
- Records copied in are findable on the importing container, but show offline until that phone beats there.
- The relay only works for phones the container serves (it holds their discovery record or key card), and only for
  signed wire items; it is not an open relay.
- federation state is made on first use, not at import, so `node server.mjs import` still sees an empty data dir.

## Open, for the owner

- A phone that switches from listed to private, or drops its listing, is withdrawn on its own container only. Joined
  containers keep the listed copy until it is replaced or forgotten (30 days without a beat on that container). A
  signed "withdraw" record that propagates would close this.
- Keyring certificates (who vouched for whom) are not published to the network: they reveal who talks to whom.
  `verifyRecord` could add a "cert" kind if the owner wants that trade.
- Backdated genesis (above). A stricter rule would count a node's age from the first time a joined peer saw it.
- The production SAM dialer (`samHttp`, `samLine` in server.mjs) has no live I2P test here; tests use the dialer seam.
