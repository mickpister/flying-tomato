# rsac: remote server access control, remote augmentation, mirror cross-check, portability

Workplan items 106, 107, 108, 109 (and the TOMATO_SWARM_MAX part of 116).

## Owner key and capabilities (106)
- Owner key: `childBytes(mnemonic, keyring, "allium/rsac/v1")` is an ed25519 seed. Bound once per sign-in in
  store.ts (`bindRsacKey`), dropped on sign-out. Only the public key leaves the phone.
- Registration: `POST /v1/enroll {token, mode: "owner", edPub}`. Admin token only; a capability cannot name an owner.
  Reply `{owner, nodePub, scopes}`. Stored on the container as `rsac.json`. The phone keeps `{dest, nodePub}`.
- Capability: `body.cap = {scope, exp, nonce (16 bytes hex), sig}`. Signed line (contract.mjs, appended):
  `lines.capability(nodePub, owner, scope, method, path, capabilityBodyHash(body), exp, nonce)`.
  `capabilityBodyHash` is sha256(canon(body without `cap` and `token`)). So a capability is bound to one container,
  one route, one exact body. Life at most `RSAC.maxTtlMs` (24 h); the phone uses 5 min. Nonces are spent in
  `rsac-nonces.json` and pruned after expiry.
- Server: `assertAdmin(body, scope = "", at = null)`. With `body.token` present it is the old admin check, unchanged.
  With only `body.cap`, and a scope and `{method, path}` given, it checks the capability. A call with no scope
  (old signature `assertAdmin(body)`) still takes the admin token only, so routes other agents add stay admin-only
  until they name a scope.

## Interfaces for other agents
- Container: to let the owner's phone drive a new admin action, call `assertAdmin(body, "<scope>", { method, path: url.pathname })`
  (inside route() the variable `at` already holds this). Scopes in `RSAC.scopes`: health, seeds, swarm-size, names,
  mirror, export, join, enroll. Add a scope by appending to `RSAC.scopes` in contract.mjs (append only, copy to the phone).
- **network**: the join list should use scope `"join"`. Phone side: `capAsk(dest, "join", "POST", "<route>", body)`
  from rsac.ts. I did not build the join list route itself.
- **names**: owner-side name management is `PUT /v1/site/:name` with a capability of scope `"names"` (adds a page
  owned by the container, as the admin token did), and `PUT /v1/site/:name {mode: "drop"}` with the admin token or a
  `names` capability removes the name (the swarm cells stay). `addName` / `dropName` in rsac.ts. A `mode: "drop"` field
  only means drop when an admin token or capability is present; an owner-signed page PUT is unaffected.
- Phone: `capAsk(dest, scope, method, path, body)` signs and sends through transport.ts `ask`.

## Remote augmentation (107)
- Swarm quota: `POST /v1/seed/budget {mode: "swarm", bytes}` (scope swarm-size), 1 MB to 2 TB, saved in `swarm.json`.
  `swarmMax()` replaces the old `SWARM_MAX` constant; `TOMATO_SWARM_MAX` is now only the default.
- Owner health: `POST /v1/seed/list {mode: "health"}` (scope health): seed status plus swarm used/max, sites, people.

## Mirror cross-check (108)
- `/v1/seed/list` names now carry `id` (the sha256 already in share-index.json).
- `POST /v1/seed/mirror {mode: "manifest"}` (scope mirror): `{items: [{kind: "share"|"mirror", name, hash, size}], hash}`.
  Mirror items hash the stored (sealed) bytes. A phone backup is sealed with a random nonce, so two containers only
  match when the same sealed bytes went to both.
- Phone: `mirrorManifest`, `compareManifests`, `describeDifference`; Node screen "Compare with another container".

## Portability (109)
- New container module `portable.mjs` (added to the Dockerfile COPY line). `exportData`, `importData`,
  `archiveHeader`, `dataManifest`, `unlockCode`.
- Archive: "FTX1", header JSON (owner, archive id = ephemeral x25519 public key, manifest hash), then 1 MB AES-256-GCM
  segments with sha256(header), index and a final flag as associated data. Key = HKDF(x25519(eph, owner ed25519 key in
  x25519 form)), info "allium-rsac-export-v1". The phone recomputes it from the phrase as the "unlock code".
- Left out of the archive: `i2p/` (router state, rebuilt), `exports/`, `*.tmp`. `sam.key` is kept, so the address moves.
- CLI: `node server.mjs export [file] | archive <file> | import <file> <code> [--replace] | manifest | owner <edPub>`.
  Import stages, verifies the manifest, then swaps, then verifies again. Refuses a dir that holds data without --replace.
- Over RSAC: `POST /v1/seed/mirror {mode: "export"}` (scope export) writes `exports/ftx-<time>.ftx` on the host.

## Tests
- Container `tests/rsac.test.mjs`: in-scope works; out-of-scope, expired, too-long, replayed, forged, other-container,
  altered-body and other-route capabilities refused; admin token still works on every admin route; manifest equal across
  two data dirs and differs after a change; export/import round trip equal manifest; wrong code refused; cut archive
  refused; CLI round trip.
- Phone `tests/rsac.test.mjs`: phrase-derived owner key, registration, capabilities through the phone's transport,
  two-container comparison, export unlocked by the phone's code and refused with another phrase's.
- `tests/support/phones.mjs`: `addContainer(dest)` adds more containers, each with its own data dir (additive).

## Open / for the owner
- The archive stays on the host; the phone only triggers it. Copying it to the new host is a manual step.
- Owner rotation: re-register with the admin token. There is no capability to change owner.
