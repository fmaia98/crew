import XCTest

final class MarkdownDocumentUITests: XCTestCase {
    @MainActor
    func testCanvasMarkdownOpensEditsAndSaves() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:notes"]
        app.launch()

        XCTAssertTrue(app.navigationBars["ARCHITECTURE.md"].waitForExistence(timeout: 15))
        let editorMode = app.buttons["Edit"]
        XCTAssertTrue(editorMode.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["How a session runs"].exists)
        editorMode.tap()

        let source = app.textViews["markdown-source"]
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        source.tap()
        source.typeText(" updated")
        let save = app.buttons["Save"]
        XCTAssertTrue(save.isEnabled)
        save.tap()
        let status = app.staticTexts["markdown-save-status"]
        let saved = NSPredicate(format: "label == %@", "Saved")
        expectation(for: saved, evaluatedWith: status)
        waitForExpectations(timeout: 8)
        XCTAssertFalse(save.isEnabled)
        XCTAssertTrue((source.value as? String)?.contains("updated") == true)
    }
}
