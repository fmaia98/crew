import XCTest
@testable import Crew

@MainActor
final class SlackTests: XCTestCase {
    private func message(_ ts: String, user: String = "U1", text: String = "hi", thread: String? = nil, subtype: String? = nil) -> SlackMessage {
        var j: [String: JSON] = ["ts": .string(ts), "user": .string(user), "text": .string(text)]
        if let thread { j["threadTs"] = .string(thread) }
        if let subtype { j["subtype"] = .string(subtype) }
        return SlackMessage(.object(j))!
    }

    func testConnectedInboxIsAvailableBeforeItHasMessagesAndReloadsAfterReconnect() {
        var state = SlackState()
        let snapshot: JSON = ["slack": ["hosts": ["server": ["me": ["step": "ready"]]]]]
        state.snapshot(snapshot, hosts: ["server"])
        XCTAssertEqual(state.from, "server")
        XCTAssertTrue(state.connected)
        XCTAssertTrue(state.shown)

        let key = SlackState.pageKey("T", "D")
        state.markLoading(key)
        let epoch = state.epoch
        state.hostSnapshot("server", [:], hosts: ["server"])
        XCTAssertGreaterThan(state.epoch, epoch)
        XCTAssertNil(state.pages[key])
    }

    func testSkillQueryOnlyMatchesAnUnfinishedLeadingCommand() {
        XCTAssertEqual(PromptSkill.query("/"), "")
        XCTAssertEqual(PromptSkill.query("  /Review-fix"), "review-fix")
        XCTAssertNil(PromptSkill.query("/review "))
        XCTAssertNil(PromptSkill.query("look at /review"))
        XCTAssertNil(PromptSkill.query("/tmp/file"))
    }

    func testParsesSlackMarkup() {
        XCTAssertEqual(SlackText.parse("*bold* and _it_ ~no~ `x<y`"), [
            .bold([.text("bold")]), .text(" and "), .italic([.text("it")]), .text(" "), .strike([.text("no")]), .text(" "), .code("x<y"),
        ])
        XCTAssertEqual(SlackText.parse("see <https://a.b/c|the doc> <@U1> <#C1|ios> <!here>"), [
            .text("see "), .link(href: "https://a.b/c", [.text("the doc")]), .text(" "), .mention(kind: "user", id: "U1", label: ""),
            .text(" "), .mention(kind: "channel", id: "C1", label: "#ios"), .text(" "), .mention(kind: "special", id: "here", label: "@here"),
        ])
        XCTAssertEqual(SlackText.parse("a\n```\nlet x = *1*\n```\n&gt; quoted"), [.text("a\n"), .pre("let x = *1*\n"), .quote([.text("quoted")])])
        XCTAssertEqual(SlackText.parse(":tada: :thumbsup::skin-tone-3: :nope:"), [
            .emoji(name: "tada", char: "🎉"), .text(" "), .emoji(name: "thumbsup::skin-tone-3", char: "👍"), .text(" "), .emoji(name: "nope", char: nil),
        ])
        XCTAssertEqual(SlackText.parse("snake_case_name <javascript:alert(1)|x>"), [.text("snake_case_name x")])
        XCTAssertEqual(SlackText.plain("*Hi* <@U1>  :wave:\nthere", names: ["U1": "Ana"]), "Hi @Ana 👋 there")
    }

    func testMergesPagesAndLiveMessages() {
        let first = SlackState.merge(nil, [message("2.0"), message("1.0")], users: ["U1": "Ana"], faces: [:], more: true, older: false)
        XCTAssertEqual(first.messages.map(\.ts), ["1.0", "2.0"])
        XCTAssertTrue(first.more)
        let again = SlackState.merge(first, [message("2.0", text: "edited")], users: [:], faces: [:], more: false, older: false)
        XCTAssertTrue(again.more)
        XCTAssertEqual(again.messages.last?.text, "edited")
        XCTAssertEqual(again.users["U1"], "Ana")
        XCTAssertFalse(SlackState.merge(again, [message("0.5")], users: [:], faces: [:], more: false, older: true).more)

        var state = SlackState()
        state.pages["T/C"] = first
        state.pages["T/C/1.0"] = SlackPage(messages: [message("1.0")])
        state.apply("T", "C", message("3.0", thread: "1.0"), users: [:], faces: [:])
        XCTAssertEqual(state.pages["T/C"]?.messages.count, 2, "a thread reply stays out of the conversation")
        XCTAssertEqual(state.pages["T/C/1.0"]?.messages.map(\.ts), ["1.0", "3.0"])
        state.apply("T", "C", message("4.0", thread: "1.0", subtype: "thread_broadcast"), users: [:], faces: [:])
        XCTAssertEqual(state.pages["T/C"]?.messages.last?.ts, "4.0", "a reply sent to the channel too shows there")
    }

    func testListsFavoritesFirstAndFilters() {
        func c(_ id: String, _ name: String, unread: Int = 0, favorite: Bool = false) -> SlackConversation {
            SlackConversation(["team": "T", "id": .string(id), "kind": "im", "name": .string(name), "unread": .number(Double(unread)), "favorite": .bool(favorite)])!
        }
        let inbox = [c("1", "Zoe", unread: 2), c("2", "#ios", favorite: true), c("3", "Ana"), c("4", "Bruno", unread: 1, favorite: true)]
        XCTAssertEqual(SlackState.listed(inbox, show: .all, sort: .recent).map(\.channel), ["2", "4", "1", "3"])
        XCTAssertEqual(SlackState.listed(inbox, show: .all, sort: .name).map(\.channel), ["4", "2", "3", "1"])
        XCTAssertEqual(SlackState.listed(inbox, show: .unread, sort: .recent).map(\.channel), ["4", "1"])
        XCTAssertEqual(SlackState.listed(inbox, show: .favorites, sort: .recent).map(\.channel), ["2", "4"])
        XCTAssertEqual(SlackState.listed(inbox, show: .all, sort: .recent, query: "an").map(\.channel), ["3"])
    }

    func testGroupsByAuthorAndTime() {
        XCTAssertTrue(SlackLayout.startsGroup(nil, message("100.0")))
        XCTAssertFalse(SlackLayout.startsGroup(message("100.0"), message("200.0")))
        XCTAssertTrue(SlackLayout.startsGroup(message("100.0"), message("200.0", user: "U2")))
        XCTAssertTrue(SlackLayout.startsGroup(message("100.0"), message("500.0")))
        XCTAssertEqual(SlackLayout.initials("Ana Lima"), "AL")
        XCTAssertEqual(SlackLayout.initials("#deploys"), "DE")
    }

    func testMentions() {
        let scout = SlackMentionable(id: "scout", name: "Scout", handle: "scout", person: false, face: "")
        let ana = SlackMentionable(id: "UANA", name: "Ana Lima", handle: "Ana Lima", person: true, face: "")
        let ana2 = SlackMentionable(id: "UANA2", name: "Ana Lima", handle: "Ana Lima", person: true, face: "")
        let an = SlackMentionable(id: "UAN", name: "Ana", handle: "Ana", person: true, face: "")
        XCTAssertEqual(SlackCompose.mentionQuery("hey @sc", caret: 7), "sc")
        XCTAssertEqual(SlackCompose.mentionQuery("hey @", caret: 5), "")
        XCTAssertNil(SlackCompose.mentionQuery("mail@sc", caret: 7))
        XCTAssertNil(SlackCompose.mentionQuery("@sc done", caret: 8))
        XCTAssertEqual(SlackCompose.suggestions(agents: [scout], people: [an, ana], query: "").map(\.id), ["scout", "UAN", "UANA"])
        XCTAssertEqual(SlackCompose.suggestions(agents: [scout], people: [ana], query: "lim").map(\.id), ["UANA"])
        XCTAssertEqual(SlackCompose.calledAgents("ask @scout, please", [scout]), ["scout"])
        XCTAssertEqual(SlackCompose.calledAgents("ask @scouts or a@scout", [scout]), [])
        XCTAssertEqual(SlackCompose.mentionedPeople("hi @Ana Lima and @Ana", [an, ana]).map(\.id), ["UANA", "UAN"])
        XCTAssertEqual(SlackCompose.mentionedPeople("hi @Ana Lima", [an, ana]).map(\.id), ["UANA"], "a shorter name inside a longer one is not another mention")
        XCTAssertEqual(SlackCompose.mentionedPeople("hi @Ana Lima", [ana, ana2], picked: ["UANA2"]).map(\.id), ["UANA2"])
        let picked = SlackCompose.pick(scout, in: "ask @sc now", caret: 7)
        XCTAssertEqual(picked.text, "ask @scout  now")
        XCTAssertEqual(picked.caret, 11)
    }

    func testFormats() {
        let bold = SlackCompose.apply(.bold, to: "make this loud", start: 10, end: 14)
        XCTAssertEqual(bold.text, "make this *loud*")
        XCTAssertEqual(bold.start, 11)
        XCTAssertEqual(bold.end, 15)
        let empty = SlackCompose.apply(.code, to: "", start: 0, end: 0)
        XCTAssertEqual(empty.text, "`code`")
        XCTAssertEqual(empty.start, 1)
        XCTAssertEqual(empty.end, 5)
        XCTAssertEqual(SlackCompose.apply(.numbers, to: "a\nb\nc", start: 0, end: 3).text, "1. a\n2. b\nc")
        XCTAssertEqual(SlackCompose.apply(.quote, to: "x\nhi", start: 3, end: 3).text, "x\n> hi")
        XCTAssertEqual(SlackCompose.link("https://a.b", label: "doc", in: "see ", start: 4, end: 4).text, "see [doc](https://a.b)")
        XCTAssertEqual(SlackCompose.linkURL("example.com/x"), "https://example.com/x")
        XCTAssertEqual(SlackCompose.linkURL("http://a.b"), "http://a.b")
        XCTAssertNil(SlackCompose.linkURL("not a link"))
        XCTAssertNil(SlackCompose.linkURL("/path.x"))
    }

    func testTheStoreFollowsYardd() async throws {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        t.say(["op": "snapshot", "sessions": [], "hosts": [],
               "slack": ["me": ["step": "ready", "userId": "UME"], "agentApps": ["scout": ["step": "ready", "teamId": "T", "handle": "scout", "botUser": "UB"]]],
               "agents": [["id": "scout", "name": "Scout"]],
               "slackInbox": [["team": "T", "id": "D1", "kind": "im", "name": "Ana", "unread": 2, "lastRead": "1.0", "lastTs": "3.0"]]])
        XCTAssertTrue(yard.slack.connected)
        XCTAssertEqual(yard.slack.unread, 2)
        XCTAssertEqual(yard.slack.callableAgents(yard.agents, team: "T").map(\.handle), ["scout"])
        XCTAssertEqual(yard.slack.callableAgents(yard.agents, team: "OTHER").count, 0)

        yard.slackLoad(team: "T", channel: "D1")
        XCTAssertEqual(t.sent.last?["op"], "slack.inbox.messages")
        XCTAssertNil(t.sent.last?["host"].string)
        XCTAssertEqual(yard.slack.pages["T/D1"]?.loading, true)
        t.say(["op": "slack.inbox.messages", "team": "T", "channel": "D1", "messages": [["ts": "3.0", "user": "U1", "text": "yo"]], "users": ["U1": "Ana"], "more": true])
        XCTAssertEqual(yard.slack.pages["T/D1"]?.messages.map(\.ts), ["3.0"])
        XCTAssertEqual(yard.slack.pages["T/D1"]?.loading, false)
        t.say(["op": "slack.inbox.message", "team": "T", "channel": "D1", "message": ["ts": "4.0", "user": "UME", "text": "hey"]])
        XCTAssertEqual(yard.slack.pages["T/D1"]?.messages.count, 2)
        t.say(["op": "slack.inbox", "conversations": [["team": "T", "id": "D1", "kind": "im", "name": "Ana", "unread": 0]]])
        XCTAssertEqual(yard.slack.unread, 0)

        let sending = Task { await yard.slackSend(team: "T", channel: "D1", text: "@scout look", thread: "3.0", mentions: ["scout"], people: ["UANA"]) }
        try await Task.sleep(for: .milliseconds(50))
        let sent = try XCTUnwrap(t.sent.last)
        XCTAssertEqual(sent["op"], "slack.inbox.send")
        XCTAssertEqual(sent["thread"], "3.0")
        XCTAssertEqual(sent["mentions"], ["scout"])
        XCTAssertEqual(sent["people"], ["UANA"])
        t.say(["op": "error", "ref": sent["ref"], "for": "slack.inbox.send", "message": "Slack did not take it (not_in_channel)."])
        let problem = await sending.value
        XCTAssertEqual(problem, "Slack did not take it (not_in_channel).")
        XCTAssertNil(yard.problem, "an answered refusal is the reply box's, not a banner")
    }

    func testAHostsSlackOnAHub() {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        t.say(["op": "snapshot", "sessions": [], "hosts": [["id": "box", "name": "box", "status": "connected"]],
               "slack": ["me": nil, "hosts": ["box": ["me": ["step": "ready", "userId": "UME"]]]], "slackInbox": []])
        XCTAssertEqual(yard.slack.from, "box")
        t.say(["op": "host.snapshot", "hostId": "box", "sessions": [], "slackInbox": [["team": "T", "id": "D1", "kind": "im", "name": "Ana", "unread": 1]]])
        XCTAssertEqual(yard.slack.inbox.count, 1)
        yard.slackRead(team: "T", channel: "D1", ts: "5.0")
        XCTAssertEqual(t.sent.last?["host"], "box")
        t.say(["op": "slack.inbox.messages", "team": "T", "channel": "D1", "messages": [["ts": "1.0", "user": "U1"]]])
        XCTAssertNil(yard.slack.pages["T/D1"])
        t.say(["op": "slack.inbox.messages", "hostId": "box", "team": "T", "channel": "D1", "messages": [["ts": "1.0", "user": "U1"]]])
        XCTAssertEqual(yard.slack.pages["T/D1"]?.messages.count, 1)
    }

    func testOwnerInboxLoadsWhenTheSharedHostConnectsSlack() {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        t.say(["op": "snapshot", "sessions": [], "slack": ["me": nil, "agentApps": ["a1": ["step": "ready"]]]])
        XCTAssertFalse(yard.slack.shown)
        XCTAssertTrue(yard.slack.inbox.isEmpty)

        t.say(["op": "slack", "slack": ["me": ["step": "ready", "userId": "UME", "state": "connected"]]])
        t.say(["op": "slack.inbox", "conversations": [["team": "T", "id": "C1", "kind": "channel", "name": "#releases"]]])
        XCTAssertTrue(yard.slack.connected)
        XCTAssertEqual(yard.slack.inbox.map(\.name), ["#releases"])
        XCTAssertFalse(yard.homeFeed.contains { $0.title == "#releases" })
    }

    func testTheDemoSlackAnswers() async throws {
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: DemoTransport(), demo: true)
        yard.start()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertTrue(yard.slack.connected)
        XCTAssertEqual(yard.slack.inbox.count, 6)
        let deploys = try XCTUnwrap(yard.slack.conversation("T01", "C01"))
        XCTAssertEqual(deploys.unread, 2)
        yard.slackLoad(team: "T01", channel: "C01")
        try await Task.sleep(for: .milliseconds(400))
        let page = try XCTUnwrap(yard.slack.pages["T01/C01"])
        XCTAssertEqual(page.messages.count, 4)
        XCTAssertEqual(page.messages.first?.attachments.first?.color, "good")
        let parent = try XCTUnwrap(page.messages.first { $0.replyCount > 0 })
        yard.slackRead(team: "T01", channel: "C01", ts: page.messages.last!.ts)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(yard.slack.conversation("T01", "C01")?.unread, 0)

        yard.slackLoad(team: "T01", channel: "C01", thread: parent.ts)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(yard.slack.pages["T01/C01/\(parent.ts)"]?.messages.count, 3)
        let problem = await yard.slackSend(team: "T01", channel: "C01", text: "On it", thread: parent.ts, mentions: [], people: [])
        XCTAssertNil(problem)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(yard.slack.pages["T01/C01/\(parent.ts)"]?.messages.last?.text, "On it")
        XCTAssertEqual(yard.slack.pages["T01/C01"]?.messages.first { $0.ts == parent.ts }?.replyCount, 3)
        await yard.slackPeople()
        XCTAssertEqual(yard.slack.people.count, 3)
        let dm = try await yard.slackOpenDM(user: "UCAR").get()
        guard case .slack(let team, let channel) = dm else { return XCTFail("Expected a Slack DM") }
        XCTAssertEqual(yard.slack.conversation(team, channel)?.name, "Carla Dias")
    }
}
