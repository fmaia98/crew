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

        // The coding detail stays collapsed inline inside "What I did" until expanded.
        XCTAssertFalse(app.staticTexts["Read sync.ts"].exists)
        let steps = app.buttons["What I did, a step failed"]
        XCTAssertTrue(steps.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["What I did"].exists)
        steps.tap()
        XCTAssertTrue(app.staticTexts["Read sync.ts"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Read sync.ts · failed"].exists)
        let failedCard = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Check retry settings · failed")).firstMatch
        XCTAssertTrue(failedCard.waitForExistence(timeout: 5))
        let thoughtCard = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Thought")).firstMatch
        XCTAssertTrue(thoughtCard.exists)
        failedCard.tap()
        XCTAssertTrue(app.staticTexts["retries.toml was not found."].waitForExistence(timeout: 5))
        steps.tap()
        XCTAssertFalse(app.staticTexts["Read sync.ts"].exists)

        let expand = app.buttons["Show full reply"]
        XCTAssertTrue(expand.exists)
        XCTAssertFalse(textContaining("The retry delay is the last follow-up.").exists)
        expand.tap()
        XCTAssertTrue(textContaining("The retry delay is the last follow-up.").waitForExistence(timeout: 5))
    }

    @MainActor
    func testCodingSessionSubagentAndToolCards() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "session:d3"]
        app.launch()

        let activity = app.buttons["Activity"]
        XCTAssertTrue(activity.waitForExistence(timeout: 15))
        let subagent = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Survey the sync code")).firstMatch
        XCTAssertFalse(subagent.exists)

        activity.tap()
        XCTAssertTrue(subagent.waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["The queue retries forever on 4xx."].exists)
        subagent.tap()
        XCTAssertTrue(app.staticTexts["The queue retries forever on 4xx."].waitForExistence(timeout: 5))
        let readCard = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "src/sync/queue.ts")).firstMatch
        XCTAssertTrue(readCard.exists)

        let expandedShot = XCTAttachment(screenshot: app.screenshot())
        expandedShot.name = "Coding session expanded subagent cards"
        expandedShot.lifetime = .keepAlways
        add(expandedShot)

        activity.tap()
        XCTAssertFalse(subagent.exists)
    }

    @MainActor
    func testRunningCodingSessionShowsLiveTickerAndCards() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "session:d1"]
        app.launch()

        let liveActivity = app.buttons["Edited 3 files"]
        XCTAssertTrue(liveActivity.waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["Working"].exists)

        liveActivity.tap()
        let bashCard = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "xcodebuild test")).firstMatch
        XCTAssertTrue(bashCard.waitForExistence(timeout: 5))
        bashCard.tap()
        XCTAssertTrue(app.staticTexts["** TEST SUCCEEDED **"].waitForExistence(timeout: 5))

        let runningShot = XCTAttachment(screenshot: app.screenshot())
        runningShot.name = "Running coding session with expanded Bash card"
        runningShot.lifetime = .keepAlways
        add(runningShot)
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

        XCTAssertTrue(app.buttons["New mate"].exists)

        sessions.tap()
        XCTAssertTrue(app.staticTexts["Sessions"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["session-row-d1"].firstMatch.waitForExistence(timeout: 15))
        XCTAssertFalse(mate.exists)
        // The + makes what the tab lists: on Sessions, a session, not a mate.
        let plus = app.buttons["New session"]
        XCTAssertTrue(plus.exists)
        XCTAssertFalse(app.buttons["New mate"].exists)
        plus.tap()
        XCTAssertTrue(app.navigationBars["New session"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.navigationBars["New mate"].exists)
        let newSession = XCTAttachment(screenshot: app.screenshot())
        newSession.name = "Sessions tab + opens New session"
        newSession.lifetime = .keepAlways
        add(newSession)
        app.navigationBars["New session"].buttons["Close"].tap()
        XCTAssertTrue(app.staticTexts["Sessions"].waitForExistence(timeout: 5))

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
    func testSlackConversationHasNoReportAction() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "slack:T01/C01"]
        app.launch()

        XCTAssertTrue(app.navigationBars["#deploys"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["Report a bug"].exists)
        XCTAssertTrue(app.textFields["slack-conversation-C01"].exists)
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
        XCTAssertFalse(app.buttons["Report a bug"].exists)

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
