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
            if scroll.exists { scroll.swipeUp() } else { app.swipeUp() }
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
}
