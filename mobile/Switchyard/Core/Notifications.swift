import Foundation
import UserNotifications

/// Notification routing & category settings synced with yardd (`snapshot.notify`).
struct NotifySettings: Equatable, Sendable {
    var desktopIdleSecs: Int = 300
    var minTurnSecs: Int = 60
    var approvals: Bool = true
    var questions: Bool = true
    var agentNeedsYou: Bool = true
    var finished: Bool = true
    var failed: Bool = true
    var slackAccess: Bool = true
    var connectors: Bool = true
    var overload: Bool = true

    init() {}

    init(_ j: JSON) {
        desktopIdleSecs = j["desktopIdleSecs"].int ?? 300
        minTurnSecs = j["minTurnSecs"].int ?? 60
        approvals = j["approvals"].bool ?? true
        questions = j["questions"].bool ?? true
        agentNeedsYou = j["agentNeedsYou"].bool ?? true
        finished = j["finished"].bool ?? true
        failed = j["failed"].bool ?? true
        slackAccess = j["slackAccess"].bool ?? true
        connectors = j["connectors"].bool ?? true
        overload = j["overload"].bool ?? true
    }
}

struct NotifyApnsStatus: Equatable, Sendable {
    var configured: Bool = false
    var mode: String = "none"
    var e2e: Bool = false
    var bundleId: String = "sh.giovani.switchyard.mobile"
    var deviceCount: Int = 0
    var lastError: String?

    init() {}

    init(_ j: JSON) {
        configured = j["configured"].bool ?? false
        mode = j["mode"].string ?? "none"
        e2e = j["e2e"].bool ?? false
        bundleId = j["bundleId"].string ?? "sh.giovani.switchyard.mobile"
        deviceCount = j["deviceCount"].int ?? 0
        lastError = j["lastError"].string
    }
}

struct NotifyStatus: Equatable, Sendable {
    var version: Int = 0
    var settings: NotifySettings = NotifySettings()
    var apns: NotifyApnsStatus = NotifyApnsStatus()

    init?(_ j: JSON) {
        guard j.object != nil else { return nil }
        version = j["version"].int ?? 0
        settings = NotifySettings(j["settings"])
        apns = NotifyApnsStatus(j["apns"])
    }
}

/// A rich notification from yardd's live WebSocket (`op == "notify"`).
struct YardNotification: Equatable, Sendable {
    var id: String
    var collapseId: String
    var kind: String
    var title: String
    var subtitle: String?
    var body: String?
    var sessionId: String?
    var requestId: String?
    var category: String
    var actionToken: String?
    var url: String?

    init?(_ j: JSON) {
        guard let title = j["title"].string, !title.isEmpty else { return nil }
        self.id = j["id"].string ?? UUID().uuidString
        self.collapseId = j["collapseId"].string ?? self.id
        self.kind = j["kind"].string ?? "manual"
        self.title = title
        self.subtitle = j["subtitle"].string
        self.body = j["body"].string
        self.sessionId = j["sessionId"].string
        self.requestId = j["requestId"].string
        self.category = j["category"].string ?? "YARD_INFO"
        self.actionToken = j["actionToken"].string
        self.url = j["url"].string
    }

    var isTimeSensitive: Bool {
        ["approval", "question", "notify_owner", "slack_access", "connector", "overload"].contains(kind)
    }

    func makeContent(host: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = String(title.prefix(120))
        if let subtitle, !subtitle.isEmpty { content.subtitle = String(subtitle.prefix(120)) }
        if let body, !body.isEmpty { content.body = String(body.prefix(400)) }
        content.sound = .default
        content.categoryIdentifier = category
        if let sessionId, !sessionId.isEmpty { content.threadIdentifier = sessionId }
        content.interruptionLevel = isTimeSensitive ? .timeSensitive : .active
        var info: [String: Any] = [
            "host": host,
            "id": id,
            "collapseId": collapseId,
            "kind": kind,
        ]
        if let sessionId { info["sessionId"] = sessionId }
        if let requestId { info["requestId"] = requestId }
        if let actionToken { info["actionToken"] = actionToken }
        if let url { info["url"] = url }
        content.userInfo = info
        return content
    }
}

/// Interactive UNNotificationCategory definitions matching yardd and macOS.
enum NotificationCategories {
    static func all() -> Set<UNNotificationCategory> {
        let allow = UNNotificationAction(identifier: "allow", title: "Allow once", options: [])
        let allowAlways = UNNotificationAction(identifier: "allow_always", title: "Allow for session", options: [])
        let deny = UNNotificationAction(identifier: "deny", title: "Deny", options: [.destructive])
        let approval = UNNotificationCategory(
            identifier: "YARD_APPROVAL",
            actions: [allow, allowAlways, deny],
            intentIdentifiers: [],
            options: []
        )

        let reply = UNTextInputNotificationAction(
            identifier: "reply",
            title: "Reply",
            options: [],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Send a reply…"
        )
        let skipDestructive = UNNotificationAction(identifier: "skip", title: "Skip", options: [.destructive])
        let question = UNNotificationCategory(
            identifier: "YARD_QUESTION",
            actions: [reply, skipDestructive],
            intentIdentifiers: [],
            options: []
        )

        let replyOnly = UNNotificationCategory(
            identifier: "YARD_REPLY",
            actions: [reply],
            intentIdentifiers: [],
            options: []
        )

        let retry = UNNotificationAction(identifier: "retry", title: "Retry", options: [])
        let failed = UNNotificationCategory(
            identifier: "YARD_FAILED",
            actions: [retry, reply],
            intentIdentifiers: [],
            options: []
        )

        let approveSlack = UNNotificationAction(identifier: "allow", title: "Approve", options: [])
        let slackAccess = UNNotificationCategory(
            identifier: "YARD_SLACK_ACCESS",
            actions: [approveSlack, deny],
            intentIdentifiers: [],
            options: []
        )

        let skipConnector = UNNotificationAction(identifier: "skip", title: "Skip", options: [])
        let connector = UNNotificationCategory(
            identifier: "YARD_CONNECTOR",
            actions: [skipConnector],
            intentIdentifiers: [],
            options: []
        )

        let info = UNNotificationCategory(
            identifier: "YARD_INFO",
            actions: [],
            intentIdentifiers: [],
            options: []
        )

        return [approval, question, replyOnly, failed, slackAccess, connector, info]
    }
}

/// Parses both local notification userInfo and APNs remote payloads (`userInfo["yard"]`).
enum NotificationPayload {
    static func extractFields(_ info: [AnyHashable: Any]) -> (host: String?, sessionId: String?, actionToken: String?, collapseId: String?, url: String?) {
        let yard = info["yard"] as? [AnyHashable: Any]
        let get: (String) -> String? = { key in
            (yard?[key] as? String) ?? (info[key] as? String)
        }
        return (
            host: get("host"),
            sessionId: get("sessionId"),
            actionToken: get("actionToken"),
            collapseId: get("collapseId"),
            url: get("url")
        )
    }

    /// Silent background APNs dismissal payload (either E2E-encrypted in `e2e`
    /// or plaintext in `yard` for direct-APNs devices without a public key).
    static func dismissIds(_ info: [AnyHashable: Any]) -> [String] {
        if let sealed = info["e2e"] as? String,
           let plaintext = try? PushCrypto.open(sealed),
           let obj = (try? JSONSerialization.jsonObject(with: plaintext)) as? [String: Any],
           obj["op"] as? String == "dismiss",
           let list = obj["collapseIds"] as? [String] {
            return list.filter { !$0.isEmpty }
        }
        guard let yard = info["yard"] as? [AnyHashable: Any],
              yard["op"] as? String == "dismiss",
              let list = yard["collapseIds"] as? [String] else {
            return []
        }
        return list.filter { !$0.isEmpty }
    }

    static func badge(_ info: [AnyHashable: Any]) -> Int? {
        (info["aps"] as? [AnyHashable: Any])?["badge"] as? Int
    }

    static func hexToken(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}

/// Stable per-install device identifier for APNs token registration.
enum DeviceIdentity {
    private static let key = "pushDeviceId"

    static var id: String {
        if let saved = UserDefaults.standard.string(forKey: key), !saved.isEmpty {
            return saved
        }
        let fresh = UUID().uuidString.lowercased()
        UserDefaults.standard.set(fresh, forKey: key)
        return fresh
    }

    static var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }
}

/// Executes inline notification actions (Allow / Deny / Reply / Retry / Skip)
/// directly over HTTPS so actions work even when the app was suspended/killed.
enum NotificationActionClient {
    struct Outcome: Equatable, Sendable {
        var ok: Bool
        var error: String?
    }

    static func perform(host: URL, token: String, action: String, text: String?) async -> Outcome {
        var request = URLRequest(url: host.appendingPathComponent("api/notify/action"))
        request.httpMethod = "POST"
        request.timeoutInterval = 12
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let port = host.port.map { ":\($0)" } ?? ""
        let origin = "https://\(host.host ?? "")\(port)"
        request.setValue(origin, forHTTPHeaderField: "Origin")
        var body: [String: Any] = ["token": token, "action": action]
        if let text, !text.isEmpty { body["text"] = text }
        guard let data = try? JSONSerialization.data(withJSONObject: body) else {
            return Outcome(ok: false, error: "Could not encode action.")
        }
        request.httpBody = data
        do {
            let (respData, response) = try await URLSession.shared.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(code) {
                return Outcome(ok: true, error: nil)
            }
            let parsed = (try? JSONSerialization.jsonObject(with: respData)) as? [String: Any]
            let err = parsed?["error"] as? String ?? "Host refused action (HTTP \(code))."
            return Outcome(ok: false, error: err)
        } catch {
            return Outcome(ok: false, error: WebSocketTransport.describe(error))
        }
    }
}
