import Foundation

/// The home's three tabs, Mates first (design: "Mates first", round 3).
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
    /// What the home's + makes on this tab: the kind of thing the tab lists.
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

/// What a mate's face is doing: the six states of faces-board.html.
enum MateMood: String, CaseIterable {
    case idle, thinking, working, waiting, blocked, done
}

/// A mate on the home: the conversation it last had, what it is doing, and the
/// line under its name (the last thing it said, in one line).
struct MateEntry: Identifiable {
    let agent: AgentInfo
    let chat: SessionMeta?
    let status: AgentStatus
    let mood: MateMood

    var id: String { agent.id }
    /// Waiting on the owner: it asked something, or its turn needs approval.
    var needsYou: Bool { mood == .waiting }
    /// Its conversation is pinned, so it stays at the top of its group.
    var pinned: Bool { chat?.pinned == true }
    /// The second line: the host it is on when that is why it is blocked,
    /// otherwise what it is doing.
    var line: String { status.tone == .offline ? status.text : mood.phrase }
    var updatedAt: Double { chat?.updatedAt ?? 0 }
    var route: FeedRoute { chat.map { .session($0.id) } ?? .agent(agent.id) }
    /// The last message, its runs of whitespace cut to one space so the row stays one line.
    var preview: String? {
        guard let said = chat?.lastMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !said.isEmpty else { return nil }
        return said.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Pinned mates first, then newest first, in each of the two groups.
    static func needsYouFirst(_ entries: [MateEntry]) -> (needsYou: [MateEntry], rest: [MateEntry]) {
        let sorted = entries.sorted { left, right in
            if left.pinned != right.pinned { return left.pinned }
            if left.updatedAt != right.updatedAt { return left.updatedAt > right.updatedAt }
            return left.agent.name.localizedStandardCompare(right.agent.name) == .orderedAscending
        }
        return (sorted.filter(\.needsYou), sorted.filter { !$0.needsYou })
    }

    /// The face's state, from what the mate is doing.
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
    /// It is stopped on the owner: an approval waits, or the turn failed.
    var wantsOwner: Bool { status == .needsApproval || status == .error }
}

extension Yard {
    /// Every mate, with what it is doing, newest first.
    func mateEntries(now: Double = Date.now.timeIntervalSince1970 * 1000) -> [MateEntry] {
        agents.map { agent in
            let chat = agent.chat.flatMap { sessions[$0] }
            let offline = agent.host != "local" && !isOnline(agent.host)
            let status = AgentStatus(agent, chat: chat, now: now, offline: offline ? hostLabel(agent.host) : nil)
            return MateEntry(agent: agent, chat: chat, status: status, mood: MateEntry.mood(agent, chat: chat, offline: offline))
        }
    }

    /// Plain sessions stopped on the owner (an approval or an error), newest
    /// first: they keep the home's Needs you top even though the rest of the
    /// sessions moved under the Sessions tab.
    var sessionsNeedingYou: [SessionMeta] {
        homeSessions.filter { !$0.archived && $0.wantsOwner }.sorted { $0.updatedAt > $1.updatedAt }
    }

    /// The sessions the Sessions tab lists: not archived, not a mate's chat, no automation runs.
    var sessionTabSessions: [SessionMeta] {
        homeSessions.filter { !$0.archived }.sorted { left, right in
            if left.pinned != right.pinned { return left.pinned }
            return left.updatedAt > right.updatedAt
        }
    }
}
