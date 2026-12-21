import Foundation

// Shapes from ui/src/protocol.ts, read leniently from JSON.

enum Engine: String, CaseIterable, Identifiable, Sendable {
    case claude, codex, opencode, grok, gemini, antigravity
    var id: String { rawValue }

    var name: String {
        switch self {
        case .claude: "Claude"
        case .codex: "Codex"
        case .opencode: "OpenCode"
        case .grok: "Grok"
        case .gemini: "Gemini"
        case .antigravity: "Antigravity"
        }
    }

    /// Claude and Codex are always offered; others once their host reports models.
    static let always: [Engine] = [.claude, .codex]

    /// Whether a message sent mid-turn joins the running turn (yardd's `engines::can_steer`).
    var canSteer: Bool { self == .claude || self == .codex }
}

enum SessionStatus: String, Sendable {
    case idle, queued, running, needsApproval = "needs_approval", error

    var label: String {
        switch self {
        case .idle: "Idle"
        case .queued: "Queued"
        case .running: "Working"
        case .needsApproval: "Needs approval"
        case .error: "Error"
        }
    }
}

enum Permission: String, CaseIterable, Identifiable, Sendable {
    case ask, acceptEdits, plan, full
    var id: String { rawValue }
    var label: String {
        switch self {
        case .ask: "Ask first"
        case .acceptEdits: "Accept edits"
        case .plan: "Plan only"
        case .full: "Full access"
        }
    }
    var symbol: String {
        switch self {
        case .ask: "hand.raised"
        case .acceptEdits: "pencil.and.outline"
        case .plan: "list.bullet.clipboard"
        case .full: "bolt.shield"
        }
    }
}

enum Decision: String, Sendable { case allow, allowAlways = "allow_always", deny }

struct Attachment: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var mime: String
    var size: Int
    var path: String

    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].text
        mime = j["mime"].text
        size = j["size"].int ?? 0
        path = j["path"].text
    }

    var isImage: Bool { mime.hasPrefix("image/") }
}

struct PendingMessage: Identifiable, Equatable, Sendable {
    var id: String
    var text: String
    var attachments: [Attachment]
    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        text = j["text"].text
        attachments = j["attachments"].list.compactMap(Attachment.init)
    }
}

struct SessionMeta: Identifiable, Equatable, Sendable {
    var id: String
    var title: String
    var engine: Engine
    var engineRaw: String
    var model: String
    var effort: String
    var cwd: String
    var status: SessionStatus
    var host: String
    var branch: String?
    var repo: String?
    var permission: Permission
    var account: String
    var pinned: Bool
    var archived: Bool
    var group: String?
    var automation: String?
    var agent: String?
    var lastTurn: String?
    var waitingKind: String?
    var background: [String]
    var pending: [PendingMessage]
    var createdAt: Double
    var updatedAt: Double
    /// When its last turn ended, and when a run (an automation's) finished.
    var turnEndedAt: Double?
    var finishedAt: Double?
    /// The start of its last answer: an agent's row shows it.
    var lastMessage: String?

    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        title = j["title"].text
        engineRaw = j["engine"].text
        engine = Engine(rawValue: engineRaw) ?? .claude
        model = j["model"].text
        effort = j["effort"].text
        cwd = j["cwd"].text
        status = SessionStatus(rawValue: j["status"].text) ?? .idle
        host = j["host"].string ?? "local"
        branch = j["branch"].string
        repo = j["repo"].string
        permission = Permission(rawValue: j["permission"].text) ?? .ask
        account = j["account"].string ?? "default"
        pinned = j["pinned"].bool ?? false
        archived = j["archived"].bool ?? false
        group = j["group"].string
        automation = j["automation"].string
        agent = j["agent"].string
        lastTurn = j["lastTurn"].string
        waitingKind = j["waiting"].list.first?["kind"].string
        background = j["background"].list.compactMap(\.string)
        pending = j["pending"].list.compactMap(PendingMessage.init)
        createdAt = j["createdAt"].double ?? 0
        updatedAt = j["updatedAt"].double ?? 0
        turnEndedAt = j["turnEndedAt"].double
        finishedAt = j["finishedAt"].double
        lastMessage = j["lastMessage"].string
    }

    var isRemote: Bool { host != "local" && !host.isEmpty }
    var projectPath: String? {
        if let repo, !repo.isEmpty { return repo }
        return cwd.isEmpty || Self.managedFolder(cwd) ? nil : cwd
    }

    var projectName: String {
        if let projectPath { return Self.name(of: projectPath) }
        if let range = cwd.range(of: "/.yard/wt/") {
            let components = cwd[range.upperBound...].split(separator: "/")
            if components.count >= 2 { return String(components[0]) }
        }
        return "Session folder"
    }

    static func managedFolder(_ path: String) -> Bool {
        path.contains("/.yard/wt/") || path.hasSuffix("/.yard/wt")
            || path.contains("/.yard/agents/") || path.hasSuffix("/.yard/agents")
    }

    static func name(of path: String) -> String {
        let name = (path as NSString).lastPathComponent
        return name.isEmpty ? path : name
    }
    var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
    var isBusy: Bool { status == .running || status == .queued || status == .needsApproval }
    /// The turn may finish before its background agents do.
    var rowStatus: SessionStatus { status == .idle && !background.isEmpty ? .running : status }
    var displayTitle: String { title.isEmpty ? "New session" : title }
}

struct ModelInfo: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var efforts: [String]
    var defaultEffort: String?
    var isDefault: Bool

    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].string ?? id
        efforts = j["efforts"].list.compactMap(\.string)
        defaultEffort = j["defaultEffort"].string
        isDefault = j["isDefault"].bool ?? false
    }

    var effortOrDefault: String { defaultEffort ?? efforts.first(where: { $0 == "medium" }) ?? efforts.first ?? "" }
}

typealias Models = [Engine: [ModelInfo]]

func parseModels(_ j: JSON) -> Models {
    var out: Models = [:]
    for engine in Engine.allCases {
        let list = j[engine.rawValue].list.compactMap(ModelInfo.init)
        if !list.isEmpty { out[engine] = list }
    }
    return out
}

struct HostEntry: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var status: String
    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].string ?? id
        status = j["status"].text
    }
    var connected: Bool { status == "connected" }
}

struct HostStats: Equatable, Sendable {
    var name: String
    var cpu: Double
    var memUsed: Double
    var memTotal: Double
    var diskUsed: Double
    var diskTotal: Double
    var pressure: String?
    init?(_ j: JSON) {
        guard j.object != nil else { return nil }
        name = j["name"].text
        cpu = j["cpu"].double ?? 0
        memUsed = j["memUsed"].double ?? 0
        memTotal = j["memTotal"].double ?? 0
        diskUsed = j["diskUsed"].double ?? 0
        diskTotal = j["diskTotal"].double ?? 0
        pressure = j["pressure"].string
    }
}

struct AgentInfo: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    /// What it is @mentioned by; older yardds send none (their names were handles).
    var handle: String
    var color: String
    /// Empty: yardd picks one from its id.
    var face: String
    var about: String
    var engine: Engine
    /// Empty: the host's default model for the engine.
    var model: String
    var effort: String
    var account: String
    /// Empty: its own folder in yardd's data dir.
    var cwd: String
    var permission: Permission
    var instructions: String
    var memory: String
    var builtin: Bool
    var chat: String?
    /// Where its conversation runs: `local`, or a remote host's id.
    var host: String
    /// Conversations it left on a host it moved away from: readable, not answered from.
    var previous: [String]
    /// Made with New agent and still setting itself up in its conversation.
    var setup: Bool
    /// It asked for a folder, a permission or Slack and waits on the owner.
    var asks: Bool
    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].text
        handle = j["handle"].string.flatMap { $0.isEmpty ? nil : $0 } ?? j["name"].text
        color = j["color"].string ?? "blue"
        face = j["face"].text
        about = j["about"].text
        engine = Engine(rawValue: j["engine"].text) ?? .claude
        model = j["model"].text
        effort = j["effort"].text
        account = j["account"].string ?? "default"
        cwd = j["cwd"].text
        permission = Permission(rawValue: j["permission"].text) ?? .ask
        instructions = j["instructions"].text
        memory = j["memory"].text
        builtin = j["builtin"].bool ?? false
        chat = j["chat"].string
        host = j["host"].string.flatMap { $0.isEmpty ? nil : $0 } ?? "local"
        previous = j["previous"].list.compactMap(\.string)
        setup = j["setup"].bool ?? false
        let r = j["request"]
        asks = r["cwd"].string != nil || r["permission"].string != nil || r["slack"].bool == true
    }
}

struct DirEntry: Identifiable, Equatable, Sendable {
    var name: String
    var git: Bool
    var id: String { name }
}

struct ChangedFile: Identifiable, Equatable, Sendable {
    var path: String
    var added: Int?
    var removed: Int?
    var kind: String?
    var id: String { path }
    init?(_ j: JSON) {
        guard let path = j["path"].string else { return nil }
        self.path = path
        added = j["added"].int
        removed = j["removed"].int
        kind = j["kind"].string
    }
}
