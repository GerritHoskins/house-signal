# Private installation and updates

## Delivered configuration

Expo SDK 58 and compatible native dependencies are locked in `package-lock.json`. Both app identifiers are `dev.housesignal.app`. Android minimum API is 26 (Android 8); iOS deployment target is 16.4. These are configuration values, not a claim of verified device compatibility. Android is the initial connected target.

`eas.json` defines development-client builds (Metro required), standalone internal preview builds (Android APK / iOS ad hoc), and production builds with version increments. Public-store release is not part of this implementation.

## Android

After setting up an EAS project/environment, run `eas build --platform android --profile preview`. Install the APK through the private build link or trusted local transfer. Android may require permission to install from that source. Preserve the application ID and signing key for updates; changing keys requires reinstalling and loses pending local data. Sync before updating and exercise an update without clearing app storage.

`npm run android` creates/installs a development build. Locally generated builds signed with Expo's debug keystore are verification artifacts, not a household release-signing strategy. The local Expo config plugin shortens Windows CMake object paths for native builds from this workspace.

## iPhone

The baseline route is EAS internal/ad hoc distribution to a registered household iPhone. It requires active Apple Developer membership, signing access, the device UDID, and a provisioning profile containing that device. Configure these in the account owner's workflow, then run `eas build --platform ios --profile preview` and install through its private build link.

Track actual certificate/profile expiry in Apple/EAS and renew/rebuild before expiry; a signed build is not a perpetual installation. TestFlight is an alternative requiring a separate distribution decision. No Apple account, certificate, device registration, EAS project or fee was created here.

## Backend and update prerequisites

Select the hosted Supabase project, region, service/retention policy and email delivery. Apply migrations and deploy `delete-account` following [backend setup](../supabase/README.md). Supply only `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the mobile build. Validate real Auth/RLS/Realtime over HTTPS with two test accounts before household data.

No over-the-air updates are configured. Updates replace signed builds while preserving app identity/local storage. The local schema check refuses newer databases instead of silently downgrading them.

## Required two-phone exercise

1. Install development builds on iPhone/Android; create a household and invite the second adult.
2. Record a custom event; verify attribution, separate times, and convergence.
3. Go offline, record, kill/reopen, reconnect, and retry through a lost response. Check one accepted event per deliberate action.
4. Exercise corrections, simultaneous laundry transitions, conflicts, removal with queued reports, and household deletion while the other phone is offline.
5. Check invalid invitations, account recovery, credential storage failures, sign-out cleanup, exports and account-deletion effects.
6. Change clock/timezone, enlarge text, use VoiceOver/TalkBack, and inspect all forms and confirmations. No camera, microphone or location permission should be requested.
7. Repeat on standalone preview builds with Metro stopped. Install an update with pending reports; record exact build/device/OS versions and outcomes in `VERIFICATION.md`.

References: [Expo internal distribution](https://docs.expo.dev/build/internal-distribution/) and [EAS build setup](https://docs.expo.dev/build/setup/).
