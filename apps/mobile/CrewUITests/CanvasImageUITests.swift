import XCTest

final class CanvasImageUITests: XCTestCase {
    @MainActor
    func testFilmstripZoomAndComparison() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-screen", "artifact:d-canvas:screens"]
        app.launch()

        let filename = app.staticTexts["canvas-image-name"]
        XCTAssertTrue(filename.waitForExistence(timeout: 15))
        XCTAssertEqual(filename.label, "light-work-processes.jpg")
        let second = app.buttons["dark-work-processes.jpg"]
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        second.tap()
        XCTAssertEqual(filename.label, "dark-work-processes.jpg")

        let stage = app.descendants(matching: .any)["canvas-image-stage"].firstMatch
        XCTAssertTrue(stage.waitForExistence(timeout: 10))
        stage.pinch(withScale: 2, velocity: 1)
        XCTAssertNotEqual(stage.value as? String, "100%")
        app.buttons["canvas-image-compare"].tap()
        let slider = app.sliders["canvas-image-slider"]
        XCTAssertTrue(slider.waitForExistence(timeout: 5))
        slider.adjust(toNormalizedSliderPosition: 0.7)

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Canvas images with comparison and filmstrip"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
