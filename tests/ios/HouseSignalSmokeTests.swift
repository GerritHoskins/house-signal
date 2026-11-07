import XCTest

final class HouseSignalSmokeTests: XCTestCase {
    private enum SmokeFailure: Error {
        case prerequisite(String)
    }

    private func require(_ condition: Bool, _ message: String) throws {
        guard condition else { throw SmokeFailure.prerequisite(message) }
    }

    @MainActor
    private func waitUntil(_ timeout: TimeInterval = 20, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        } while Date() < deadline
        return condition()
    }

    @MainActor
    private func existingApp() throws -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.housesignal.app")
        app.activate()
        try require(app.wait(for: .runningForeground, timeout: 20), "HouseSignal did not reach the foreground.")
        return app
    }

    @MainActor
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) throws {
        try require(element.waitForExistence(timeout: 20), "Expected control is absent.")
        for _ in 0..<4 {
            if element.isHittable { return }
            let scroll = app.scrollViews.firstMatch
            if scroll.exists { scroll.swipeUp(velocity: .slow) } else { app.swipeUp() }
        }
        try require(element.isHittable, "Expected control is not tappable.")
    }

    @MainActor
    private func safeScreenshot(_ app: XCUIApplication, name: String) throws {
        guard !app.textFields["Email code"].exists else {
            throw XCTSkip("Code-entry screen: explicit screenshot omitted.")
        }
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func requireSignedInSetup(_ app: XCUIApplication) throws {
        try require(
            app.buttons["Reconnect to an existing household"].waitForExistence(timeout: 30),
            "Expected a signed-in account without a household."
        )
        try require(!app.staticTexts["Reconnect your account"].exists, "Account requires authentication.")
        try require(!app.buttons["Clear damaged sign-in data"].exists, "Credential recovery is required.")
    }

    @MainActor
    func testReconnectDisposableHousehold() throws {
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(email.contains("@"), "Configure the authorized primary identity.")
        let app = try existingApp()
        try requireSignedInSetup(app)
        try require(acceptanceText("Signed in as \(email). Joining shares household reports with the other member.", in: app).exists,
            "Reconnect requires the configured primary identity.")
        let reconnect = app.buttons["Reconnect to an existing household"]
        try reveal(reconnect, in: app)
        try require(reconnect.isEnabled, "Reconnect is unavailable.")
        reconnect.tap()
        try require(acceptanceText("A glance at home.", in: app).waitForExistence(timeout: 30), "The existing household did not load.")
        try require(acceptanceText("HouseSignal acceptance test", in: app).exists, "Reconnect returned an unexpected household.")
    }

    @MainActor
    func testInspectConnectivitySettings() throws {
        let houseSignal = try existingApp()
        let startedInAcceptanceHousehold = acceptanceText("HouseSignal acceptance test", in: houseSignal).exists
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        defer { houseSignal.activate() }
        settings.activate()
        try require(settings.wait(for: .runningForeground, timeout: 20), "Settings did not open.")
        let wifiLabels = ["Wi-Fi", "Wi‑Fi", "Wi–Fi"]
        let cellularLabels = ["Mobile Service", "Cellular", "Mobile Data"]

        @MainActor func inspectPublicControlCounts() {
            for label in ["Airplane Mode", "Aeroplane Mode"] + wifiLabels + cellularLabels + ["Cellular Data"] {
                let exact = NSPredicate(format: "label == %@", label)
                print("Connectivity inspection: known label \(label): texts=\(settings.staticTexts.matching(exact).count), buttons=\(settings.buttons.matching(exact).count), cells=\(settings.cells.matching(exact).count), switches=\(settings.switches.matching(exact).count)")
            }
        }

        @MainActor func publicNavigationLabel(_ labels: [String]) -> XCUIElement? {
            for label in labels {
                let texts = settings.staticTexts.matching(NSPredicate(format: "label == %@", label))
                if texts.count == 1 && texts.firstMatch.isHittable { return texts.firstMatch }
                let buttons = settings.buttons.matching(NSPredicate(format: "label == %@", label))
                if buttons.count == 1 && buttons.firstMatch.isHittable && buttons.firstMatch.switches.count == 0 { return buttons.firstMatch }
            }
            return nil
        }

        @MainActor func settingsRoot() throws {
            let knownBackLabels = ["Settings", "Back", "General", "Accessibility", "Developer", "Privacy & Security", "Display & Text Size", "VoiceOver", "Larger Text", "Wi-Fi", "Mobile Service", "Cellular", "Mobile Data"]
            for _ in 0..<8 {
                if settings.navigationBars["Settings"].exists {
                    for _ in 0..<4 {
                        if publicNavigationLabel(wifiLabels) != nil { return }
                        settings.swipeDown(velocity: .slow)
                    }
                    inspectPublicControlCounts()
                    try require(publicNavigationLabel(wifiLabels) != nil, "The public Wi-Fi navigation label is not reachable.")
                    return
                }
                let back = settings.navigationBars.buttons.matching(NSPredicate(format: "label IN %@", knownBackLabels)).firstMatch
                try require(back.exists && back.isHittable, "Settings is on an unsupported navigation page; no unknown control was tapped.")
                back.tap() // Navigation only; never a settings switch or choice.
            }
            throw SmokeFailure.prerequisite("Settings root did not appear after bounded navigation.")
        }

        @MainActor func inspectSwitch(_ label: String) throws -> Bool {
            let controls = settings.switches.matching(NSPredicate(format: "label == %@", label))
            guard controls.firstMatch.exists else {
                print("Connectivity inspection: \(label) switch is not exposed on this page.")
                return false
            }
            try require(controls.count == 1, "The public connectivity switch is ambiguous; no value was changed.")
            let control = controls.firstMatch
            let value = control.value as? String
            try require(value == "0" || value == "1", "Connectivity switch did not expose a Boolean state; no raw value was logged.")
            print("Connectivity inspection: \(label) switch = \(value!)")
            if control.isHittable {
                let attachment = XCTAttachment(screenshot: control.screenshot())
                attachment.name = "Read-only \(label) switch"
                attachment.lifetime = .keepAlways
                add(attachment)
            }
            return true
        }

        @MainActor func openConnectivityPage(_ labels: [String]) throws {
            guard let title = publicNavigationLabel(labels) else {
                inspectPublicControlCounts()
                throw SmokeFailure.prerequisite("The public connectivity navigation label is absent or ambiguous.")
            }
            let label = title.label // Exact allowlisted public label, never the row's network/SIM value.
            let cells = settings.cells.containing(.staticText, identifier: label)
            try require(cells.count <= 1 && (cells.count == 0 || cells.firstMatch.switches.count == 0), "Refusing to tap an ambiguous row or one containing a settings switch.")
            title.tap()
            let pageTitle = settings.navigationBars.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
            let publicSwitches = labels == wifiLabels ? wifiLabels : ["Mobile Data", "Cellular Data"]
            let pageSwitch = settings.switches.matching(NSPredicate(format: "label IN %@", publicSwitches)).firstMatch
            let opened = waitUntil(10) {
                if pageTitle.exists || pageSwitch.exists { return true }
                // iOS Settings can expose SwiftUI page titles as text rather than
                // navigation bars. On the cellular page, exclude the Settings root.
                return labels == cellularLabels &&
                    settings.staticTexts.matching(NSPredicate(format: "label IN %@", cellularLabels)).firstMatch.exists &&
                    !settings.switches["Airplane Mode"].exists && publicNavigationLabel(wifiLabels) == nil
            }
            if !opened { inspectPublicControlCounts() }
            try require(opened, "The expected public connectivity page did not open.")
            print("Connectivity inspection: opened \(label) settings.")
        }

        try settingsRoot()
        inspectPublicControlCounts()
        if !(try inspectSwitch("Airplane Mode")) { _ = try inspectSwitch("Aeroplane Mode") }
        try openConnectivityPage(wifiLabels)
        inspectPublicControlCounts()
        var wifiInspected = false
        for label in wifiLabels where !wifiInspected { wifiInspected = try inspectSwitch(label) }
        try require(wifiInspected, "The Wi-Fi switch could not be inspected.")
        try settingsRoot()
        if publicNavigationLabel(cellularLabels) == nil {
            print("Connectivity inspection: no known cellular navigation label is exposed; no further settings were opened.")
        } else {
            try openConnectivityPage(cellularLabels)
            inspectPublicControlCounts()
            let mobileData = try inspectSwitch("Mobile Data")
            let cellularData = try inspectSwitch("Cellular Data")
            if !mobileData && !cellularData {
                for label in ["Mobile Data", "Cellular Data"] {
                    let row = settings.cells.containing(.staticText, identifier: label).firstMatch
                    if row.exists { print("Connectivity inspection: \(label) is a row, not an exposed Boolean switch; it was not tapped.") }
                }
                for label in ["Set Up Mobile Service", "Set Up Cellular", "Set Up Mobile Data", "Add eSIM", "No SIM", "SIMs", "Mobile Data Options", "Cellular Data Options", "Turn On This Line"] {
                    let exact = NSPredicate(format: "label == %@", label)
                    let textCount = settings.staticTexts.matching(exact).count
                    let buttonCount = settings.buttons.matching(exact).count
                    if textCount > 0 || buttonCount > 0 {
                        print("Connectivity inspection: public cellular label \(label): texts=\(textCount), buttons=\(buttonCount); no setup or SIM control was tapped.")
                    }
                }
                print("Connectivity inspection: cellular data Boolean baseline is unavailable from this page; no state was inferred from an absent switch.")
            }
        }
        houseSignal.activate()
        try require(houseSignal.wait(for: .runningForeground, timeout: 20), "HouseSignal did not return after read-only Settings inspection.")
        if startedInAcceptanceHousehold {
            try require(acceptanceText("HouseSignal acceptance test", in: houseSignal).exists, "The synthetic household changed during read-only Settings inspection.")
            try require(acceptanceText("Acceptance last done", in: houseSignal).exists && acceptanceText("Report done", in: houseSignal).exists,
                "The original accepted last-done report is absent after Settings inspection.")
            try openLifecycleOwnerSettings(houseSignal)
            try returnLifecycleDashboard(houseSignal)
            print("Connectivity inspection: configured primary, synthetic household and original accepted last-done report preserved.")
            try safeScreenshot(houseSignal, name: "HouseSignal preserved after read-only connectivity inspection")
        }
        // No full screenshots, hierarchy dumps, SSIDs, SIM/carrier names, account
        // fields, or unknown switch values are captured by this inspection.
    }

    private let nativeStoragePassLabels = [
        "PASS: Native Unicode session round trip",
        "PASS: Injected read failure and retry",
        "PASS: Interrupted replacement preserves committed data",
        "PASS: Missing native chunk is explicit",
        "PASS: Failed deletion journal and retry",
        "PASS: Damaged sign-out cleanup and generation fence",
        "PASS: SQLite rollback and synthetic expiry recovery",
        "PASS: Restart preserves journal and queued record",
    ]
    private let nativeStorageRestartMessage = "Restart required: force-stop this test build, reopen it, then press Run tests. The operator must verify the native process restart."

    @MainActor
    private func requireNativeStorageEntry(_ app: XCUIApplication) throws {
        try require(acceptanceText("Native integration tests", in: app).waitForExistence(timeout: 20), "Only the isolated native-storage test entry may run this method.")
        try require(acceptanceText("Test build only. Synthetic data, real SecureStore and SQLite. No sign-in or network calls.", in: app).exists,
            "The installed screen is not the expected synthetic-only test entry.")
        try require(!app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "FAIL:")).firstMatch.exists,
            "The native harness already shows a failure; inspect it before retrying.")
    }

    @MainActor
    func testNativeStoragePrepareRestart() throws {
        let app = try existingApp()
        try requireNativeStorageEntry(app)
        try require(acceptanceText("Ready. Only synthetic test storage will be used.", in: app).waitForExistence(timeout: 20),
            "Start a fresh isolated native-storage run; an existing checkpoint must not be overwritten.")
        try require(!app.buttons["Clean up test data"].exists && !app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "PASS:")).firstMatch.exists,
            "The native storage test is not in its exact fresh state.")
        let run = try uniqueAcceptanceButton("Run tests", in: app)
        try reveal(run, in: app)
        try require(waitUntil(10) { run.isEnabled }, "The isolated native test runner is disabled.")
        run.tap()
        try require(waitUntil(60) {
            acceptanceText(nativeStorageRestartMessage, in: app).exists &&
                nativeStoragePassLabels.prefix(7).allSatisfy { acceptanceText($0, in: app).exists }
        }, "The first seven native checks and exact restart checkpoint did not complete within 60 seconds.")
        try requireNativeStorageEntry(app)
        try require(!acceptanceText(nativeStoragePassLabels[7], in: app).exists, "The restart case unexpectedly passed before a verified native process restart.")
        for label in nativeStoragePassLabels.prefix(7) { print("Native test entry observed: \(label)") }
        try safeScreenshot(app, name: "Seven native checks passed and process restart required")
        // Leave the checkpoint intact. Never press Clean up test data here.
    }

    @MainActor
    func testNativeStorageCompleteAfterRestart() throws {
        let app = try existingApp()
        try requireNativeStorageEntry(app)
        try require(acceptanceText(nativeStorageRestartMessage, in: app).waitForExistence(timeout: 20) &&
            nativeStoragePassLabels.prefix(7).allSatisfy { acceptanceText($0, in: app).exists },
            "The exact seven-check restart checkpoint is required before terminating this test build.")
        try require(!acceptanceText(nativeStoragePassLabels[7], in: app).exists, "The restart case is already complete; do not rerun it.")
        app.terminate()
        try require(app.wait(for: .notRunning, timeout: 10), "The native test process did not stop; a JS reload is insufficient.")
        print("Native test process state verified: notRunning")
        app.launch()
        try require(app.wait(for: .runningForeground, timeout: 20), "The isolated test build did not relaunch.")
        try requireNativeStorageEntry(app)
        try require(acceptanceText(nativeStorageRestartMessage, in: app).waitForExistence(timeout: 30) &&
            nativeStoragePassLabels.prefix(7).allSatisfy { acceptanceText($0, in: app).exists },
            "The seven-check native checkpoint did not survive process death and relaunch.")
        let run = try uniqueAcceptanceButton("Run tests", in: app)
        try reveal(run, in: app)
        try require(waitUntil(10) { run.isEnabled }, "The restarted isolated test runner is disabled.")
        run.tap()
        let success = "PASS: Eight native integration checks and test data cleanup passed."
        try require(waitUntil(60) { acceptanceText(success, in: app).exists && nativeStoragePassLabels.allSatisfy { acceptanceText($0, in: app).exists } },
            "The eighth native check and exact cleanup success did not complete within 60 seconds.")
        try requireNativeStorageEntry(app)
        try require(!app.buttons["Clean up test data"].exists && !acceptanceText(nativeStorageRestartMessage, in: app).exists,
            "The completed native test still requires cleanup or restart.")
        for label in nativeStoragePassLabels { print("Native test entry observed: \(label)") }
        print("Native test entry observed: \(success)")
        try safeScreenshot(app, name: "Eight native checks and isolated test cleanup passed")
    }

    @MainActor
    private func revealEarlierControl(_ element: XCUIElement, in app: XCUIApplication) throws {
        try require(element.waitForExistence(timeout: 20), "Expected earlier control is absent.")
        for _ in 0..<4 {
            if element.isHittable { return }
            let scroll = app.scrollViews.firstMatch
            try require(scroll.exists, "Expected application scroll area is absent.")
            scroll.swipeDown(velocity: .slow)
        }
        try require(element.isHittable, "Expected earlier control is not tappable.")
    }

    @MainActor
    private func restoreAcceptanceDashboard(_ app: XCUIApplication) throws {
        let editorBack = app.buttons["Back to household"]
        let historyBack = app.buttons["Back to dashboard"]
        if editorBack.exists {
            try revealEarlierControl(editorBack, in: app)
            try require(editorBack.isEnabled, "The card editor cannot be closed.")
            editorBack.tap()
        } else if historyBack.exists {
            try revealEarlierControl(historyBack, in: app)
            historyBack.tap()
        }
        try require(app.staticTexts["A glance at home."].waitForExistence(timeout: 20), "The household dashboard did not return.")
        try require(app.staticTexts["HouseSignal acceptance test"].exists, "Unexpected household after card testing.")
    }

    @MainActor
    private func authorizedAcceptanceDashboard(cardName: String, requireEmpty: Bool) throws -> XCUIApplication {
        try require(ProcessInfo.processInfo.environment["HS_ALLOW_HOSTED_TEST_WRITES"] == "1", "Explicit hosted-test authorization is required.")
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(email.contains("@") && !email.contains("\n"), "Set the authorized primary email.")
        let app = try existingApp()
        try require(app.staticTexts["A glance at home."].waitForExistence(timeout: 20), "Start on the synthetic household dashboard.")
        try require(app.staticTexts["HouseSignal acceptance test"].exists, "Start on the exact synthetic household.")
        try require(!app.staticTexts["Reconnect your account"].exists, "Account requires authentication.")
        try require(!app.buttons["Clear damaged sign-in data"].exists, "Credential recovery is required.")
        // Inspect the configured identity through the read-only household screen.
        let householdTab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Household")).firstMatch
        try reveal(householdTab, in: app)
        householdTab.tap()
        try require(app.staticTexts["Your shared space."].waitForExistence(timeout: 20), "Household settings did not open.")
        let identity = app.staticTexts["Signed in as \(email)."]
        try require(identity.waitForExistence(timeout: 20), "The signed-in account does not match the configured primary.")
        let dashboardTab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Dashboard")).firstMatch
        try revealEarlierControl(dashboardTab, in: app)
        dashboardTab.tap()
        try restoreAcceptanceDashboard(app)
        try require(waitUntil(30) { app.buttons["Sync now"].exists && app.buttons["Sync now"].isEnabled }, "The household is not ready for an online test write.")
        if requireEmpty {
            try require(app.staticTexts["A quiet starting point"].exists, "Create the custom event before adding other fixture cards.")
            try require(!app.staticTexts["Card changes on this phone"].exists, "Start the custom-event fixture without queued card changes.")
        }
        try require(!app.buttons["History and corrections for \(cardName)"].exists, "The named fixture card already exists; do not create it twice.")
        try require(!app.staticTexts["Card: \(cardName)"].exists, "The named fixture card already has a queued change.")
        return app
    }

    @MainActor
    private func enterAcceptanceText(_ field: XCUIElement, in app: XCUIApplication, replacing previous: String, with text: String, placeholder: String = "") throws {
        try reveal(field, in: app)
        let initial = field.value as? String
        try require(initial == previous || (previous.isEmpty && initial == placeholder), "Unexpected native field before fixture input.")
        field.tap()
        if !previous.isEmpty {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: previous.count))
        }
        field.typeText(text)
        field.typeText("\n")
        try require(field.value as? String == text, "Native fixture text entry was not exact.")
    }

    @MainActor
    private func replaceAcceptanceText(_ field: XCUIElement, in app: XCUIApplication, replacing previous: String, with text: String) throws {
        try reveal(field, in: app)
        try require(field.value as? String == previous, "Unexpected native field before exact replacement.")
        field.tap()
        field.press(forDuration: 1.1)
        let menuSelectAll = app.menuItems["Select All"].firstMatch
        let buttonSelectAll = app.buttons["Select All"].firstMatch
        try require(waitUntil(5) { menuSelectAll.exists || buttonSelectAll.exists }, "Native Select All did not appear for card editing.")
        if menuSelectAll.exists { menuSelectAll.tap() } else { buttonSelectAll.tap() }
        field.typeText(XCUIKeyboardKey.delete.rawValue)
        let placeholder = field.placeholderValue ?? ""
        try require(field.value as? String == "" || field.value as? String == placeholder, "Native Select All did not clear the entire field.")
        try enterAcceptanceText(field, in: app, replacing: "", with: text, placeholder: placeholder)
    }

    @MainActor
    private func createAcceptanceCard(_ cardName: String, actionLabel: String?, requireEmpty: Bool = false, configure: (XCUIApplication) throws -> Void) throws {
        let app = try authorizedAcceptanceDashboard(cardName: cardName, requireEmpty: requireEmpty)
        var editorOpened = false
        var returned = false
        defer {
            if editorOpened && !returned {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the synthetic dashboard after card testing; inspect before retrying.") }
            }
        }
        let add = app.buttons["Add card"]
        try reveal(add, in: app)
        try require(add.isEnabled, "Add card is disabled.")
        add.tap()
        editorOpened = true
        try require(app.buttons["Back to household"].waitForExistence(timeout: 20), "The card editor did not open.")
        try configure(app)
        try require(app.textFields["Card name"].value as? String == cardName, "The final fixture card name is not exact.")
        if let actionLabel {
            try require(app.textFields["Report button label"].value as? String == actionLabel, "The final fixture report label is not exact.")
        } else {
            try require(!app.textFields["Report button label"].exists, "Laundry unexpectedly exposes a custom report label.")
        }
        let hours = app.textFields["Mark reports as old after (hours)"]
        try require(hours.exists && ((hours.value as? String) == "" || (hours.value as? String) == "Optional, for example 72"), "The fixture interval must remain empty.")
        let confirm = app.buttons["Confirm and create card"]
        try reveal(confirm, in: app)
        try require(confirm.isEnabled, "Card confirmation is disabled.")
        confirm.tap()
        let history = app.buttons["History and corrections for \(cardName)"]
        try require(history.waitForExistence(timeout: 30), "The named accepted fixture card did not appear; inspect before retrying.")
        try require(app.staticTexts["HouseSignal acceptance test"].exists, "Unexpected household after card creation.")
        try reveal(history, in: app)
        history.tap()
        try require(app.staticTexts["No shared reports yet"].waitForExistence(timeout: 20), "Card creation unexpectedly produced activity history.")
        try require(!app.staticTexts["On this phone"].exists, "The new card still has a pending or rejected operation.")
        try restoreAcceptanceDashboard(app)
        returned = true
    }

    @MainActor
    func testInspect() throws {
        let app = try existingApp()
        try require(waitUntil {
            app.staticTexts["Welcome home"].exists ||
            app.buttons["Reconnect to an existing household"].exists ||
            app.staticTexts["A glance at home."].exists ||
            app.textFields["Email code"].exists
        }, "No expected application screen appeared.")
        try safeScreenshot(app, name: "HouseSignal inspection")
    }

    @MainActor
    func testRequestEmailCode() throws {
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(email.contains("@") && !email.contains("\n"), "Set the authorized HS_SMOKE_EMAIL.")
        let app = try existingApp()
        // Require the unauthenticated form before restarting; never sign out an account.
        try require(app.staticTexts["Welcome home"].waitForExistence(timeout: 20), "Start on Welcome home.")
        app.terminate()
        app.launch()
        try require(app.staticTexts["Welcome home"].waitForExistence(timeout: 20), "Welcome home did not return.")
        let field = app.textFields["Email address"]
        try require(field.waitForExistence(timeout: 20) && field.isHittable, "Email field is not available.")
        let initial = field.value as? String ?? ""
        try require(initial.isEmpty || initial == "you@example.com", "The unauthenticated email field must start empty.")
        field.tap()
        field.typeText(email)
        field.typeText("\n")
        // No scrolling, paste, character-at-a-time typing, or normalization before this assertion.
        let entered = field.value as? String
        XCTAssertEqual(entered, email, "Native typing changed or reordered the email address.")
        guard entered == email else { return } // Never send even if failure continuation is enabled externally.
        let send = app.buttons["Send sign-in code"]
        try reveal(send, in: app)
        try require(send.isEnabled, "Request-code control is disabled.")
        send.tap()
        try require(app.textFields["Email code"].waitForExistence(timeout: 30), "Code entry did not appear.")
        // Leave this process and form running for the separate native Paste test.
    }

    @MainActor
    func testPasteEmailCode() throws {
        let app = try existingApp() // Do not launch: that would discard the pending form.
        let field = app.textFields["Email code"]
        try reveal(field, in: app)
        field.tap()
        field.press(forDuration: 1.1)
        let menuPaste = app.menuItems["Paste"]
        let buttonPaste = app.buttons["Paste"]
        try require(waitUntil(5) { menuPaste.exists || buttonPaste.exists }, "Native Paste action did not appear.")
        if menuPaste.exists { menuPaste.tap() } else { buttonPaste.tap() }

        let allowPaste = app.alerts.buttons["Allow Paste"]
        let systemAllowPaste = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow Paste"]
        if waitUntil(3, { allowPaste.exists || systemAllowPaste.exists }) {
            if allowPaste.exists { allowPaste.tap() } else { systemAllowPaste.tap() }
        }

        // Never read/log the OTP or pass it to typeText; the clipboard is supplied outside XCTest.
        let label = app.staticTexts["Email code"]
        try require(label.waitForExistence(timeout: 5) && label.isHittable, "Code field label is not tappable.")
        label.tap()
        let signIn = app.buttons["Sign in"]
        try reveal(signIn, in: app)
        try require(waitUntil(5) { signIn.isEnabled }, "Sign-in control is disabled after native Paste.")
        signIn.tap()
        try requireSignedInSetup(app)
        try safeScreenshot(app, name: "Native email sign-in")
    }

    @MainActor
    func testRestoredSessionReconnect() throws {
        let app = try existingApp()
        try requireSignedInSetup(app)
        app.terminate()
        app.launch()
        try requireSignedInSetup(app)
        let reconnect = app.buttons["Reconnect to an existing household"]
        try reveal(reconnect, in: app)
        try require(reconnect.isEnabled, "Reconnect control is disabled.")
        reconnect.tap()
        let success = app.staticTexts[
            "No current household membership. Create a household or accept a new invitation."
        ]
        try require(success.waitForExistence(timeout: 30), "Authenticated membership check did not succeed after restart.")
        try safeScreenshot(app, name: "Restored session and authenticated reconnect")
    }

    @MainActor
    func testSetupDraftTyping() throws {
        let app = try existingApp()
        try requireSignedInSetup(app)
        app.terminate()
        app.launch()
        try requireSignedInSetup(app)
        // Discard this local-only draft even if the input assertion fails.
        defer { app.terminate(); app.launch() }
        let field = app.textFields["Your name in reports"]
        try reveal(field, in: app)
        let initial = field.value as? String ?? ""
        try require(initial.isEmpty || initial == "How you are known at home", "Expected an empty setup draft.")
        let name = "HouseSignal Acceptance Tester"
        field.tap()
        field.typeText(name)
        field.typeText("\n")
        XCTAssertEqual(field.value as? String, name, "Native typing changed or reordered the setup name.")
        // Never submit the household form.
    }

    @MainActor
    func testSetupAccessibilityAudit() throws {
        guard #available(iOS 17.0, *) else { throw XCTSkip("Accessibility audits require iOS 17 or later.") }
        let app = try existingApp()
        try requireSignedInSetup(app)
        // Start with the default local form and restore it after the audit.
        app.terminate()
        app.launch()
        try requireSignedInSetup(app)
        defer { app.terminate(); app.launch() }
        try app.performAccessibilityAudit()
        try reveal(app.buttons["Delete my account"], in: app)
        try app.performAccessibilityAudit()

        app.terminate()
        app.launch()
        try requireSignedInSetup(app)
        let join = app.buttons["Join household"]
        try reveal(join, in: app)
        join.tap()
        try require(waitUntil { join.isSelected }, "Join choice was not selected.")
        try app.performAccessibilityAudit()
        try reveal(app.buttons["Delete my account"], in: app)
        try app.performAccessibilityAudit()
        // Never submit setup or activate either destructive account control.
    }

    @MainActor
    func testCreateDisposableHousehold() throws {
        try require(ProcessInfo.processInfo.environment["HS_ALLOW_HOSTED_TEST_WRITES"] == "1", "Explicit hosted-test authorization is required.")
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(!email.isEmpty, "Set the authorized owner email.")
        let app = try existingApp()
        try requireSignedInSetup(app)
        app.terminate()
        app.launch()
        try requireSignedInSetup(app)
        let identity = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Signed in as \(email). ")).firstMatch
        try require(identity.exists, "The signed-in account does not match the authorized test owner.")
        let name = app.textFields["Your name in reports"]
        try reveal(name, in: app)
        name.tap()
        name.typeText("Acceptance Owner")
        name.typeText("\n")
        try require(name.value as? String == "Acceptance Owner", "Native owner-name entry was not exact.")
        let household = app.textFields["Household name"]
        try reveal(household, in: app)
        try require(household.value as? String == "Our home", "Expected the untouched default household draft.")
        household.tap()
        household.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Our home".count))
        household.typeText("HouseSignal acceptance test")
        household.typeText("\n")
        try require(household.value as? String == "HouseSignal acceptance test", "Native household-name entry was not exact.")
        let create = app.buttons["Create our household"]
        try reveal(create, in: app)
        try require(create.isEnabled, "Household creation is disabled.")
        create.tap()
        try require(app.staticTexts["A glance at home."].waitForExistence(timeout: 30), "The new household dashboard did not appear.")
        try require(app.staticTexts["HouseSignal acceptance test"].exists, "Unexpected household after creation.")
        try safeScreenshot(app, name: "Disposable household created")
    }

    @MainActor
    func testCardDraftPresetTyping() throws {
        let app = try existingApp()
        let dashboard = app.staticTexts["A glance at home."]
        let fixture = app.staticTexts["HouseSignal acceptance test"]
        try require(dashboard.waitForExistence(timeout: 30) && fixture.exists, "Start on the exact synthetic household dashboard.")
        try require(app.staticTexts["A quiet starting point"].exists, "The synthetic household must have no cards.")
        try require(!app.staticTexts["Card changes on this phone"].exists, "Start without queued card changes.")
        let back = app.buttons["Back to household"]
        var opened = false
        var closed = false

        @MainActor func revealEarlier(_ element: XCUIElement) throws {
            try require(element.waitForExistence(timeout: 20), "Expected earlier control is absent.")
            for _ in 0..<4 {
                if element.isHittable { return }
                let scroll = app.scrollViews.firstMatch
                try require(scroll.exists, "The card editor scroll area is absent.")
                scroll.swipeDown(velocity: .slow)
            }
            try require(element.isHittable, "Expected earlier control is not tappable.")
        }
        @MainActor func discardDraft() throws {
            if back.exists {
                try revealEarlier(back)
                try require(back.isEnabled, "The local draft cannot be closed.")
                back.tap()
            }
            try require(dashboard.waitForExistence(timeout: 20) && fixture.exists, "The synthetic household dashboard did not return.")
            try require(app.staticTexts["A quiet starting point"].exists, "A card appeared during the local-only draft test.")
            try require(!app.staticTexts["Card changes on this phone"].exists, "The local-only draft test queued a card change.")
        }
        defer {
            if opened && !closed {
                do { try discardDraft() }
                catch { XCTFail("Could not discard the local card draft and restore the empty synthetic dashboard.") }
            }
        }

        let add = app.buttons["Add card"]
        try reveal(add, in: app)
        try require(add.isEnabled, "Add card is disabled.")
        add.tap()
        opened = true
        try require(back.waitForExistence(timeout: 20), "The local card editor did not open.")
        let description = app.textFields["Activity to track"]
        let name = app.textFields["Card name"]
        let action = app.textFields["Report button label"]
        let hours = app.textFields["Mark reports as old after (hours)"]
        let plants = app.buttons["Plants"]
        let hoursPlaceholder = "Optional, for example 72"

        @MainActor func requireBlank(_ field: XCUIElement, placeholder: String) throws {
            try require(field.exists, "Expected empty field is absent.")
            let value = field.value as? String
            try require(value == "" || value == placeholder, "Expected an empty native field.")
        }
        @MainActor func enter(_ field: XCUIElement, replacing previous: String, with text: String, placeholder: String = "", pressReturn: Bool = true) throws {
            try reveal(field, in: app)
            if previous.isEmpty { try requireBlank(field, placeholder: placeholder) }
            else { try require(field.value as? String == previous, "Unexpected native field before replacement.") }
            field.tap()
            if !previous.isEmpty {
                field.press(forDuration: 1.1)
                let menuSelectAll = app.menuItems["Select All"].firstMatch
                let buttonSelectAll = app.buttons["Select All"].firstMatch
                try require(waitUntil(5) { menuSelectAll.exists || buttonSelectAll.exists }, "Native Select All did not appear for draft replacement.")
                if menuSelectAll.exists { menuSelectAll.tap() } else { buttonSelectAll.tap() }
                field.typeText(XCUIKeyboardKey.delete.rawValue)
                try requireBlank(field, placeholder: field.placeholderValue ?? placeholder)
            }
            field.typeText(text)
            if pressReturn { field.typeText("\n") }
            // Assert the whole native value before any scrolling or follow-up interaction.
            let actual = field.value as? String
            if actual != text {
                try safeScreenshot(app, name: "Synthetic card draft typing mismatch")
            }
            try require(actual == text, "Native card draft typing was not exact.")
        }
        @MainActor func requirePlantsDetails() throws {
            try reveal(name, in: app)
            try require(name.value as? String == "Plants", "Plants did not reset the native card name.")
            try require(action.exists && action.value as? String == "Report watered", "Plants did not reset the native action label.")
            try requireBlank(hours, placeholder: hoursPlaceholder)
        }

        try enter(description, replacing: "", with: "watering balcony plants", placeholder: "For example, watering balcony plants")
        try enter(name, replacing: "", with: "Acceptance Native Draft", placeholder: "For example, Balcony plants")
        try enter(action, replacing: "Report done", with: "Report acceptance checked")
        try enter(hours, replacing: "", with: "72", placeholder: hoursPlaceholder, pressReturn: false)
        let hoursLabel = app.staticTexts["Mark reports as old after (hours)"].firstMatch
        try safeScreenshot(app, name: "Numeric keyboard layout before dismissal")
        try revealEarlier(hoursLabel)
        try require(hoursLabel.isHittable, "The hours label cannot dismiss the numeric keyboard.")
        hoursLabel.tap()

        try revealEarlier(plants)
        plants.tap()
        try requirePlantsDetails()
        try enter(name, replacing: "Plants", with: "Acceptance Edited Plants")
        try revealEarlier(plants)
        plants.tap() // Reapplying the same preset must replace an edited native draft too.
        try requirePlantsDetails()
        try revealEarlier(description)
        try require(description.value as? String == "watering balcony plants", "Preset changes lost the activity description.")

        let suggest = app.buttons["Suggest a card"]
        try reveal(suggest, in: app)
        try require(suggest.isEnabled, "The local suggestion control is disabled.")
        suggest.tap()
        let proposal = app.buttons["Use Plants as a starting point"]
        try require(proposal.waitForExistence(timeout: 10), "The supported Plants suggestion did not appear.")
        try revealEarlier(description)
        try enter(description, replacing: "watering balcony plants", with: "dog walking")
        try reveal(suggest, in: app)
        suggest.tap()
        try require(app.staticTexts["No supported template fits. Use a custom event or last-done card below."].waitForExistence(timeout: 10), "An excluded activity unexpectedly produced a template.")
        try require(!proposal.exists, "The old supported suggestion remained after an excluded activity.")

        // Never tap a proposal acceptance, card confirmation, or activity report.
        try discardDraft()
        closed = true
    }

    @MainActor
    func testCreateAcceptanceEventCard() throws {
        try createAcceptanceCard("Acceptance event", actionLabel: "Report acceptance event", requireEmpty: true) { app in
            try enterAcceptanceText(app.textFields["Card name"], in: app, replacing: "", with: "Acceptance event", placeholder: "For example, Balcony plants")
            try enterAcceptanceText(app.textFields["Report button label"], in: app, replacing: "Report done", with: "Report acceptance event")
            let event = app.buttons["Event — each occurrence matters"]
            try require(event.exists && event.isSelected, "The custom fixture must use Event semantics.")
        }
    }

    @MainActor
    func testCreateAcceptancePlantsCard() throws {
        try createAcceptanceCard("Plants", actionLabel: "Report watered") { app in
            try enterAcceptanceText(app.textFields["Activity to track"], in: app, replacing: "", with: "watering plants", placeholder: "For example, watering balcony plants")
            let suggest = app.buttons["Suggest a card"]
            try reveal(suggest, in: app)
            try require(suggest.isEnabled, "The suggestion control is disabled.")
            suggest.tap()
            let usePlants = app.buttons["Use Plants as a starting point"]
            try reveal(usePlants, in: app)
            usePlants.tap()
            try require(waitUntil(5) { !usePlants.exists }, "The selected suggestion was not applied to the draft.")
        }
    }

    @MainActor
    func testCreateAcceptanceLaundryCard() throws {
        try createAcceptanceCard("Laundry", actionLabel: nil) { app in
            let laundry = app.buttons["Laundry"]
            try reveal(laundry, in: app)
            laundry.tap()
            try require(waitUntil(5) { laundry.isSelected }, "The Laundry preset was not selected.")
        }
    }

    @MainActor
    func testCreateAcceptanceRecyclingCard() throws {
        try createAcceptanceCard("Recycling", actionLabel: "Report taken out") { app in
            let recycling = app.buttons["Trash / recycling"]
            try reveal(recycling, in: app)
            recycling.tap()
            try require(waitUntil(5) { recycling.isSelected }, "The recycling preset was not selected.")
        }
    }

    @MainActor
    func testCreateJoinSelection() throws {
        let app = try existingApp()
        try requireSignedInSetup(app)
        let create = app.buttons["Create household"]
        let join = app.buttons["Join household"]
        try reveal(create, in: app)
        create.tap()
        try require(waitUntil { create.isSelected && !join.isSelected }, "Create selection was not exposed to accessibility.")
        try require(app.textFields["Household name"].exists && !app.textFields["Invitation code"].exists, "Create form did not appear.")
        try safeScreenshot(app, name: "Create choice selected")
        try reveal(join, in: app)
        join.tap()
        try require(waitUntil { join.isSelected && !create.isSelected }, "Join selection was not exposed to accessibility.")
        try require(app.textFields["Invitation code"].exists && !app.textFields["Household name"].exists, "Join form did not appear.")
        try safeScreenshot(app, name: "Join choice selected")
        // Restore only the local choice. Never submit either household form.
        create.tap()
        try require(waitUntil { create.isSelected && !join.isSelected }, "Create choice was not restored.")
    }

    // INSERT INSIDE HouseSignalSmokeTests, alongside the existing helpers.
    // These methods write to the already-authorized disposable household only.
    // Required scheme environment (generate.rb already supports both):
    //   HS_ALLOW_HOSTED_TEST_WRITES=1
    //   HS_SMOKE_EMAIL=<authorized primary email>
    // Run one explicit -only-testing method at a time; never run the whole suite.
    // Event: initially no reports. Optional withdrawal: immediately after the
    // first owner event, before any Android/member event. The first Laundry start
    // requires empty history. Finish/remove require the corresponding accepted
    // dashboard phase; previously shared conflicting attempts remain permitted.
    // Do not blindly retry a failed write. Separately verify exact operation
    // counts, actors, revisions, and correction targets with scoped SQL.

    @MainActor
    private func acceptanceText(_ label: String, in app: XCUIApplication) -> XCUIElement {
        // Nested React Native accessibility nodes can repeat the same text.
        app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    @MainActor
    private func authorizedAcceptanceReportDashboard(requireOffline: Bool = false) throws -> XCUIApplication {
        try require(ProcessInfo.processInfo.environment["HS_ALLOW_HOSTED_TEST_WRITES"] == "1", "Explicit hosted-test authorization is required.")
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(email.contains("@") && !email.contains("\n"), "Set the authorized primary email.")
        let app = try existingApp()
        try require(app.alerts.count == 0, "Resolve the existing dialog before testing.")
        try require(acceptanceText("A glance at home.", in: app).waitForExistence(timeout: 20), "Start on the synthetic household dashboard.")
        try require(acceptanceText("HouseSignal acceptance test", in: app).exists, "Start on the exact disposable household.")
        try require(!acceptanceText("Reconnect your account", in: app).exists && !app.textFields["Email code"].exists, "Account authentication is required.")
        try require(!app.buttons["Clear damaged sign-in data"].exists, "Credential recovery is required.")

        let householdTab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Household")).firstMatch
        try revealEarlierControl(householdTab, in: app)
        householdTab.tap()
        try require(acceptanceText("Your shared space.", in: app).waitForExistence(timeout: 20), "Household settings did not open.")
        try require(acceptanceText("HouseSignal acceptance test", in: app).exists, "Unexpected household in settings.")
        try require(acceptanceText("Signed in as \(email).", in: app).waitForExistence(timeout: 20), "The signed-in account is not the approved primary.")
        try require(acceptanceText("Acceptance Owner (you)", in: app).exists, "The approved primary does not have the expected fixture name.")
        let dashboardTab = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Dashboard")).firstMatch
        try revealEarlierControl(dashboardTab, in: app)
        dashboardTab.tap()
        try restoreAcceptanceDashboard(app)
        try require(waitUntil(30) {
            app.buttons["Sync now"].exists && app.buttons["Sync now"].isEnabled != requireOffline &&
                acceptanceText(requireOffline ? "Offline copy" : "Connected", in: app).exists &&
                acceptanceText("Reports below are the last accepted household snapshot.", in: app).exists
        }, requireOffline ? "Start with the cached fixture offline and no pending changes." : "The household is not idle and online with an accepted snapshot.")
        try require(!acceptanceText("Card changes on this phone", in: app).exists, "Resolve queued card changes before reporting.")
        return app
    }

    @MainActor
    private func uniqueAcceptanceButton(_ label: String, in app: XCUIApplication) throws -> XCUIElement {
        let matches = app.buttons.matching(NSPredicate(format: "label == %@", label))
        try require(matches.firstMatch.waitForExistence(timeout: 20), "Expected fixture button is absent.")
        try require(matches.count == 1, "Expected fixture button is ambiguous.")
        return matches.element(boundBy: 0)
    }

    @MainActor
    private func openAcceptanceReportHistory(_ cardName: String, in app: XCUIApplication) throws {
        let history = try uniqueAcceptanceButton("History and corrections for \(cardName)", in: app)
        try reveal(history, in: app)
        try require(history.isEnabled, "The fixture history control is disabled.")
        history.tap()
        try require(acceptanceText("Household history", in: app).waitForExistence(timeout: 20), "The fixture history did not open.")
        try require(acceptanceText(cardName, in: app).exists && app.buttons["Back to dashboard"].exists, "Unexpected card history screen.")
    }

    @MainActor
    private func reportAcceptanceFixtureOnce(
        cardName: String, buttonLabel: String, action: String,
        requireEmptyHistory: Bool = false, previousAction: String? = nil,
        previousPhase: String? = nil, resultingPhase: String? = nil
    ) throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            if app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the disposable dashboard; inspect before retrying.") }
            }
        }
        // The dashboard describes the accepted phase, while history can also
        // contain older conflicts. Do not reject those shared attempted actions.
        if let previousPhase {
            try require(acceptanceText(previousPhase, in: app).exists, "The accepted laundry phase is not the expected starting phase.")
        }
        if let previousAction {
            try require(acceptanceText(previousAction, in: app).exists, "The previous accepted laundry action is absent from the dashboard.")
            try require(!acceptanceText(action, in: app).exists, "The requested action is already the accepted dashboard state; inspect before retrying.")
        }
        if let resultingPhase {
            try require(!acceptanceText(resultingPhase, in: app).exists, "The requested resulting phase is already present; inspect before retrying.")
        }
        _ = try uniqueAcceptanceButton("\(cardName): \(buttonLabel)", in: app)
        try openAcceptanceReportHistory(cardName, in: app)
        try require(!acceptanceText("On this phone", in: app).exists, "Resolve any phone-only operation for this card before reporting.")
        if requireEmptyHistory {
            try require(acceptanceText("No shared reports yet", in: app).exists, "The first fixture report requires empty shared history.")
            try require(!acceptanceText("Accepted report", in: app).exists && !acceptanceText("Accepted correction", in: app).exists, "The empty fixture already contains accepted activity.")
        } else if let previousAction {
            try require(acceptanceText("Accepted report", in: app).exists && acceptanceText(previousAction, in: app).exists, "The previous accepted phase is not represented in history.")
        }
        try restoreAcceptanceDashboard(app)
        let report = try uniqueAcceptanceButton("\(cardName): \(buttonLabel)", in: app)
        try reveal(report, in: app)
        try require(report.isEnabled, "The expected fixture transition is disabled.")
        report.tap() // Exactly one report attempt. No retry, Sync tap, or fallback write.
        try openAcceptanceReportHistory(cardName, in: app)
        try require(waitUntil(30) {
            !acceptanceText("On this phone", in: app).exists &&
                acceptanceText("Accepted report", in: app).exists &&
                acceptanceText(action, in: app).exists &&
                acceptanceText("By Acceptance Owner · Human report", in: app).exists
        }, "The single report did not become accepted without a phone-only operation within 30 seconds; inspect before retrying.")
        try safeScreenshot(app, name: "Accepted fixture action: \(action)")
        try restoreAcceptanceDashboard(app)
        if let resultingPhase {
            try require(acceptanceText(resultingPhase, in: app).exists && acceptanceText(action, in: app).exists, "The accepted dashboard phase did not advance to the requested action.")
        }
    }

    @MainActor
    func testReportAcceptanceEvent() throws {
        try reportAcceptanceFixtureOnce(cardName: "Acceptance event", buttonLabel: "Report acceptance event", action: "Report acceptance event", requireEmptyHistory: true)
    }

    @MainActor
    func testStartAcceptanceLaundry() throws {
        try reportAcceptanceFixtureOnce(cardName: "Laundry", buttonLabel: "Report laundry started", action: "Laundry started", requireEmptyHistory: true,
            previousPhase: "No active laundry cycle reported.", resultingPhase: "Cycle completion has not been reported.")
    }

    @MainActor
    func testFinishAcceptanceLaundry() throws {
        try reportAcceptanceFixtureOnce(cardName: "Laundry", buttonLabel: "Report cycle finished", action: "Cycle finished", previousAction: "Laundry started",
            previousPhase: "Cycle completion has not been reported.", resultingPhase: "Removal has not been reported.")
    }

    @MainActor
    func testRemoveAcceptanceLaundry() throws {
        try reportAcceptanceFixtureOnce(cardName: "Laundry", buttonLabel: "Report laundry removed", action: "Laundry removed", previousAction: "Cycle finished",
            previousPhase: "Removal has not been reported.", resultingPhase: "Last cycle was reported removed.")
    }

    @MainActor
    func testWithdrawNewestAcceptanceEvent() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            // A mismatched confirmation remains open for inspection; never confirm it.
            if app.alerts.count == 0 && app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the disposable dashboard after correction testing.") }
            }
        }
        try openAcceptanceReportHistory("Acceptance event", in: app)
        try require(!acceptanceText("On this phone", in: app).exists, "Resolve any phone-only event operation before correction testing.")
        try require(acceptanceText("Accepted report", in: app).exists && acceptanceText("Report acceptance event", in: app).exists &&
            acceptanceText("By Acceptance Owner · Human report", in: app).exists, "The expected accepted owner event is absent.")
        try require(!acceptanceText("Accepted correction", in: app).exists && !acceptanceText("Withdrawn by a correction", in: app).exists, "The event already has a correction; inspect before retrying.")
        let withdraw = try uniqueAcceptanceButton("Withdraw mistaken report", in: app)
        try reveal(withdraw, in: app)
        try require(withdraw.isEnabled, "The sole owner report cannot be withdrawn.")
        withdraw.tap()
        let alert = app.alerts["Withdraw this report?"]
        try require(alert.waitForExistence(timeout: 10) && app.alerts.count == 1, "The expected correction confirmation did not appear.")
        let prefix = "Acceptance event: Report acceptance event by Acceptance Owner, "
        let suffix = ".\n\nThe original stays in history, marked as withdrawn with your name. It will no longer count toward the card’s last report."
        let expectedMessage = alert.staticTexts.allElementsBoundByIndex.contains { $0.label.hasPrefix(prefix) && $0.label.hasSuffix(suffix) }
        try require(expectedMessage, "The correction dialog does not describe the exact owner fixture report; left unconfirmed.")
        let confirms = alert.buttons.matching(NSPredicate(format: "label == %@", "Withdraw report"))
        try require(confirms.count == 1 && confirms.firstMatch.isEnabled, "The correction confirmation is ambiguous or disabled.")
        confirms.firstMatch.tap() // Exactly one approved correction attempt.
        try require(waitUntil(30) {
            !alert.exists && !acceptanceText("On this phone", in: app).exists &&
                acceptanceText("Accepted correction", in: app).exists &&
                acceptanceText("Withdrawn by a correction", in: app).exists
        }, "The correction did not become accepted within 30 seconds; inspect before retrying.")
        try require(acceptanceText("Report withdrawn", in: app).exists && acceptanceText("Report acceptance event", in: app).exists, "The original report and accepted correction were not both preserved.")
        try require(acceptanceText("By Acceptance Owner · Human report", in: app).exists, "The expected owner attribution is absent.")
        let references = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Withdraws: Acceptance event — Report acceptance event by Acceptance Owner, "))
        try require(references.firstMatch.exists, "The correction does not retain the expected original-report reference.")
        try require(!app.buttons["Withdraw mistaken report"].exists, "The withdrawn report can unexpectedly be withdrawn again.")
        try require(!acceptanceText("Conflict — not applied to the cycle", in: app).exists, "The correction unexpectedly conflicted.")
        try safeScreenshot(app, name: "Accepted correction retains original owner event")
        try restoreAcceptanceDashboard(app)
    }

    @MainActor
    func testInspectRecyclingHistory() throws {
        let app = try authorizedAcceptanceReportDashboard()
        try openAcceptanceReportHistory("Recycling", in: app)
        try require(acceptanceText("No shared reports yet", in: app).exists, "Recycling creation must not record activity.")
        try safeScreenshot(app, name: "Native recycling card with empty history")
        try restoreAcceptanceDashboard(app)
    }

    // H2 stages are separate calls. Network changes, the other phone's card edit,
    // fixture seeding and exact server counts belong to the supervising runner.
    // No stage changes networking, seeds bulk history, or retries a mutation.

    @MainActor
    func testReportAcceptanceLastDone() throws {
        try reportAcceptanceFixtureOnce(cardName: "Acceptance last done", buttonLabel: "Report done", action: "Report done", requireEmptyHistory: true)
    }

    @MainActor
    private func requireOriginalLastDoneHistory(_ app: XCUIApplication) throws {
        try require(acceptanceText("Accepted report", in: app).exists && acceptanceText("Report done", in: app).exists &&
            acceptanceText("By Acceptance Owner · Human report", in: app).exists, "The original accepted last-done report is absent.")
        try require(!acceptanceText("Accepted correction", in: app).exists && !acceptanceText("Withdrawn by a correction", in: app).exists &&
            !acceptanceText("Conflict — not applied to the cycle", in: app).exists, "The last-done history is not the uncorrected fixture.")
        try require(app.buttons.matching(NSPredicate(format: "label == %@", "Withdraw mistaken report")).count == 1,
            "Expected exactly one original accepted report; inspect fixture counts before proceeding.")
    }

    @MainActor
    func testEditAcceptanceLastDone() throws {
        let app = try authorizedAcceptanceReportDashboard()
        let originalName = "Acceptance last done"
        let revisedName = "Acceptance last done revised"
        let revisedAction = "Updated completion"

        @MainActor func returnToDashboard() throws {
            let editorBack = app.buttons["Back to household"]
            if editorBack.exists {
                try revealEarlierControl(editorBack, in: app)
                try require(editorBack.isEnabled, "The card editor is still busy; inspect the single save before further action.")
                editorBack.tap()
                try require(app.buttons["Back to dashboard"].waitForExistence(timeout: 20), "The existing card history did not return after closing its editor.")
            }
            try restoreAcceptanceDashboard(app)
        }
        defer {
            if app.alerts.count == 0 && (app.buttons["Back to household"].exists || app.buttons["Back to dashboard"].exists) {
                do { try returnToDashboard() }
                catch { XCTFail("Could not restore the dashboard after the single card-edit stage; inspect before retrying.") }
            }
        }
        try require(!app.buttons["History and corrections for \(revisedName)"].exists, "The card is already revised; do not repeat the edit.")
        try openAcceptanceReportHistory(originalName, in: app)
        try requireOriginalLastDoneHistory(app)
        try require(!acceptanceText("On this phone", in: app).exists, "The online edit requires no local card/report operation.")
        let edit = try uniqueAcceptanceButton("Edit card", in: app)
        try revealEarlierControl(edit, in: app)
        try require(edit.isEnabled, "The original card cannot be edited.")
        edit.tap()
        try require(acceptanceText("Make it yours.", in: app).waitForExistence(timeout: 20) && app.buttons["Back to household"].exists,
            "The existing-card editor did not open.")
        let name = app.textFields["Card name"]
        let action = app.textFields["Report button label"]
        let hours = app.textFields["Mark reports as old after (hours)"]
        try require(name.value as? String == originalName && action.value as? String == "Report done" && hours.value as? String == "1" &&
            acceptanceText("Last-done reports", in: app).exists, "The original last-done configuration differs from the preflighted fixture.")
        try replaceAcceptanceText(name, in: app, replacing: originalName, with: revisedName)
        try replaceAcceptanceText(action, in: app, replacing: "Report done", with: revisedAction)
        try require(name.value as? String == revisedName && action.value as? String == revisedAction && hours.value as? String == "1",
            "The exact revised draft or unchanged one-hour freshness interval is incorrect.")
        let save = try uniqueAcceptanceButton("Save card changes", in: app)
        try reveal(save, in: app)
        try require(save.isEnabled, "The single card save is disabled.")
        save.tap() // Exactly one configuration change; never tap a report button.
        try require(waitUntil(30) {
            app.buttons["Back to dashboard"].exists && !app.buttons["Back to household"].exists &&
                acceptanceText(revisedName, in: app).exists && !acceptanceText("On this phone", in: app).exists
        }, "The single edit did not become an accepted revised card; inspect before retrying.")
        try requireOriginalLastDoneHistory(app)
        try require(acceptanceText("Card name when reported: Acceptance last done", in: app).exists &&
            !acceptanceText(revisedAction, in: app).exists, "Editing the card rewrote the original accepted report labels or created new activity.")
        try safeScreenshot(app, name: "Accepted card edit preserves original report name and action")

        // Reopen the accepted configuration for readback only, then close without saving.
        let readbackEdit = try uniqueAcceptanceButton("Edit card", in: app)
        try revealEarlierControl(readbackEdit, in: app)
        readbackEdit.tap()
        try require(app.textFields["Card name"].waitForExistence(timeout: 20), "The accepted configuration could not be reopened for readback.")
        try require(name.value as? String == revisedName && action.value as? String == revisedAction && hours.value as? String == "1" &&
            acceptanceText("Last-done reports", in: app).exists, "The accepted card edit did not preserve its exact name/action/kind/interval.")
        try returnToDashboard()
        try require(waitUntil(30) {
            acceptanceText("Connected", in: app).exists && app.buttons["Sync now"].exists && app.buttons["Sync now"].isEnabled &&
                acceptanceText("Reports below are the last accepted household snapshot.", in: app).exists &&
                !acceptanceText("Card changes on this phone", in: app).exists
        }, "The revised card is not shown as an idle accepted snapshot.")
        _ = try uniqueAcceptanceButton("Acceptance last done revised: Updated completion", in: app)
        try require(!app.buttons["History and corrections for Acceptance last done"].exists &&
            acceptanceText("Report done", in: app).exists && acceptanceText("Card name when reported: Acceptance last done", in: app).exists,
            "The dashboard does not retain the original report beneath the accepted revised configuration.")
        try safeScreenshot(app, name: "Online iPhone revised card with immutable original report")
    }

    @MainActor
    func testQueueAcceptanceLastDoneOffline() throws {
        let app = try authorizedAcceptanceReportDashboard(requireOffline: true)
        defer {
            if app.alerts.count == 0 && app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the offline fixture dashboard; inspect before retrying.") }
            }
        }
        try require(!app.buttons["History and corrections for Acceptance last done revised"].exists, "The offline phone already has the revised configuration.")
        try openAcceptanceReportHistory("Acceptance last done", in: app)
        try requireOriginalLastDoneHistory(app)
        try require(!acceptanceText("On this phone", in: app).exists, "The last-done card already has a local operation; do not queue another.")
        try restoreAcceptanceDashboard(app)
        try require(acceptanceText("Offline copy", in: app).exists && !app.buttons["Sync now"].isEnabled, "The phone must still be offline before the single report tap.")
        let report = try uniqueAcceptanceButton("Acceptance last done: Report done", in: app)
        try reveal(report, in: app)
        try require(report.isEnabled, "The offline last-done report control is disabled.")
        report.tap()
        try require(acceptanceText("1 change is saved on this phone and waiting to be shared.", in: app).waitForExistence(timeout: 20), "The one offline report was not visibly queued.")
        try openAcceptanceReportHistory("Acceptance last done", in: app)
        try requireOriginalLastDoneHistory(app)
        try require(acceptanceText("On this phone", in: app).exists && acceptanceText("Pending — saved on this phone", in: app).exists &&
            acceptanceText("Acceptance last done: Report done", in: app).exists, "The queued report does not retain its original card/action labels.")
        try require(!acceptanceText("Rejected — not shared", in: app).exists, "The offline operation was already rejected; inspect before continuing.")
        let withdraw = try uniqueAcceptanceButton("Withdraw mistaken report", in: app)
        try require(!withdraw.isEnabled, "A pending report did not disable correction of this card.")
        try safeScreenshot(app, name: "One offline last-done report retains original labels")
        try restoreAcceptanceDashboard(app)
        try require(acceptanceText("Offline copy", in: app).exists && acceptanceText("1 pending change on this phone", in: app).exists,
            "Leave this stage offline with exactly one pending last-done change.")
    }

    @MainActor
    func testInspectStaleLastDoneRejection() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            if app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the dashboard after stale-configuration inspection.") }
            }
        }
        try require(!app.buttons["History and corrections for Acceptance last done"].exists, "The old card name is still the active configuration.")
        _ = try uniqueAcceptanceButton("Acceptance last done revised: Updated completion", in: app)
        try require(acceptanceText("1 rejected change — see history", in: app).exists, "Expected the single stale report to be visibly rejected.")
        try openAcceptanceReportHistory("Acceptance last done revised", in: app)
        try requireOriginalLastDoneHistory(app)
        try require(acceptanceText("Card name when reported: Acceptance last done", in: app).exists,
            "Editing the card replaced the original accepted report's card name.")
        try require(acceptanceText("On this phone", in: app).exists && acceptanceText("Rejected — not shared", in: app).exists &&
            acceptanceText("Acceptance last done: Report done", in: app).exists &&
            acceptanceText("Card action changed. Refresh before recording again.", in: app).exists,
            "Expected the old configuration to remain as a rejected local report with its exact rejection reason.")
        try require(!acceptanceText("Pending — saved on this phone", in: app).exists && !acceptanceText("Updated completion", in: app).exists,
            "The stale report is still pending or was incorrectly relabeled as accepted updated activity.")
        try safeScreenshot(app, name: "Revised card preserves original history and rejects stale report")
        try restoreAcceptanceDashboard(app)
    }

    @MainActor
    private func requireLaundryFinishUndoHistory(_ app: XCUIApplication) throws {
        try require(!acceptanceText("On this phone", in: app).exists && !acceptanceText("Conflict — not applied to the cycle", in: app).exists &&
            !acceptanceText("Laundry removed", in: app).exists, "Laundry undo must be accepted without local operations, removal or a conflict.")
        for label in ["Accepted correction", "Withdrawn by a correction", "Report withdrawn", "Cycle finished", "Laundry started", "By Acceptance Owner · Human report"] {
            try require(acceptanceText(label, in: app).exists, "The accepted laundry undo is missing its original report, correction or attribution.")
        }
        try require(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Withdraws: Laundry — Cycle finished by Acceptance Owner, ")).firstMatch.exists,
            "The laundry correction does not identify the original finished transition.")
        _ = try uniqueAcceptanceButton("Withdraw mistaken report", in: app)
    }

    @MainActor
    private func requireLaundryRolledBackToStarted(_ app: XCUIApplication) throws {
        try require(acceptanceText("Laundry started", in: app).exists && acceptanceText("Cycle completion has not been reported.", in: app).exists,
            "The laundry dashboard did not roll back to the accepted started phase.")
        try require(!acceptanceText("Cycle finished", in: app).exists && !acceptanceText("Removal has not been reported.", in: app).exists,
            "The withdrawn finish still controls the laundry dashboard.")
        _ = try uniqueAcceptanceButton("Laundry: Report cycle finished", in: app)
    }

    @MainActor
    func testWithdrawLatestAcceptanceLaundryFinish() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            if app.alerts.count == 0 && app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the dashboard after laundry correction; inspect before retrying.") }
            }
        }
        try require(acceptanceText("Cycle finished", in: app).exists && acceptanceText("Removal has not been reported.", in: app).exists,
            "Laundry must start at the accepted finished phase.")
        _ = try uniqueAcceptanceButton("Laundry: Report laundry removed", in: app)
        try openAcceptanceReportHistory("Laundry", in: app)
        for label in ["Accepted report", "Laundry started", "Cycle finished", "By Acceptance Owner · Human report"] {
            try require(acceptanceText(label, in: app).exists, "Expected the two owner laundry transitions before correction.")
        }
        for label in ["On this phone", "Accepted correction", "Withdrawn by a correction", "Laundry removed", "Conflict — not applied to the cycle"] {
            try require(!acceptanceText(label, in: app).exists, "The laundry fixture has extra activity; inspect before correction.")
        }
        let withdraw = try uniqueAcceptanceButton("Withdraw mistaken report", in: app)
        try reveal(withdraw, in: app)
        try require(withdraw.isEnabled, "The latest laundry transition cannot be withdrawn.")
        withdraw.tap()
        let alert = app.alerts["Withdraw this report?"]
        try require(alert.waitForExistence(timeout: 10) && app.alerts.count == 1, "The laundry withdrawal dialog did not appear.")
        let prefix = "Laundry: Cycle finished by Acceptance Owner, "
        let suffix = ".\n\nThe original stays in history, marked as withdrawn with your name. It will no longer count toward the card’s last report."
        try require(alert.staticTexts.allElementsBoundByIndex.contains { $0.label.hasPrefix(prefix) && $0.label.hasSuffix(suffix) },
            "The dialog does not target the exact owner's finished transition; left unconfirmed.")
        let confirms = alert.buttons.matching(NSPredicate(format: "label == %@", "Withdraw report"))
        try require(confirms.count == 1 && confirms.firstMatch.isEnabled, "The laundry correction confirmation is ambiguous or disabled.")
        confirms.firstMatch.tap()
        try require(waitUntil(30) { !alert.exists && !acceptanceText("On this phone", in: app).exists && acceptanceText("Accepted correction", in: app).exists },
            "The single laundry correction did not become accepted; inspect before retrying.")
        try requireLaundryFinishUndoHistory(app)
        try safeScreenshot(app, name: "Accepted laundry correction preserves the finished report")
        try restoreAcceptanceDashboard(app)
        try requireLaundryRolledBackToStarted(app)
    }

    @MainActor
    func testInspectAcceptanceLaundryUndo() throws {
        let app = try authorizedAcceptanceReportDashboard()
        try requireLaundryRolledBackToStarted(app)
        try openAcceptanceReportHistory("Laundry", in: app)
        try requireLaundryFinishUndoHistory(app)
        try safeScreenshot(app, name: "Shared laundry undo and original history")
        try restoreAcceptanceDashboard(app)
    }

    @MainActor
    private func revealExtendedHistory(_ element: XCUIElement, in app: XCUIApplication, earlier: Bool) throws {
        try require(element.waitForExistence(timeout: 20), "Expected paginated-history control is absent.")
        for _ in 0..<30 {
            if element.isHittable { return }
            let scroll = app.scrollViews.firstMatch
            try require(scroll.exists, "Expected history scroll area is absent.")
            if earlier { scroll.swipeDown(velocity: .slow) } else { scroll.swipeUp(velocity: .slow) }
        }
        try require(element.isHittable, "Paginated-history control remained unreachable after bounded scrolling.")
    }

    @MainActor
    func testInspectAcceptanceHistoryPagination() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            let back = app.buttons["Back to dashboard"]
            if back.exists {
                do { try revealExtendedHistory(back, in: app, earlier: true); try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the dashboard after paginated-history inspection.") }
            }
        }
        try openAcceptanceReportHistory("Acceptance last done revised", in: app)
        let older = app.buttons["Show older history (1 remaining)"]
        try require(older.waitForExistence(timeout: 30) && acceptanceText("Updated completion", in: app).exists, "Seed exactly twenty newer reports after the one original report before this read-only check.")
        try require(!acceptanceText("Report done", in: app).exists && !acceptanceText("Card name when reported: Acceptance last done", in: app).exists,
            "The oldest report must be outside the first twenty-record page.")
        let withdraws = app.buttons.matching(NSPredicate(format: "label == %@", "Withdraw mistaken report"))
        try require(withdraws.count == 20 && !acceptanceText("Accepted correction", in: app).exists && !acceptanceText("Pending — saved on this phone", in: app).exists,
            "Expected exactly twenty displayed uncorrected reports and no pending write.")
        try revealExtendedHistory(older, in: app, earlier: false)
        try require(older.isEnabled, "The older-history control is disabled.")
        older.tap()
        try require(waitUntil(20) { !older.exists && withdraws.count == 21 && acceptanceText("Report done", in: app).exists &&
            acceptanceText("Card name when reported: Acceptance last done", in: app).exists }, "The final original report did not appear as the twenty-first retained record.")
        try require(!app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Show older history (")).firstMatch.exists, "Unexpected additional pages remain beyond the exact fixture.")
        let original = acceptanceText("Card name when reported: Acceptance last done", in: app)
        try revealExtendedHistory(original, in: app, earlier: false)
        try safeScreenshot(app, name: "Oldest immutable report remains in full paginated history")
        try revealExtendedHistory(app.buttons["Back to dashboard"], in: app, earlier: true)
        try restoreAcceptanceDashboard(app)
    }

    // Insert these members inside HouseSignalSmokeTests after independent review.
    // Run one method at a time after scoped fixture/account/state preflight.
    // Every method uses the existing write opt-in + configured-primary guard.
    // A failed confirmation outcome is not permission to retry a mutation.

    @MainActor
    private func openLifecycleOwnerSettings(_ app: XCUIApplication) throws {
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        let household = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Household")).firstMatch
        try revealEarlierControl(household, in: app)
        household.tap()
        try require(acceptanceText("Your shared space.", in: app).waitForExistence(timeout: 20), "Household settings did not open.")
        try require(acceptanceText("HouseSignal acceptance test", in: app).exists, "Unexpected household in lifecycle settings.")
        try require(acceptanceText("Signed in as \(email).", in: app).exists, "The configured primary identity changed.")
        try require(acceptanceText("Acceptance Owner (you)", in: app).exists, "The fixture owner is not the current person.")
        try require(acceptanceText("As the owner, delete the household before leaving or deleting your account.", in: app).exists, "The current fixture identity is not the household owner.")
    }

    @MainActor
    private func returnLifecycleDashboard(_ app: XCUIApplication) throws {
        let dashboard = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Dashboard")).firstMatch
        try revealEarlierControl(dashboard, in: app)
        dashboard.tap()
        try restoreAcceptanceDashboard(app)
    }

    @MainActor
    func testStartNextAcceptanceLaundry() throws {
        try reportAcceptanceFixtureOnce(
            cardName: "Laundry", buttonLabel: "Report laundry started", action: "Laundry started",
            previousAction: "Laundry removed", previousPhase: "Last cycle was reported removed.",
            resultingPhase: "Cycle completion has not been reported."
        )
    }

    @MainActor
    func testRemoveAcceptanceMember() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            // Leave an unexpected dialog open for inspection, without confirming it.
            if app.alerts.count == 0 && acceptanceText("Your shared space.", in: app).exists {
                do { try returnLifecycleDashboard(app) }
                catch { XCTFail("Could not restore the fixture dashboard after membership testing.") }
            }
        }
        try require(acceptanceText("2 of 2 members", in: app).exists, "Member removal requires the two-person fixture.")
        try openLifecycleOwnerSettings(app)
        try require(acceptanceText("Acceptance Member", in: app).exists, "The named synthetic member is absent.")
        let remove = try uniqueAcceptanceButton("Remove Acceptance Member", in: app)
        try reveal(remove, in: app)
        try require(remove.isEnabled, "Removing the named fixture member is disabled.")
        remove.tap()
        let alert = app.alerts["Remove Acceptance Member?"]
        try require(alert.waitForExistence(timeout: 10) && app.alerts.count == 1, "The exact synthetic-member removal dialog did not appear.")
        let message = "New shared access and uploads will be blocked. Their earlier reports stay in the household. A phone that stays offline can retain its old local copy until it reconnects."
        let body = alert.staticTexts.matching(NSPredicate(format: "label == %@", message)).firstMatch
        try require(body.exists, "The member-removal confirmation has unexpected consequences; left unconfirmed.")
        let confirms = alert.buttons.matching(NSPredicate(format: "label == %@", "Remove member"))
        try require(confirms.count == 1 && confirms.firstMatch.isEnabled, "The member-removal confirmation is ambiguous or disabled.")
        confirms.firstMatch.tap() // Exactly one removal of the named synthetic member.
        try require(waitUntil(30) {
            !alert.exists && !remove.exists &&
                !acceptanceText("Acceptance Member", in: app).exists &&
                acceptanceText("Acceptance Owner (you)", in: app).exists &&
                app.buttons["Create invitation"].exists && app.buttons["Create invitation"].isEnabled
        }, "The named member's removal was not reflected in the owner view; inspect before retrying.")
        try require(acceptanceText("HouseSignal acceptance test", in: app).exists, "The fixture household disappeared during member removal.")
        try returnLifecycleDashboard(app)
        try require(acceptanceText("1 of 2 members", in: app).exists, "The owner-only membership count did not appear.")
        // Dashboard captures contain fixture cards/reports, not settings email or invitation codes.
        try safeScreenshot(app, name: "Synthetic member removed; owner household retained")
    }

    @MainActor
    func testInspectDeletedMemberEvent() throws {
        let app = try authorizedAcceptanceReportDashboard()
        defer {
            if app.alerts.count == 0 && app.buttons["Back to dashboard"].exists {
                do { try restoreAcceptanceDashboard(app) }
                catch { XCTFail("Could not restore the fixture dashboard after attribution inspection.") }
            }
        }
        try openAcceptanceReportHistory("Acceptance event", in: app)
        try require(!acceptanceText("On this phone", in: app).exists, "Resolve phone-only event operations before attribution inspection.")
        try require(acceptanceText("Accepted report", in: app).exists && acceptanceText("Report acceptance event", in: app).exists, "The synthetic event's accepted history is absent.")
        try require(acceptanceText("By Deleted member · Human report", in: app).waitForExistence(timeout: 20), "The deleted member's retained event attribution is absent.")
        try safeScreenshot(app, name: "Synthetic member event retained with anonymous attribution")
        try restoreAcceptanceDashboard(app)
    }

    @MainActor
    func testDeleteAcceptanceHousehold() throws {
        let app = try authorizedAcceptanceReportDashboard()
        try openLifecycleOwnerSettings(app)
        let deletion = try uniqueAcceptanceButton("Delete household and its records", in: app)
        try reveal(deletion, in: app)
        try require(deletion.isEnabled, "Deleting the authorized fixture household is disabled.")
        deletion.tap()
        let alert = app.alerts["Permanently delete this household?"]
        try require(alert.waitForExistence(timeout: 10) && app.alerts.count == 1, "The expected household-deletion dialog did not appear.")
        let message = "This removes the shared cards, reports, correction history, invitations, and memberships for both adults. The other phone clears its copy when it reconnects. Existing exports and indefinitely offline copies cannot be recalled. This cannot be undone."
        let body = alert.staticTexts.matching(NSPredicate(format: "label == %@", message)).firstMatch
        try require(body.exists, "The household-deletion confirmation has unexpected consequences; left unconfirmed.")
        let confirms = alert.buttons.matching(NSPredicate(format: "label == %@", "Delete household"))
        try require(confirms.count == 1 && confirms.firstMatch.isEnabled, "The household-deletion confirmation is ambiguous or disabled.")
        confirms.firstMatch.tap() // Exactly one deletion of the preflighted synthetic household.
        try requireSignedInSetup(app)
        try require(app.alerts.count == 0, "A dialog remains after fixture deletion.")
        try require(acceptanceText("The household and its shared records were deleted. Offline copies clear when they reconnect.", in: app).exists, "The household-deletion success notice is absent; inspect before retrying.")
        let email = ProcessInfo.processInfo.environment["HS_SMOKE_EMAIL"] ?? ""
        try require(acceptanceText("Signed in as \(email). Joining shares household reports with the other member.", in: app).exists, "The retained primary identity is not shown after fixture deletion.")
        try require(!acceptanceText("HouseSignal acceptance test", in: app).exists && !acceptanceText("A glance at home.", in: app).exists, "The deleted fixture still appears as an active household.")
        // Do not capture this setup screen: it displays the retained primary email.
        // Never activate Delete my account or Sign out; the primary account stays.
    }

}
