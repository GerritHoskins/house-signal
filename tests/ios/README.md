# Native iPhone smoke tests

These XCTest UI tests control the already installed `dev.housesignal.app` Release build. The standalone runner has no app target, app dependency, CocoaPods integration, or npm dependency. Its Debug configuration does not rebuild the app. The generated project references the tracked Swift source directly.

Use an authorized test account without household membership. Tests never sign out, clear app data, join a household, or delete anything. Requesting a code sends a real email; the Paste test signs in. The separately opted-in `testCreateDisposableHousehold` creates a real hosted household using fixed synthetic names; the other methods do not submit household setup. Run methods individually, not the entire suite or parallel tests.

## Prerequisites

- A Mac with Xcode, Ruby, and the existing `xcodeproj` gem; a paired, unlocked iPhone with Developer Mode enabled and HouseSignal installed/trusted.
- On the iPhone, enable **Settings > Developer > Enable UI Automation**. The first native runner attempt failed because this separate setting was disabled; Developer Mode alone was insufficient.
- Signing access for the runner. A Personal Team can work but may require interactive automatic provisioning and trusting its profile. The runner normally uses `dev.housesignal.smokeuitests.xctrunner`; check the generated product for its actual identifier. Personal Team expiry and installed-app limits still apply; do not remove unrelated apps to make room.
- English system Paste/Allow Paste labels for the current harness. Stop and adapt observed labels if the device uses another language.

From the repository root, supply local configuration (never an OTP):

```sh
export HS_DEVELOPMENT_TEAM='YOUR_TEAM_ID'
export HS_SMOKE_EMAIL='YOUR_AUTHORIZED_TEST_EMAIL'
export HS_DEVICE_ID='YOUR_CONNECTED_IPHONE_ID'
ruby tests/ios/generate.rb
```

If the existing gem belongs to an rbenv installation, invoke the generator through that installed Ruby, for example `rbenv exec ruby tests/ios/generate.rb`, with the appropriate existing `RBENV_VERSION`. Do not install or change gems just to run the generator.

Generation overwrites only its own `.local/ios-smoke` project/scheme. Team and email are required environment variables; they are written only into ignored generated configuration. Regenerate if those values change. Do not put credentials or email codes into the scheme.

## Run one method

Choose a new result path for each run. Keep the project, DerivedData, result bundles, screenshots, and logs in ignored `.local`:

```sh
HS_SMOKE_RUN="$(date +%Y%m%d-%H%M%S)"
xcodebuild test \
  -project .local/ios-smoke/HouseSignalSmoke.xcodeproj \
  -scheme HouseSignalSmoke -configuration Debug \
  -destination "platform=iOS,id=$HS_DEVICE_ID" \
  -derivedDataPath .local/ios-smoke-derived \
  -resultBundlePath ".local/ios-smoke-$HS_SMOKE_RUN.xcresult" \
  -parallel-testing-enabled NO \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  -only-testing:HouseSignalSmokeUITests/HouseSignalSmokeTests/testInspect
```

Replace the method suffix for each separately run stage:

| Method | Preconditions and evidence |
| --- | --- |
| `testInspect` | Opens the installed app and captures a recognized stable screen. Explicit screenshots are skipped on code entry. |
| `testRequestEmailCode` | Starts on Welcome home, terminates/relaunches to reset the unauthenticated form, types the full address once and Return, then requires exact field equality **before** scrolling or sending. This is the native regression for reordered iPhone input; do not replace it with paste, slower per-character typing, or a relaxed comparison. |
| `testPasteEmailCode` | Requires the still-open code-entry form and a fresh code on the phone clipboard. Uses native Paste, optionally Allow Paste, the Email code label to dismiss the keyboard, and Sign in. Expects authenticated setup. The menu fallback needs native verification on the current device. |
| `testRestoredSessionReconnect` | Requires authenticated setup. Terminates/relaunches, checks recovery UI is absent, and performs the authenticated membership RPC via Reconnect. A cached screen alone is insufficient evidence. |
| `testSetupDraftTyping` | Requires authenticated setup. Restarts to obtain an empty local draft, types the complete synthetic display name once and Return, and checks exact equality. Restarts again to discard the draft without submitting the household form. |
| `testSetupAccessibilityAudit` | Requires authenticated setup and iOS 17+. Runs Apple's unfiltered accessibility audit at the top and bottom of both Create and Join forms, then restores the default form. Does not submit either form or activate account controls. A passing static audit does not establish VoiceOver speech or complete screen-reader usability. |
| `testCreateJoinSelection` | Requires authenticated setup. Checks native accessibility selected states and the corresponding fields for both choices; captures their visible Selected labels. Restores Create without submitting either form. |
| `testCreateDisposableHousehold` | Requires explicit authorization for a disposable hosted fixture, generated `HS_ALLOW_HOSTED_TEST_WRITES=1`, and authenticated setup matching `HS_SMOKE_EMAIL`. Restarts, types `Acceptance Owner` once and Return, checks exact native equality, then replaces the untouched `Our home` draft with `HouseSignal acceptance test` and checks exact equality before submitting. Requires the named household dashboard after creation. Creates hosted data; performs no cleanup. |

The request and Paste stages use `activate()` to preserve the existing process between runs. If XCTest/device behavior terminates the app between these stages, stop and inspect the state; do not blindly request additional emails. The request test deliberately refuses an authenticated screen and never signs out to manufacture its starting state.

## Opt in to disposable household creation

Run `testCreateDisposableHousehold` only after authorization to create the synthetic fixture for the configured account and backend. The account must have no household membership. Use the fixed synthetic owner name `Acceptance Owner` and household name `HouseSignal acceptance test`; do not use this method to create a real household. The environment flag is an execution guard, not authorization by itself.

Generate the runner with the opt-in, then run only `testCreateDisposableHousehold` using the command above:

```sh
HS_ALLOW_HOSTED_TEST_WRITES=1 ruby tests/ios/generate.rb
```

The generator stores the opt-in in the ignored scheme. Merely unsetting the shell variable does not remove it from an existing scheme. After this method, regenerate without the flag before returning to the ordinary smoke checks:

```sh
unset HS_ALLOW_HOSTED_TEST_WRITES
ruby tests/ios/generate.rb
```

An exact-text failure before the create tap prevents submission. A failure after that tap may still have created the household: inspect current membership before retrying. Record the created fixture's household ID and arrange cleanup restricted to that ID; the harness never deletes it or the owner account. Do not weaken the full-string typing assertions, substitute paste, or introduce slower character-at-a-time entry to make this regression pass.

## Short-lived code handling

Supply the fresh code to `xcrun devicectl device pasteboard copy --device "$HS_DEVICE_ID" --quiet` through protected stdin, not a command argument, shell-history literal, environment variable, generated source, log, or XCTest `typeText` call. The verified command used the default `general` pasteboard. `--device-pasteboard <name>` selects a named device pasteboard; it is not a local-only or Handoff privacy setting.

Keep the app on code entry, run only the Paste stage, and clear the phone clipboard immediately afterward using the same command with empty stdin, including after a failed run. Never print or dump the clipboard to verify it.

The harness does not explicitly read, print, attach, or screenshot a code value. XCTest/system diagnostics may still capture UI state on failure, so treat local result bundles as sensitive and do not publish them. Screenshots after authentication may show the authorized email address. This is not a guarantee of secret-free system diagnostics.

Passing these methods establishes only the observed native paths. It does not prove two-phone convergence, offline queued-write survival, account deletion, invitations, update preservation, VoiceOver/TalkBack usability, or all household flows. Record the tested app commit, device/OS, method, and actual result separately.
