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

## iPhone build preparation

Verified on 2026-11-07 using a fresh Mac checkout of pushed commit `6957e8a`:

- The transferred Git bundle's SHA-256 matched on both computers, and the Mac checkout matched the pushed commit. Only the public Supabase URL and publishable key were supplied to its ignored app environment.
- macOS 27.2 / Xcode 27.2, Node 24.13.0 and CocoaPods 1.16.2 were available. Ruby 3.3.10 was selected per command without changing the Mac's global Ruby configuration. `npm ci`, iOS-only Expo prebuild and CocoaPods installation passed without changing the tracked dependency lockfile.
- `npm run check` passed on the Mac: TypeScript and 63 tests, zero failures.
- The connected iPhone 13 runs iOS 26.6.2, is paired over USB and has Developer Mode enabled. The owner selected their Personal Team for HouseSignal. The generated, ignored Xcode project uses that team with automatic signing.
- A native Release build with `CODE_SIGNING_ALLOWED=NO` passed. The output contains the native executable and production Hermes bundle with the hosted project URL; its bundle identifier is `dev.housesignal.app`, version `0.1.0`, minimum iOS `16.4`. This proves compilation and bundling, not an installable signed build or native behavior.
- The signed build stopped during provisioning with `User interaction is not allowed` and no matching development profile. The remote process runs in a background session. Interactive Xcode account/Keychain resolution remains necessary before retrying signing, installation and launch. No employer signing identity was selected and no private signing key was exported.
- Build logs, result bundles and the unsigned app remain in the Mac checkout's ignored `.local` directory. Native sign-in, credential persistence and household flows remain unverified on iPhone.

## Coverage and remaining acceptance

| Selected items | Source evidence | Remaining gate |
| --- | --- | --- |
| mobile-base, platforms, delivery | App, native packages/config, EAS profiles, Android development and standalone launches/install-update; native unsigned iPhone Release build | iPhone signing/install/launch; final household signing/distribution and updates with queued data |
| storage, household, isolation, invites | SQL/RLS/RPCs, membership limits, hashed expiring codes, throttling; passing PostgreSQL tests; deployed schema/grants and authenticated RPC verified | Hosted two-account isolation/invites and Realtime delivery |
| identity | Email OTP, SecureStore, expiry/recovery/cleanup; real email arrival and code verification via hosted SDK | Native sign-in/credential persistence/failures; second-account delivery and recovery |
| reports, metadata, custom-cards, history | UI, bounded configs, server actor, separate times, stable immutable history labels | Shared two-phone exercise |
| corrections, replay, conflicts | Corrective records, receipts, lifecycle revisions, conflict history; passing database/concurrency tests | Device races and live convergence |
| sync-status, live-sync, offline | SQLite transactions, queue, foreground/network/Realtime/periodic pulls | Native process-kill/reconnect and live Realtime |
| freshness, dashboard | Explicit unknown/outdated labels and attribution | Device presentation and enlarged text |
| laundry, plants, trash, ai-templates | Lifecycle, presets, local proposals with confirmation | Device flow exercise |
| revoke, export, deletion | Membership recheck, cache cleanup/rejection, JSON export, deletion function | Native sharing, hosted admin deletion/reconnect |
| accessibility, device-tests | Labels, wrapping, announcements, regression suite, release checklist | VoiceOver/TalkBack and full iPhone/Android standalone gate |

## Environment limits

A Fairphone 5 running Android 15 has the standalone build configured for the hosted backend. The connected Mac and iPhone now provide native build/device access; Personal Team provisioning is awaiting interactive Xcode resolution. The selected Supabase project is deployed and live email sign-in passed through the SDK. Native sign-in, two-phone flows and actual Realtime delivery remain unverified; [delivery](DELIVERY.md) lists the remaining exercise.

One laundry transition per card may be pending; independent event reports remain queueable. Snapshots fetch all history before local pagination. OS sandbox/device encryption protects local records; additional database encryption is not implemented. Offline copies/exports cannot be remotely recalled.
