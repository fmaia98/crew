import XCTest
@testable import Crew

@MainActor
final class TodoPlanTests: XCTestCase {
    private func artifact(_ items: JSON) throws -> CanvasArtifact {
        try XCTUnwrap(CanvasArtifact([
            "id": "plan", "sessionId": "s", "kind": "todo", "title": "Plan",
            "updatedAt": 3, "revision": 2,
            "data": ["items": items, "engineItems": [["id": "from-engine"]]],
        ]))
    }

    func testDecodesAndEditsEveryStatusWithoutDroppingFields() throws {
        let items: JSON = [
            ["id": "a", "text": "Map flow", "status": "pending"],
            ["id": "b", "text": "Handle retry", "status": "in_progress"],
            ["id": "c", "text": "Trace start", "status": "done"],
            ["id": "d", "text": "Check replay", "status": "blocked", "detail": "No fixture", "extra": 7],
        ]
        let plan = try XCTUnwrap(TodoPlan(artifact(items)))
        XCTAssertEqual(plan.steps.map(\.status), [.pending, .inProgress, .done, .blocked])
        XCTAssertEqual(plan.completed, 1)
        XCTAssertEqual(plan.steps.last?.detail, "No fixture")
        for status in TodoStatus.allCases where status != .blocked {
            let patch = JSON.object(try XCTUnwrap(plan.statusPatch(for: "d", status: status)))
            XCTAssertEqual(patch["data"]["items"][3]["status"], .string(status.rawValue))
            XCTAssertEqual(patch["data"]["items"][3]["user"], true)
            XCTAssertEqual(patch["data"]["items"][3]["extra"], 7)
            XCTAssertEqual(patch["data"]["items"][3]["detail"], "No fixture")
            XCTAssertEqual(Array(patch["data"]["items"].list.prefix(3)), Array(items.list.prefix(3)))
            XCTAssertNil(patch["data"].object?["engineItems"])
        }
        let done = JSON.object(try XCTUnwrap(plan.statusPatch(for: "d", status: .done)))
        XCTAssertEqual(done["summary"], "2 of 4")
        XCTAssertNil(plan.statusPatch(for: "d", status: .blocked))
        XCTAssertNil(plan.statusPatch(for: "missing", status: .done))
    }

    func testAddsStepsAndPreservesZeroItemPlans() throws {
        let plan = try XCTUnwrap(TodoPlan(artifact([])))
        let patch = JSON.object(plan.addPatch("Review"))
        XCTAssertEqual(patch["summary"], "0 of 1")
        let added = patch["data"]["items"][0]
        XCTAssertEqual(added["text"], "Review")
        XCTAssertEqual(added["status"], "pending")
        XCTAssertEqual(added["user"], true)
        XCTAssertTrue(added["id"].text.hasPrefix("user-"))
        XCTAssertNil(TodoPlan(try artifact([["id": "a", "text": "Unknown", "status": "unrecognized"]])))
    }

    func testDemoPlanEditsUpdateTheThreadProgress() async throws {
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: DemoTransport(), demo: true)
        yard.start()
        try await Task.sleep(for: .milliseconds(400))
        yard.view("d-canvas")
        try await Task.sleep(for: .milliseconds(300))
        let reference = try XCTUnwrap(yard.items("d-canvas").latestTodo)
        XCTAssertEqual(yard.sessions["d-canvas"]?.status, .running)
        XCTAssertEqual(reference.summary, "3 of 7")

        let result = await yard.loadArtifact(reference)
        let plan = try XCTUnwrap(TodoPlan(result.get()))
        let patch = try XCTUnwrap(plan.statusPatch(for: "heartbeat", status: .done))
        let edit = await yard.editArtifact(reference, patch: patch, change: "marked heartbeat done")
        try edit.get()

        let updated = try XCTUnwrap(yard.items("d-canvas").latestTodo)
        XCTAssertEqual(updated.id, reference.id)
        XCTAssertEqual(updated.revision, reference.revision + 1)
        XCTAssertEqual(updated.summary, "4 of 7")
        let response = await yard.loadArtifact(updated)
        let saved = try XCTUnwrap(TodoPlan(response.get()))
        XCTAssertEqual(saved.steps.first(where: { $0.id == "heartbeat" })?.status, .done)
    }
}
