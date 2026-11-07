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
    private func authorizedAcceptanceReportDashboard() throws -> XCUIApplication {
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
            app.buttons["Sync now"].exists && app.buttons["Sync now"].isEnabled &&
                acceptanceText("Connected", in: app).exists &&
                acceptanceText("Reports below are the last accepted household snapshot.", in: app).exists
        }, "The household is not idle and online with an accepted snapshot.")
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
