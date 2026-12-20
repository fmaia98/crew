import SwiftUI
import UserNotifications

@main
struct CrewApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(app.voice)
                .onAppear { delegate.app = app }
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
    @MainActor private var pending: [AnyHashable: Any]?
    @MainActor weak var app: AppModel? {
        didSet {
            if let app, let pending {
                app.openFromNotification(pending)
                self.pending = nil
            }
        }
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        app?.registeredForPush(token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        app?.pushFailed()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        await MainActor.run {
            app?.shouldPresent(notification.request.content.userInfo) == true ? [.banner, .sound] : []
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        await MainActor.run {
            let info = response.notification.request.content.userInfo
            if let app { app.openFromNotification(info) }
            else { pending = info }
        }
    }
}
