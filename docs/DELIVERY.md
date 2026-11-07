# Private installation and updates

## Selected local route

The plan requires repeatable standalone installation and updates on the selected iPhone and Android phones. The selected iPhone route is the owner's existing Mac, Xcode account and Personal Team. Android uses a locally built APK. Both run without Metro. EAS is an optional future distribution route, not a prerequisite for these local builds; no EAS account, paid membership or new signing authority is created by the scripts.

Expo SDK 58 and native dependencies are locked in `package-lock.json`. Both identifiers are `dev.housesignal.app`; Android minimum API is 26 and iOS deployment target is 16.4. The verified devices are Fairphone 5 / Android 15 and iPhone 13 / iOS 26.6.2. These observations do not establish compatibility with every supported OS version.

Signed standalone builds, replacements, session retention and an Android update with queued reports have been exercised; see [verification](VERIFICATION.md). The wrappers below make the local steps explicit. Their complete build/install runs must be recorded separately before claiming that the wrappers themselves are verified end to end.

## Shared preparation

Use a clean, committed checkout of the intended source and the approved locked dependencies. Install those dependencies with `npm ci` when preparing a fresh checkout; the delivery scripts do not install npm packages or change dependency versions. Set only the public Supabase URL and publishable key in ignored `.env`. Reuse the deployed backend; an app update does not require migrations, fixture creation or account changes.

Both wrappers generate native projects without deleting existing native folders. They check that prebuild leaves `package.json` and `package-lock.json` unchanged, build a standalone Release, verify the resulting identity, and write artifacts under ignored `.local/delivery`. Every build requires an explicit increasing native build number. Build-only is the default; installation requires a separate flag and an explicit device identifier. Neither wrapper uninstalls apps or clears their data.

Each successful build produces a `manifest.json` with the source commit, package/build version, signing-certificate fingerprint and artifact hash. iOS also records the actual profile expiry. Keep manifests with their artifacts; never commit keystores, passwords, profiles, generated projects or build output. The scripts do not launch a native acceptance exercise or claim that installation proves retained-data behavior.

## Android: private signing before household use

The existing acceptance APK is signed with the public Expo template debug certificate. Its keystore was verified as byte-identical to the bundled Expo template. That identity supports the already tested development updates but is not an owner-held private signing key. [The Android wrapper](../scripts/delivery/android.ps1) rejects that certificate and Android debug identities before building.

The first private household build needs two separately authorized steps:

1. Provision an owner-held signing key in ignored `.local/signing`, with protected password storage and an owner-controlled backup/recovery plan. The wrapper only consumes an existing key; it never generates or exports one.
2. Replace the existing debug-signed installation once. Android cannot update it with a different signing certificate. Removing the old installation erases its local queue, cache and credentials, so confirm that its local state can be discarded first. This does not delete the backend account or household. The wrapper refuses a certificate mismatch and has no uninstall/replacement shortcut.

After that initial transition, retain the same package and private key for every update. Use PowerShell 7, the existing Android SDK/JDK 21, and the approved Node dependencies. For an existing owner-held key:

```powershell
./scripts/delivery/android.ps1 -VersionCode 5 `
  -Keystore .local/signing/house-signal.jks -KeyAlias house-signal
```

The script prompts with hidden password input; pressing Enter for the key password reuses the keystore password. Automated callers may supply `HS_ANDROID_STORE_PASSWORD` and `HS_ANDROID_KEY_PASSWORD` in their process environment. Do not put password literals in shell history or command arguments. Signing tools receive passwords only through their child-process environment; unrelated build processes do not inherit these inputs.

An already approved Windows CurrentUser DPAPI password file can replace the prompts:

```powershell
./scripts/delivery/android.ps1 -VersionCode 5 `
  -Keystore .local/signing/house-signal.jks -KeyAlias house-signal `
  -PasswordFile .local/signing/android-password.dpapi
```

This optional file contains a `ConvertFrom-SecureString` value created without an explicit encryption key. The wrapper decrypts it with `ConvertTo-SecureString`; it does not create or update the file. It supplies the same password for the store and key unless `HS_ANDROID_KEY_PASSWORD` is provided separately. The file must remain ignored and is tied to its Windows user and computer; it is not a portable password backup. Password-file creation and any backup location require their own authorization.

`-CheckSigningKeyOnly` validates an existing key without a build or device action. For a same-certificate update, add `-Install -Device 'DEVICE_SERIAL'` and choose a versionCode strictly greater than the installed version. The installed acceptance APK used versionCode 4; choose the next number from the actual installed app/build record, not from this example alone.

The wrapper applies the requested versionCode through [a Gradle override](../scripts/delivery/android-version.gradle), builds for the selected phone's `arm64-v8a` architecture, then signs a separate APK with the private key. It verifies the final signature, package, version and non-debuggable configuration. Before an update it reads the installed base APK, compares its signer/package/version, and only then uses `adb install -r`. A mismatch or downgrade stops the operation. It never uses uninstall, data-clear or downgrade flags.

Use only the verified `.local/delivery/android/.../HouseSignal.apk` and its manifest for private installation. The intermediate APK in `android/app/build` still uses the generated template's signing configuration and is not the private distribution artifact. After updating, verify native launch, sign-in and retained accepted/pending records. Keep the old signed artifact for diagnosis; do not downgrade over a newer local database.

## iPhone: existing Personal Team on the Mac

Use [the local iOS wrapper](../scripts/delivery/ios.sh) from the authorized Mac with Xcode, CocoaPods, Python 3 and the approved Node dependencies already installed. The verified toolchain used Xcode/macOS 27.2, Node 24.13.0, CocoaPods 1.16.2 and Ruby 3.3.10. Select that Ruby/CocoaPods environment in the shell when necessary; the wrapper does not change global tool versions or install gems.

The selected Personal Team must already be configured in Xcode, its signing key must be accessible in the owner's Keychain, and the paired iPhone must already be trusted and have Developer Mode enabled. Resolve Apple account or Keychain approval prompts in the owner's Mac session. No private signing key is exported. The hardware UDID is required; a CoreDevice UUID is a different identifier.

```bash
bash scripts/delivery/ios.sh \
  --team 'TEAM_ID' --device 'DEVICE_UDID' --build-number 2
```

The script runs iOS-only prebuild, `pod install`, and a signed Xcode Release build with the supplied existing team. It enables Xcode's provisioning updates so that team can renew its profile; it does not request registration of an additional device. It sets the explicit build number in the ignored generated Info.plist and verifies that number in the actual signed app.

Before installation, [the metadata checks](../scripts/delivery/ios_metadata.py) verify the bundle identifier, selected team in the profile and signed entitlements, the device's inclusion, an unexpired profile, and that the signing certificate belongs to that profile. Add `--install` to install on the specified device. The wrapper queries only HouseSignal's installed metadata, requires a strictly greater build number, installs with `devicectl`, and verifies the resulting installed version. iOS enforces update signing compatibility; the wrapper never removes an existing app to bypass it.

The artifact folder contains the signed `.app`, a zipped copy, and its build manifest. Build logs and device/provisioning metadata remain ignored. Use the `.app` for installation; preserve the same bundle identifier and team for replacements. Native sign-in and retained-data checks remain a separate step after an update.

Personal Team renewal is part of this selected route. The profile verified during acceptance expires on **2026-11-14 at 12:19:14 UTC**, seven days after issuance. Read each newly built artifact's `profileExpiresUtc`, renew/rebuild with the existing team before it expires, and reinstall without removing the app. The script refuses an already expired profile. See [Apple's Personal Team limits](https://developer.apple.com/help/account/basics/about-your-developer-account). This route depends on access to the Mac and signing account for renewal; it is not a permanent independent download link.

## Optional future distribution

`eas.json` retains development-client, internal-preview and production profiles. EAS Android APK distribution, iOS ad hoc distribution or TestFlight can be selected later if the household needs installation independent of this Mac/local workflow. Their account, signing, registered-device and possible membership requirements are separate decisions. No cloud build, membership purchase, EAS project or public-store release is required or performed by the local wrappers. Public-store release remains outside this implementation.

## Update and acceptance limits

No over-the-air updates are configured. Updates replace signed builds while preserving app identity and local storage; the local schema check refuses newer databases instead of silently downgrading them. An initial signing-key replacement is different from an ordinary update and must not be treated as a data-preserving install.

The plan's household-use gate also covers behavior beyond delivery. Record current results and remaining checks in [verification](VERIFICATION.md):

1. Create/join with two authorized adults; verify attribution, histories and convergence.
2. Record offline, kill/reopen, reconnect and retry a lost accepted response without a duplicate report.
3. Exercise corrections, competing laundry transitions, queued reports after removal, and deletion while another phone is offline.
4. Check invalid invitations, credential failure/recovery, sign-out cleanup, export contents/sharing and account-deletion effects.
5. Check clock/timezone changes, enlarged text, VoiceOver/TalkBack and essential controls/status throughout selected flows.
6. Repeat relevant checks on standalone signed builds with Metro stopped, including an update retaining pending reports.
