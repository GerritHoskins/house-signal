# Native iPhone smoke tests

These XCTest UI tests control the already installed `dev.housesignal.app` Release build. The standalone runner has no app target, app dependency, CocoaPods integration, or npm dependency. Its Debug configuration does not rebuild the app. The generated project references the tracked Swift source directly.

Use an authorized test account in each method's stated starting state. Sign-in/setup checks require no household membership; household checks require the already-created synthetic fixture. The harness does not sign out, join a household, or delete accounts. Requesting a code sends a real email; the Paste test signs in. Separately opted-in methods create the test household/cards, report or correct synthetic activities, remove the synthetic member, or delete the test household and its local copy. The draft regression never confirms a card. Run methods individually, not the entire suite or parallel tests.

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
  -collect-test-diagnostics never \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  -only-testing:HouseSignalSmokeUITests/HouseSignalSmokeTests/testInspect
```

Replace the method suffix for each separately run stage:

| Method | Preconditions and evidence |
| --- | --- |
| `testInspect` | Opens the installed app and captures a recognized stable screen. Explicit screenshots are skipped on code entry. |
| `testInspectConnectivitySettings` | Read-only Settings navigation for deriving the actual offline-test controls. Uses exact public labels independent of table cells, including the nonbreaking-hyphen Wi-Fi variant; confirms pages by their public title or switch. Logs only allowlisted label counts, Boolean switch values and public cellular setup labels; attaches cropped switch screenshots. Never taps a switch, setup/SIM choice or unknown control, and never dumps a full Settings hierarchy or explicitly captures an account/network page. An unexposed cellular baseline is reported without guessing. Returns to HouseSignal; when starting in H2, verifies the original accepted last-done report and configured primary identity through read-only household settings, then returns to its dashboard. |
| `testNativeStoragePrepareRestart` | Requires the separately installed temporary `tests/native` entry, exact Native integration tests heading, synthetic-only description and fresh Ready message. Taps the unique Run tests once; waits at most 60 seconds for all seven exact PASS rows and the exact Restart required message. Leaves its test-only checkpoint intact. Never runs from the normal household UI or presses cleanup automatically. |
| `testNativeStorageCompleteAfterRestart` | Requires that exact seven-check checkpoint before touching the process. Terminates the app, verifies native `.notRunning`, relaunches, and requires the persisted checkpoint. Taps Run tests once and waits at most 60 seconds for all eight exact PASS rows plus the exact cleanup PASS message. This verifies an OS process restart, not merely a new JS runtime. Uses only the isolated native harness; no hosted-test opt-in, network operation or real account action. |
| `testRequestEmailCode` | Starts on Welcome home, terminates/relaunches to reset the unauthenticated form, types the full address once and Return, then requires exact field equality **before** scrolling or sending. This is the native regression for reordered iPhone input; do not replace it with paste, slower per-character typing, or a relaxed comparison. |
| `testPasteEmailCode` | Requires the still-open code-entry form and a fresh code on the phone clipboard. Uses native Paste, optionally Allow Paste, the Email code label to dismiss the keyboard, and Sign in. Expects authenticated setup. The menu fallback needs native verification on the current device. |
| `testRestoredSessionReconnect` | Requires authenticated setup. Terminates/relaunches, checks recovery UI is absent, and performs the authenticated membership RPC via Reconnect. A cached screen alone is insufficient evidence. |
| `testReconnectDisposableHousehold` | Read-only reconnect from authenticated setup matching `HS_SMOKE_EMAIL` to the exact existing synthetic household. Does not create or join a household. Do not run from an already loaded dashboard; this method has not been recorded as a native pass. |
| `testSetupDraftTyping` | Requires authenticated setup. Restarts to obtain an empty local draft, types the complete synthetic display name once and Return, and checks exact equality. Restarts again to discard the draft without submitting the household form. |
| `testSetupAccessibilityAudit` | Requires authenticated setup and iOS 17+. Runs Apple's unfiltered accessibility audit at the top and bottom of both Create and Join forms, then restores the default form. Does not submit either form or activate account controls. A passing static audit does not establish VoiceOver speech or complete screen-reader usability. |
| `testCreateJoinSelection` | Requires authenticated setup. Checks native accessibility selected states and the corresponding fields for both choices; captures their visible Selected labels. Restores Create without submitting either form. |
| `testCreateDisposableHousehold` | Requires explicit authorization for a disposable hosted fixture, generated `HS_ALLOW_HOSTED_TEST_WRITES=1`, and authenticated setup matching `HS_SMOKE_EMAIL`. Restarts, types `Acceptance Owner` once and Return, checks exact native equality, then replaces the untouched `Our home` draft with `HouseSignal acceptance test` and checks exact equality before submitting. Requires the named household dashboard after creation. Creates hosted data; performs no cleanup. |
| `testCardDraftPresetTyping` | Requires the empty `HouseSignal acceptance test` dashboard with no queued card changes. Opens Add card, asserts exact whole-string native name/action/hours input, checks Plants and same-preset resets while preserving the activity description, then checks supported Plants and excluded dog-walking suggestions. Never confirms a card, accepts a suggestion, or records activity. Returns through Back to household, including a guarded cleanup attempt after thrown failures, and requires the dashboard to remain empty. No hosted-write opt-in is needed. |
| `testCreateAcceptanceEventCard` | Requires hosted-write opt-in, the configured primary identity, and the empty synthetic household. Types and checks `Acceptance event` and `Report acceptance event`, retains Event semantics, confirms the card, then requires its history to have no reports and returns to the dashboard. |
| `testCreateAcceptancePlantsCard` | Requires hosted-write opt-in, configured primary identity, and the synthetic household without a Plants card or queued Plants change. Uses the typed activity description, Suggest a card, and Use Plants as a starting point before confirming. Checks the resulting card has no reports and returns to the dashboard. |
| `testCreateAcceptanceLaundryCard` | Requires the same write/identity/household guards and no Laundry card or queued Laundry change. Selects the Laundry preset, confirms its fixed name with no custom action field, checks no reports, and returns to the dashboard. |
| `testCreateAcceptanceRecyclingCard` | Requires the same write/identity/household guards and no Recycling card or queued Recycling change. Selects Trash / recycling, confirms Recycling / Report taken out, checks no reports, and returns to the dashboard. |
| `testReportAcceptanceEvent` | Requires the common report guard below and empty shared history for Acceptance event, with no phone-only operation. Taps Report acceptance event once, requires accepted owner attribution, and returns to the dashboard. Run before any other event report if using the withdrawal method. |
| `testWithdrawNewestAcceptanceEvent` | Requires the initial accepted Acceptance Owner event, the sole withdrawable report, no phone-only operation, and no previous correction. Verifies the exact owner/card/action reference and correction dialog, confirms once, then requires the retained original, accepted correction, and withdrawal reference. Run before Android/member event reports. |
| `testStartAcceptanceLaundry` | Requires empty Laundry history and the accepted dashboard phase No active laundry cycle reported. Reports started once, checks accepted owner attribution, and requires Cycle completion has not been reported. |
| `testFinishAcceptanceLaundry` | Requires the accepted dashboard action Laundry started and phase Cycle completion has not been reported, plus its accepted history. Reports finished once and requires Removal has not been reported. Previously shared conflicting attempts may remain in history. |
| `testRemoveAcceptanceLaundry` | Requires accepted Cycle finished and Removal has not been reported. Records one explicit laundry-removal report and requires Last cycle was reported removed. |
| `testStartNextAcceptanceLaundry` | Requires accepted Laundry removed and Last cycle was reported removed. Starts the next cycle once and requires Cycle completion has not been reported. Existing cycle history is required and preserved; this method does not require empty history. |
| `testInspectRecyclingHistory` | Read-only inspection of the Recycling fixture through the common report guard, including its opt-in flag. Requires No shared reports yet, captures that history, and returns to the dashboard. Run before adding any Recycling activity. |
| `testRemoveAcceptanceMember` | Requires the common report guard, 2 of 2 members, and exact owner/member names in settings. Verifies the Remove Acceptance Member dialog and consequence text, confirms once, and checks member absence, retained owner/household, and 1 of 2 members. Ends membership while preserving accounts and shared history. |
| `testInspectDeletedMemberEvent` | Read-only inspection after separately authorized secondary-account deletion, while the household still exists. Uses the common report guard; requires accepted Acceptance event history, no phone-only operation, and By Deleted member · Human report. Captures the anonymous attribution and returns to the dashboard. It does not delete the account. |
| `testDeleteAcceptanceHousehold` | Final, explicitly authorized fixture cleanup. Rechecks the configured primary, exact fixture and owner status; validates the exact household-deletion dialog/body; and confirms Delete household once. Requires the success notice and authenticated setup showing the retained primary identity, with no active fixture dashboard. Does not activate Delete my account or Sign out. |

The request and Paste stages use `activate()` to preserve the existing process between runs. If XCTest/device behavior terminates the app between these stages, stop and inspect the state; do not blindly request additional emails. The request test deliberately refuses an authenticated screen and never signs out to manufacture its starting state.

## Opt in to disposable fixture writes

Run `testCreateDisposableHousehold` only after authorization to create the synthetic fixture for the configured account and backend. The account must have no household membership. Use the fixed synthetic owner name `Acceptance Owner` and household name `HouseSignal acceptance test`; do not use this method to create a real household. The environment flag is an execution guard, not authorization by itself.

Card-creation methods require the exact `HouseSignal acceptance test` dashboard and verify `HS_SMOKE_EMAIL` through the read-only Household settings screen. Run the local-only draft regression before creating cards, then run the event-card method before the three preset-card methods. Each creation method refuses an already-present named card or its queued change. These methods create cards only; none deliberately records an activity.

Report, correction, history-inspection, and lifecycle methods share `authorizedAcceptanceReportDashboard`: `HS_ALLOW_HOSTED_TEST_WRITES=1`, no open dialog or recovery UI, the exact synthetic household, `HS_SMOKE_EMAIL` matching the signed-in person, `Acceptance Owner (you)`, and an idle Connected dashboard displaying an accepted snapshot without pending or queued card changes. Read-only household-history inspections also require this flag because they reuse that guard; they do not write records. The explicit H2 offline-queue stage instead requires Offline copy, a disabled Sync now control and no existing pending changes. Target buttons must be unique. Correction and destructive confirmations must match the expected topic and message; mismatched dialogs remain unconfirmed for inspection.

Generate the runner with the opt-in, then run exactly one authorized method using the command above:

```sh
HS_ALLOW_HOSTED_TEST_WRITES=1 ruby tests/ios/generate.rb
```

The generator stores the opt-in in the ignored scheme. Merely unsetting the shell variable does not remove it from an existing scheme. After this method, regenerate without the flag before returning to the ordinary smoke checks:

```sh
unset HS_ALLOW_HOSTED_TEST_WRITES
ruby tests/ios/generate.rb
```

These methods are conditional checkpoints, not a suite to run in sequence without inspecting state. Reports make one deliberate tap with no retry or fallback write. Before each write, verify the exact synthetic household/account and the expected card, phase, report target, or member with scoped backend reads. Afterward, verify operation counts, actors, revisions, correction targets, and authorization/deletion effects independently. Never publish fixture identifiers or credentials in tracked test configuration.

An exact-text failure before a create tap prevents submission. A failure after any report tap or confirmation may still have committed the operation: inspect current membership, named cards, receipts, and history before retrying. Returning to the dashboard does not roll back a creation, report, correction, or member removal. Preserve the full-string typing assertions; do not substitute paste, slower character-at-a-time entry, or relaxed comparisons.

Removal and deletion are separately authorized phases. `testRemoveAcceptanceMember` removes only the named secondary membership and leaves the household and both accounts intact. Rejoining or deleting the secondary account is outside this harness. If checking anonymous attribution, run `testInspectDeletedMemberEvent` after secondary-account deletion and before household deletion. Run `testDeleteAcceptanceHousehold` only after all tests needing that household and the scoped fixture-ID preflight are complete; it permanently deletes that household's shared records and clears the owner's local household copy. The primary account remains signed in. Existing exports and offline copies require separate verification/cleanup; inspect the other phone after reconnect. No method automatically undoes hosted writes or deletes either account.

## Focused H2 history and correction stages

These methods are prepared coverage, not recorded native passes. H2 is a separately authorized disposable household with the same fixed display name and owner; scoped backend preflight must select the actual H2 identifier before any write. No identifier or credential is embedded in the harness. Run exactly one method at a time, inspecting outcomes before continuing. All seven methods below require the hosted-test opt-in and configured primary identity, including the read-only stages.

| Method | Exact starting state and action |
| --- | --- |
| `testReportAcceptanceLastDone` | The existing custom last-done card is `Acceptance last done`, action `Report done`, freshness interval 1 hour, with empty shared history. Reports once and requires an accepted owner report. Does not create the card. |
| `testEditAcceptanceLastDone` | Online iPhone only, after the supervisor confirms one original report is queued on offline Android. Requires the exact primary/H2, one accepted original report, no local operation, original card/action and one-hour freshness. Uses native Select All and whole-string typing to set `Acceptance last done revised` / `Updated completion`, leaves freshness/kind unchanged, and taps Save card changes exactly once. Requires accepted configuration, unchanged original report labels/count, reopens the saved fields for readback without saving, and returns to the dashboard. Never records an activity. |
| `testQueueAcceptanceLastDoneOffline` | Retained helper, not used by the selected Android-offline/iPhone-online sequence. Requires the original card, exactly one uncorrected accepted owner report, Offline copy and no local operation; taps Report done once and requires the pending original labels with correction disabled. Does not change network settings. A Personal Team runner may not launch offline, so do not disconnect iPhone to manufacture this method's precondition. |
| `testInspectStaleLastDoneRejection` | After the other phone changes the name to `Acceptance last done revised` and action to `Updated completion`, the supervisor restores iPhone connectivity. Requires an idle Connected snapshot and one rejected change, the exact `Card action changed. Refresh before recording again.` reason, preserved queued original labels, and the original accepted report/card-name attribution. No accepted Updated completion report may exist yet. Reads only. |
| `testWithdrawLatestAcceptanceLaundryFinish` | Laundry contains the two uncorrected owner transitions started → finished, no removal, correction, conflict or local operation, and only the latest transition offers withdrawal. Checks the exact finished-report dialog and confirms once. Requires the retained original plus correction reference, then dashboard rollback to started and Report cycle finished. |
| `testInspectAcceptanceLaundryUndo` | Reads the accepted started phase after a finish withdrawal, its retained started/finished records, and the corrective reference. Can inspect a correction received from the other phone; this one-device result alone does not prove two-phone convergence. |
| `testInspectAcceptanceHistoryPagination` | The revised last-done card has exactly 21 accepted uncorrected reports: the original Report done plus 20 newer Updated completion reports. Requires exactly 20 rendered withdraw controls and the older-history button while the original report is absent; expands the one remaining entry and requires all 21 controls, the original name/action, and no additional page. No report or fixture is created. Scrolling is bounded to 30 gestures in each direction. |

For the selected stale-configuration sequence, keep iPhone online. After the original accepted report, the supervisor disconnects Android and records exactly one original report there, verifies its pending labels, then runs `testEditAcceptanceLastDone` on iPhone once. Leave the one-hour interval unchanged and do not record an updated activity. The supervisor restores Android connectivity and verifies its rejected local operation and preserved original labels there. `testInspectStaleLastDoneRejection` remains an iPhone helper for a local rejected operation; it cannot inspect Android's private queue. A stale non-laundry report becomes a **rejected local operation**, not a shared laundry conflict. Independently verify that accepted activity remains at one and that the old queued operation received a rejected receipt; native labels alone are not the server-count oracle. The rejection is intentionally retained for review.

Standalone iPhone network-changing methods were removed: after an observed successful disconnect, the next separately launched Personal Team test runner was blocked by developer-certificate trust while offline, before any report test started. Do not use separate XCTest invocations to disconnect then control this iPhone. `testInspectConnectivitySettings` remains read-only. For supervised runs, `-collect-test-diagnostics never` avoids automatic failure sysdiagnose collection; retain the ordinary log, result bundle and explicit cropped attachments.

Laundry is initially absent from H2. Reuse `testCreateAcceptanceLaundryCard` once, then the existing `testStartAcceptanceLaundry` and `testFinishAcceptanceLaundry` once each before the new withdrawal method. Their existing-card/history/phase preconditions prevent blind reruns. Verify the other phone's rolled-back phase and the backend correction target/cycle separately. The read-only undo method does not create prerequisite reports or compensate for a failed stage.

Only after the stale-rejection inspection, the supervisor may seed the 20 distinct newer last-done reports through separately authorized, H2/card-scoped operations. Check the exact 21-record total and immutable labels before running pagination. Do not create another original report, rename the card again, or add corrections to manufacture a passing fixture. The one stale rejected queue entry may remain: it is separate from shared history and does not count toward 21. The harness never loops over report taps to bulk-fill history.

## Isolated native storage checks

The two native-storage methods apply only to the temporary [native integration entry](../native/README.md), whose synthetic service/database ownership and cleanup rules are separate from household acceptance. Installing that entry and later restoring the normal production entry remain external, explicitly selected build steps. Run prepare and complete as separate methods; inspect failures instead of rerunning or cleaning a checkpoint automatically. These methods do not change connectivity or ordinary application settings. Passing them would demonstrate the harness's injected-failure boundaries, not a physical Keychain/Keystore fault or real hosted credential expiry. Their native results must be recorded after execution; adding the methods does not establish a pass.

## Short-lived code handling

Supply the fresh code to `xcrun devicectl device pasteboard copy --device "$HS_DEVICE_ID" --quiet` through protected stdin, not a command argument, shell-history literal, environment variable, generated source, log, or XCTest `typeText` call. The verified command used the default `general` pasteboard. `--device-pasteboard <name>` selects a named device pasteboard; it is not a local-only or Handoff privacy setting.

Keep the app on code entry, run only the Paste stage, and clear the phone clipboard immediately afterward using the same command with empty stdin, including after a failed run. Never print or dump the clipboard to verify it.

The harness does not explicitly read, print, attach, or screenshot a code value. XCTest/system diagnostics may still capture UI state on failure, so treat local result bundles as sensitive and do not publish them. Screenshots after authentication may show the authorized email address. This is not a guarantee of secret-free system diagnostics.

Passing these methods establishes only the observed native paths. It does not prove two-phone convergence, offline queued-write survival, account deletion, invitations, update preservation, VoiceOver/TalkBack usability, or all household flows. Record the tested app commit, device/OS, method, and actual result separately.
