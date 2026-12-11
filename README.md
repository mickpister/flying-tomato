<p align="center">
  <img src="public/tomato-cover.png" alt="Flying Tomato" width="280">
</p>

# Flying Tomato

Version **0.01**. One Android app. Chat, calls, a wallet, and control of a container you run yourself. There is no second app.

The container is a separate repository: [flying-tomato-node](https://github.com/mickpister/flying-tomato-node).

```
src/components/flyingtomato   screens
src/lib/flyingtomato          protocol, wallet, calls, discovery
android/                      Gradle project and the I2P router
public/                       cover and icons
scripts/                      web bundle used by the Android build
dump/                         host files that are not part of this app
```

## What the app does

**Account.** A 24-word BIP39 phrase plus a short keyring. The phrase is asked for when the wallet is created, recovered, or exported. Reopening the app uses a 6-digit PIN and a password. That lock is separate from the phrase. A fingerprint can unlock the same lock on a phone that has one.

**Name.** You pick a handle. Other people see `@handle`. The address on the network is that handle. A lab placeholder named Bob is not a real peer.

**People.** Search by name, by the phone number the app derives, or by `@handle`. An invite is one request. The other person accepts or refuses. Accepting exchanges the signing keys in both directions, and the chat opens for both people. A person who has not accepted does not get a message field.

**Chats.** Direct messages and small circles. Text and files. If the other person is offline, the message stays outgoing until they acknowledge it.

**Calls.** A voice call is its own full-screen panel. Offer, answer, audio frames, and hangup travel on the call relay and on a local channel so two apps on one machine can still complete a call. The call panel can sit back inside the app.

**Wallet.** Bitcoin, Ethereum, Solana, and the stablecoins the app knows how to build. Each chain you open is a row. Send and request live in that row: amount, address, and a QR code when you ask for one. A send asks you to confirm. A request can name an amount. Balances are read from the chain. The app does not ask two relays to agree before it shows a balance.

**Swap.** Tomato swap quotes a Uniswap v3 route on Ethereum and a Jupiter route on Solana. The network fee is 0.25 percent, paid to the published network addresses. Gas is the chain's own price. If the chain does not return a gas price, the swap does not sign.

**Forum.** A public thread costs 0.05 SOL, or the Ethereum amount that matches that at the time, paid to the network address. You pay from the wallet in the app, or from Phantom, or from MetaMask. The invoice is a line item. The buttons say which wallet pays. A container you seed yourself can exempt that phone from the fee.

**Market.** A shop is a short list of items, pictures included, paid for the same way as a thread. The shop is up while you are up.

**NFTs.** A gallery for pieces the wallet can see, including Ethereum, Polygon, Solana, and Bitcoin ordinals when the chain returns them.

**Your container.** The Node screen talks only to a container you run. You give it the garlic destination and the admin token. You set how much disk it may seed. Files you add are seeded over DINS. If you check the private backup, the container also keeps a second copy as a local Merkle tree, the shape IPFS uses. That copy is not announced, the root hash is not published, and no other person is told where it sits. Restore uses the same admin token.

**Alerts.** Optional. Payments, a person from your book coming back, and a ring for calls. You can use your own ringtone.

**Wiki.** Short instructions inside the app. Bugs can be reported to `report_flying_tomato_bugs@gobbledygook.me`.

## What stays on the phone

The 24 words, the PIN, the password, and the private keys. They are not a field on a container route. The container accepts public keys only.

## Build

The web bundle is built from `android/web` and packed into the Gradle project. Version name `0.01`. Package `net.flyingtomato.handset`. Android 8.0 (API 26) or newer.

```sh
npm run build:android                 # web bundle into android/app/src/main/assets/www
cd android && ./gradlew assemblePhoneDebug
```

## Phone to phone, container optional

Every phone runs its own I2P router (i2pd, SAM on 127.0.0.1 only). Its I2P address is derived from the 24 words, like the phone number and the keys, so restoring the words restores the address. Phones reach each other directly over that router: a one-line protocol (FT1: ping, hello, card, wire) and persistent streams for calls and files. Nothing leaves the phone except through its own router.

A container ([flying-tomato-node](https://github.com/mickpister/flying-tomato-node)) is optional. Without one, invite links, chat, files and calls still work between phones that can reach each other. A container adds what a phone cannot do while it is off: a mailbox for notes, zero-knowledge discovery by name or number, seeding, and sealed backups that open only with the recovery phrase.

## Checks

Every phone check, from the repository root:

```sh
npm run check            # typecheck:ft, then test:ft (all tests/*.test.mjs)
cd android && ./gradlew testPhoneDebugUnitTest   # JVM tests of the bridge rules (WireTest, LeakTest)
```

`npm run test:ft` expects the container repository checked out beside this one (`../flying-tomato-node`); the tests that need it are skipped otherwise. The robustness plan and its evidence are in `docs/robustness/`.

## Help

This is an early public tree. Review is welcome, especially where a mistake costs someone money or leaks an address.

- The garlic peel and the 512-byte swarm cells. The phone and the container must keep agreeing.
- The discovery proof. It must not reveal the phone number or the secret.
- The I2P router packaged in the APK. It should speak only to its own SAM port.
- Wallet signing, gas, and the 0.25 percent fee path.
- The screen lock. It must not ask for the 24 words on an ordinary reopen.
- The layout on small phones.

Open an issue or a pull request. Please do not put a seed phrase, a private key, an admin token, or a GitHub token in an issue, a pull request, or a commit.
