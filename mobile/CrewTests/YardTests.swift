import XCTest
@testable import Crew

/// Stands in for the socket: records what the store sends, plays what yardd says.
@MainActor
final class FakeTransport: YardTransport {
    var onMessage: ((JSON) -> Void)?
    var onClosed: ((String?) -> Void)?
    var onOpen: (() -> Void)?
    var sent: [JSON] = []
    var starts = 0
    var probes = 0
    func probe() { probes += 1 }
    func start() { starts += 1; onOpen?() }
    func stop() {}
    func send(_ msg: JSON) { sent.append(msg) }
    func say(_ msg: JSON) { onMessage?(msg) }
}

@MainActor
final class YardTests: XCTestCase {
    /// Messages recorded from a real yardd with scripted engines (verify/yv iso seed).
    private func capture() throws -> JSON {
        let url = try XCTUnwrap(Bundle(for: YardTests.self).url(forResource: "yardd-capture", withExtension: "json"))
        return try XCTUnwrap(JSON.parse(Data(contentsOf: url)))
    }

    private func connected() throws -> (Yard, FakeTransport, JSON) {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        let cap = try capture()
        t.say(cap["snapshot"])
        return (yard, t, cap)
    }

    private func history(_ cap: JSON, titled prefix: String) throws -> (String, JSON) {
        let session = try XCTUnwrap(cap["snapshot"]["sessions"].list.first { $0["title"].text.hasPrefix(prefix) })
        let id = session["id"].text
        let history = try XCTUnwrap(cap["histories"].list.first { $0["sessionId"].text == id })
        return (id, history)
    }

    func testSnapshotListsSessionsAndModels() throws {
        let (yard, t, cap) = try connected()
        XCTAssertEqual(yard.link, .online)
        XCTAssertEqual(yard.sessions.count, cap["snapshot"]["sessions"].list.count)
        XCTAssertFalse(yard.modelsOn("local")[.codex]?.isEmpty ?? true)
        XCTAssertTrue(yard.engines(on: "local").contains(.claude))
        // A hub with setup state learns that a phone connected; once.
        let hello = t.sent.filter { $0["op"].string == "mobile.connected" }
        XCTAssertEqual(hello.count, 1)
        XCTAssertEqual(hello.first?["device"].string, "iPhone")
    }

    func testHistoryBuildsTheThread() throws {
        let (yard, t, cap) = try connected()
        let (id, history) = try self.history(cap, titled: "[cmd]")
        yard.view(id)
        XCTAssertEqual(t.sent.last?["op"].string, "session.open")
        t.say(history)
        let items = yard.items(id)
        guard case .approval(let a)? = items.last else { return XCTFail("no approval: \(items)") }
        XCTAssertNil(a.decision)
        XCTAssertEqual(VoiceRules.cue(items)?.cue.kind, .approval)
        let tool = items.compactMap { if case .tool(let t) = $0 { return t }; return nil }.first
        XCTAssertEqual(tool?.asked, .waiting)

        // Deciding marks it sent; a refusal gives the buttons back.
        yard.approve(id, requestId: a.requestId, decision: .allow)
        guard case .approval(let sending)? = yard.items(id).last else { return XCTFail() }
        XCTAssertTrue(sending.sending)
        yard.approve(id, requestId: a.requestId, decision: .deny)
        XCTAssertEqual(t.sent.filter { $0["op"].text == "session.approve" }.count, 1)
        t.say(["op": "error", "for": "session.approve", "message": "no such request"])
        guard case .approval(let back)? = yard.items(id).last else { return XCTFail() }
        XCTAssertFalse(back.sending)
        XCTAssertEqual(yard.problem, "no such request")
        yard.approve(id, requestId: a.requestId, decision: .deny)
        let next = try XCTUnwrap(yard.threads[id]?.next)
        t.say(["op": "event", "sessionId": .string(id), "seq": .number(Double(next)),
               "event": ["type": "approval_resolved", "requestId": .string(a.requestId), "decision": "deny"]])
        yard.approve(id, requestId: a.requestId, decision: .allowAlways)
        XCTAssertEqual(t.sent.filter { $0["op"].text == "session.approve" }.count, 2)
        guard case .approval(let answered)? = yard.items(id).last else { return XCTFail() }
        XCTAssertEqual(answered.decision, .deny)
        XCTAssertFalse(answered.sending)
    }

    func testEveryCapturedHistoryEndsAsItsTurnDid() throws {
        let (yard, t, cap) = try connected()
        for history in cap["histories"].list {
            let id = history["sessionId"].text
            yard.view(id)
            t.say(history)
            let items = yard.items(id)
            XCTAssertFalse(items.isEmpty, id)
            // Nothing still streams once a turn has completed.
            if case .turn(_, _, _, let status)? = items.last(where: { if case .turn = $0 { return true }; return false }), status != "running" {
                for it in items {
                    if case .assistant(_, _, _, let streaming) = it { XCTAssertFalse(streaming, id) }
                    if case .tool(let tool) = it { XCTAssertNotEqual(tool.state, .running, id) }
                }
            }
        }
    }

    func testStreamingDeltasJoinAndSubagentStepsNest() throws {
        let (yard, t, cap) = try connected()
        let (think, thinkHistory) = try history(cap, titled: "[think] TEST")
        yard.view(think)
        t.say(thinkHistory)
        let items = yard.items(think)
        XCTAssertTrue(items.contains { if case .reasoning(_, _, let text, false) = $0 { return !text.isEmpty }; return false })
        XCTAssertEqual(items.filter { if case .assistant = $0 { return true }; return false }.count, 1)

        let (sub, subHistory) = try history(cap, titled: "[subagent]")
        yard.view(sub)
        t.say(subHistory)
        let rows = ThreadRow.build(yard.items(sub))
        let groups = rows.compactMap { if case .tools(_, let nodes) = $0 { return nodes }; return nil }
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups.first?.count, 1, "the subagent's steps sit under its call")
        XCTAssertEqual(groups.first?.first?.children.count, 2)
        // "Worked for" closes the turn, under its answer.
        guard case .item(.turn(_, _, _, "completed"))? = rows.last else { return XCTFail("\(rows.map(\.id))") }
        guard case .item(.user)? = rows.first else { return XCTFail("\(rows.map(\.id))") }
    }

    func testLiveEventsWaitForHistory() throws {
        let (yard, t, cap) = try connected()
        let (id, history) = try self.history(cap, titled: "TEST-say hello")
        yard.view(id)
        let count = history["events"].list.count
        // An event that arrives before the history is kept, then applied after it.
        t.say(["op": "event", "sessionId": .string(id), "seq": .number(Double(count)), "event": ["type": "user_message", "text": "again"]])
        XCTAssertTrue(yard.items(id).isEmpty)
        t.say(history)
        guard case .user(_, let text, _, _)? = yard.items(id).last else { return XCTFail() }
        XCTAssertEqual(text, "again")
        // A repeat of an event already applied changes nothing.
        let before = yard.items(id).count
        t.say(["op": "event", "sessionId": .string(id), "seq": .number(Double(count)), "event": ["type": "user_message", "text": "again"]])
        XCTAssertEqual(yard.items(id).count, before)
    }

    func testRepliesFindTheirAsker() async throws {
        let (yard, t, _) = try connected()
        async let created = yard.create(.init(engine: .codex, model: "fake-fast", effort: "low", cwd: "/tmp", text: "hi", permission: .ask, worktree: false, host: "local", attachments: []))
        try await Task.sleep(for: .milliseconds(50))
        let ref = try XCTUnwrap(t.sent.last?["ref"].string)
        XCTAssertEqual(t.sent.last?["op"].string, "session.create")
        t.say(["op": "created", "sessionId": "s-new", "ref": .string(ref)])
        let result = await created
        XCTAssertEqual(try result.get(), "s-new")
    }

    func testActivityPreservesLiveThinkingFailuresAndTiming() {
        let work = ToolItem(key: "two", itemId: "cmd", toolKind: "command", title: "Build", detail: "make", state: .failed, output: "No target")
        let items: [Item] = [
            .turn(key: "start", start: 1, end: 2, status: "completed"),
            .reasoning(key: "one", itemId: "r", text: "Read the logs", streaming: true),
            .tool(work)
        ]
        let rows = ThreadRow.build(items, compactWork: true, keepTiming: true)
        guard case .activity(_, let steps)? = rows.first else { return XCTFail("No activity") }
        XCTAssertEqual(steps.map(\.title), ["Thinking", "Build · failed"])
        XCTAssertTrue(steps.last?.failed == true)
        guard case .item(.turn)? = rows.last else { return XCTFail("Missing duration") }
    }

    func testResumeKeepsHealthySocketAndRetriesOfflineImmediately() throws {
        let (yard, t, cap) = try connected()
        let (id, history) = try self.history(cap, titled: "TEST-say hello")
        yard.view(id)
        t.say(history)
        yard.resume()
        XCTAssertEqual(t.starts, 1)
        XCTAssertEqual(t.probes, 1)
        XCTAssertEqual(yard.link, .online)
        XCTAssertTrue(yard.loaded(id))
        t.onClosed?("gone")
        yard.resume()
        yard.resume()
        XCTAssertEqual(t.starts, 2)
    }

    func testLegacyLocalAlertsNeverGrantPushOrUndoAnOptOut() throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(true, forKey: "notify")
        AppModel.migrateLocalAlerts(defaults)
        XCTAssertNil(defaults.object(forKey: "notify"))
        let host = "https://yard.test"
        defaults.set(host, forKey: "selectedHost")
        defaults.set(false, forKey: "notify." + host)
        AppModel.migrateLocalAlerts(defaults)
        XCTAssertFalse(defaults.bool(forKey: "notify." + host))
        defaults.set(true, forKey: "notify")
        AppModel.migrateLocalAlerts(defaults)
        XCTAssertFalse(defaults.bool(forKey: "notify." + host))
        defaults.removeObject(forKey: "notify." + host)
        defaults.set(true, forKey: "notify")
        AppModel.migrateLocalAlerts(defaults)
        XCTAssertTrue(defaults.bool(forKey: "notify." + host))
        XCTAssertFalse(defaults.bool(forKey: "backgroundAlerts." + host))
    }

    func testPushOnlyRegistersWithACapableHubAndRevokesOnLeaving() {
        let t = FakeTransport()
        let url = URL(string: "https://yard.test")!
        let yard = Yard(host: url, transport: t)
        yard.start()
        t.say(["op": "snapshot", "mobile": ["configured": true]])
        yard.registerPush("test")
        XCTAssertFalse(t.sent.contains { $0["op"] == "mobile.push" })
        t.say(["op": "snapshot", "mobile": ["push": true]])
        yard.registerPush("device")
        XCTAssertEqual(t.sent.suffix(2).map { $0["op"].text }, ["mobile.connected", "mobile.push"])
        XCTAssertEqual(t.sent.last?["registration"].string, yard.pushID)
        XCTAssertEqual(t.sent.last?["token"].string, "device")
        XCTAssertEqual(t.sent.last?["showNames"].bool, false)
        yard.registerPush("device", showNames: true)
        XCTAssertEqual(t.sent.last?["showNames"].bool, true)
        XCTAssertFalse(yard.pushRegistered)
        t.say(["op": "mobile.push", "enabled": true])
        XCTAssertTrue(yard.pushRegistered)
        XCTAssertEqual(Yard(host: url, transport: FakeTransport()).pushID, yard.pushID)
        XCTAssertNotEqual(Yard(host: URL(string: "https://other.test")!, transport: FakeTransport()).pushID, yard.pushID)
        t.say(["op": "error", "for": "mobile.push"])
        XCTAssertFalse(yard.pushRegistered)
        yard.stop()
        XCTAssertEqual(t.sent.last?["op"].text, "mobile.push")
        XCTAssertEqual(t.sent.last?["token"], JSON.null)
    }

    func testHomePlusMakesTheSelectedTabsKind() {
        let app = AppModel(arguments: ["-demo"])
        app.homeTab = .sessions
        app.newFromHome()
        XCTAssertTrue(app.showNew, "Sessions: + starts a new session")
        XCTAssertNil(app.agentForm)
        XCTAssertNil(app.automationForm)

        app.showNew = false
        app.homeTab = .mates
        app.newFromHome()
        XCTAssertEqual(app.agentForm, FormRoute(host: "local", id: "new"))
        XCTAssertFalse(app.showNew)

        app.agentForm = nil
        app.homeTab = .automations
        app.newFromHome()
        XCTAssertEqual(app.automationForm, FormRoute(host: "local", id: "new"))
        XCTAssertNil(app.agentForm)
        XCTAssertFalse(app.showNew)
    }

    func testNotificationTapStaysOnItsHostAndOpensTheRightChat() async throws {
        let app = AppModel(arguments: ["-demo"])
        let yard = try XCTUnwrap(app.yard)
        let hash = AppModel.sessionHash("private-host~session")
        XCTAssertEqual(hash, "44s2qt9VHtT1pHhVg2EXWzaCGjHU61UaQtsE8+DUfe4=")
        let connected = expectation(description: "demo snapshot")
        yard.onConnected = { connected.fulfill() }
        await fulfillment(of: [connected], timeout: 5)
        let id = try XCTUnwrap(yard.sessions.keys.first)
        app.openFromNotification(["registration": "other", "sessionHash": AppModel.sessionHash(id)])
        XCTAssertNil(app.selected)
        app.openFromNotification(["registration": yard.pushID, "sessionHash": AppModel.sessionHash(id)])
        XCTAssertEqual(app.selected, id)
    }

    func testColdNotificationTapWaitsForFirstSnapshot() async throws {
        let app = AppModel(arguments: ["-demo"])
        let yard = try XCTUnwrap(app.yard)
        let connected = expectation(description: "demo snapshot")
        yard.onConnected = { connected.fulfill() }
        app.openFromNotification(["registration": yard.pushID, "sessionHash": AppModel.sessionHash("d1")])
        XCTAssertNotNil(app.pendingNotification)
        await fulfillment(of: [connected], timeout: 5)
        XCTAssertNil(app.pendingNotification)
        XCTAssertEqual(app.selected, "d1")
    }

    func testNotificationPendingRemoteDoesNotShowOldChatOrStealLaterSelection() async throws {
        let app = AppModel(arguments: ["-demo"])
        let yard = try XCTUnwrap(app.yard)
        let connected = expectation(description: "demo snapshot")
        yard.onConnected = { connected.fulfill() }
        await fulfillment(of: [connected], timeout: 5)
        let plain = try XCTUnwrap(yard.sessionTabSessions.first)
        app.selected = plain.id
        app.showSettings = true
        app.openFromNotification(["registration": yard.pushID, "sessionHash": AppModel.sessionHash("other~" + plain.id)])
        XCTAssertNil(app.selected)
        XCTAssertFalse(app.showSettings)
        XCTAssertNotNil(app.pendingNotification)
        app.selected = plain.id
        XCTAssertNil(app.pendingNotification)
        app.homeTab = .automations
        app.openFromNotification(["host": yard.host.absoluteString, "sessionId": plain.id])
        XCTAssertEqual(app.selected, plain.id)
        XCTAssertEqual(app.homeTab, .sessions)
        let previous = app.notificationOpen
        app.openFromNotification(["registration": yard.pushID, "sessionHash": AppModel.sessionHash(plain.id)])
        XCTAssertGreaterThan(app.notificationOpen, previous)
    }

    func testAttentionAcrossSnapshotsAndDirectApproval() {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        var alerts: [String] = []
        yard.onAttention = { alerts.append($0.id) }
        yard.start()
        let start: JSON = ["op": "snapshot", "sessions": [["id": "a", "status": "running"], ["id": "b", "status": "idle"]]]
        t.say(start)
        XCTAssertTrue(alerts.isEmpty)
        let done: JSON = ["op": "snapshot", "sessions": [["id": "a", "status": "idle"], ["id": "b", "status": "idle"]]]
        t.say(done)
        t.say(done)
        t.say(["op": "session", "session": ["id": "b", "status": "needs_approval"]])
        t.say(["op": "session", "session": ["id": "b", "status": "needs_approval"]])
        let remote: JSON = ["op": "host.snapshot", "hostId": "remote", "sessions": [["id": "remote~s1", "status": "running"]]]
        t.say(remote)
        t.say(["op": "session", "hostId": "remote", "session": ["id": "remote~s1", "status": "error"]])
        XCTAssertEqual(alerts, ["a", "b", "remote~s1"])
    }

    func testShortHistoryAndLiveEventsShareAbsoluteSequence() throws {
        let (yard, t, cap) = try connected()
        let (id, _) = try history(cap, titled: "TEST-say hello")
        yard.view(id)
        XCTAssertEqual(t.sent.last?["recentTurns"].int, 8)
        t.say(["op": "event", "sessionId": .string(id), "seq": 101, "event": ["type": "user_message", "text": "live"]])
        t.say(["op": "history", "sessionId": .string(id), "startSeq": 100, "events": [["type": "user_message", "text": "recent"]]])
        XCTAssertEqual(yard.threads[id]?.next, 102)
        XCTAssertEqual(yard.items(id).count, 2)
        XCTAssertTrue(yard.hasEarlier(id))
        yard.loadEarlier(id)
        XCTAssertEqual(t.sent.last?["recentTurns"].int, 16)
        XCTAssertEqual(yard.items(id).count, 2)
        let all = Array(repeating: JSON(dictionaryLiteral: ("type", "user_message")), count: 102)
        t.say(["op": "history", "sessionId": .string(id), "events": .array(all)])
        XCTAssertFalse(yard.hasEarlier(id))
        XCTAssertEqual(yard.items(id).count, 102)
    }

    func testADroppedSocketReconnectsAndReloadsWhatIsOnScreen() async throws {
        let (yard, t, cap) = try connected()
        let (id, history) = try self.history(cap, titled: "TEST-say hello")
        yard.view(id)
        t.say(history)
        t.onClosed?("gone")
        XCTAssertEqual(yard.link, .offline("gone"))
        XCTAssertFalse(yard.items(id).isEmpty, "the thread stays on screen while away")
        try await Task.sleep(for: .seconds(2))
        XCTAssertEqual(t.starts, 2)
        t.sent.removeAll()
        t.say(cap["snapshot"])
        XCTAssertEqual(t.sent.first { $0["op"].string == "session.open" }?["sessionId"].string, id)
    }

    func testQueueReturnedGoesBackToTheReplyBox() throws {
        let (yard, t, _) = try connected()
        t.say(["op": "queue.returned", "sessionId": "s1", "text": "take this back"])
        XCTAssertEqual(yard.returned["s1"], "take this back")
    }
}
