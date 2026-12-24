import XCTest

final class ImageMarkupUITests: XCTestCase {
    @MainActor
    func testActualSizeFitAndSendMarkup() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:screens"]
        app.launch()

        let stage = app.descendants(matching: .any)["canvas-image-stage"].firstMatch
        XCTAssertTrue(stage.waitForExistence(timeout: 20))
        app.buttons["Actual size"].tap()
        app.buttons["Fit"].tap()
        XCTAssertEqual(stage.value as? String, "100%")
        app.buttons["Markup"].tap()

        app.buttons["Arrow"].tap()
        let start = stage.coordinate(withNormalizedOffset: CGVector(dx: 0.42, dy: 0.35))
        let end = stage.coordinate(withNormalizedOffset: CGVector(dx: 0.60, dy: 0.55))
        start.press(forDuration: 0.1, thenDragTo: end)

        app.buttons["Text"].tap()
        stage.coordinate(withNormalizedOffset: CGVector(dx: 0.39, dy: 0.63)).tap()
        let label = app.alerts["Add text"].textFields.firstMatch
        XCTAssertTrue(label.waitForExistence(timeout: 5))
        label.tap()
        label.typeText("Check this row")
        app.alerts["Add text"].buttons["Place"].tap()

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Canvas image with arrow, text, and send controls"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        let send = app.buttons["canvas-image-send-markup"]
        XCTAssertTrue(send.isEnabled)
        send.tap()
        XCTAssertTrue(app.staticTexts["Marked image sent"].waitForExistence(timeout: 10))
    }
}
