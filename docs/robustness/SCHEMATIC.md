# Flying Tomato: integration schematic

This file explains the model. `WORKPLAN.json` holds the 150 numbered items with their status and evidence, and is the list work follows. `ANCHOR.json` and `CHANGELOG.md` record what changed and why. All three are identical in the phone repo and the container repo.

## The model in one picture

```
 phone A                                   phone B
 ┌──────────────────────────┐              ┌──────────────────────────┐
 │ 24 words ──HKDF──► number, keys,      │ │ same derivation           │
 │                    I2P address,       │ │                           │
 │                    keyring key        │ │                           │
 │ own i2pd router (SAM 127.0.0.1)       │ │ own i2pd router           │
 │  ├ FT1 lines: ping, hello, card, wire │◄──── garlic routing ───►│ acceptors + streams  │
 │  └ streams: calls, files              │ │                           │
 │ keyring (sealed, both signatures)     │ │ keyring                   │
 └───────────┬──────────────┘              └───────────┬──────────────┘
             │  optional, opt-in                         │
             ▼                                           ▼
       ┌───────────────────────── container (full node) ─────────────────────────┐
       │ persistent I2P destination · zero-knowledge discovery (blinded tokens)  │
       │ mailbox for phones that are off · swarm seeding · DINS sites · backups  │
       │ public keys, certificates and sealed blobs only, never a private key    │
       └──────────────────────────────────────────────────────────────────────────┘
```

## Where we agree, and what is built

| Your point | State |
|---|---|
| The phone works with no server; the container is an opt-in extension | Built. Introductions, chat, mail, files and calls run phone to phone. Tests run with no container at all (`tests/p2p.test.mjs`, `tests/streams.test.mjs`). |
| Garlic routing everywhere, zero IP leaks | Built for every new path: nothing leaves the phone except through its own i2pd. Old relay code is closed. Wallet price and RPC calls are still clearnet (item 141). |
| The 24 words keep the phone number constant, and nobody else can take it | The number is derived from the phrase (HKDF), and a container binds it to the first key that proved it. One caveat: 10 digits from a hash will repeat for two different phrases near 100,000 users. The number can't be stolen, but two honest people can end up with the same digits. Item 11 decides how to handle that without changing anyone's number. |
| The I2P address is also anchored to the phrase | Built. The address is derived from the phrase and checked against i2pd's own output. Restoring the 24 words restores it. |
| One invite: accept once, and chat, files and calls open, with each side signing the other's certificate | Built. One Yes leads to a key swap both ways, a signature each way, a sealed keyring on both phones, and the chat open. Files and calls use the same keyring with no second prompt. |
| Keyring persistence on the server, "hidden in bytecode that cannot be disseminated" | Bytecode or obfuscation cannot keep data secret: anyone holding the file can run or read it. So the keyring is encrypted instead, with a key derived from the 24 words. A container can hold the sealed blob (item 107), and it can be opened only with the phrase. A container key server, if opted in, holds public keys and certificates only, which are safe to disseminate by design (item 108). |
| Every phone is a relay in the distributed network | Not yet. Phones run i2pd with `notransit=true`, so they reach others but do not carry other people's tunnels. Item 70 adds an opt-in transit switch with clear battery and data terms, and item 71 picks the bandwidth class from measurement. |
| No artificial byte caps on file sharing | Built for files. The only limit is the phone's free space. Transfers are paced by acknowledgements, so the window grows with the path and shrinks on loss. Chat history still sits in localStorage (item 146). |
| PCH message start integrated with the root certificate, and child hash consistent with discovery | Not yet. PCH today is the storm packet header (network rows checked on both sides). The child hash exists but is used only by shops. Items 18, 19 and 21 bind the child hash and the root fingerprint into the signed discovery card, and the PCH bulb to the sender's child hash, without changing `PCH_NET`. |
| Remote control of your container only through DINS, more capacity, more `dins://` names, portability and mirror checks | Not yet: items 106 to 109. Today a container is controlled with its admin token over I2P. |
| A full node as an optional key-exchange server and incentive | Not yet: items 110, 113 and 114. |

## Every inbound message has a screen and an answer

| Arrives | Where it shows | What the person can do |
|---|---|---|
| hello | Banner at the top of every screen | Yes, No, Block |
| key change | Same banner | Yes, No, Block |
| ready (with the other phone's certificate) | Chat opens; header shows "Keys signed by both of you" | Write, send files, call |
| chat message or mail | Chat thread | Reply |
| file reference | Chat bubble, fetched without a tap, with progress and speed | Open or save; Try again |
| receipt | "Delivered" under the bubble | — |
| delivery problem | "Waiting to send" or "Not sent: reason" under the bubble | Send now |
| direct card swap | Notice | Say hello |
| call offer | Call banner | Answer, hang up |
| declined | Notice | — |

## How the work proceeds

1. Take the lowest-numbered item that is `open` or `partial` in `WORKPLAN.json`.
2. Read the code it touches on both sides (phone and container), then change it additively.
3. Prove it: write a test, or give a measured result, and name that evidence in the item.
4. Run every check (phone: `npm run typecheck:ft`, `npm run test:ft`, JUnit; container: `npm test`).
5. Update `WORKPLAN.json`, `ANCHOR.json` and `CHANGELOG.md` in both repos, keeping them identical. Commit and push.
6. Repeat until no item is open or partial, then run the capstone items (144 to 150).

Some items can't be closed from a build machine: installing the APK on a phone, and supplying community container destinations. Those stay marked with what the owner needs to do.
