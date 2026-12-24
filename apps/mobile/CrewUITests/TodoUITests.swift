import XCTest

final class TodoUITests: XCTestCase {
    @MainActor
    func testRunningPlanCanBeOpenedAndCheckedOff() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "session:d-canvas"]
        app.launch()

        let progress = app.buttons["todo-progress"]
        XCTAssertTrue(progress.waitForExistence(timeout: 15))
        XCTAssertTrue(progress.label.contains("3 of 7"), progress.label)
        progress.tap()

        let check = app.buttons["Mark Wire the hub heartbeat done"]
        XCTAssertTrue(check.waitForExistence(timeout: 10))
        check.tap()
        XCTAssertTrue(app.staticTexts["4 of 7 complete"].waitForExistence(timeout: 10))
        app.navigationBars.buttons["Close"].tap()
        XCTAssertTrue(progress.waitForExistence(timeout: 5))
        XCTAssertTrue(progress.label.contains("4 of 7"), progress.label)
    }
}
