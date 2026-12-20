import XCTest
@testable import Crew

@MainActor
final class MatesTests: XCTestCase {
    private func yard(_ snapshot: JSON) -> Yard {
        let transport = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: transport)
        yard.start()
        transport.say(snapshot)
        return yard
    }

    func testMateSlackThreadOpensItsOwnSessionWithoutAPersonalInbox() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [["id": "place", "title": "Thread", "updatedAt": 6000, "status": "running"]],
            "agents": [["id": "reviewer", "name": "Reviewer"]],
            "slack": ["places": [
                ["key": "T/C/123", "agentId": "reviewer", "sessionId": "place", "name": "#dev · thread · Review"],
                ["key": "T/C/456", "agentId": "else", "sessionId": "place", "name": "Other"]
            ]]
        ])
        guard let mate = yard.agents.first else { return XCTFail("Missing mate") }
        let threads = yard.mateSlackThreads(mate).active
        XCTAssertEqual(threads.count, 1)
        XCTAssertEqual(threads.first?.route, .session("place"))
        XCTAssertEqual(threads.first?.label, "#dev · thread · Review")
    }

    func testMatesCarryTheirFaceStateAndLastLine() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [
                ["id": "a1", "title": "Reviewer chat", "updatedAt": 6_000, "status": "needs_approval",
                 "lastMessage": "  Should I\nmerge it?  "],
                ["id": "a2", "title": "Docs chat", "updatedAt": 5_000, "status": "running"],
                ["id": "a3", "title": "Triage chat", "updatedAt": 4_000, "status": "idle", "lastTurn": "failed"],
                ["id": "a4", "title": "Home chat", "updatedAt": 3_000, "status": "idle"],
                ["id": "a5", "title": "Queue chat", "updatedAt": 2_000, "status": "queued"],
                ["id": "s1", "title": "Plain session", "updatedAt": 7_000]
            ],
            "agents": [
                ["id": "reviewer", "name": "Reviewer", "chat": "a1", "color": "rose"],
                ["id": "docs", "name": "Docs", "chat": "a2"],
                ["id": "triage", "name": "Triage", "chat": "a3"],
                ["id": "homelab", "name": "Homelab", "chat": "a4"],
                ["id": "queue", "name": "Queue", "chat": "a5"],
                ["id": "idle", "name": "Idle"],
                ["id": "away", "name": "Away", "host": "build-box"]
            ]
        ])

        let entries = yard.mateEntries(now: 10_000)
        func mood(_ id: String) -> MateMood? { entries.first { $0.id == id }?.mood }
        XCTAssertEqual(mood("reviewer"), .waiting)
        XCTAssertEqual(mood("docs"), .working)
        XCTAssertEqual(mood("triage"), .blocked, "a failed turn is a block")
        XCTAssertEqual(mood("homelab"), .done)
        XCTAssertEqual(mood("queue"), .thinking, "a queued turn is thinking")
        XCTAssertEqual(mood("idle"), .idle, "a mate that never talked is idle")
        XCTAssertEqual(mood("away"), .blocked, "a mate on a host that is not connected is blocked")

        let reviewer = entries.first { $0.id == "reviewer" }
        XCTAssertEqual(reviewer?.preview, "Should I merge it?", "the last line is cut to one line")
        XCTAssertEqual(reviewer?.route, .session("a1"), "a mate opens its conversation")
        XCTAssertEqual(entries.first { $0.id == "idle" }?.route, .agent("idle"))
        XCTAssertEqual(reviewer?.agent.color, "rose")
    }

    func testTheMatesThatNeedYouComeFirst() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [
                ["id": "a1", "title": "Older chat", "updatedAt": 9_000, "status": "running"],
                ["id": "a2", "title": "Newer chat", "updatedAt": 8_000, "status": "idle"],
                ["id": "a3", "title": "Waiting chat", "updatedAt": 1_000, "status": "needs_approval"]
            ],
            "agents": [
                ["id": "builder", "name": "Builder", "chat": "a1"],
                ["id": "writer", "name": "Writer", "chat": "a2"],
                ["id": "oncall", "name": "On-call", "chat": "a3"],
                ["id": "asking", "name": "Asking", "request": ["cwd": "/home/me/www"]]
            ]
        ])

        let groups = MateEntry.needsYouFirst(yard.mateEntries(now: 10_000))
        XCTAssertEqual(groups.needsYou.map(\.id).sorted(), ["asking", "oncall"])
        XCTAssertEqual(groups.rest.map(\.id), ["builder", "writer"], "the rest stay newest first")
    }

    func testSessionsStoppedOnTheOwnerKeepTheirPlaceOnTheHome() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [
                ["id": "s1", "title": "Waiting session", "updatedAt": 5_000, "status": "needs_approval"],
                ["id": "s2", "title": "Failed session", "updatedAt": 6_000, "status": "error"],
                ["id": "s3", "title": "Archived waiting", "updatedAt": 7_000, "status": "needs_approval", "archived": true],
                ["id": "s4", "title": "Quiet session", "updatedAt": 8_000],
                ["id": "a1", "title": "A mate's chat", "updatedAt": 9_000, "status": "needs_approval"]
            ],
            "agents": [["id": "mate", "name": "Mate", "chat": "a1"]]
        ])

        XCTAssertEqual(yard.sessionsNeedingYou.map(\.id), ["s2", "s1"], "a mate's waiting chat stays a mate, and an archived one stays archived")
    }

    func testPinnedComeFirstOnThePhone() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [
                ["id": "s1", "title": "Newest", "updatedAt": 9_000],
                ["id": "s2", "title": "Pinned, older", "updatedAt": 2_000, "pinned": true],
                ["id": "a1", "title": "Plain chat", "updatedAt": 8_000],
                ["id": "a2", "title": "Pinned chat", "updatedAt": 1_000, "pinned": true]
            ],
            "agents": [
                ["id": "plain", "name": "Plain", "chat": "a1"],
                ["id": "pinned", "name": "Pinned", "chat": "a2"]
            ]
        ])

        XCTAssertEqual(yard.sessionTabSessions.map(\.id), ["s2", "s1"], "a pinned session stays at the top")
        let groups = MateEntry.needsYouFirst(yard.mateEntries(now: 10_000))
        XCTAssertEqual(groups.rest.map(\.id), ["pinned", "plain"], "a pinned mate stays at the top")
        XCTAssertEqual(groups.rest.first?.pinned, true)
    }

    func testTheSessionsTabLeavesOutMatesChatsArchiveAndAutomationRuns() {
        let yard = yard([
            "op": "snapshot",
            "sessions": [
                ["id": "s1", "title": "A session", "updatedAt": 5_000],
                ["id": "s2", "title": "An archived session", "updatedAt": 4_000, "archived": true],
                ["id": "r1", "title": "An automation run", "updatedAt": 3_000, "automation": "au1"],
                ["id": "a1", "title": "A mate's chat", "updatedAt": 2_000]
            ],
            "agents": [["id": "mate", "name": "Mate", "chat": "a1"]]
        ])

        XCTAssertEqual(yard.sessionTabSessions.map(\.id), ["s1"])
    }
}
