import Foundation

@MainActor
final class DemoSlack {
    private var view: JSON = .null
    private var inbox: [JSON] = []
    private var pages: [String: JSON] = [:]
    private var people: JSON = []
    private var sync: JSON = .null
    private let shift: Int
    private var next = 0
    var deliver: (Double, @escaping () -> JSON) -> Void = { _, _ in }

    init(shiftMs: Double) {
        shift = Int((shiftMs / 1000).rounded())
        guard let url = Bundle.main.url(forResource: "slack-demo", withExtension: "json"),
              let raw = try? Data(contentsOf: url), let data = JSON.parse(raw) else { return }
        view = data["slack"]
        sync = data["slackSync"]
        people = data["people"]
        inbox = data["slackInbox"].list.map { c in
            Self.with(c, ["lastTs": .string(moved(c["lastTs"].text)), "lastRead": .string(moved(c["lastRead"].text))])
        }
        for (key, page) in data["pages"].object ?? [:] {
            var parts = key.split(separator: "/").map(String.init)
            if parts.count == 3 { parts[2] = moved(parts[2]) }
            pages[parts.joined(separator: "/")] = Self.with(page, ["messages": .array(page["messages"].list.map(movedMessage))])
        }
    }

    func moved(_ ts: String) -> String {
        guard !ts.isEmpty else { return ts }
        let parts = ts.split(separator: ".", maxSplits: 1)
        guard let whole = Int(parts[0]) else { return ts }
        return parts.count == 2 ? "\(whole + shift).\(parts[1])" : "\(whole + shift)"
    }

    private func movedMessage(_ m: JSON) -> JSON {
        var o = m.object ?? [:]
        o["ts"] = .string(moved(m["ts"].text))
        if let t = m["threadTs"].string { o["threadTs"] = .string(moved(t)) }
        return .object(o)
    }

    private static func with(_ j: JSON, _ fields: [String: JSON]) -> JSON {
        .object((j.object ?? [:]).merging(fields) { $1 })
    }

    var snapshot: [String: JSON] { ["slack": view, "slackInbox": .array(inbox), "slackSync": sync] }

    private var nowTs: String {
        next += 1
        return String(format: "%.0f.%06ld", Date().timeIntervalSince1970.rounded(.down), next)
    }

    private func key(_ msg: JSON, thread: String? = nil) -> String {
        SlackState.pageKey(msg["team"].text, msg["channel"].text, thread: thread)
    }

    private func setConversation(_ team: String, _ channel: String, _ change: ([String: JSON]) -> [String: JSON]) {
        inbox = inbox.map { c in
            c["team"].text == team && c["id"].text == channel ? .object(change(c.object ?? [:])) : c
        }
        let list = inbox
        deliver(0.05) { ["op": "slack.inbox", "conversations": .array(list)] }
    }

    func handle(_ msg: JSON) -> Bool {
        let op = msg["op"].text
        guard op.hasPrefix("slack.inbox.") else { return false }
        let ref = msg["ref"]
        let team = msg["team"].text, channel = msg["channel"].text
        switch op {
        case "slack.inbox.messages":
            let thread = msg["thread"].string
            let page = pages[key(msg, thread: thread)] ?? ["messages": [], "users": [:], "faces": [:]]
            var reply: [String: JSON] = ["op": "slack.inbox.messages", "team": .string(team), "channel": .string(channel), "more": false]
            reply["thread"] = JSON(thread)
            reply["before"] = msg["before"]
            reply["messages"] = msg["before"].isNull ? page["messages"] : .array([])
            reply["users"] = page["users"]
            reply["faces"] = page["faces"]
            let answer = JSON.object(reply)
            deliver(0.15) { answer }
        case "slack.inbox.read":
            let ts = msg["ts"].text
            setConversation(team, channel) { c in
                guard (c["lastRead"]?.text ?? "") < ts else { return c }
                return c.merging(["lastRead": .string(ts), "unread": 0]) { $1 }
            }
        case "slack.inbox.favorite":
            let on = msg["on"].bool ?? true
            setConversation(team, channel) { $0.merging(["favorite": .bool(on)]) { $1 } }
            deliver(0.05) { ["op": "slack.inbox.favorited", "ref": ref, "team": .string(team), "channel": .string(channel), "on": .bool(on)] }
        case "slack.inbox.people":
            let list = people
            deliver(0.1) { ["op": "slack.inbox.people", "ref": ref, "team": .string(team), "people": list] }
        case "slack.inbox.openDm":
            let user = msg["user"].text
            guard let person = people.list.first(where: { $0["id"].text == user }) else {
                deliver(0.1) { ["op": "error", "ref": ref, "message": "Choose a Slack teammate."] }
                return true
            }
            let team = view["me"]["teamId"].text
            let name = person["name"].text
            let existing = inbox.first { $0["team"].text == team && $0["kind"].text == "im" && $0["name"].text == name }
            let channel = existing?["id"].text ?? "DDEMO\(user)"
            if existing == nil {
                inbox.append(["team": .string(team), "id": .string(channel), "kind": "im", "name": .string(name),
                              "face": person["face"], "unread": 0])
                let list = inbox
                deliver(0.05) { ["op": "slack.inbox", "conversations": .array(list)] }
            }
            deliver(0.1) { ["op": "slack.inbox.dmOpened", "ref": ref, "team": .string(team), "channel": .string(channel)] }
        case "slack.inbox.send":
            let ts = nowTs
            let thread = msg["thread"].string
            var m: [String: JSON] = ["ts": .string(ts), "user": "UME", "text": msg["text"], "edited": false, "deleted": false,
                                     "replyCount": 0, "reactions": [], "files": []]
            if let thread { m["threadTs"] = .string(thread) }
            store(team, channel, .object(m), thread: thread)
            if let thread, let parent = bump(team, channel, thread) {
                deliver(0.25) { ["op": "slack.inbox.message", "team": .string(team), "channel": .string(channel), "message": parent, "users": ["UME": "You"]] }
            } else {
                setConversation(team, channel) { $0.merging(["lastTs": .string(ts), "lastRead": .string(ts), "preview": msg["text"], "previewFrom": "You"]) { $1 } }
            }
            deliver(0.2) { ["op": "slack.inbox.message", "team": .string(team), "channel": .string(channel), "message": .object(m), "users": ["UME": "You"]] }
            deliver(0.3) { ["op": "slack.inbox.sent", "ref": ref, "team": .string(team), "channel": .string(channel), "ts": .string(ts)] }
        case "slack.inbox.react":
            let ts = msg["ts"].text, name = msg["name"].text, add = msg["add"].bool ?? true
            var changed: JSON?
            for (k, page) in pages where k.hasPrefix("\(team)/\(channel)") {
                let list = page["messages"].list.map { m -> JSON in
                    guard m["ts"].text == ts else { return m }
                    var reactions = m["reactions"].list
                    if let i = reactions.firstIndex(where: { $0["name"].text == name }) {
                        var users = reactions[i]["users"].list.compactMap(\.string).filter { $0 != "UME" }
                        if add { users.append("UME") }
                        if users.isEmpty { reactions.remove(at: i) } else { reactions[i] = ["name": .string(name), "users": JSON(users)] }
                    } else if add {
                        reactions.append(["name": .string(name), "users": ["UME"]])
                    }
                    let out = Self.with(m, ["reactions": .array(reactions)])
                    changed = out
                    return out
                }
                pages[k] = Self.with(page, ["messages": .array(list)])
            }
            if let changed {
                deliver(0.1) { ["op": "slack.inbox.message", "team": .string(team), "channel": .string(channel), "message": changed, "users": [:]] }
            }
            deliver(0.15) { ["op": "slack.inbox.reacted", "ref": ref, "team": .string(team), "channel": .string(channel), "ts": .string(ts)] }
        default:
            deliver(0.05) { ["op": "error", "ref": ref, "for": .string(op), "message": "The demo does not do that."] }
        }
        return true
    }

    private func store(_ team: String, _ channel: String, _ m: JSON, thread: String?) {
        let k = SlackState.pageKey(team, channel, thread: thread)
        if let page = pages[k] { pages[k] = Self.with(page, ["messages": .array(page["messages"].list + [m])]) }
    }

    private func bump(_ team: String, _ channel: String, _ thread: String) -> JSON? {
        var parent: JSON?
        for (k, page) in pages where k.hasPrefix("\(team)/\(channel)") {
            let list = page["messages"].list.map { m -> JSON in
                guard m["ts"].text == thread else { return m }
                let out = Self.with(m, ["replyCount": .number(Double((m["replyCount"].int ?? 0) + 1))])
                parent = out
                return out
            }
            pages[k] = Self.with(page, ["messages": .array(list)])
        }
        return parent
    }
}
