import UserNotifications

/// Decrypts end-to-end encrypted Switchyard APNs payloads on-device before
/// iOS renders the notification banner. Neither the push relay nor Apple APNs
/// ever sees session titles, commands, answers, errors, or action tokens.
final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        self.bestAttemptContent = content

        if let sealed = content.userInfo["e2e"] as? String,
           let plaintext = try? PushCrypto.open(sealed) {
            PushCrypto.applyDecryptedAlert(plaintext, to: content)
        }
        contentHandler(content)
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let bestAttemptContent {
            contentHandler(bestAttemptContent)
        }
    }
}
