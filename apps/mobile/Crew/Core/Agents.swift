import Foundation

enum AgentRules {
    static let colors = ["blue", "green", "amber", "rose", "violet", "teal", "orange", "slate"]
    static let faces = ["smile", "grin", "wink", "calm", "glasses", "bot", "happy", "curious"]
    static let nameMax = 40

    static func cleanName(_ name: String) -> String {
        name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    static func nameProblem(_ name: String, among agents: [AgentInfo], id: String?) -> String? {
        let n = cleanName(name)
        if n.isEmpty { return "Give it a name." }
        if n.count > nameMax { return "At most \(nameMax) characters." }
        if n.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) || (0x200B...0x200F).contains($0.value) || (0x202A...0x202E).contains($0.value) || (0x2060...0x2069).contains($0.value) || $0.value == 0xFEFF || $0.value == 0xAD }) {
            return "No control or invisible characters."
        }
        if agents.contains(where: { $0.id != id && $0.name.lowercased() == n.lowercased() }) { return "Another agent is already called \(n)." }
        return nil
    }

    static func handleBase(_ name: String) -> String {
        var out = ""
        var gap = false
        for c in name {
            guard c.isLetter || c.isNumber || c == "_" else { gap = true; continue }
            if out.isEmpty, !c.isLetter { continue }
            if gap, !out.isEmpty { out += "-" }
            gap = false
            out.append(c)
        }
        return out.isEmpty ? "agent" : out
    }

    static func onHost(_ agents: [AgentInfo], _ host: String) -> [AgentInfo] { agents.filter { $0.host == host } }
}

struct AgentStatus: Equatable {
    enum Tone: Equatable { case live, approval, needsYou, ok, bad, quiet, offline }
    var tone: Tone
    var text: String

    init(_ agent: AgentInfo, chat: SessionMeta?, now: Double, offline: String?) {
        if let offline { self.init(.offline, "\(offline) is offline"); return }
        if agent.asks, chat?.status != .needsApproval { self.init(.needsYou, "Asks you for something"); return }
        guard let chat else { self.init(.quiet, agent.setup ? "Setting up" : "No messages yet"); return }
        switch chat.status {
        case .needsApproval: self.init(.approval, "Needs approval")
        case .running: self.init(.live, "Working…")
        case .queued: self.init(.approval, "Waiting for room on the host")
        case .idle, .error:
            let when = AutomationText.ago(chat.turnEndedAt ?? chat.updatedAt, now: now)
            if chat.lastTurn == "failed" || chat.status == .error { self.init(.bad, "Failed \(when)"); return }
            if chat.lastTurn == "interrupted" { self.init(.ok, "Stopped \(when)"); return }
            let said = chat.lastMessage.map { " · " + $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") } ?? ""
            self.init(.ok, "Answered \(when)\(said)")
        }
    }

    init(_ tone: Tone, _ text: String) {
        self.tone = tone
        self.text = text
    }
}

extension Yard {
    func agentOf(_ s: SessionMeta) -> AgentInfo? {
        let placeAgent = slack.view["places"].list.first { $0["sessionId"].string == s.id }?["agentId"].string
        if s.isRemote {
            return agents.first { $0.chat == s.id || $0.previous.contains(s.id) || $0.id == placeAgent }
        }
        let id = s.agent ?? placeAgent
        return agents.first { $0.id == id }
    }

    func isOnline(_ host: String) -> Bool {
        guard case .online = link else { return false }
        return host == "local" || hosts.contains { $0.id == host && $0.connected }
    }

    func automationRuns(_ host: String, _ id: String) -> [SessionMeta] {
        sessions.values.filter { $0.automation == id && $0.host == host }.sorted { $0.createdAt > $1.createdAt }
    }

    private func onHost(_ host: String, _ msg: [String: JSON]) -> JSON {
        var m = msg
        if host != "local" { m["host"] = .string(host) }
        return .object(m)
    }

    private static func refusal(_ reply: JSON, _ fallback: String) -> String {
        reply["message"].string ?? reply["error"].string ?? fallback
    }

    func saveAgent(_ agent: [String: JSON]) async -> String? {
        let reply = await ask(["op": "agent.save", "agent": .object(agent)])
        return reply["op"].string == "agent.saved" ? nil : Self.refusal(reply, "The agent was not saved.")
    }

    func deleteAgent(_ id: String) async -> String? {
        let reply = await ask(["op": "agent.delete", "id": .string(id)])
        return reply["op"].string == "agent.deleted" ? nil : Self.refusal(reply, "The agent was not deleted.")
    }

    func askAgent(_ id: String, text: String, attachments: [Attachment]) async -> Result<String, YardError> {
        var msg: [String: JSON] = ["op": "agent.ask", "agentId": .string(id), "text": .string(text)]
        if !attachments.isEmpty { msg["attachments"] = JSON(attachments.map(\.id)) }
        let reply = await ask(.object(msg), timeout: 60)
        if reply["op"].string == "created", let sid = reply["sessionId"].string { return .success(sid) }
        return .failure(YardError(Self.refusal(reply, "The message was not sent.")))
    }

    func saveAutomation(host: String, _ automation: [String: JSON]) async -> String? {
        let reply = await ask(onHost(host, ["op": "automation.save", "automation": .object(automation)]))
        return reply["op"].string == "automation.saved" ? nil : Self.refusal(reply, "The automation was not saved.")
    }

    func setAutomationEnabled(host: String, id: String, _ on: Bool) {
        send(onHost(host, ["op": "automation.save", "automation": ["id": .string(id), "enabled": .bool(on)]]))
    }

    func runAutomation(host: String, id: String) async -> Result<String?, YardError> {
        let reply = await ask(onHost(host, ["op": "automation.run", "id": .string(id), "force": true]), timeout: 300)
        guard reply["op"].string == "automation.ran" else { return .failure(YardError(Self.refusal(reply, "The run did not start."))) }
        if reply["outcome"].string == "started" {
            let sid = reply["sessionId"].string.map { sid in host == "local" || sid.contains("~") ? sid : "\(host)~\(sid)" }
            return .success(sid)
        }
        return .failure(YardError(reply["reason"].string ?? "The run did not start."))
    }

    func deleteAutomation(host: String, id: String) {
        send(onHost(host, ["op": "automation.delete", "id": .string(id)]))
    }
}
