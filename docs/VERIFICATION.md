# Implementation verification

Run date: 2026-11-07. Observed results are separate from the selected plan. Automated fixtures contain no real household data.

## Checks

- `npm run typecheck`: passed.
- `npm test`: 63 passing tests covering credentials (including interrupted cleanup, damaged-session reset and native UTF-8 boundaries), account-deletion request authorization/failure recovery, immutable report wording through card edits, legacy-cache wording, domain projections, real SQLite persistence/rollback/restart, replay, concurrent sync signals, expiry/revocation, server versus network failures, conflicts, clock disagreement, and late-response fencing. Node 26.3.0 on Windows.
- `npx expo install --check`: installed versions match the SDK 58 compatibility map.
- `npx expo export --platform android --platform ios --output-dir .local/export`: both production Hermes bundles exported. A sandboxed compiler attempt failed; the same source passed with normal filesystem access.
- [GitHub Actions verification](https://github.com/GerritHoskins/house-signal/actions/runs/42319801805) passed both jobs for implementation commit `33bdd9b`: 63 app/request tests and both production bundles on Node 24/Linux; both production migrations, 84 SQL authorization/behavior assertions, and real concurrent invitation redemption, commit/cursor ordering, distinct reports and same-ID retries on PostgreSQL 17. Tests include immutable card names/action labels, rejection of stale offline card configurations, and correction/export provenance. No additional npm database-test packages were needed. Hosted Auth/Realtime remain separate gates.
- Native Android `app:assembleDebug -PreactNativeArchitectures=arm64-v8a` passed after a reproducible CMake path-length configuration fix. APK installed successfully on Fairphone 5 / Android 15; the native app opened and rendered the setup-required screen. This is a launch check, not a configured household-flow test.
- Native Android `app:assembleRelease -PreactNativeArchitectures=arm64-v8a` passed, including a rebuild with commit `33bdd9b`, and produced a standalone APK signed with the generated local test key. After diagnosing and restarting an unresponsive adb service with no active clients, installation/update succeeded on Fairphone 5 / Android 15. The standalone app rendered its setup-required screen with Metro stopped and no adb reverse connection. This proves standalone launch and replacement APK installation, not configured household flows or preservation of real pending records during an update.
- `npm audit`: five moderate findings through Expo CLI/fingerprint glob/minimatch tooling, zero high/critical. No forced major-version remediation was applied.

## Hosted setup and live sign-in

Verified on 2026-11-07 against the selected hosted HouseSignal project:

- Supabase CLI 3.0.0 linked the checkout. A read-only preflight found empty app schemas; the dry run listed only migrations `202611070001` and `202611070002`. Both were applied in order, and remote migration history matches local history. No fixture/bootstrap SQL or seed data was applied.
- `delete-account` deployed as ACTIVE version 1 with both source files and `verify_jwt = false`. Live non-destructive probes returned GET 405 (`Use POST.`) and unauthenticated POST 401 (`Sign in again.`). Authenticated account deletion remains untested.
- All four public tables have RLS, membership-based SELECT policies, authenticated SELECT-only grants and no anonymous SELECT access. Anonymous/authenticated roles cannot use the private schema. Anonymous callers cannot execute any of the twelve `hs_*` functions; authenticated callers cannot execute the service-only account-deletion helper. Both immutable activity label columns are non-nullable.
- Only `public.households` is published to `supabase_realtime`. This verifies publication configuration, not cross-device event delivery.
- Gmail custom SMTP is saved. Google two-step verification is enabled, and its app password is saved in Supabase SMTP configuration and is not included in the app environment or Git. Both signup and returning-user email templates display `{{ .Token }}`; hosted email codes have six digits and a 600-second lifetime.
- A live new-account sign-in requested an email through the same `signInWithOtp({ email, options: { shouldCreateUser: true } })` contract as the app. The email arrived in the designated test inbox. Its received six-digit code succeeded with `verifyOtp({ email, token, type: 'email' })`, and `getUser()` confirmed the authenticated email identity. The authorized `hs_current_household` RPC succeeded and returned no household. The test session was signed out; no household data was created. This was a real hosted SDK test, not a native UI sign-in test.
- The ignored local `.env` contains only the public project URL and publishable key. A fresh standalone Android release build loaded those variables and passed (`BUILD SUCCESSFUL`, 568 actionable tasks). Updating the connected Fairphone 5 with `adb install -r` succeeded without clearing app data. Signing in through the rebuilt native UI remains a separate check.

Supabase flags Gmail as a personal-mail provider whose deliverability may vary. The observed inbox delivery proves this test path; delivery to a second household account and repeat sign-in remain part of the household exercise. CLI 3 currently accepts the local `auth.email.enable_signup` setting with a deprecation warning; migration to its replacement is not required for this deployment.

## Native iPhone build and launch

Verified on 2026-11-07 using a fresh Mac checkout of pushed commit `6957e8a`, then updated through `f2e995d`:

- The transferred Git bundle's SHA-256 matched on both computers, and the Mac checkout matched the pushed commit. Only the public Supabase URL and publishable key were supplied to its ignored app environment.
- macOS 27.2 / Xcode 27.2, Node 24.13.0 and CocoaPods 1.16.2 were available. Ruby 3.3.10 was selected per command without changing the Mac's global Ruby configuration. `npm ci`, iOS-only Expo prebuild and CocoaPods installation passed without changing the tracked dependency lockfile.
- `npm run check` passed on the Mac: TypeScript and 63 tests, zero failures.
- The connected iPhone 13 runs iOS 26.6.2, is paired over USB and has Developer Mode enabled. The owner selected their Personal Team for HouseSignal. The generated, ignored Xcode project uses that team with automatic signing.
- A native Release build with `CODE_SIGNING_ALLOWED=NO` passed. The output contains the native executable and production Hermes bundle with the hosted project URL; its bundle identifier is `dev.housesignal.app`, version `0.1.0`, minimum iOS `16.4`. This proves compilation and bundling, not an installable signed build or native behavior.
- Initial background builds stopped during provisioning (`User interaction is not allowed`) and then signing (`errSecInternalComponent`). Xcode created the Personal Team profile, and the owner approved the signing-key prompt during a build launched in the Mac's Terminal session. The signed Release build passed. No employer signing team was selected and no private signing key was exported.
- `codesign --verify --deep --strict` passed. The app signature, application identifier and embedded profile all match the selected Personal Team. The device-specific profile expires on 2026-11-14 at 12:19:14 UTC.
- `devicectl` installed the standalone app on iPhone 13. The first launch showed an Untrusted Developer prompt; after the owner trusted the developer on the iPhone, a real-device screenshot showed the configured Welcome home/email-code screen. This verifies native standalone presentation, not authenticated household use.
- The selected-choice accessibility fix in `bb4fc2b` adds a visible Selected label and native selected state to household setup and card choices. TypeScript and all 63 tests passed. Fresh Android and signed iOS Release builds passed. The iPhone update installed and launched successfully, with a running app process confirmed; the updated Android APK has not yet been installed because another task is using that device.
- A sign-in request from the existing Android native app delivered a fresh code to the designated inbox. Code entry was deferred when another task took control of Android. Neither native sign-in nor credential restoration is claimed from email arrival alone.
- A separate XCTest UI runner compiled and signed with the same Personal Team. It targets the installed Release app and has no app-build dependency. The initial attempt timed out before executing test methods while UI Automation was disabled; after the owner enabled that separate setting, the native inspection test passed.
- Native full-address typing exposed reordered characters in the controlled email input. Disabling correction/spell-check alone did not fix it. Authentication fields now keep a stable native initial value while `onChangeText` updates submitted form state; distinct email/code keys reset each field on mode changes. On `f2e995d`, the unchanged full-string typing assertion passed before the email request. Both native Release builds and all 63 tests passed with this change.
- The iPhone requested a new code for the exact designated test address, and that email arrived. With the owner's approval for temporary clipboard replacement, a native Paste action and Sign in reached authenticated setup. The temporary clipboard was cleared. This is a real native UI sign-in, separate from the earlier hosted SDK test.
- The portable runner in `tests/ios` passed three tests on the installed Release: screen inspection, native selected states and matching forms for Create/Join, and credential restoration after terminate/relaunch. The restoration check then tapped Reconnect and received the authenticated RPC success notice that no current household membership exists. This proves restored credentials can authorize a live request; it is not based only on cached UI. No household was created by these checks.
- A fourth portable native test passed against `f2e995d`: a single full-string entry in the setup name field remained exactly `HouseSignal Acceptance Tester`. The test discarded its temporary local draft by restarting the app and never submitted the household form. This checks that field on this device; it does not establish all card-editor input paths.
- The earlier local runner also passed the exact-email request and native-Paste sign-in stages. The tracked versions of those two stages compile but have not been rerun from a fresh unauthenticated state. The runner's Ruby generator passed syntax validation on the Mac; generated projects, logs, results and screenshots stay ignored.
- Build logs, result bundles, screenshots and the signed app remain in the Mac checkout's ignored `.local` directory. Shared household flows, native failure recovery and full accessibility acceptance remain unverified.

## Coverage and remaining acceptance

| Selected items | Source evidence | Remaining gate |
| --- | --- | --- |
| mobile-base, platforms, delivery | App, native packages/config, EAS profiles, Android development and standalone launches/install-update; Personal Team signed iPhone Release build/install/launch/update | Final household signing/distribution and updates with queued data |
| storage, household, isolation, invites | SQL/RLS/RPCs, membership limits, hashed expiring codes, throttling; passing PostgreSQL tests; deployed schema/grants and authenticated RPC verified | Hosted two-account isolation/invites and Realtime delivery |
| identity | Email OTP, SecureStore, expiry/recovery/cleanup; hosted SDK sign-in; real iPhone UI sign-in and credential restoration with an authenticated request | Android native sign-in; native failures/recovery; second-account delivery |
| reports, metadata, custom-cards, history | UI, bounded configs, server actor, separate times, stable immutable history labels | Shared two-phone exercise |
| corrections, replay, conflicts | Corrective records, receipts, lifecycle revisions, conflict history; passing database/concurrency tests | Device races and live convergence |
| sync-status, live-sync, offline | SQLite transactions, queue, foreground/network/Realtime/periodic pulls | Native process-kill/reconnect and live Realtime |
| freshness, dashboard | Explicit unknown/outdated labels and attribution | Device presentation and enlarged text |
| laundry, plants, trash, ai-templates | Lifecycle, presets, local proposals with confirmation | Device flow exercise |
| revoke, export, deletion | Membership recheck, cache cleanup/rejection, JSON export, deletion function | Native sharing, hosted admin deletion/reconnect |
| accessibility, device-tests | Labels, wrapping, announcements, noncolor choice labels; native Create/Join selected-state checks; regression suite and release checklist | VoiceOver/TalkBack, remaining card-choice presentation and full iPhone/Android standalone gate |

## Environment limits

A Fairphone 5 running Android 15 and an iPhone 13 running iOS 26.6.2 have standalone builds configured for the hosted backend. Personal Team signing, trust, standalone iPhone launch, native sign-in and credential restoration are verified. Android is temporarily in use by another task, so device input and the latest APK update are deferred until it is released. The selected Supabase project is deployed. Shared two-phone flows, actual Realtime delivery and the remaining native failure/recovery gates are unverified; [delivery](DELIVERY.md) lists the exercise.

One laundry transition per card may be pending; independent event reports remain queueable. Snapshots fetch all history before local pagination. OS sandbox/device encryption protects local records; additional database encryption is not implemented. Offline copies/exports cannot be remotely recalled.
