import Foundation

enum HomeTab: String, CaseIterable, Identifiable {
    case mates, sessions, automations

    var id: String { rawValue }
    var title: String {
        switch self {
        case .mates: "Mates"
        case .sessions: "Sessions"
        case .automations: "Automations"
        }
    }
    var symbol: String {
        switch self {
        case .mates: "person.2"
        case .sessions: "chevron.left.forwardslash.chevron.right"
        case .automations: "clock.arrow.2.circlepath"
        }
    }
    var newLabel: String {
        switch self {
        case .mates: "New mate"
        case .sessions: "New session"
        case .automations: "New automation"
        }
    }
    var newIdentifier: String {
        switch self {
        case .mates: "new-agent"
        case .sessions: "home-new-session"
        case .automations: "new-automation"
        }
    }
}

enum MateMood: String, CaseIterable {
    case idle, thinking, working, waiting, blocked, done
}

struct MateEntry: Identifiable {
    let agent: AgentInfo
    let chat: SessionMeta?
    let status: AgentStatus
    let mood: MateMood

    var id: String { agent.id }
    var needsYou: Bool { mood == .waiting }
    var pinned: Bool { chat?.pinned == true }
    var line: String { status.tone == .offline ? status.text : mood.phrase }
    var updatedAt: Double { chat?.updatedAt ?? 0 }
    var route: FeedRoute { chat.map { .session($0.id) } ?? .agent(agent.id) }
    var preview: String? {
        guard let said = chat?.lastMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !said.isEmpty else { return nil }
        return said.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    static func needsYouFirst(_ entries: [MateEntry]) -> (needsYou: [MateEntry], rest: [MateEntry]) {
        let sorted = entries.sorted { left, right in
            if left.pinned != right.pinned { return left.pinned }
            if left.updatedAt != right.updatedAt { return left.updatedAt > right.updatedAt }
            return left.agent.name.localizedStandardCompare(right.agent.name) == .orderedAscending
        }
        return (sorted.filter(\.needsYou), sorted.filter { !$0.needsYou })
    }

    static func mood(_ agent: AgentInfo, chat: SessionMeta?, offline: Bool) -> MateMood {
        if offline { return .blocked }
        if agent.asks, chat?.status != .needsApproval { return .waiting }
        guard let chat else { return .idle }
        switch chat.status {
        case .needsApproval: return .waiting
        case .running: return .working
        case .queued: return .thinking
        case .error: return .blocked
        case .idle:
            if chat.lastTurn == "failed" { return .blocked }
            return .done
        }
    }
}

extension SessionMeta {
    var wantsOwner: Bool { status == .needsApproval || status == .error }
}

extension Yard {
    func mateEntries(now: Double = Date.now.timeIntervalSince1970 * 1000) -> [MateEntry] {
        agents.map { agent in
            let chat = agent.chat.flatMap { sessions[$0] }
            let offline = agent.host != "local" && !isOnline(agent.host)
            let status = AgentStatus(agent, chat: chat, now: now, offline: offline ? hostLabel(agent.host) : nil)
            return MateEntry(agent: agent, chat: chat, status: status, mood: MateEntry.mood(agent, chat: chat, offline: offline))
        }
    }

    var sessionsNeedingYou: [SessionMeta] {
        homeSessions.filter { !$0.archived && $0.wantsOwner }.sorted { $0.updatedAt > $1.updatedAt }
    }

    var sessionTabSessions: [SessionMeta] {
        homeSessions.filter { !$0.archived }.sorted { left, right in
            if left.pinned != right.pinned { return left.pinned }
            return left.updatedAt > right.updatedAt
        }
    }
}
