import SwiftUI
import UserNotifications

@main
struct SwitchyardApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(app.voice)
                .onAppear {
                    delegate.app = app
                    if let token = delegate.pendingToken {
                        delegate.pendingToken = nil
                        app.didRegisterPushToken(token)
                    }
                    if let info = delegate.pendingOpen {
                        delegate.pendingOpen = nil
                        app.openFromNotification(info)
                    }
                }
                .onChange(of: phase) { _, phase in app.scene(phase) }
                .onOpenURL { url in
                    // A link fills the address; connecting stays a choice made on the phone.
                    guard let host = HostAddress.fromLink(url) else { return }
                    app.linkedAddress = host.absoluteString
                    app.showConnect = true
                }
                .tint(.yardAccent)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var app: AppModel?
    var pendingToken: String?
    var pendingOpen: [AnyHashable: Any]?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories(NotificationCategories.all())
        if UserDefaults.standard.bool(forKey: "notify") {
            application.registerForRemoteNotifications()
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = NotificationPayload.hexToken(deviceToken)
        Task { @MainActor in
            if let app {
                app.didRegisterPushToken(hex)
            } else {
                pendingToken = hex
            }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in
            app?.didFailPushRegistration(error.localizedDescription)
        }
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        let dismissIds = NotificationPayload.dismissIds(userInfo)
        let badge = NotificationPayload.badge(userInfo)
        if !dismissIds.isEmpty {
            let center = UNUserNotificationCenter.current()
            center.removeDeliveredNotifications(withIdentifiers: dismissIds)
            center.removePendingNotificationRequests(withIdentifiers: dismissIds)
        }
        if let badge {
            Task { try? await UNUserNotificationCenter.current().setBadgeCount(badge) }
        }
        completionHandler(dismissIds.isEmpty && badge == nil ? .noData : .newData)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let info = notification.request.content.userInfo
        let fields = NotificationPayload.extractFields(info)
        let suppress = await MainActor.run { () -> Bool in
            guard let app, app.active, let sid = fields.sessionId else { return false }
            return app.selected == sid
        }
        return suppress ? [] : [.banner, .sound, .list]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let actionId = response.actionIdentifier
        if actionId == UNNotificationDismissActionIdentifier {
            return
        }
        if actionId == UNNotificationDefaultActionIdentifier {
            await MainActor.run {
                if let app {
                    app.openFromNotification(info)
                } else {
                    pendingOpen = info
                }
            }
            return
        }

        // Inline action (Allow / Allow for session / Deny / Reply / Retry / Skip):
        // execute directly against yardd without needing to foreground the app.
        let fields = NotificationPayload.extractFields(info)
        let hostStr = fields.host ?? UserDefaults.standard.string(forKey: "selectedHost")
        guard let token = fields.actionToken, !token.isEmpty,
              let hostStr, let hostURL = HostAddress.parse(hostStr) else {
            await MainActor.run { app?.openFromNotification(info) }
            return
        }
        let replyText = (response as? UNTextInputNotificationResponse)?.userText
        let outcome = await NotificationActionClient.perform(host: hostURL, token: token, action: actionId, text: replyText)
        let notifId = response.notification.request.identifier
        center.removeDeliveredNotifications(withIdentifiers: [notifId])
        if let cid = fields.collapseId {
            center.removeDeliveredNotifications(withIdentifiers: [cid])
        }
        if !outcome.ok, let err = outcome.error {
            let alert = UNMutableNotificationContent()
            alert.title = "Action didn't go through"
            alert.body = err
            alert.sound = .default
            alert.userInfo = info
            let req = UNNotificationRequest(identifier: "err-\(UUID().uuidString)", content: alert, trigger: nil)
            try? await center.add(req)
        }
    }
}
