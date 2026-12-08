import XCTest

final class BoardUITests: XCTestCase {
    @MainActor
    func testOpenBoardInspectHistoryAndAskAboutNode() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:architecture"]
        app.launch()

        let daemon = app.buttons["board-node-yardd"]
        XCTAssertTrue(daemon.waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["board-node-hub"].exists)
        let proof = XCTAttachment(screenshot: app.screenshot())
        proof.name = "C1 architecture board fitted on iPhone"
        proof.lifetime = .keepAlways
        add(proof)

        app.buttons["board-history"].tap()
        app.buttons["Turn 1"].tap()
        XCTAssertTrue(app.buttons["Latest"].waitForExistence(timeout: 5))
        XCTAssertTrue(daemon.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["board-node-hub"].exists)
        XCTAssertFalse(app.buttons["Sticky note"].exists)

        app.buttons["Latest"].tap()
        XCTAssertTrue(app.buttons["board-node-hub"].waitForExistence(timeout: 5))
        daemon.tap()
        let ask = app.buttons["board-ask"]
        XCTAssertTrue(ask.waitForExistence(timeout: 5))
        ask.tap()
        let composer = app.descendants(matching: .any).matching(identifier: "prompt-composer").firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 5))
        let draft = composer.value as? String ?? ""
        XCTAssertTrue(draft.contains("Tell me about yardd on Crew architecture."))
        XCTAssertTrue(draft.contains("\"node\":\"yardd\""))
    }
}
