import XCTest
@testable import Crew

@MainActor
final class BoardTests: XCTestCase {
    private func document() throws -> BoardDocument {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "crew-board", withExtension: "json"))
        let fixture = try XCTUnwrap(JSON.parse(try Data(contentsOf: url))?.object)
        return try XCTUnwrap(BoardDocument(fixture))
    }

    func testCrewGraphFitsGroupsAndKeepsLayoutAcrossEdits() throws {
        let board = try document()
        let layout = BoardLayout.make(board)
        XCTAssertEqual(layout.boxes.count, 16)
        XCTAssertEqual(layout.connections.count, 13)
        let harnesses = try XCTUnwrap(layout.groups.first { $0.id == "harnesses" })
        let daemon = try XCTUnwrap(layout.boxes.first { $0.id == "yardd" })
        XCTAssertGreaterThan(harnesses.frame.minY, daemon.frame.midY)
        XCTAssertGreaterThanOrEqual(layout.bounds.maxX - harnesses.frame.maxX, 24)
        XCTAssertGreaterThanOrEqual(layout.bounds.maxY - harnesses.frame.maxY, 24)
        for box in layout.boxes {
            XCTAssertFalse(layout.boxes.contains { $0.id != box.id && $0.frame.intersects(box.frame) })
        }

        let pin = CGPoint(x: -520, y: 260)
        let patch = board.move("yardd", to: pin)
        let url = try XCTUnwrap(Bundle.main.url(forResource: "crew-board", withExtension: "json"))
        var data = try XCTUnwrap(JSON.parse(try Data(contentsOf: url))?.object)
        data.merge(try XCTUnwrap(patch["data"]?.object)) { _, new in new }
        let moved = try XCTUnwrap(BoardDocument(data))
        let next = BoardLayout.make(moved, previous: layout)
        XCTAssertEqual(next.boxes.first { $0.id == "yardd" }?.frame.origin, pin)
        XCTAssertEqual(next.boxes.first { $0.id == "mac" }?.frame, layout.boxes.first { $0.id == "mac" }?.frame)
        XCTAssertEqual(moved.changes(from: board), ["yardd": .changed])
    }

    func testBoardHistoryRetainsNewestRevisionOfEachTurnWithoutChangingCards() throws {
        func event(_ revision: Int, turn: Int) -> JSON {
            ["type": "artifact", "artifact": [
                "id": "architecture", "sessionId": "s1", "kind": "board", "title": "Architecture",
                "updatedAt": 123, "revision": .number(Double(revision)), "turn": .number(Double(turn)),
            ]]
        }
        var thread = ThreadState()
        thread.event(event(3, turn: 2), seq: 2)
        thread.history([event(1, turn: 1), event(2, turn: 1)])
        thread.event(event(4, turn: 2), seq: 3)
        XCTAssertEqual(thread.boards["architecture"].map(\.revision), [2, 4])
        XCTAssertEqual(thread.items.count, 1)
        guard case .artifact(_, let latest, _) = try XCTUnwrap(thread.items.first) else {
            return XCTFail("Expected one board card")
        }
        XCTAssertEqual(latest.revision, 4)
    }

    func testExportContainsEditableShapesAndDirectedConnections() throws {
        let board = try document()
        let scene = BoardExport.scene(board: board, layout: BoardLayout.make(board), sketch: false)
        XCTAssertEqual(scene["type"], "excalidraw")
        XCTAssertEqual(scene["version"], 2)
        let elements = scene["elements"].list
        XCTAssertTrue(elements.contains { $0["type"] == "text" && $0["text"].text.contains("Rust daemon") })
        XCTAssertEqual(elements.filter { $0["type"] == "arrow" }.count, 13)
        XCTAssertTrue(elements.contains { $0["type"] == "arrow" && $0["startArrowhead"] == "arrow" })
        XCTAssertTrue(elements.contains { $0["id"] == "group:harnesses" && $0["strokeStyle"] == "dashed" })
    }
}
