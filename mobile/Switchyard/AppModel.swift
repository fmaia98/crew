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
    /// An address from a `switchyard://connect` link, waiting for the user to choose Connect.
    var linkedAddress: String?
    var selected: String? {
        didSet {
            if oldValue != selected {
                yard?.sendPresence(focused: active, sessionId: selected)
            }
        }
    }
    var showNew = false
    var showSettings = false
    var showConnect = false
    /// The session whose workspace sheet is open, and its first tab.
    var workspace: String?
    /// The Slack section's stack (a conversation, a thread).
    var slackPath: [SlackRoute] = []
    /// Text the next Slack reply box opens with (the demo's screenshots).
    var slackDraft: String?
    /// Which list the sidebar shows.
    var section = AppSection.sessions
    /// An agent with no conversation yet, open in the detail column to send it the first message.
    var openAgent: String?
    /// The agent form: an agent's id, or `new`.
    var agentForm: FormRoute?
    /// The automation form: `host` and the automation's id, or `new`.
    var automationForm: FormRoute?
    var workspaceTab = WorkspaceTab.changes
    /// Demo screenshots of the workspace: `diff` opens a file, `keys` the terminal's keyboard.
    @ObservationIgnored var workspaceShot = ""
    let voice: VoiceController
    let demo: Bool
    /// `-screen <name>` for screenshots: which screen the demo opens on.
    let screen: String?

    var notify: Bool {
        get { access(keyPath: \.notify); return UserDefaults.standard.bool(forKey: "notify") }
        set { withMutation(keyPath: \.notify) { UserDefaults.standard.set(newValue, forKey: "notify") } }
    }
    /// Hex APNs device token from UIApplication, once granted.
    private(set) var pushToken: String?
    /// Last APNs registration error (e.g. simulator or missing capability).
    private(set) var pushError: String?

    @ObservationIgnored private var firstConnect: Task<Void, Never>?
    @ObservationIgnored private var pendingNotificationSessionId: String?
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
            connectError = "Couldn't reach Switchyard there. Check the address, that Tailscale or your private network is on, and that the host is running."
            return
        }
        open(url, saving: true)
    }

    private func open(_ url: URL, saving: Bool) {
        yard?.stop()
        voice.turnOff()
        selected = nil
        openAgent = nil
        let yard = Yard(host: url, transport: WebSocketTransport(host: url))
        yard.deviceName = UIDevice.current.name
        yard.onConnected = { [weak self, weak yard] in
            guard let self, let yard, self.yard === yard else { return }
            self.firstConnect?.cancel()
            self.remember(url)
            self.showConnect = false
            yard.sendPresence(focused: self.active, sessionId: self.selected)
            if self.notify, let token = self.pushToken {
                yard.registerPushToken(token, env: DeviceIdentity.apnsEnvironment)
            }
            if let sid = self.pendingNotificationSessionId, yard.sessions[sid] != nil {
                self.pendingNotificationSessionId = nil
                self.showNew = false
                self.section = .sessions
                self.selected = sid
            }
        }
        yard.onNotify = { [weak self] note in self?.deliverLocal(note) }
        yard.onDismissNotify = { [weak self] ids in self?.dismissLocal(ids) }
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
        yard?.stop()
        yard = nil
        selected = nil
        openAgent = nil
        UserDefaults.standard.removeObject(forKey: "selectedHost")
    }

    func startDemo() {
        voice.turnOff()
        yard?.stop()
        let transport = DemoTransport()
        let yard = Yard(host: URL(string: "https://demo.switchyard.local")!, transport: transport, demo: true)
        self.yard = yard
        yard.start()
        guard let screen else { return }
        if screen.hasPrefix("session:") || screen.hasPrefix("voice:") {
            // Open it once the list knows it: a session picked before then is not shown.
            let id = String(screen.split(separator: ":", maxSplits: 1)[1])
            yard.onConnected = { [weak self] in self?.selected = id }
        }
        if screen.hasPrefix("slack") {
            // slack, slack:<team>/<channel>, slack:<team>/<channel>/<bundled thread ts>,
            // slack@:<team>/<channel> (the reply box in the middle of an @).
            let parts = screen.split(separator: ":", maxSplits: 1).dropFirst().first.map { $0.split(separator: "/").map(String.init) } ?? []
            if screen.hasPrefix("slack@") { slackDraft = "Can you check the release notes @" }
            yard.onConnected = { [weak self] in
                self?.section = .slack
                if parts.count >= 2 { self?.slackPath = [.conversation(team: parts[0], channel: parts[1])] }
                if parts.count >= 3 { self?.slackPath.append(.thread(team: parts[0], channel: parts[1], ts: transport.slack.moved(parts[2]))) }
            }
        }
        // `agents`, `automations`; `agent-edit:<id>`, `automation-edit:<id>`, `agent-start:<id>`.
        if let s = AppSection(rawValue: screen) { section = s }
        let arg = screen.split(separator: ":", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
        if screen.hasPrefix("agent") { section = .agents }
        if screen.hasPrefix("automation") { section = .automations }
        // Forms read the record when they open: once the snapshot is in.
        if screen.hasPrefix("agent-edit:") { yard.onConnected = { [weak self] in self?.agentForm = FormRoute(host: "local", id: arg) } }
        if screen.hasPrefix("automation-edit:") { yard.onConnected = { [weak self] in self?.automationForm = FormRoute(host: "local", id: arg) } }
        if screen.hasPrefix("agent-start:") { openAgent = arg }
        if screen.hasPrefix("work:") {
            // work:<session>:<changes|diff|pr|terminal|keys|processes>
            let parts = screen.split(separator: ":").map(String.init)
            let id = parts.count > 1 ? parts[1] : "d1"
            workspaceShot = parts.count > 2 ? parts[2] : ""
            workspaceTab = WorkspaceTab(rawValue: workspaceShot) ?? (workspaceShot == "diff" ? .changes : workspaceShot == "keys" ? .terminal : .changes)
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
            yard?.sendPresence(focused: true, sessionId: selected)
            Task { try? await UNUserNotificationCenter.current().setBadgeCount(0) }
        case .background:
            // Recording and speech stop in the background; sessions go on on the host.
            voice.turnOff()
            yard?.sendPresence(focused: false, sessionId: nil)
        default: break
        }
    }

    // MARK: Notifications

    func setNotify(_ on: Bool) async {
        guard on else {
            notify = false
            yard?.unregisterPush()
            return
        }
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        notify = granted
        if granted {
            UIApplication.shared.registerForRemoteNotifications()
            if let token = pushToken {
                yard?.registerPushToken(token, env: DeviceIdentity.apnsEnvironment)
            }
        }
    }

    func didRegisterPushToken(_ hex: String) {
        pushToken = hex
        pushError = nil
        if notify {
            yard?.registerPushToken(hex, env: DeviceIdentity.apnsEnvironment)
        }
    }

    func didFailPushRegistration(_ message: String) {
        pushError = message
    }

    private func deliverLocal(_ note: YardNotification) {
        guard notify else { return }
        if active, let sid = note.sessionId, selected == sid { return }
        let host = yard?.host.absoluteString ?? ""
        let content = note.makeContent(host: host)
        let req = UNNotificationRequest(identifier: note.collapseId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    private func dismissLocal(_ ids: [String]) {
        guard !ids.isEmpty else { return }
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: ids)
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    func openFromNotification(_ info: [AnyHashable: Any]) {
        let fields = NotificationPayload.extractFields(info)
        if let host = fields.host, let current = yard?.host.absoluteString, host != current {
            return
        }
        guard let id = fields.sessionId, !id.isEmpty else { return }
        if yard?.sessions[id] != nil {
            showNew = false
            section = .sessions
            selected = id
        } else {
            // Cold launch from a push: open once the snapshot arrives.
            pendingNotificationSessionId = id
        }
    }
}
