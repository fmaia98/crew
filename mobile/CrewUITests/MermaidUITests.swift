import XCTest

final class MermaidUITests: XCTestCase {
    @MainActor
    func testDiagramRendersFromTheBundleAndSourceIsEditable() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:reconnect"]
        app.launch()

        XCTAssertTrue(app.navigationBars["Session start, end to end"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Pinch to zoom"].waitForExistence(timeout: 20))
        let webView = app.webViews.firstMatch
        XCTAssertTrue(webView.waitForExistence(timeout: 5))
        webView.pinch(withScale: 2, velocity: 1)
        webView.swipeUp()

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Mermaid diagram after pinch and pan"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        app.buttons["Source"].tap()
        let source = app.textViews["mermaid-source"]
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        XCTAssertTrue((source.value as? String)?.contains("sequenceDiagram") == true)
        XCTAssertTrue((source.value as? String)?.contains("WebSocket push") == true)
    }
    @MainActor
    func testEditorSavesSource() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:reconnect"]
        app.launch()
        XCTAssertTrue(app.buttons["Open as board"].waitForExistence(timeout: 20))
        app.buttons["Source"].tap()
        let editor = app.textViews["mermaid-source"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        editor.tap()
        editor.typeText(" ")
        let save = app.buttons["Save"]
        XCTAssertTrue(save.isEnabled)
        save.tap()
        let saved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == false"), object: save)
        XCTAssertEqual(XCTWaiter.wait(for: [saved], timeout: 10), .completed)
    }

    @MainActor
    func testOpenAsBoardWaitsForThePublishedCard() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:reconnect"]
        app.launch()
        let convert = app.buttons["Open as board"]
        XCTAssertTrue(convert.waitForExistence(timeout: 20))
        let valid = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: convert)
        XCTAssertEqual(XCTWaiter.wait(for: [valid], timeout: 10), .completed)
        convert.tap()
        let opened = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: convert)
        XCTAssertEqual(XCTWaiter.wait(for: [opened], timeout: 10), .completed)
        XCTAssertTrue(app.navigationBars["Session start, end to end"].exists)
        app.buttons["Close"].tap()
        let board = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Board · 3 nodes")).firstMatch
        XCTAssertTrue(board.waitForExistence(timeout: 10))
    }

}
