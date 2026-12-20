import XCTest

final class HomeFeedUITests: XCTestCase {
    @MainActor
    func testMateReplyAndActivityCanBeExpanded() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "session:a1"]
        app.launch()

        func textContaining(_ text: String) -> XCUIElement {
            app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        }
        XCTAssertTrue(textContaining("PR #418 looks good").waitForExistence(timeout: 15))
        let preview = XCTAttachment(screenshot: app.screenshot())
        preview.name = "Mate thread before expanding"
        preview.lifetime = .keepAlways
        add(preview)

        // The coding detail lives in the "What I did" sheet now.
        XCTAssertFalse(app.staticTexts["Read sync.ts"].exists)
        // The chip reads "What I did · a step failed"; VoiceOver hears it with a
        // comma, and that accessibility label is what XCUITest matches.
        let steps = app.buttons["What I did, a step failed"]
        XCTAssertTrue(steps.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["What I did"].exists)
        steps.tap()
        XCTAssertTrue(app.navigationBars["What I did · Reviewer"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Read sync.ts"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Read sync.ts · failed"].exists)
        XCTAssertTrue(app.staticTexts["Check retry settings · failed"].exists)
        XCTAssertTrue(app.staticTexts["Thought"].exists)
        app.buttons["Show failure"].tap()
        XCTAssertTrue(app.staticTexts["retries.toml was not found."].waitForExistence(timeout: 5))
        app.buttons["Done"].tap()

        let expand = app.buttons["Show full reply"]
        XCTAssertTrue(expand.exists)
        XCTAssertFalse(textContaining("The retry delay is the last follow-up.").exists)
        expand.tap()
        XCTAssertTrue(textContaining("The retry delay is the last follow-up.").waitForExistence(timeout: 5))
    }

    @MainActor
    func testMateApprovalShowsTheDecision() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "session:a1"]
        app.launch()
        let deny = app.buttons["Not now"]
        XCTAssertTrue(deny.waitForExistence(timeout: 15))
        deny.tap()
        XCTAssertTrue(app.staticTexts["Denied"].waitForExistence(timeout: 5))
        XCTAssertFalse(deny.exists)
        XCTAssertFalse(app.buttons["Always"].exists)
    }

    @MainActor
    func testPinnedSessionsShowWhenTheyAreWorking() {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "home"]
        app.launch()

        // Sessions live under the bar's Sessions tab now.
        let sessions = app.buttons["Sessions"]
        XCTAssertTrue(sessions.waitForExistence(timeout: 15))
        sessions.tap()

        let turn = app.descendants(matching: .any)["session-row-d1"].firstMatch
        let background = app.descendants(matching: .any)["session-row-d4"].firstMatch
        XCTAssertTrue(turn.waitForExistence(timeout: 15))
        XCTAssertTrue(background.waitForExistence(timeout: 5))

        let proof = XCTAttachment(screenshot: app.screenshot())
        proof.name = "Pinned session status on iPhone"
        proof.lifetime = .keepAlways
        add(proof)

        XCTAssertTrue(turn.label.contains("Working"), turn.label)
        XCTAssertTrue(background.label.contains("Working"), background.label)
    }

    @MainActor
    func testHomePutsMatesFirstAndTheBarSwitchesToSessions() {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "home"]
        app.launch()

        XCTAssertTrue(app.staticTexts["Mates"].waitForExistence(timeout: 15))
        let mate = app.descendants(matching: .any).matching(identifier: "mate-row-reviewer").firstMatch
        XCTAssertTrue(mate.waitForExistence(timeout: 15), "the home lists mates, not sessions")
        XCTAssertFalse(app.descendants(matching: .any)["session-row-d1"].firstMatch.exists)

        let bar = app.buttons["Mates"]
        let sessions = app.buttons["Sessions"]
        let automations = app.buttons["Automations"]
        XCTAssertTrue(bar.exists && sessions.exists && automations.exists)
        XCTAssertTrue(app.buttons["Search"].exists)
        // The bar floats over the list, 16 pt from the screen edge, with the
        // search button's own circle on the other side of it.
        XCTAssertEqual(bar.frame.midY, sessions.frame.midY, accuracy: 1)
        XCTAssertEqual(app.frame.maxX - app.buttons["Search"].frame.maxX, 16, accuracy: 2)
        XCTAssertTrue(mate.label.contains("Needs you"), "the Reviewer asks to merge: \(mate.label)")

        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Mates home on iPhone"
        shot.lifetime = .keepAlways
        add(shot)

        sessions.tap()
        XCTAssertTrue(app.staticTexts["Sessions"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["session-row-d1"].firstMatch.waitForExistence(timeout: 15))
        XCTAssertFalse(mate.exists)

        automations.tap()
        XCTAssertTrue(app.staticTexts["Automations"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["new-automation"].exists)
        XCTAssertTrue(automations.isSelected)
        XCTAssertTrue(bar.isHittable && sessions.isHittable)
        XCTAssertFalse(app.buttons["Home"].exists)
        sessions.tap()
        XCTAssertTrue(app.staticTexts["Sessions"].waitForExistence(timeout: 5))
        bar.tap()
        XCTAssertTrue(mate.waitForExistence(timeout: 5))
    }

    @MainActor
    func testReportBugFromSlackIncludesTheScreen() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "slack:T01/C01"]
        app.launch()

        XCTAssertTrue(app.navigationBars["#deploys"].waitForExistence(timeout: 15))
        let report = app.buttons["Report a bug"]
        XCTAssertTrue(report.waitForExistence(timeout: 10))
        report.tap()

        XCTAssertTrue(app.navigationBars["Report a bug"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.images["Screenshot of this screen"].exists)
        let preview = XCTAttachment(screenshot: app.screenshot())
        preview.name = "iPhone bug report preview"
        preview.lifetime = .keepAlways
        add(preview)
        let note = app.textViews["bug-report-note"]
        note.tap()
        note.typeText("Test report from Slack")
        app.buttons["Send report"].tap()
        XCTAssertTrue(app.alerts["Report sent"].waitForExistence(timeout: 10))
        app.alerts.buttons["OK"].tap()
        XCTAssertTrue(app.navigationBars["#deploys"].exists)
    }

    @MainActor
    func testSlackDetailCanReturnHomeAndComposeKeepsPersonalMessagingOut() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "slack:T01/C01"]
        app.launch()

        let conversation = app.navigationBars["#deploys"]
        XCTAssertTrue(conversation.waitForExistence(timeout: 10))
        XCTAssertTrue(app.textFields["slack-conversation-C01"].exists)

        // The conversation uses the detail column, so going back returns to the home feed.
        let back = conversation.buttons["BackButton"]
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        XCTAssertTrue(app.staticTexts["Mates"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Search"].exists)

        let compose = app.buttons["compose-menu"]
        XCTAssertTrue(compose.waitForExistence(timeout: 5))
        compose.tap()
        XCTAssertTrue(app.buttons["new-session"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Message in Slack"].exists)
        XCTAssertTrue(app.buttons["Automations"].exists)
        XCTAssertTrue(app.buttons["Settings"].exists)
        XCTAssertTrue(app.buttons["Report a bug"].exists)

        app.buttons["new-session"].tap()
        XCTAssertTrue(app.navigationBars["New session"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Project"].exists)
        let prompt = app.descendants(matching: .any).matching(identifier: "prompt-composer").firstMatch
        XCTAssertTrue(prompt.waitForExistence(timeout: 5))
        prompt.tap()
        prompt.typeText("/rev")
        let skill = app.buttons["skill-review"]
        XCTAssertTrue(skill.waitForExistence(timeout: 5))
        skill.tap()
        XCTAssertTrue((prompt.value as? String)?.hasPrefix("/review ") == true)
    }
}
