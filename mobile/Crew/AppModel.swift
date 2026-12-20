import SwiftUI
import Observation
import UserNotifications

/// The app's state above one host: which host, which session, voice, settings.
@MainActor
@Observable
final class AppModel {
    private(set) var yard: Yard?
    private(set) var recent: [String] = UserDefaults.standard.stringArray(forKey: "hosts") ?? []
    var checking = false
    var connectError: String?
    /// An address from a `crew://connect` link, waiting for the user to choose Connect.
    var linkedAddress: String?
    var selection: FeedRoute? {
        didSet {
            guard oldValue != selection else { return }
            slackPath = []
            if case .session(let id) = selection { yard?.open(id) }
        }
    }
    var selected: String? {
        get { if case .session(let id) = selection { return id }; return nil }
        set {
            if let newValue { selection = .session(newValue) }
            else if selected != nil { selection = nil }
        }
    }
    var showNew = false
    var showSettings = false
    var showConnect = false
    /// The session whose workspace sheet is open, and its first tab.
    var workspace: String?
    /// Threads opened in the selected Slack conversation.
    var slackPath: [SlackRoute] = []
    /// Text the next Slack reply box opens with (the demo's screenshots).
    var slackDraft: String?
    var homeTab: HomeTab = .mates
    /// The agent form: an agent's id, or `new`.
    var agentForm: FormRoute?
    /// The automation form: `host` and the automation's id, or `new`.
    var automationForm: FormRoute?
    var workspaceTab = WorkspaceTab.terminal
    /// Demo screenshots of the workspace: `keys` focuses the terminal.
    @ObservationIgnored var workspaceShot = ""
    let voice: VoiceController
    let demo: Bool
    /// `-screen <name>` for screenshots: which screen the demo opens on.
    let screen: String?

    private(set) var notificationsDenied = false
    @ObservationIgnored private var pendingNotification: String?

    var notify: Bool {
        get { access(keyPath: \.notify); return UserDefaults.standard.bool(forKey: "notify") }
        set { withMutation(keyPath: \.notify) { UserDefaults.standard.set(newValue, forKey: "notify") } }
    }

    @ObservationIgnored private var firstConnect: Task<Void, Never>?
    @ObservationIgnored var active = true

    init(arguments: [String] = ProcessInfo.processInfo.arguments) {
        demo = arguments.contains("-demo")
        screen = arguments.firstIndex(of: "-screen").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
        voice = VoiceController(demo: demo)
        if demo {
            startDemo()
        } else if let saved = UserDefaults.standard.string(forKey: "selectedHost"), let url = HostAddress.parse(saved) {
            open(url, saving: false)
        }
    }

    // MARK: Hosts

    /// Checks `/health`, then opens the socket; the host is saved once its first snapshot arrives.
    func connect(_ address: String) async {
        guard let url = HostAddress.parse(address) else {
            connectError = "Enter the host's HTTPS address, like https://yard.example.ts.net, without a path or login."
            return
        }
        connectError = nil
        checking = true
        defer { checking = false }
        do {
            _ = try await HealthCheck.run(url)
        } catch {
            connectError = "Couldn't reach Crew there. Check the address, that Tailscale or your private network is on, and that the host is running."
            return
        }
        open(url, saving: true)
    }

    private func open(_ url: URL, saving: Bool) {
        pendingNotification = nil
        yard?.stop()
        voice.turnOff()
        selection = nil
        homeTab = .mates
        let yard = Yard(host: url, transport: WebSocketTransport(host: url))
        yard.deviceName = UIDevice.current.name
        yard.onConnected = { [weak self, weak yard] in
            guard let self, let yard, self.yard === yard else { return }
            self.firstConnect?.cancel()
            self.remember(url)
            self.showConnect = false
        }
        yard.onSessionsChanged = { [weak self] in self?.openPendingNotification() }
        yard.onAttention = { [weak self] session in self?.attention(session) }
        self.yard = yard
        yard.start()
        guard saving else { return }
        firstConnect?.cancel()
        firstConnect = Task { [weak self, weak yard] in
            try? await Task.sleep(for: .seconds(20))
            guard let self, let yard, !Task.isCancelled, self.yard === yard, !yard.ready else { return }
            yard.stop()
            self.yard = nil
            self.connectError = "The host answered, but sessions didn't connect. Check that YARD_ALLOW_ORIGIN lists \(url.absoluteString) and that your proxy passes WebSockets."
        }
    }

    private func remember(_ url: URL) {
        let value = url.absoluteString
        recent = Array(([value] + recent.filter { $0 != value }).prefix(8))
        UserDefaults.standard.set(recent, forKey: "hosts")
        UserDefaults.standard.set(value, forKey: "selectedHost")
    }

    func forget(_ value: String) {
        recent.removeAll { $0 == value }
        UserDefaults.standard.set(recent, forKey: "hosts")
    }

    func disconnect() {
        voice.turnOff()
        pendingNotification = nil
        yard?.stop()
        yard = nil
        selection = nil
        homeTab = .mates
        UserDefaults.standard.removeObject(forKey: "selectedHost")
    }

    func startDemo() {
        voice.turnOff()
        pendingNotification = nil
        yard?.stop()
        selection = nil
        homeTab = .mates
        let transport = DemoTransport()
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: transport, demo: true)
        self.yard = yard
        yard.start()
        guard let screen else { return }
        if screen.hasPrefix("session:") || screen.hasPrefix("voice:") || screen.hasPrefix("artifact:") {
            // Open it once the list knows it: a session picked before then is not shown.
            if let segment = screen.split(separator: ":", maxSplits: 2).dropFirst().first {
                let id = String(segment)
                yard.onConnected = { [weak self] in self?.selected = id }
            }
        }
        if screen.hasPrefix("slack") {
            // slack, slack:<team>/<channel>, slack:<team>/<channel>/<bundled thread ts>,
            // slack@:<team>/<channel> (the reply box in the middle of an @).
            let parts = screen.split(separator: ":", maxSplits: 1).dropFirst().first.map { $0.split(separator: "/").map(String.init) } ?? []
            if screen.hasPrefix("slack@") { slackDraft = "Can you check the release notes @" }
            yard.onConnected = { [weak self] in
                if parts.count >= 2 { self?.selection = .slack(team: parts[0], channel: parts[1]) }
                if parts.count >= 3 { self?.slackPath.append(.thread(team: parts[0], channel: parts[1], ts: transport.slack.moved(parts[2]))) }
            }
        }
        // `home`, `agents` (the same mates home), `automations`; `agent-edit:<id>`,
        // `automation-edit:<id>`, `agent-start:<id>`.
        let arg = screen.split(separator: ":", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
        if screen.hasPrefix("automation") { homeTab = .automations }
        // Forms read the record when they open: once the snapshot is in.
        if screen.hasPrefix("agent-edit:") { yard.onConnected = { [weak self] in self?.agentForm = FormRoute(host: "local", id: arg) } }
        if screen.hasPrefix("automation-edit:") { yard.onConnected = { [weak self] in self?.automationForm = FormRoute(host: "local", id: arg) } }
        if screen.hasPrefix("agent-start:") { selection = .agent(arg) }
        if screen.hasPrefix("work:") {
            // work:<session>:<terminal|keys|processes>
            let parts = screen.split(separator: ":").map(String.init)
            let id = parts.count > 1 ? parts[1] : "d1"
            workspaceShot = parts.count > 2 ? parts[2] : ""
            workspaceTab = WorkspaceTab(rawValue: workspaceShot) ?? .terminal
            yard.onConnected = { [weak self] in
                self?.selected = id
                Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .seconds(0.8))
                    self?.workspace = id
                }
            }
        }
        if screen == "new" { showNew = true }
        if screen == "settings" { showSettings = true }
        if screen.hasPrefix("voice:") { voice.demo(.listening, heard: "Ship it once the tests pass, and tell me what changed") }
        if screen == "connect" { self.yard = nil }
    }

    // MARK: Lifecycle

    func scene(_ phase: ScenePhase) {
        active = phase == .active
        switch phase {
        case .active:
            yard?.resume()
            if notify { Task { await refreshNotificationPermission() } }
        case .background:
            // Recording and speech stop in the background; sessions go on on the host.
            voice.turnOff()
        default: break
        }
    }

    // MARK: Notifications

    func setNotify(_ on: Bool) async {
        guard on else { notify = false; return }
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        notify = granted
        await refreshNotificationPermission()
    }

    func refreshNotificationPermission() async {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        notificationsDenied = settings.authorizationStatus == .denied
    }

    private func attention(_ session: SessionMeta) {
        let reading = active && selected == session.id && !showSettings && !showNew && workspace == nil && !showConnect
        guard notify, !notificationsDenied, !reading else { return }
        let content = UNMutableNotificationContent()
        content.title = String(session.displayTitle.prefix(120))
        switch session.status {
        case .needsApproval: content.body = "Needs your approval."
        case .error: content.body = "Stopped with an error."
        default: content.body = session.lastTurn == "failed" ? "The turn failed." : "Finished."
        }
        content.sound = .default
        content.userInfo = ["host": yard?.host.absoluteString ?? "", "sessionId": session.id]
        let request = UNNotificationRequest(identifier: (yard?.host.absoluteString ?? "") + "/" + session.id, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in self?.yard?.problem = "Couldn’t deliver an alert. Check Notifications in iPhone Settings." }
        }
    }

    func openFromNotification(_ info: [AnyHashable: Any]) {
        guard let yard, info["host"] as? String == yard.host.absoluteString,
              let id = info["sessionId"] as? String else { return }
        pendingNotification = id
        openPendingNotification()
    }

    private func openPendingNotification() {
        guard let id = pendingNotification, yard?.sessions[id] != nil else { return }
        pendingNotification = nil
        showNew = false
        showSettings = false
        showConnect = false
        automationForm = nil
        agentForm = nil
        workspace = nil
        selected = id
    }
}
