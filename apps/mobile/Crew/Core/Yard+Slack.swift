import Foundation

extension Yard {
    private func inboxOp(_ fields: [String: JSON]) -> JSON {
        var msg = fields
        if let from = slack.from { msg["host"] = .string(from) }
        return .object(msg)
    }

    func slackLoad(team: String, channel: String, before: String? = nil, thread: String? = nil) {
        slack.markLoading(SlackState.pageKey(team, channel, thread: thread))
        var msg: [String: JSON] = ["op": "slack.inbox.messages", "team": .string(team), "channel": .string(channel)]
        if let before { msg["before"] = .string(before) }
        if let thread { msg["thread"] = .string(thread) }
        send(inboxOp(msg))
    }

    func slackAgent(_ conversation: SlackConversation) -> AgentInfo? {
        guard conversation.kind == "im", !conversation.peer.isEmpty else { return nil }
        return agents.first { agent in
            let info = slack.view["agentApps"][agent.id]
            return info["teamId"].string == conversation.team && info["botUser"].string == conversation.peer
        }
    }

    func slackRead(team: String, channel: String, ts: String) {
        send(inboxOp(["op": "slack.inbox.read", "team": .string(team), "channel": .string(channel), "ts": .string(ts)]))
    }

    func slackFavorite(team: String, channel: String, on: Bool) {
        send(inboxOp(["op": "slack.inbox.favorite", "team": .string(team), "channel": .string(channel), "on": .bool(on)]))
    }

    func slackMute(team: String, channel: String, on: Bool) {
        send(inboxOp(["op": "slack.inbox.mute", "team": .string(team), "channel": .string(channel), "on": .bool(on)]))
    }

    func slackSend(team: String, channel: String, text: String, thread: String?, mentions: [String], people: [String]) async -> String? {
        var msg: [String: JSON] = ["op": "slack.inbox.send", "team": .string(team), "channel": .string(channel), "text": .string(text)]
        if let thread { msg["thread"] = .string(thread) }
        if !mentions.isEmpty { msg["mentions"] = JSON(mentions) }
        if !people.isEmpty { msg["people"] = JSON(people) }
        let reply = await ask(inboxOp(msg), timeout: 30)
        return reply["op"].string == "slack.inbox.sent" ? nil : (failure(reply) ?? "Slack did not confirm the message.")
    }

    func slackReact(team: String, channel: String, ts: String, name: String, add: Bool) async -> String? {
        failure(await ask(inboxOp(["op": "slack.inbox.react", "team": .string(team), "channel": .string(channel), "ts": .string(ts), "name": .string(name), "add": .bool(add)]), timeout: 30))
    }

    func slackOpenDM(user: String) async -> Result<FeedRoute, YardError> {
        let reply = await ask(inboxOp(["op": "slack.inbox.openDm", "user": .string(user)]), timeout: 30)
        guard reply["op"].string == "slack.inbox.dmOpened", let team = reply["team"].string,
              let channel = reply["channel"].string else {
            return .failure(YardError(reply["message"].string ?? "Could not open this Slack conversation."))
        }
        return .success(.slack(team: team, channel: channel))
    }

    func slackPeople() async {
        guard slack.people.isEmpty, slack.connected else { return }
        let reply = await ask(inboxOp(["op": "slack.inbox.people"]), timeout: 30)
        if reply["op"].string == "slack.inbox.people" { slack.people = reply["people"].list.compactMap(SlackPerson.init) }
    }

    private func failure(_ reply: JSON) -> String? {
        reply["op"].string == "error" ? (reply["message"].string ?? "Slack did not take it.") : nil
    }
}
