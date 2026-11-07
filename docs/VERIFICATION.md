# Implementation verification

Run date: 2026-11-07. Observed results are separate from the selected plan. Automated fixtures contain no real household data.

## Checks

- `npm run typecheck`: passed.
- `npm test`: 48 passing tests covering credentials (including interrupted cleanup and native UTF-8 boundaries), account-deletion request authorization/failure recovery, domain projections, real SQLite persistence/rollback/restart, replay, concurrent sync signals, expiry/revocation, conflicts, clock disagreement, and late-response fencing. Node 26.3.0 on Windows.
- `npx expo install --check`: installed versions match the SDK 58 compatibility map.
- `npx expo export --platform android --platform ios --output-dir .local/export`: both production Hermes bundles exported. A sandboxed compiler attempt failed; the same source passed with normal filesystem access.
- GitHub Actions provides isolated PostgreSQL 17 for SQL/concurrent-connection tests without additional npm packages. Initial migration application passed; an invalid SQL test-variable name was corrected and the suite is being rerun. Hosted Auth/Realtime are separate gates.
- Native Android `app:assembleDebug -PreactNativeArchitectures=arm64-v8a` passed after a reproducible CMake path-length configuration fix. APK installed successfully on Fairphone 5 / Android 15; the native app opened and rendered the setup-required screen. This is a launch check, not a configured household-flow test.
- `npm audit`: five moderate findings through Expo CLI/fingerprint glob/minimatch tooling, zero high/critical. No forced major-version remediation was applied.

## Coverage and remaining acceptance

| Selected items | Source evidence | Remaining gate |
| --- | --- | --- |
| mobile-base, platforms, delivery | App, native packages/config, EAS profiles, delivery instructions | Native launches, signed standalone installations/updates on both phones |
| storage, household, isolation, invites | SQL/RLS/RPCs, membership limits, hashed expiring codes, throttling | SQL/concurrency execution; hosted transport/Auth/Realtime |
| identity | Email OTP, SecureStore, expiry/recovery/cleanup | Native credential failures/persistence; real email delivery |
| reports, metadata, custom-cards, history | UI, bounded configs, server actor, separate times, stable history | Shared two-phone exercise |
| corrections, replay, conflicts | Corrective records, receipts, lifecycle revisions, conflict history | SQL execution and device races |
| sync-status, live-sync, offline | SQLite transactions, queue, foreground/network/Realtime/periodic pulls | Native process-kill/reconnect and live Realtime |
| freshness, dashboard | Explicit unknown/outdated labels and attribution | Device presentation and enlarged text |
| laundry, plants, trash, ai-templates | Lifecycle, presets, local proposals with confirmation | Device flow exercise |
| revoke, export, deletion | Membership recheck, cache cleanup/rejection, JSON export, deletion function | Native sharing, hosted admin deletion/reconnect |
| accessibility, device-tests | Labels, wrapping, announcements, regression suite, release checklist | VoiceOver/TalkBack and full iPhone/Android standalone gate |

## Environment limits

A Fairphone 5 running Android 15 is connected. No iPhone or Apple signing/build access was supplied. No Supabase project/environment was supplied or provisioned. Code/local tests do not establish the complete household-use gate; [delivery](DELIVERY.md) lists the remaining exercise.

One laundry transition per card may be pending; independent event reports remain queueable. Snapshots fetch all history before local pagination. OS sandbox/device encryption protects local records; additional database encryption is not implemented. Offline copies/exports cannot be remotely recalled.
