import Foundation
import Observation

/// One host's live state, fed by its WebSocket: what ui/src/store.ts keeps
/// for the web page, for the parts the phone shows.
@MainActor
@Observable
final class Yard {
    enum Link: Equatable {
        case connecting
        case online
        case offline(String)
    }

    let host: URL
    let demo: Bool
    private(set) var link: Link = .connecting
    /// The first snapshot arrived; until then the list is not known.
    private(set) var ready = false
    private(set) var pushAvailable = false
    private(set) var pushRegistered = false
    // One opaque installation id per hub. Never persist the APNs token.
    var pushID: String {
        let key = "pushID." + host.absoluteString
        if let id = UserDefaults.standard.string(forKey: key) { return id }
        let id = UUID().uuidString
        UserDefaults.standard.set(id, forKey: key)
        return id
    }

    private func registration(_ token: String?, showNames: Bool = false) -> JSON {
        ["op": "mobile.push", "registration": .string(pushID), "token": JSON(token), "showNames": .bool(token != nil && showNames)]
    }

    func registerPush(_ token: String?, showNames: Bool = false) {
        guard !demo, pushAvailable, link == .online else { return }
        send(registration(token, showNames: showNames))
    }

    private(set) var sessions: [String: SessionMeta] = [:]
    private(set) var threads: [String: ThreadState] = [:]
    private(set) var models: [String: Models] = [:]
    private(set) var hosts: [HostEntry] = []
    private(set) var agents: [AgentInfo] = []
    /// Each host's own automations, by host id (`local` is this one).
    private(set) var automations: [String: [Automation]] = [:]
    private(set) var hostName = ""
    private(set) var stats: HostStats?
    private(set) var workspace: [String: String] = [:]
    private(set) var home: [String: String] = [:]
    private(set) var dirs: [String: DirListing] = [:]
    /// His own Slack (Yard+Slack.swift sends its ops).
    var slack = SlackState()
    /// Changes, pull requests, processes and terminals (Workspace.swift).
    let work = WorkspaceStore()
    /// Text Stop or Edit took back from the queue, for that session's reply box.
    var returned: [String: String] = [:]
    /// The last refusal or failure from yardd, shown as a banner.
    var problem: String?
    /// Reply-box drafts by session id ("" is the new-session page).
    var drafts: [String: String] = [:]
    /// How the host's setup card names this phone.
    @ObservationIgnored var deviceName = "iPhone"

    @ObservationIgnored private let transport: YardTransport
    @ObservationIgnored private var opened = Set<String>()
    @ObservationIgnored private var viewing: [String: Int] = [:]
    @ObservationIgnored private var waiting: [String: CheckedContinuation<JSON, Never>] = [:]
    @ObservationIgnored private var nextRef = 0
    @ObservationIgnored private var retry: Task<Void, Never>?
    @ObservationIgnored private var failures = 0
    @ObservationIgnored private var started = false
    /// How much of a long session the user has asked to see.
    @ObservationIgnored private var recentTurns: [String: Int] = [:]
    private(set) var loadingEarlier = Set<String>()
    @ObservationIgnored var onSessionsChanged: (() -> Void)?
    @ObservationIgnored var onConnected: (() -> Void)?
    /// A session finished or needs approval while the user looked elsewhere.
    @ObservationIgnored var onAttention: ((SessionMeta) -> Void)?

    init(host: URL, transport: YardTransport, demo: Bool = false) {
        self.host = host
        self.transport = transport
        self.demo = demo
        transport.onMessage = { [weak self] in self?.receive($0) }
        transport.onOpen = { [weak self] in self?.failures = 0 }
        transport.onClosed = { [weak self] in self?.closed($0) }
    }

    func start() {
        guard !started else { return }
        started = true
        link = .connecting
        transport.start()
    }

    func stop() {
        started = false
        retry?.cancel()
        // When deliberately leaving a host, let the revoke frame go
        // out before closing the socket. Backgrounding never calls stop.
        if pushAvailable && !demo && link == .online {
            transport.finish(with: registration(nil))
        } else {
            transport.stop()
        }
        failAll()
    }

    func resume() {
        guard started else { return }
        switch link {
        case .online: transport.probe()
        case .offline: refresh()
        case .connecting: break
        }
    }

    /// An explicit pull to refresh requests new snapshots.
    func refresh() {
        guard started else { return }
        retry?.cancel()
        failures = 0
        failAll()
        link = .connecting
        transport.start()
    }

    private func closed(_ reason: String?) {
        failAll()
        link = .offline(reason ?? "Disconnected.")
        opened.removeAll()
        loadingEarlier.removeAll()
        guard started else { return }
        failures += 1
        let delay = min(10.0, 1.5 * Double(failures))
        retry?.cancel()
        retry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, !Task.isCancelled, self.started else { return }
            self.link = .connecting
            self.transport.start()
        }
    }

    // MARK: Sending

    func send(_ msg: JSON) { transport.send(msg) }

    /// Sends an op with a fresh `ref` and waits for the reply carrying it.
    func ask(_ msg: JSON, timeout: Double = 30) async -> JSON {
        guard case .online = link else { return ["op": "error", "message": "Not connected to the host."] }
        nextRef += 1
        let ref = "m\(nextRef)"
        var body = msg.object ?? [:]
        body["ref"] = .string(ref)
        transport.send(.object(body))
        let timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(timeout))
            self?.reply(ref, ["op": "error", "message": "The host did not answer in time."])
        }
        let answer = await withCheckedContinuation { waiting[ref] = $0 }
        timer.cancel()
        return answer
    }

    private func reply(_ ref: String, _ msg: JSON) {
        waiting.removeValue(forKey: ref)?.resume(returning: msg)
    }

    private func failAll() {
        let all = waiting
        waiting.removeAll()
        for (_, c) in all { c.resume(returning: ["op": "error", "message": "The connection to the host dropped. Try again."]) }
    }

    // MARK: Receiving

    /// The first snapshot is a baseline. Later snapshots can contain a
    /// completion or approval missed while the phone had no connection.
    private func checkAttention(_ current: SessionMeta, previous: SessionMeta?) {
        guard let previous else { return }
        let ended = current.turnEndedAt.map { $0 > (previous.turnEndedAt ?? 0) } ?? false
        switch current.status {
        case .needsApproval, .error:
            if previous.status != current.status || ended { onAttention?(current) }
        case .idle:
            if previous.isBusy || ended { onAttention?(current) }
        case .running, .queued: break
        }
    }

    private func receive(_ msg: JSON) {
        if let ref = msg["ref"].string, waiting[ref] != nil {
            reply(ref, msg)
            // A created session is also routed; everything else stops here.
            if msg["op"].string != "created" { return }
        }
        if work.take(msg) { return }
        switch msg["op"].text {
        case "mobile.push":
            pushRegistered = msg["enabled"].bool == true
        case "snapshot":
            pushAvailable = msg["mobile"]["push"].bool == true
            if !pushAvailable { pushRegistered = false }
            link = .online
            ready = true
            let remote = Set(msg["hosts"].list.compactMap { $0["id"].string })
            var next = sessions.filter { $0.value.host != "local" && remote.contains($0.value.host) }
            for s in msg["sessions"].list.compactMap(SessionMeta.init) { next[s.id] = s }
            let previous = sessions
            sessions = next
            for s in next.values { checkAttention(s, previous: previous[s.id]) }
            hosts = msg["hosts"].list.compactMap(HostEntry.init)
            agents = msg["agents"].list.compactMap(AgentInfo.init)
            automations["local"] = msg["automations"].list.compactMap(Automation.init)
            models["local"] = parseModels(msg["models"])
            hostName = msg["hostName"].text
            stats = HostStats(msg["host"]) ?? stats
            home["local"] = msg["home"].text
            workspace["local"] = msg["workspace"].string.flatMap { $0.isEmpty ? nil : $0 } ?? msg["home"].text
            loadingEarlier.removeAll()
            slack.snapshot(msg, hosts: hosts.map(\.id))
            // Events may have been missed while away: reload what is on screen.
            for id in threads.keys { threads[id]?.next = nil }
            opened.removeAll()
            for id in viewing.keys { open(id) }
            // The hub shows which phone is connected now; an older host has no phone state.
            if msg["mobile"].object != nil { send(["op": "mobile.connected", "device": .string(deviceName)]) }
            onConnected?()
            onSessionsChanged?()
        case "host.snapshot":
            guard let hostId = msg["hostId"].string else { return }
            var next = sessions.filter { $0.value.host != hostId }
            for var s in msg["sessions"].list.compactMap(SessionMeta.init) {
                if s.host == "local" { s.host = hostId }
                next[s.id] = s
            }
            let previous = sessions
            sessions = next
            for s in next.values { checkAttention(s, previous: previous[s.id]) }
            models[hostId] = parseModels(msg["models"])
            automations[hostId] = msg["automations"].list.compactMap(Automation.init)
            home[hostId] = msg["home"].text
            workspace[hostId] = msg["workspace"].string.flatMap { $0.isEmpty ? nil : $0 } ?? msg["home"].text
            slack.hostSnapshot(hostId, msg, hosts: hosts.map(\.id))
            for (id, s) in sessions where s.host == hostId {
                if threads[id] != nil { threads[id]?.next = nil; opened.remove(id); loadingEarlier.remove(id) }
                if viewing[id] != nil { open(id) }
            }
            onSessionsChanged?()
        case "hosts":
            hosts = msg["hosts"].list.compactMap(HostEntry.init)
            let known = Set(["local"] + hosts.map(\.id))
            sessions = sessions.filter { known.contains($0.value.host) }
            slack.settle(hosts: hosts.map(\.id))
            automations = automations.filter { known.contains($0.key) }
        case "agents":
            if msg["hostId"].isNull { agents = msg["agents"].list.compactMap(AgentInfo.init) }
        case "automations":
            automations[msg["hostId"].string ?? "local"] = msg["automations"].list.compactMap(Automation.init)
        case "session":
            guard var s = SessionMeta(msg["session"]) else { return }
            if let h = msg["hostId"].string, s.host == "local" { s.host = h }
            let before = sessions.updateValue(s, forKey: s.id)
            checkAttention(s, previous: before)
            onSessionsChanged?()
        case "session.deleted":
            guard let id = msg["sessionId"].string else { return }
            sessions.removeValue(forKey: id)
            threads.removeValue(forKey: id)
            recentTurns.removeValue(forKey: id)
            loadingEarlier.remove(id)
            opened.remove(id)
            work.forget(id)
        case "models":
            models[msg["hostId"].string ?? "local"] = parseModels(msg["models"])
        case "host":
            if msg["hostId"].isNull { stats = HostStats(msg["host"]) ?? stats }
        case "history":
            guard let id = msg["sessionId"].string else { return }
            var t = threads[id] ?? ThreadState()
            t.history(msg["events"].list, start: msg["startSeq"].int ?? 0)
            loadingEarlier.remove(id)
            threads[id] = t
        case "event":
            guard let id = msg["sessionId"].string, threads[id] != nil, let seq = msg["seq"].int else { return }
            threads[id]?.event(msg["event"], seq: seq)
        case "queue.returned":
            guard let id = msg["sessionId"].string else { return }
            let text = msg["text"].text
            if !text.isEmpty { returned[id] = [returned[id], text].compactMap { $0 }.joined(separator: "\n") }
        case "fs.dirs":
            let listing = DirListing(msg)
            dirs[DirListing.key(listing.host, listing.path)] = listing
        case "error":
            let what = msg["for"].text
            if what == "mobile.push" { pushRegistered = false }
            if what == "session.open" {
                // A remote can go offline between the tap and the reply.
                // Keep rendered rows, and let the user retry.
                for id in loadingEarlier { opened.remove(id) }
                loadingEarlier.removeAll()
                for id in viewing.keys where threads[id]?.next == nil { opened.remove(id) }
            }
            if what == "session.approve" {
                for (id, t) in threads { threads[id]?.items = ThreadReducer.releaseApprovals(t.items) }
            }
            // Status queries an older host does not know are not worth a banner.
            if ["engines.status", "session.procs", "mobile.connected", "slack.inbox.read", "skills.list"].contains(what) { return }
            problem = msg["message"].string ?? "The host refused that."
        case let op where op.hasPrefix("slack"):
            slack.receive(msg, hosts: hosts.map(\.id))
        default:
            break
        }
    }

    // MARK: Sessions

    /// A screen shows this session: load its history once per connection.
    func view(_ id: String) {
        viewing[id, default: 0] += 1
        open(id)
    }

    func unview(_ id: String) {
        viewing[id, default: 1] -= 1
        if viewing[id] == 0 { viewing.removeValue(forKey: id) }
    }

    /// Start the fetch at selection time, before the navigation animation.
    func open(_ id: String) {
        guard case .online = link, !opened.contains(id), sessions[id] != nil else { return }
        opened.insert(id)
        if threads[id] == nil { threads[id] = ThreadState() }
        requestHistory(id)
    }

    private func requestHistory(_ id: String) {
        send(["op": "session.open", "sessionId": .string(id), "recentTurns": .number(Double(recentTurns[id] ?? 8))])
    }

    func hasEarlier(_ id: String) -> Bool { (threads[id]?.start ?? 0) > 0 }

    func loadEarlier(_ id: String) {
        guard link == .online, hasEarlier(id), loadingEarlier.insert(id).inserted else { return }
        opened.insert(id)
        recentTurns[id, default: 8] += 8
        // Keep the current rows visible and buffer live events until the
        // replacement arrives, just as on the first open.
        threads[id]?.next = nil
        requestHistory(id)
    }

    func items(_ id: String) -> [Item] { threads[id]?.items ?? [] }
    func boardHistory(_ reference: ArtifactReference) -> [ArtifactReference] {
        threads[reference.sessionId]?.boards[reference.id] ?? []
    }

    func loaded(_ id: String) -> Bool { threads[id]?.next != nil || !(threads[id]?.items.isEmpty ?? true) }

    func sendMessage(_ id: String, text: String, attachments: [Attachment] = []) {
        var msg: [String: JSON] = ["op": "session.send", "sessionId": .string(id), "text": .string(text)]
        if !attachments.isEmpty { msg["attachments"] = JSON(attachments.map(\.id)) }
        send(.object(msg))
    }

    func interrupt(_ id: String) { send(["op": "session.interrupt", "sessionId": .string(id)]) }

    func approve(_ id: String, requestId: String, decision: Decision) {
        guard let session = sessions[id], isOnline(session.host),
              let items = threads[id]?.items, items.contains(where: {
                  guard case .approval(let card) = $0 else { return false }
                  return card.requestId == requestId && !card.sending && !card.unanswered && card.decision == nil
              }) else { return }
        threads[id]?.items = ThreadReducer.deciding(items, requestId: requestId)
        send(["op": "session.approve", "sessionId": .string(id), "requestId": .string(requestId), "decision": .string(decision.rawValue)])
    }

    func setModel(_ id: String, model: String, effort: String) {
        send(["op": "session.setModel", "sessionId": .string(id), "model": .string(model), "effort": .string(effort)])
    }

    func setPermission(_ id: String, _ permission: Permission) {
        send(["op": "session.setPermission", "sessionId": .string(id), "permission": .string(permission.rawValue)])
    }

    func setPinned(_ id: String, _ pinned: Bool) { send(["op": "session.update", "sessionId": .string(id), "pinned": .bool(pinned)]) }
    func setArchived(_ id: String, _ archived: Bool) { send(["op": "session.update", "sessionId": .string(id), "archived": .bool(archived)]) }

    func unqueue(_ id: String, messageId: String, drop: Bool) {
        var msg: [String: JSON] = ["op": "session.unqueue", "sessionId": .string(id), "id": .string(messageId)]
        if drop { msg["drop"] = true }
        send(.object(msg))
    }

    func rename(_ id: String, title: String) async -> String? {
        let reply = await ask(["op": "session.rename", "sessionId": .string(id), "title": .string(title)], timeout: 10)
        return reply["op"].string == "session.renamed" ? nil : (reply["message"].string ?? reply["error"].string ?? "Couldn't rename the session.")
    }

    struct NewSession {
        var engine: Engine
        var model: String
        var effort: String
        var cwd: String
        var text: String
        var permission: Permission
        var worktree: Bool
        var host: String
        var attachments: [Attachment]
    }

    /// Starts a session; resolves with its id, or the refusal to show.
    func create(_ s: NewSession) async -> Result<String, YardError> {
        var msg: [String: JSON] = [
            "op": "session.create", "engine": .string(s.engine.rawValue), "model": .string(s.model), "effort": .string(s.effort),
            "cwd": .string(s.cwd), "text": .string(s.text), "permission": .string(s.permission.rawValue), "worktree": .bool(s.worktree),
        ]
        if s.host != "local" { msg["host"] = .string(s.host) }
        if !s.attachments.isEmpty { msg["attachments"] = JSON(s.attachments.map(\.id)) }
        // A worktree can run its setup script first.
        let reply = await ask(.object(msg), timeout: 300)
        if reply["op"].string == "created", let id = reply["sessionId"].string { return .success(id) }
        return .failure(YardError(reply["message"].string ?? reply["error"].string ?? "The session did not start."))
    }

    /// Stores a file on the host that will run the prompt.
    func upload(name: String, mime: String, data: Data, sessionId: String?, host: String) async -> Result<Attachment, YardError> {
        if data.count > 10 * 1024 * 1024 { return .failure(YardError("\(name) is over the 10 MB limit.")) }
        var msg: [String: JSON] = ["op": "attach.put", "name": .string(name), "mime": .string(mime), "data": .string(data.base64EncodedString())]
        if let sessionId { msg["sessionId"] = .string(sessionId) } else if host != "local" { msg["host"] = .string(host) }
        let reply = await ask(.object(msg), timeout: 300)
        if let a = Attachment(reply["attachment"]) { return .success(a) }
        return .failure(YardError(reply["error"].string ?? reply["message"].string ?? "The upload failed."))
    }

    func attachmentData(sessionId: String, attachment: Attachment) async -> Result<Data, YardError> {
        let reply = await ask(.object([
            "op": "attach.get", "sessionId": .string(sessionId), "id": .string(attachment.id),
        ]), timeout: 120)
        if let encoded = reply["data"].string, let data = Data(base64Encoded: encoded) { return .success(data) }
        return .failure(YardError(reply["error"].string ?? "The attachment could not be opened."))
    }

    func listDirs(_ path: String, host: String) {
        var msg: [String: JSON] = ["op": "fs.dirs", "path": .string(path)]
        if host != "local" { msg["host"] = .string(host) }
        send(.object(msg))
    }

    // MARK: Reading

    func modelsOn(_ host: String) -> Models { models[host] ?? [:] }

    /// Engines a picker offers on a host: Claude and Codex always, others once installed.
    func engines(on host: String) -> [Engine] {
        let m = modelsOn(host)
        return Engine.allCases.filter { Engine.always.contains($0) || !(m[$0]?.isEmpty ?? true) }
    }

    func hostLabel(_ id: String) -> String {
        if id == "local" { return hostName.isEmpty ? (host.host ?? "Host") : hostName }
        return hosts.first(where: { $0.id == id })?.name ?? id
    }

    /// Hosts a new session can start on.
    var launchHosts: [String] { ["local"] + hosts.filter(\.connected).map(\.id) }

    struct RecentProject: Identifiable {
        let path: String
        let sessionCount: Int
        let isRepository: Bool
        let updatedAt: Double

        var id: String { path }
        var name: String { SessionMeta.name(of: path) }
    }

    func recentProjects(host: String) -> [RecentProject] {
        let entries = sessions.values.compactMap { session -> (String, SessionMeta)? in
            guard session.host == host, agentOf(session) == nil, let path = session.projectPath else { return nil }
            return (path, session)
        }
        return Dictionary(grouping: entries, by: { $0.0 }).map { path, sessions in
            RecentProject(path: path, sessionCount: sessions.count,
                          isRepository: sessions.contains { $0.1.repo == path },
                          updatedAt: sessions.map { $0.1.updatedAt }.max() ?? 0)
        }.sorted {
            $0.updatedAt == $1.updatedAt ? $0.path < $1.path : $0.updatedAt > $1.updatedAt
        }
    }

    func recentFolders(host: String) -> [String] {
        recentProjects(host: host).map(\.path)
    }

    func projectPath(for path: String, host: String) -> String? {
        guard !path.isEmpty else { return nil }
        if let match = sessions.values
            .filter({ $0.host == host && $0.cwd == path && $0.repo?.isEmpty == false })
            .max(by: { $0.updatedAt < $1.updatedAt }) {
            return match.repo
        }
        return SessionMeta.managedFolder(path) ? nil : path
    }
}

struct YardError: Error, Equatable {
    let message: String
    init(_ message: String) { self.message = message }
}

struct DirListing: Equatable {
    var host: String
    var path: String
    var dirs: [DirEntry]
    var error: String?

    init(_ j: JSON) {
        host = j["hostId"].string ?? "local"
        path = j["path"].text
        dirs = j["dirs"].list.compactMap { d in d["name"].string.map { DirEntry(name: $0, git: d["git"].bool ?? false) } }
        error = j["error"].string
    }

    static func key(_ host: String, _ path: String) -> String { "\(host)\n\(path)" }
}
