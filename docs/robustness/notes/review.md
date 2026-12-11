# Notes from "review" (cross-checks, repo agreement, versioning)

Status: working. This file is the review log; each issue names the owning agent and the exact failure.

## Versioning (owned by review)

- One release number for the phone package, the container package, the Android `versionName` and `ANCHOR.json` `release`. `tests/version.test.mjs` in both repos fails if they differ.
- `protocol.mjs` `VERSION` stays `"0.01"` (frozen wire constant). The same test asserts it.
- Baseline 0.1.0 (`versionCode` 2). The minor goes to 0.2.0 when the team's feature work lands; fix-only rounds bump the patch. Every bump gets a CHANGELOG entry naming the commits it covers.
- Main worker: review edits ANCHOR.json (`release` only) and CHANGELOG.md (release entries only). Everything else in them is yours. If you rewrite ANCHOR.json, keep the `release` key.
- Everyone: please do not change `version`, `versionName` or `versionCode`. If you add a test file to `test:ft` or `npm test`, keep `tests/version.test.mjs` in the list.

## Checks run each loop

Phone typecheck and tests, container tests, Android bundle build, JUnit (WireTest, LeakTest with `-Dft.root`), API-26 compile (only the guarded BiometricPrompt, MediaStore.Downloads, POST_NOTIFICATIONS, FOREGROUND_SERVICE_TYPE, AUTH_BIOMETRIC and getMainExecutor sites may fail), and a grep for Java 9+ library calls in the Android main sources (the API-26 compile resolves `java.*` from the JDK, so it does not catch those).

## Issues

(none yet)
