import SwiftUI
import Observation
import UserNotifications
import CryptoKit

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
            if selection != nil { cancelPendingNotification() }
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
    private(set) var pendingNotification: String?
    private(set) var notificationOpen = 0
    @ObservationIgnored private var notificationTimeout: Task<Void, Never>?
    @ObservationIgnored private var pushToken: String?

    nonisolated static func sessionHash(_ id: String) -> String {
        Data(SHA256.hash(data: Data(id.utf8))).base64EncodedString()
    }

    // Opting in on one server must not share the token with a new one.
    private var notifyKey: String { "notify." + (yard?.host.absoluteString ?? "") }
    var notify: Bool {
        get { access(keyPath: \.notify); return UserDefaults.standard.bool(forKey: notifyKey) }
        set { withMutation(keyPath: \.notify) { UserDefaults.standard.set(newValue, forKey: notifyKey) } }
    }

    private var pushKey: String { "backgroundAlerts." + (yard?.host.absoluteString ?? "") }
    var backgroundAlerts: Bool {
        get { access(keyPath: \.backgroundAlerts); return UserDefaults.standard.bool(forKey: pushKey) }
        set { withMutation(keyPath: \.backgroundAlerts) { UserDefaults.standard.set(newValue, forKey: pushKey) } }
    }

    private var hideNamesKey: String { "hideAlertNames." + (yard?.host.absoluteString ?? "") }
    var showAlertNames: Bool {
        get { access(keyPath: \.showAlertNames); return !UserDefaults.standard.bool(forKey: hideNamesKey) }
        set {
            withMutation(keyPath: \.showAlertNames) { UserDefaults.standard.set(!newValue, forKey: hideNamesKey) }
            if let pushToken, notify, backgroundAlerts { yard?.registerPush(pushToken, showNames: newValue) }
        }
    }

    static func migrateLocalAlerts(_ defaults: UserDefaults) {
        // Consume the local-only preference even on a disconnected launch.
        // It must never override a later choice or grant permission for APNs.
        defer { defaults.removeObject(forKey: "notify") }
        guard defaults.bool(forKey: "notify"), let saved = defaults.string(forKey: "selectedHost"),
              let url = HostAddress.parse(saved) else { return }
        let key = "notify." + url.absoluteString
        if defaults.object(forKey: key) == nil { defaults.set(true, forKey: key) }
    }

    @ObservationIgnored private var firstConnect: Task<Void, Never>?
    @ObservationIgnored var active = true

    init(arguments: [String] = ProcessInfo.processInfo.arguments) {
        demo = arguments.contains("-demo")
        screen = arguments.firstIndex(of: "-screen").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
        voice = VoiceController(demo: demo)
        if demo {
            startDemo()
        } else {
            Self.migrateLocalAlerts(.standard)
            if let saved = UserDefaults.standard.string(forKey: "selectedHost"), let url = HostAddress.parse(saved) {
                open(url, saving: false)
            }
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
        cancelPendingNotification()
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
            if yard.pushAvailable {
                Task { await self.refreshNotificationPermission() }
            }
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
        UserDefaults.standard.removeObject(forKey: "notify." + value)
        UserDefaults.standard.removeObject(forKey: "backgroundAlerts." + value)
        UserDefaults.standard.removeObject(forKey: "hideAlertNames." + value)
        recent.removeAll { $0 == value }
        UserDefaults.standard.set(recent, forKey: "hosts")
    }

    func disconnect() {
        voice.turnOff()
        cancelPendingNotification()
        pushToken = nil
        if UIApplication.shared.isRegisteredForRemoteNotifications {
            UIApplication.shared.unregisterForRemoteNotifications()
        }
        yard?.stop()
        yard = nil
        selection = nil
        homeTab = .mates
        UserDefaults.standard.removeObject(forKey: "selectedHost")
    }

    /// The home's +: a new thing of the kind the selected tab lists.
    func newFromHome() {
        switch homeTab {
        case .mates: agentForm = FormRoute(host: "local", id: "new")
        case .sessions: showNew = true
        case .automations: automationForm = FormRoute(host: "local", id: "new")
        }
    }

    func startDemo() {
        voice.turnOff()
        cancelPendingNotification()
        yard?.stop()
        selection = nil
        homeTab = .mates
        let transport = DemoTransport()
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: transport, demo: true)
        self.yard = yard
        yard.onSessionsChanged = { [weak self] in self?.openPendingNotification() }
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
        guard on else {
            notify = false
            backgroundAlerts = false
            disablePush()
            return
        }
        let requestedFor = yard
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        guard requestedFor === yard else { return }
        notify = granted
        await refreshNotificationPermission()
    }

    func setBackgroundAlerts(_ on: Bool) async {
        backgroundAlerts = on && notify && yard?.pushAvailable == true
        if backgroundAlerts { await refreshNotificationPermission() }
        else { disablePush() }
    }

    func refreshNotificationPermission() async {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        notificationsDenied = settings.authorizationStatus == .denied
        guard let yard, yard.pushAvailable, !yard.demo else { return }
        guard notify, backgroundAlerts, settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            disablePush()
            return
        }
        if let pushToken { yard.registerPush(pushToken, showNames: showAlertNames) }
        UIApplication.shared.registerForRemoteNotifications()
    }

    private func disablePush() {
        pushToken = nil
        yard?.registerPush(nil)
        if UIApplication.shared.isRegisteredForRemoteNotifications {
            UIApplication.shared.unregisterForRemoteNotifications()
        }
    }

    func registeredForPush(_ token: Data) {
        guard notify, backgroundAlerts, !notificationsDenied, yard?.pushAvailable == true else { return }
        pushToken = token.map { String(format: "%02x", $0) }.joined()
        yard?.registerPush(pushToken, showNames: showAlertNames)
    }

    func pushFailed() {
        guard notify, backgroundAlerts, yard?.pushAvailable == true else { return }
        pushToken = nil
        yard?.registerPush(nil)
        yard?.problem = "Couldn’t register for Apple notifications. Crew will retry when you reconnect."
    }

    func shouldPresent(_ info: [AnyHashable: Any]) -> Bool {
        guard notify, !notificationsDenied, let yard else { return false }
        let reading = active && !showSettings && !showNew && workspace == nil && !showConnect
        if let id = info["registration"] as? String {
            guard backgroundAlerts, id == yard.pushID, let hash = info["sessionHash"] as? String else { return false }
            return !reading || selected.map(Self.sessionHash) != hash
        }
        return info["host"] as? String == yard.host.absoluteString && (!reading || selected != info["sessionId"] as? String)
    }

    private func attention(_ session: SessionMeta) {
        guard let yard, !(backgroundAlerts && yard.pushRegistered),
              shouldPresent(["host": yard.host.absoluteString, "sessionId": session.id]) else { return }
        let content = UNMutableNotificationContent()
        if session.status == .idle, session.lastTurn == "interrupted" { return }
        let name = yard.agentOf(session)?.name ?? session.displayTitle
        content.title = showAlertNames ? String(name.prefix(70)) : "Crew"
        switch session.status {
        case .needsApproval:
            switch session.waitingKind {
            case "question": content.body = "Answer the question to continue."
            case "command": content.body = "Review the command and allow or deny it."
            case "edit": content.body = "Review the changes and allow or deny them."
            default: content.body = "Review the request and allow or deny it."
            }
        case .error: content.body = "Session stopped. Check the error before continuing."
        default: content.body = session.lastTurn == "failed"
            ? "Task failed. Open the conversation to review the error and retry."
            : "Result ready. No approval pending."
        }
        content.threadIdentifier = yard.pushID + ":" + Self.sessionHash(session.id)
        content.sound = .default
        content.userInfo = ["host": yard.host.absoluteString, "sessionId": session.id]
        let request = UNNotificationRequest(identifier: yard.host.absoluteString + "/" + session.id, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in self?.yard?.problem = "Couldn’t deliver an alert. Check Notifications in iPhone Settings." }
        }
    }

    func openFromNotification(_ info: [AnyHashable: Any]) {
        guard let yard else { return }
        let hash: String
        if let registration = info["registration"] as? String {
            guard registration == yard.pushID, let value = info["sessionHash"] as? String,
                  Data(base64Encoded: value)?.count == 32 else { return }
            hash = value
        } else {
            guard info["host"] as? String == yard.host.absoluteString,
                  let id = info["sessionId"] as? String else { return }
            hash = Self.sessionHash(id)
        }
        cancelPendingNotification()
        showNew = false
        showSettings = false
        showConnect = false
        automationForm = nil
        agentForm = nil
        workspace = nil
        pendingNotification = hash
        openPendingNotification()
        guard pendingNotification != nil else { return }
        // Remote snapshots arrive after the hub. Never leave an unrelated
        // conversation on screen, or let a late snapshot override a newer tap.
        selection = nil
        yard.resume()
        notificationTimeout = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(20)) } catch { return }
            guard let self, self.pendingNotification == hash else { return }
            self.cancelPendingNotification()
            self.yard?.problem = "Couldn’t find this conversation. Check that its host is connected."
        }
    }

    func cancelPendingNotification() {
        notificationTimeout?.cancel()
        notificationTimeout = nil
        pendingNotification = nil
    }

    private func openPendingNotification() {
        guard let hash = pendingNotification, let yard,
              let session = yard.sessions.values.first(where: { Self.sessionHash($0.id) == hash }) else { return }
        cancelPendingNotification()
        if session.automation != nil { homeTab = .automations }
        else if session.agent != nil || yard.agentOf(session) != nil { homeTab = .mates }
        else { homeTab = .sessions }
        // Reopen Chat even if this exact mate is already showing its Slack tab.
        notificationOpen += 1
        selected = session.id
        yard.resume()
    }
}
