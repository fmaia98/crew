import XCTest
@testable import Crew

@MainActor
final class AgentsAutomationsTests: XCTestCase {
    private let minute: Double = 60_000
    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func automation(_ extra: [String: JSON] = [:]) -> JSON {
        var o: [String: JSON] = [
            "id": "au1", "name": "Patrol", "prompt": "Look around", "cwd": "/repo", "engine": "codex", "model": "gpt-5.6",
            "effort": "low", "permission": "acceptEdits", "base": "", "schedule": ["kind": "interval", "every": 2, "unit": "hours"],
            "window": ["start": "08:00", "end": "20:00", "days": [1, 2, 3, 4, 5]], "skipWhileRunning": true,
            "maxFiveHour": 80, "maxWeek": nil, "enabled": true, "createdAt": 1, "nextRun": nil, "lastRun": nil,
        ]
        for (k, v) in extra { o[k] = v }
        return .object(o)
    }

    private func connected() -> (Yard, FakeTransport) {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        t.say(["op": "snapshot", "sessions": [], "hosts": [["id": "box", "name": "Box", "status": "connected"]], "models": [:],
               "automations": [automation()], "agents": [["id": "rev", "name": "Code Review", "handle": "Code-Review", "color": "rose", "engine": "claude", "chat": "s1"]]])
        return (yard, t)
    }

    // MARK: Decoding

    func testAutomationDecodesAndEncodesItsSchedule() throws {
        let a = try XCTUnwrap(Automation(automation()))
        XCTAssertEqual(a.schedule, .interval(every: 2, hours: true))
        XCTAssertEqual(a.window?.days, [1, 2, 3, 4, 5])
        XCTAssertEqual(a.maxFiveHour, 80)
        XCTAssertNil(a.maxWeek)
        XCTAssertEqual(a.engine, .codex)
        XCTAssertEqual(Schedule(Schedule.weekly(day: 3, time: "07:30").json), .weekly(day: 3, time: "07:30"))
        XCTAssertEqual(Schedule(Schedule.interval(every: 15, hours: false).json), .interval(every: 15, hours: false))
        XCTAssertEqual(Schedule(["kind": "manual"]), .manual)
    }

    func testMatePaintUsesTheSwatchBubblesForWhiteInk() {
        let amber = MatePaint("amber")
        XCTAssertEqual(MatePaint.hex(amber.avatarTint), "#ff9800", "the avatar keeps the exact colour")
        XCTAssertEqual(MatePaint.hex(amber.fill), "#c27400", "the bubble is the swatches board's amber")
        XCTAssertEqual(MatePaint.hex(amber.ink), "#ffffff")

        // Blue, rose and violet already carry white text; the rest are deepened.
        let bubbles = ["blue": "#1084fe", "rose": "#ff309b", "violet": "#9159fe", "green": "#009b58",
                       "amber": "#c27400", "teal": "#009684", "orange": "#e35c00", "slate": "#868686"]
        for (name, hex) in bubbles {
            XCTAssertEqual(MatePaint.hex(MatePaint(name).fill), hex, name)
            XCTAssertEqual(MatePaint.hex(MatePaint(name).accent), MatePaint.hex(MatePaint(name).avatarTint), name)
        }

        let darker = MatePaint("#757575")
        XCTAssertEqual(MatePaint.hex(darker.accent), "#757575")
        XCTAssertEqual(MatePaint.hex(darker.fill), "#696969")
        XCTAssertEqual(MatePaint.hex(darker.ink), "#ffffff")

        let lighter = MatePaint("#767676")
        XCTAssertEqual(MatePaint.hex(lighter.accent), "#767676")
        XCTAssertEqual(MatePaint.hex(lighter.fill), "#6a6a6a")
        XCTAssertEqual(MatePaint.hex(lighter.ink), "#ffffff")
    }

    func testAgentDecodesWhatTheFormEdits() throws {
        let a = try XCTUnwrap(AgentInfo(["id": "h~a", "name": "Docs", "color": "amber", "face": "bot", "engine": "codex", "model": "gpt-5.6",
                                         "effort": "low", "permission": "plan", "instructions": "Be brief", "memory": "Uses Bun", "host": "h",
                                         "previous": ["h~old"], "request": ["permission": "full"]]))
        XCTAssertEqual(a.handle, "Docs")
        XCTAssertEqual(a.host, "h")
        XCTAssertEqual(a.permission, .plan)
        XCTAssertEqual(a.instructions, "Be brief")
        XCTAssertEqual(a.previous, ["h~old"])
        XCTAssertTrue(a.asks)
        XCTAssertEqual(AgentInfo(["id": "x", "name": "X", "host": ""])?.host, "local")
    }

    // MARK: Words

    func testSchedulesReadAsTheWebSaysThem() {
        let window = AutomationWindow(start: "08:00", end: "20:00", days: [1, 2, 3, 4, 5])
        XCTAssertEqual(AutomationText.describe(.interval(every: 2, hours: true), window: window), "Every 2 hours · 08:00–20:00, Mon–Fri")
        XCTAssertEqual(AutomationText.describe(.interval(every: 1, hours: false)), "Every minute")
        XCTAssertEqual(AutomationText.describe(.weekly(day: 1, time: "09:00")), "Mondays at 09:00")
        XCTAssertEqual(AutomationText.describe(.daily(time: "06:15"), window: window), "Daily at 06:15")
        XCTAssertEqual(AutomationText.describe(.interval(every: 1, hours: true), window: AutomationWindow(start: "22:00", end: "06:00", days: [6, 0, 2])), "Every hour · 22:00–06:00, Tue, Sat–Sun")
    }

    func testScheduleProblems() {
        XCTAssertNil(AutomationText.problem(.daily(time: "09:00"), window: nil))
        XCTAssertEqual(AutomationText.problem(.daily(time: "9:00"), window: nil), "Enter a time as HH:MM.")
        XCTAssertEqual(AutomationText.problem(.interval(every: 0, hours: true), window: nil), "The interval must be at least 1.")
        XCTAssertEqual(AutomationText.problem(.daily(time: "09:00"), window: AutomationWindow(start: "08:00", end: "09:00", days: nil)), "An active window requires an interval schedule.")
        XCTAssertEqual(AutomationText.problem(.interval(every: 1, hours: true), window: AutomationWindow(start: "08:00", end: "08:00", days: nil)), "The window start and end must differ.")
    }

    func testNextRunWords() {
        let now = 1_800_000_000_000.0 // 2027-01-15 08:00 UTC, a Friday
        XCTAssertEqual(AutomationText.next(nil, enabled: true, now: now), "off")
        XCTAssertEqual(AutomationText.next(now + 5 * minute, enabled: false, now: now), "off")
        XCTAssertEqual(AutomationText.next(now - 1, enabled: true, now: now), "due now")
        XCTAssertEqual(AutomationText.next(now + 25 * minute, enabled: true, now: now), "in 25 min")
        XCTAssertEqual(AutomationText.next(now + 150 * minute, enabled: true, now: now), "in 2 h 30 min")
        XCTAssertEqual(AutomationText.next(now + 10 * 60 * minute, enabled: true, now: now, calendar: utc), "today 18:00")
        XCTAssertEqual(AutomationText.next(now + 20 * 60 * minute, enabled: true, now: now, calendar: utc), "tomorrow 04:00")
        XCTAssertEqual(AutomationText.next(now + 3 * 24 * 60 * minute, enabled: true, now: now, calendar: utc), "Mon 08:00")
    }

    func testTheRowLeadsWithARunGoingElseTheLastOne() throws {
        let minute = self.minute
        let now = 1_800_000_000_000.0
        let a = try XCTUnwrap(Automation(automation(["lastRun": ["at": .number(now - 30 * minute), "outcome": "started", "sessionId": "r1"]])))
        let run = { (id: String, status: String, last: String?) in
            SessionMeta(["id": .string(id), "status": .string(status), "lastTurn": JSON(last), "automation": "au1",
                         "createdAt": .number(now - 30 * minute), "updatedAt": .number(now - 24 * minute), "finishedAt": .number(now - 24 * minute)])!
        }
        XCTAssertEqual(RunStatus(a, runs: [run("r2", "running", nil), run("r1", "idle", "completed")], now: now).tone, .live)
        let done = RunStatus(a, runs: [run("r1", "idle", "completed")], now: now)
        XCTAssertEqual(done, RunStatus(tone: .ok, text: "Last: 6m · 30 min ago", runId: "r1"))
        XCTAssertEqual(RunStatus(a, runs: [run("r1", "idle", "failed")], now: now).tone, .bad)
        let skipped = try XCTUnwrap(Automation(automation(["lastRun": ["at": .number(now - 2 * 60 * minute), "outcome": "skipped", "reason": "claude weekly usage 92% is above the 90% limit"]])))
        XCTAssertEqual(RunStatus(skipped, runs: [], now: now).text, "Skipped 2 h ago · weekly usage 92%")
        XCTAssertEqual(RunStatus(try XCTUnwrap(Automation(automation())), runs: [], now: now).text, "No runs yet")
        XCTAssertEqual(UsageCaps(.grok).fiveHour, false)
        XCTAssertEqual(UsageCaps(.gemini).week, false)
    }

    func testAgentNamesAndStatus() throws {
        let agents = [try XCTUnwrap(AgentInfo(["id": "a", "name": "Code Review"]))]
        XCTAssertEqual(AgentRules.nameProblem("  ", among: agents, id: nil), "Give it a name.")
        XCTAssertEqual(AgentRules.nameProblem("code   review", among: agents, id: nil), "Another agent is already called code review.")
        XCTAssertNil(AgentRules.nameProblem("Code Review", among: agents, id: "a"))
        XCTAssertEqual(AgentRules.nameProblem(String(repeating: "x", count: 41), among: [], id: nil), "At most 40 characters.")
        XCTAssertEqual(AgentRules.handleBase("Custom Domains Triage"), "Custom-Domains-Triage")
        XCTAssertEqual(AgentRules.handleBase("42 bots"), "bots")
        XCTAssertEqual(AgentRules.handleBase("!!"), "agent")

        let agent = agents[0]
        XCTAssertEqual(AgentStatus(agent, chat: nil, now: 0, offline: nil).text, "No messages yet")
        XCTAssertEqual(AgentStatus(agent, chat: nil, now: 0, offline: "Box").tone, .offline)
        let chat = try XCTUnwrap(SessionMeta(["id": "s1", "status": "idle", "lastTurn": "completed", "turnEndedAt": .number(1_000_000 - 5 * minute), "lastMessage": "All  green"]))
        XCTAssertEqual(AgentStatus(agent, chat: chat, now: 1_000_000, offline: nil).text, "Answered 5 min ago · All green")
    }

    // MARK: The store

    func testTheStoreKeepsEachHostsAutomations() {
        let (yard, t) = connected()
        XCTAssertEqual(yard.automations["local"]?.map(\.id), ["au1"])
        XCTAssertTrue(yard.slack.inbox.isEmpty)
        t.say(["op": "host.snapshot", "hostId": "box", "sessions": [], "models": [:], "automations": [automation(["id": "b1", "name": "Box job"])]])
        XCTAssertEqual(yard.automations["box"]?.first?.name, "Box job")
        t.say(["op": "automations", "hostId": "box", "automations": []])
        XCTAssertEqual(yard.automations["box"]?.count, 0)
        t.say(["op": "automations", "automations": [automation(["enabled": false])]])
        XCTAssertEqual(yard.automations["local"]?.first?.enabled, false)
        t.say(["op": "host.snapshot", "hostId": "box", "sessions": [], "models": [:], "automations": [automation(["id": "b1"])]])
        t.say(["op": "hosts", "hosts": []])
        XCTAssertNil(yard.automations["box"])
    }

    func testAgentConversationsLeaveTheSessionsList() throws {
        let (yard, t) = connected()
        t.say(["op": "session", "session": ["id": "s1", "agent": "rev", "host": "local"]])
        t.say(["op": "session", "session": ["id": "s2", "agent": "gone", "host": "local"]])
        t.say(["op": "session", "session": ["id": "box~s9", "agent": "rev", "host": "box"]])
        XCTAssertEqual(yard.agentOf(try XCTUnwrap(yard.sessions["s1"]))?.id, "rev")
        // A tag naming no agent this host knows is an ordinary session, and a remote's tag counts only through `chat`.
        XCTAssertNil(yard.agentOf(try XCTUnwrap(yard.sessions["s2"])))
        XCTAssertNil(yard.agentOf(try XCTUnwrap(yard.sessions["box~s9"])))
    }

    func testOpsCarryTheHostAndReadTheReplies() async throws {
        let (yard, t) = connected()
        async let saved = yard.saveAutomation(host: "box", ["name": "Nightly"])
        try await Task.sleep(for: .milliseconds(20))
        let save = try XCTUnwrap(t.sent.last)
        XCTAssertEqual(save["op"], "automation.save")
        XCTAssertEqual(save["host"], "box")
        XCTAssertEqual(save["automation"]["name"], "Nightly")
        t.say(["op": "error", "message": "no such folder", "ref": save["ref"]])
        let refusal = await saved
        XCTAssertEqual(refusal, "no such folder")

        async let ran = yard.runAutomation(host: "local", id: "au1")
        try await Task.sleep(for: .milliseconds(20))
        let run = try XCTUnwrap(t.sent.last)
        XCTAssertEqual(run["force"], true)
        XCTAssertTrue(run["host"].isNull)
        t.say(["op": "automation.ran", "id": "au1", "outcome": "started", "sessionId": "r7", "ref": run["ref"]])
        let result = await ran
        XCTAssertEqual(try result.get(), "r7")

        async let skipped = yard.runAutomation(host: "local", id: "au1")
        try await Task.sleep(for: .milliseconds(20))
        t.say(["op": "automation.ran", "id": "au1", "outcome": "skipped", "reason": "previous run busy", "ref": t.sent.last!["ref"]])
        if case .failure(let e) = await skipped { XCTAssertEqual(e.message, "previous run busy") } else { XCTFail("a skipped run is not started") }

        async let asked = yard.askAgent("rev", text: "hi", attachments: [])
        try await Task.sleep(for: .milliseconds(20))
        let ask = try XCTUnwrap(t.sent.last)
        XCTAssertEqual(ask["op"], "agent.ask")
        XCTAssertEqual(ask["agentId"], "rev")
        t.say(["op": "created", "sessionId": "s1", "ref": ask["ref"]])
        let opened = await asked
        XCTAssertEqual(try opened.get(), "s1")

        yard.setAutomationEnabled(host: "box", id: "b1", false)
        XCTAssertEqual(t.sent.last?["automation"]["enabled"], false)
        XCTAssertEqual(t.sent.last?["host"], "box")
    }

    func testTheDemoRunsAnAutomationAndAnswersAnAgent() async throws {
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: DemoTransport(), demo: true)
        yard.start()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertFalse(yard.slack.inbox.isEmpty)
        XCTAssertTrue(yard.homeFeed.contains { $0.filter == .agents })
        let sid = try await yard.runAutomation(host: "local", id: "au3").get()
        let run = try XCTUnwrap(sid.flatMap { yard.sessions[$0] })
        XCTAssertEqual(run.automation, "au3")
        let chat = try await yard.askAgent("triage", text: "Watch the CI", attachments: []).get()
        XCTAssertEqual(yard.agents.first { $0.id == "triage" }?.chat, chat)
        let refusal = await yard.saveAutomation(host: "local", ["id": "au1", "enabled": false])
        XCTAssertNil(refusal)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(yard.automations["local"]?.first { $0.id == "au1" }?.enabled, false)
    }
}
