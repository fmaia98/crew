import XCTest
@testable import Crew

@MainActor
final class ArtifactTests: XCTestCase {
    private func ref(_ revision: Int, kind: String = "todo") -> JSON {
        [
            "id": "plan", "sessionId": "s1", "kind": .string(kind), "title": "Release plan",
            "updatedAt": 1800000000000, "revision": .number(Double(revision)),
            "turn": 2, "source": "Chat", "summary": "3 of 7",
        ]
    }

    func testArtifactRevisionsUpdateOneCardAndClearQueuedEdits() throws {
        var thread = ThreadState()
        thread.event(["type": "artifact", "artifact": ref(2), "userEdit": "checked tests"], seq: 2)
        thread.history([
            ["type": "artifact", "artifact": ref(1)],
            ["type": "assistant_message", "itemId": "answer", "text": "The plan is ready."],
        ])
        thread.event(["type": "artifact", "artifact": ref(1)], seq: 3)
        XCTAssertEqual(thread.items.count, 2)
        let updated = try XCTUnwrap(ArtifactReference(ref(2)))
        XCTAssertEqual(thread.items.first, .artifact(key: "e0", reference: updated, pendingEdit: 2))
        thread.event(["type": "artifact_edits_sent", "through": 1], seq: 4)
        XCTAssertEqual(thread.items.first, .artifact(key: "e0", reference: updated, pendingEdit: 2))
        thread.event(["type": "artifact_edits_sent", "through": 2], seq: 5)
        XCTAssertEqual(thread.items.first, .artifact(key: "e0", reference: updated, pendingEdit: nil))
    }

    func testAllArtifactKindsDecodeIncludingFutureKinds() throws {
        for kind in ["board", "mermaid", "images", "todo", "markdown", "design", "future"] {
            let reference = try XCTUnwrap(ArtifactReference(ref(1, kind: kind)))
            XCTAssertEqual(reference.kind, kind)
            XCTAssertEqual(reference.preview, "3 of 7")
        }
        XCTAssertNil(ArtifactReference(ref(0)))
        XCTAssertNil(CanvasArtifact(ref(1)))
    }

    func testArtifactGetAndEditUseTheReferenceRevision() async throws {
        let transport = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: transport)
        yard.start()
        transport.say(["op": "snapshot", "sessions": []])
        let reference = try XCTUnwrap(ArtifactReference(ref(3)))

        async let loaded = yard.loadArtifact(reference)
        try await Task.sleep(for: .milliseconds(20))
        let get = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(get["op"], "artifact.get")
        XCTAssertEqual(get["sessionId"], "s1")
        XCTAssertEqual(get["id"], "plan")
        XCTAssertEqual(get["revision"], 3)
        var artifact = try XCTUnwrap(ref(3).object)
        artifact["data"] = ["steps": []]
        transport.say(["op": "artifact.data", "sessionId": "s1", "ref": get["ref"], "artifact": .object(artifact)])
        let response = await loaded
        XCTAssertEqual(try response.get().data["steps"], [])

        async let edited = yard.editArtifact(reference, patch: ["data": ["steps": []]], change: "updated the plan", sendNow: true)
        try await Task.sleep(for: .milliseconds(20))
        let edit = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(edit["op"], "artifact.edit")
        XCTAssertEqual(edit["revision"], 3)
        XCTAssertEqual(edit["change"], "updated the plan")
        XCTAssertEqual(edit["sendNow"], true)
        XCTAssertEqual(edit["patch"]["data"]["steps"], [])
        transport.say(["op": "artifact.edited", "sessionId": "s1", "ref": edit["ref"]])
        let editResult = await edited
        try editResult.get()
    }
}
