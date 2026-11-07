# Native storage integration harness

This alternate Expo entry exercises the production `createSecureSessionStorage`, `resetDamagedSession`, `LocalStore`, and `SyncCoordinator` using real `expo-secure-store` and `expo-sqlite`. It is a temporary test build, not a shipping diagnostics feature. It imports neither `App.tsx` nor the auth client, never signs in, and makes no network/hosted requests. Nothing runs until **Run tests** is pressed, apart from reading the harness's own registry.

## Isolation

Every native secure-store operation uses the separate service `dev.housesignal.native-integration.v1`. Test records additionally use a fresh UUID prefix, `hsni.<run UUID>.<owned suffix>`. A small test-only registry records that UUID, the bounded owned-key list, completed case indexes, and restart checkpoint. The registry is written before each new native key, so interrupted writes remain cleanable. Its location is fixed solely to resume this harness's own run.

The adapter accepts only the harness's declared synthetic logical keys. Even production sign-out's fixed `active-person`, `household.<user>`, and auth-key strings are remapped into this separate service/prefix. It never reads, enumerates, edits, or deletes the normal app's keys. Synthetic user/household identifiers are fixed test values and have no hosted counterpart.

The database is `hs-native-<run UUID>.sqlite`; the UUID is validated before deriving its filename. `openHouseholdDatabase` is deliberately **not imported or called**, because it hardcodes the production `house-signal.sqlite` filename. A small test adapter mirrors its real Expo SQLite transaction primitives and pragmas. The production LocalStore still creates/migrates the test database schema, handles snapshots/outbox, and enforces account-generation fences.

Cleanup uses only the validated owned-key list, separate service, UUID prefix, and derived test database. Native reads verify secure-store key removal. The database is closed and deleted through Expo SQLite. Its native directory is a filesystem path, which the harness converts to an explicit `file://` URI before using Expo FileSystem. The exact test database filename and its three SQLite sidecars are checked with `File.info()`, remaining own sidecars removed, and absence verified; permission errors are not treated as absence. This also makes retries safe after the database file was already deleted. The test registry is removed last. If cleanup fails, the UI reports a static stage label and retains the registry for **Clean up test data**; no native exception message or path is displayed. It does not clear application storage or uninstall either app. An invalid registry is refused, rather than guessing keys or database paths.

## Eight cases

1. A multi-chunk synthetic value with an emoji spanning a chunk boundary round-trips through the native secure store and is removed.
2. A deterministic exception before a native chunk read is explicit; a clean adapter can still read the committed native value.
3. A failure before a native chunk write preserves old data. A second fault after an actual native write blocks subsequent driver calls, leaving a durable replacement journal; a fresh adapter recovers without exposing partial data.
4. Deleting one own synthetic native chunk makes reading the session fail explicitly; removal clears its remaining chunks.
5. A deterministic failure before native deletion retains its deletion journal and remaining chunk; a clean retry completes removal.
6. A damaged synthetic auth value and failed household-pointer cleanup prevent sign-out finalization, preserve account identity and real SQLite records, then succeed on retry. The prior LocalStore generation cannot restore cleared data. The sign-out callback is a local assertion, never Supabase Auth.
7. A real SQLite transaction rollback preserves the pending operation. A fake remote emits `SyncError('unauthorized')`; the production coordinator reports `session-expired` without losing the pending row or revoking access. A synthetic authorization retry accepts exactly one operation and clears the queue through real SQLite. This is **not a live Supabase expiry or OTP-recovery test**.
8. The harness leaves a native replacement journal, a partially written new generation, and an independent pending SQLite record, then displays **Restart required**. After the operator force-stops/reopens the app and presses **Run tests**, it checks durable data, reads the old committed value, recovers the journal, and cleans its own storage.

A new JS runtime UUID is required for case 8. That alone does not prove OS process death: the operator must record the native process stop/relaunch independently. A hot reload, adapter reconstruction, or screen navigation is insufficient restart evidence. The first seven PASS rows are retained in the test registry so the resumed run reports the complete result. Leaving mid-run requires explicit cleanup before a fresh run.

The wrappers inject exceptions around **real** native reads/writes/deletes. Passing proves integration and recovery against the selected fault boundaries, not an actual physical Keychain/Keystore failure, biometric invalidation, full disk, or device lock behavior. Those require separate platform-specific exercises. The UI reports only static test names and PASS/FAIL; it never logs or displays identifiers, values, tokens, database paths, or native exception messages.

## Typecheck and temporary build entry

From the isolated checkout, using its existing installed compiler:

```sh
node node_modules/typescript/bin/tsc --noEmit --project tests/native/tsconfig.json
node --import tsx --test tests/native/paths.test.ts
```

No dependency/config/product-source changes are required. The installed React Native Gradle plugin gives `ENTRY_FILE` precedence over `react.entryFile`, and the iOS bundling script also respects `ENTRY_FILE`. For a separately authorized native build, set this variable only for that build process:

- Android: `ENTRY_FILE=tests/native/entry.tsx`, followed by the existing isolated release build command and its existing signing/CMake configuration.
- iOS: `ENTRY_FILE` to the absolute isolated checkout path of `tests/native/entry.tsx`, followed by the existing Personal Team build command.

Use a standalone bundled build, not Metro/hot reload, for restart evidence. Verify the resulting bundle/source map resolves this entry and does not include `App.tsx` or `src/auth/client.ts`. Build/install/run are separate operations and are not performed by these files. No generated native project, signing setting, version code, dependency, lockfile or product entry is changed here.

Keeping the existing app ID/signature permits a temporary in-place test build while retaining its unrelated data; the harness's explicit key/database boundaries still apply. This temporarily replaces the installed household UI, so coordinate exclusive device use and record the exact original app artifact/version first. Increment only ignored native build versions as needed for an approved update. Never uninstall or clear the primary app to run these tests. A separate app ID is also possible if the operator prepares its native signing/profile separately.

After a full run, require eight PASS rows **and** the final cleanup PASS. Capture sanitized platform/version/build results. Then remove the per-process `ENTRY_FILE` override, rebuild/reinstall the normal entry through the same authorized signing path, and verify the original session/household UI. Check the normal source map contains `App.tsx` and excludes `tests/native/entry.tsx`; a harness artifact must never be distributed as the household app. Private distribution and actual auth-expiry acceptance remain independent gates.
