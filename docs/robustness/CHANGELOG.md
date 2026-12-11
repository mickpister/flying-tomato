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
