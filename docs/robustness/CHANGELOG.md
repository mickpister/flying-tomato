# Robustness changelog (node repository)

Newest last. Each entry names files, what changed, why, and how it was verified.
The same file, with the phone entries, lives in `flying-tomato/docs/robustness/`. `ANCHOR.json` is the resume point.

## P1 + P2 (node) — container hardening and shared contract

Additive. `protocol.mjs` is byte-identical to 0.01. All 26 routes are served exactly as before.

| File | Change |
|---|---|
| `contract.mjs` (new) | Shared rules: `LIMITS`, `DISCOVERY`, signed `lines`, blinded `token()` (scrypt N=2^14), `seal`/`unseal`, mailbox work proof (`powOk`/`minePow`, 12 bits). Copied byte-for-byte to the phone repo. |
| `zk.mjs` (new) | Verify-only port of the phone's `zkroll.ts`. The container checks proofs and learns nothing from them. |
| `server.mjs` | Missing imports fixed (every swarm/site/assemble/health route was throwing `X is not defined`). Body limit 12 MB with 413. Global token-bucket limits (no per-caller state, because I2P hides callers). `timingSafeEqual` for the admin token. Request/header timeouts. Swarm quota (`TOMATO_SWARM_MAX`, default 512 MB) and an in-memory cell index rebuilt at start. Storm pool capped and expired. `GET /v1/dins/:name` held-count fixed (the id was being hashed with the wrong bytes, so it always reported 0). `seed/drop` now deletes the file. Garlic exit mail swept after 7 days and capped at 5,000. |
| `server.mjs` — I2P link | Destination key persisted in `sam.key`, so the address and every certificate survive a restart (was `TRANSIENT`). `SILENT=true`: the peer's destination line is no longer piped into the HTTP parser, and the container never learns who called. Four concurrent accepts (was one stream at a time). Error handlers on every socket. Session loss restarts with backoff. `i2pd` restarts if it exits. |
| `server.mjs` — auth | `/v1/enroll` needs the admin token. `/v1/handshake` returns a certificate only for handles the owner enrolled (CLI `enroll` now records the handle). `/v1/keys` needs an ed25519 signature and a fresh clock. A handle is bound to the first key that proved it. `PUT /v1/site/:name` needs the owner's signature or the admin token. |
| `server.mjs` — mailbox | Addressed by the owner's `edPub`. POST needs a valid swarm cell and a work proof. GET needs the owner's signature; cells stay until acked (`ack=` on a later read), so a lost reply loses nothing. Persisted to disk, 7-day TTL, 256 cells per box. |
| `server.mjs` — discovery | `/v1/discover` keeps its 0.01 behavior when no `mode` is sent. New modes `put`, `find`, `roster`, `beat`, `drop`. The container verifies the zero-knowledge proof (bound to this container's key, the two blinded tokens and the time), the record signature, and name ownership. Listed records carry a plaintext card; private records carry only two sealed copies that open only with the exact handle or number. Online state uses the container's own clock. |
| `Dockerfile` | Copies `contract.mjs` and `zk.mjs`. |
| `tests/` (new) | 17 tests: every route in `ROUTES` is served, auth, mailbox, discovery lifecycle, squat defence, key supersede, ZK binding, address refusal, 0.01 compatibility, HTTP limits. Run `npm test`. |
| `tests/support/zkroll.ts` | Copy of the phone's prover, used only by tests. |

Verified: `npm test` — 17 pass, 0 fail.
Not verified here: a real `i2pd` (no router in this environment), so the SAM accept pool is reviewed but not run.
Operational note: the first start after this change makes a new persistent destination. Certificates issued against the old transient address must be re-issued once (`docker compose exec node node server.mjs enroll <handle>`).

## P2 (phone) to P7 — phone side

Additive. The 26 routes and every shared constant are untouched. New behavior rides inside existing routes.

| Area | Change |
|---|---|
| Vendored copies | `protocol.mjs`, `contract.mjs`, `swarmcore.mjs` copied byte-for-byte into the phone (a test fails on any drift). Dead `../../../flying-tomato-node` imports removed. |
| Android bridge | `DinsWire.java` validates method, path and reply size. `I2pNode.dins` takes a method, 60 s timeout, 16 MB cap. `Saver.dinsAsk` is async off the UI thread. The dApp WebView only sees `SiteBridge.web3Ask`, file access off. CSP blocks `ws:`/`wss:`. |
| `transport.ts` | The only path off the phone is I2P through the bridge. Routes checked against `ROUTES`. No fetch, WebSocket or URL in the new modules (tested). |
| `rollup.ts`, `notes.ts`, `keyroll.ts` | Blinded tokens and zero-knowledge listing; private users reachable only by exact @name or number; sealed notes and drops through striped mailbox cells; v2 key roll signatures. |
| `directory.ts`, `store.ts` | Clearnet Nostr relays closed behind `legacyClearnet()` (no leak of the phone's IP). Introduction, search, notes and drops now go to a container over I2P. Honest status when no container is set. |
| Screens | People: roster, listed/private toggle, status line. Node: "Finding people" card. Invite-link number check now compares blinded tokens. |
| Fixes found by type checking | `setStatus` undefined in the Node screen, private forum calls missing `address`, forum instruction list, `opus` bitrate, stale `app.css` path, JSON.parse without guard in `delivery.ts`. |
| Tests | `npm run test:ft` (12) and `npm run typecheck:ft` (0 errors). |

Not verified: a real `i2pd`; Java compile of `MainActivity`/`I2pNode`; the committed `www` bundle was not regenerated.

## P8 (part) — phone first, container optional

| Area | Change |
|---|---|
| Phone address | Derived from the recovery phrase (`i2pkey.ts`), handed to the router on unlock (`Tomato.i2pAnchor`), kept in app-private storage. Falls back to a key the phone generated once. Was `TRANSIENT`, and its b32 was hashed from the private key, so invite links never matched the real address. |
| `I2pNode.java` | Router supervisor with backoff; session rebuilt when lost; three acceptors with a 30 s read deadline (one silent caller used to hold the only acceptor forever); SAM 3.1 (3.0 was negotiated, where `NAME=ME` fails); one-line FT1 protocol answered by the page (`DirectWire.java`); 64 KB lines refused, never cut; 120 lines a minute. |
| Android 8 to 12 | `transferTo`, `readAllBytes` and `ByteArrayOutputStream.toString(Charset)` are API 33: the router binary copy crashed on most phones. Replaced. Saving a file used `MediaStore.Downloads` (API 29) unguarded: now falls back to the app's own folder. Whole source set compiled against the API 26 framework. |
| Container `server.mjs` | Accept loop used `SILENT=true` and then waited for a status line that never comes. Now `SILENT=false`, caller line discarded. |
| `direct.ts`, `notes.ts`, `directory.ts` | Both directions on every phone: ping, signed card swap, wire items. Notes, mail and files go straight to the other phone; a container mailbox is only the fallback. Locked phone keeps sealed items. One signature, one delivery, whichever path. Files over 30 KB in signed parts. Outbox with retry and per-message delivery state. Mail and private-room lines no longer swallow each other. |
| Screens | Node: Phone to phone card (address, phrase anchor, on/off, new address). People: real online state and a Check that asks the phone itself. Chat bubbles: Sending, Reached their phone, Held by a container, Waiting (Send now), Not sent with the reason. Invite links swap keys directly first. Composer says when a file is too large. |
| Tests | `tests/direct.test.mjs` (6, three against a real i2pd when one runs), `tests/p2p.test.mjs` (11, two phones, no container), JUnit `WireTest` (7). |

## Governance, leak vectors and number collisions (items 7, 8, 10, 11, 70, 136)

| Area | Change |
|---|---|
| `tests/governance.test.mjs` (both repos, new) | The robustness docs and `tests/leak-vectors.json` are compared byte for byte with the sibling checkout; workplan counts must match the items and every done item must name evidence. |
| `tests/leak-vectors.json` (both repos, new) | 21 shared vectors. The container's `LEAK` (exported, regex unchanged and asserted), the phone's `vault.ts` and the Android `LeakRule.java` each agree on every one. |
| `LeakRule.java` (new), `SeedGate.java` | The phrase and wallet gate moved into a pure class tested by JUnit `LeakTest`; it now follows `vault.ts` exactly (short tokens skipped, both wallet markers). |
| `server.mjs` | A refused claim names what is taken. A second phrase whose 10 digits collide is told the number is registered to another key and that its own number does not change. |
| `package.json` (phone) | `npm run check` runs typecheck and every test file. README documents the Gradle unit tests. |
| Workplan | Item 70 redefined (relay only for keyring contacts; `notransit` stays true) and folded with item 140. |

## Backups, certificate chain and identity bindings (items 15, 16, 17, 18, 19, 21, 57)

| Area | Change |
|---|---|
| `backup.ts` (new) | Container backups sealed with AES-256-GCM under `allium/backup/v1` (phrase-derived), the backup name bound as AAD. Keyring backup and restore over the existing mirror routes; restore merges and never rolls a contact back. Key bound at sign-in, wiped at lock. |
| Node screen | The private-backup checkbox now seals files before they leave; restore opens them with the phrase and offers the file. New "Contacts backup" card. |
| `crypto.ts` `verifyChain` | The handset chain is checked strictly: one self-issued root (CA true, the account's root key), everything else CA false, issued and signed by that root. |
| `contract.mjs` (both repos) | `childOf` and `cardBindingsOk` appended. Cards may carry `child` and `root`; when present they must match. 0.01 cards without them are still accepted. |
| `rollup.ts`, `store.ts` | Cards carry the child hash and the root fingerprint. A card whose root differs from the phone book entry for that name is not remembered. |
| `pchsign.ts` (new) | Storm bulbs name their sender in a signed first clove; a bulb whose child hash does not match the sender's card is refused. Header and `PCH_NET` unchanged. |
| `server.mjs` | Listed cards with a child hash or root that does not match are refused. |
| wallet.dat split | The file alone never opens. The phrase alone rebuilds phrase-derived accounts but not imported keys or the account list, which live only in the file. Tested. |

Verified: phone `npm run test:ft` 45 pass; container `npm test` 22 pass; JUnit 9 pass; API-26 compile shows only the expected guarded sites.

## Release 0.1.0 (versioning baseline)

The app and the container now carry one release number. `protocol.mjs` `VERSION` stays `"0.01"`: it is a wire constant, not a release number.

| File | Change |
|---|---|
| `package.json` (both repos) | `"version": "0.1.0"` (was unset). |
| `android/app/build.gradle.kts` | `versionName` `"0.01"` to `"0.1.0"`, `versionCode` 1 to 2. |
| `ANCHOR.json` | `"release": "0.1.0"`. |
| `tests/version.test.mjs` (both repos, new) | Fails if the phone package version, the container package version, the Android `versionName` and the anchor release differ, or if `protocol.mjs` `VERSION` is not `"0.01"`. |

Covers the branch up to phone `74d8300` and container `5c73ec0`.

## Restore, screen lock, workers, READMEs (items 25, 28, 29, 30, 37, 38, 39, 75, 116, 117, 142)

| Area | Change |
|---|---|
| `store.ts` | The PIN lock closes the session: keyring, backup key, identity and presence. Wrong PIN tries wait after five (30 s doubling to an hour) with the time on screen. |
| `pin.ts` | New boxes are Argon2id (t 3, 19 MiB). Older SHA-512 boxes still open and are re-sealed; the fingerprint key is replaced. |
| `AnchorMaterial.java` (new), `DeviceAnchor.java` | Pure anchor material and hash, tested by JUnit `AnchorTest`. |
| `offload.ts`, `discovery.worker.ts` (new) | scrypt tokens and the discovery proof run in a worker. Measured stall: 88 ms inline, 6 ms with the worker. |
| `rollup.ts` | `tokensAsync`, `buildPutAsync`; publish and exact find use them. |
| READMEs | Container: running notes and the rate-limit table, checked against `server.mjs`. Phone: build, direct reach, optional container, checks. |
| Tests | `tests/resilience.test.mjs` (restore on a fresh install, screen lock, old box migration), `tests/offload.test.mjs`. |

Verified: phone 51 pass; container 23 pass; JUnit 11 pass; API-26 compile shows only the expected guarded sites.

## Finding people through contacts (items 40, 42, 43)

| Area | Change |
|---|---|
| `gossip.ts` (new), `direct.ts` | New FT1 verb `ask` (additive; the native side passes any FT1 verb to the page). A mutual keyring contact may look up a blinded handle or number token. The answer holds only the person's own freshly signed card when they are listed, and listed container records kept whole, which the asker checks itself. One signed hop further, held for two minutes. Opt-in on every phone that answers. |
| `rollup.ts` | Listed records seen in a search are kept (200 at most, private records never). |
| `directory.ts` | Search falls back to contacts when containers find nothing. |
| People screen | "Contacts help" switch with plain wording for both states. |
| `seeds.ts` | `BOOTSTRAP_SEEDS` still empty: the owner supplies community destinations; a test checks each one parses. |
| Tests | `tests/gossip.test.mjs` (4): contact of a contact by number and by name with no container, private never passed on, non-contact refused, switch off answers nothing, a bent record refused. |

## Keyring care and the block list (items 53, 55, 56, 60)

| Area | Change |
|---|---|
| `store.ts` | Lost "ready" notes are sent again every ten minutes (12 times at most) and answered once; a repeat shows no second notice. `revokeContact` tells the contact, drops both certificates and closes their streams. A "revoke" is acted on only when its wire signer is the key on file. |
| `keyring.ts`, `stream.ts` | `removeEntry`, `awaitingTheirCert`, `closeStreamsWith`. |
| `directory.ts`, `direct.ts` | `isBlocked` on every inbound path: hello (not shown), card swap, wire items, notes, drops, room lines, streams (calls and files) and lookups. Notes carry their wire signer locally. |
| `keyring-view.tsx` (new), People screen | Signed contacts with both signatures and "Withdraw signature" with a confirm step. |
| Tests | `tests/keyring.test.mjs` (4). |

## Circles phone to phone, owner decisions (items 151 to 154)

| Area | Change |
|---|---|
| `store.ts` | Creating a circle or removing a member sends the circle (every epoch's wraps, never the group key) to each member's own phone; each letter is sent sealed to every member. Direct first, a container mailbox only if a phone is off. A member opens the key from its own wrap. The sender must be a signed, trusted contact, a member of that epoch, and the wire signer. Before this, circles lived only on the phone that made them. |
| `directory.ts` | `pullSignedDrops` returns each drop with the key that signed it. |
| Workplan | Items 151 (rsac), 152 (network) and 153 (names) record the owner's decisions; item 154 is the circles work. |
| Tests | `tests/circles.test.mjs` (2, no container). Governance tests now accept more than 150 items, numbered without gaps. |
