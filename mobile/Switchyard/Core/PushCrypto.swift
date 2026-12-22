import CryptoKit
import Foundation
import Security
import UserNotifications

/// End-to-end push notification cryptography shared between the main Switchyard
/// app and the `SwitchyardPushService` Notification Service Extension.
///
/// Protocol (v1, byte-for-byte compatible with `crates/yardd/src/apns.rs`):
/// - Device generates a Curve25519 (X25519) keypair once and stores the 32-byte
///   private key in the shared Keychain (`kSecAttrAccessibleAfterFirstUnlock`).
/// - Wire format (base64url no-pad):
///   `0x01 || eph_pub (32B) || nonce (12B) || ciphertext || tag (16B)`
/// - Key derivation:
///   `HKDF-SHA256(ikm = X25519(priv, eph_pub), salt = eph_pub || device_pub, info = "switchyard-apns-e2e-v1")`
/// - AEAD:
///   `AES-256-GCM(key, nonce, aad = "switchyard-apns-e2e-v1")`
enum PushCrypto {
    static let version: UInt8 = 1
    static let info = Data("switchyard-apns-e2e-v1".utf8)
    private static let service = "sh.giovani.switchyard.push-e2e"
    private static let account = "x25519-v1"
    private static let groupSuffix = "sh.giovani.switchyard.mobile"

    enum CryptoError: Error {
        case invalidEncoding
        case unsupportedVersion
        case payloadTooShort
        case missingPrivateKey
    }

    /// Returns the device's persistent X25519 public key (32 bytes, base64url no-pad),
    /// generating and saving the keypair in Keychain on first use.
    static func publicKeyBase64Url() -> String? {
        guard let priv = loadOrCreatePrivateKey() else { return nil }
        return base64UrlEncode(priv.publicKey.rawRepresentation)
    }

    static func loadOrCreatePrivateKey() -> Curve25519.KeyAgreement.PrivateKey? {
        if let existing = loadPrivateKey() { return existing }
        let fresh = Curve25519.KeyAgreement.PrivateKey()
        _ = savePrivateKey(fresh.rawRepresentation)
        return fresh
    }

    static func loadPrivateKey() -> Curve25519.KeyAgreement.PrivateKey? {
        // Try shared Keychain access group first (required between app + extension on device),
        // then fall back to default group (unsigned simulator test runs).
        for group in accessGroups() {
            var query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecReturnData as String: true,
                kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            if let group { query[kSecAttrAccessGroup as String] = group }
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            if status == errSecSuccess, let data = item as? Data,
               let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: data) {
                return key
            }
        }
        return nil
    }

    @discardableResult
    static func savePrivateKey(_ raw: Data) -> Bool {
        for group in accessGroups() {
            var deleteQuery: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
            ]
            if let group { deleteQuery[kSecAttrAccessGroup as String] = group }
            SecItemDelete(deleteQuery as CFDictionary)

            var addQuery = deleteQuery
            addQuery[kSecValueData as String] = raw
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            let status = SecItemAdd(addQuery as CFDictionary, nil)
            if status == errSecSuccess { return true }
        }
        return false
    }

    /// Decrypts a base64url-encoded `e2e` blob using the provided key (tests)
    /// or the device's Keychain key (runtime).
    static func open(
        _ sealedBase64Url: String,
        privateKey: Curve25519.KeyAgreement.PrivateKey? = nil
    ) throws -> Data {
        guard let raw = base64UrlDecode(sealedBase64Url) else {
            throw CryptoError.invalidEncoding
        }
        guard raw.count > 1 + 32 + 12 + 16 else {
            throw CryptoError.payloadTooShort
        }
        guard raw[0] == version else {
            throw CryptoError.unsupportedVersion
        }
        guard let priv = privateKey ?? loadPrivateKey() else {
            throw CryptoError.missingPrivateKey
        }
        let ephPubBytes = raw[1..<33]
        let nonceBytes = raw[33..<45]
        let ctAndTag = raw[45...]
        let ciphertext = ctAndTag.prefix(ctAndTag.count - 16)
        let tag = ctAndTag.suffix(16)

        let ephPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: ephPubBytes)
        let shared = try priv.sharedSecretFromKeyAgreement(with: ephPub)
        var salt = Data(capacity: 64)
        salt.append(ephPubBytes)
        salt.append(priv.publicKey.rawRepresentation)
        let aesKey = shared.hkdfDerivedSymmetricKey(
            using: SHA256.self,
            salt: salt,
            sharedInfo: info,
            outputByteCount: 32
        )
        let box = try AES.GCM.SealedBox(
            nonce: try AES.GCM.Nonce(data: nonceBytes),
            ciphertext: ciphertext,
            tag: tag
        )
        return try AES.GCM.open(box, using: aesKey, authenticating: info)
    }

    /// Applies a decrypted E2E alert JSON payload to a notification content object.
    @discardableResult
    static func applyDecryptedAlert(_ plaintext: Data, to content: UNMutableNotificationContent) -> Bool {
        guard let obj = (try? JSONSerialization.jsonObject(with: plaintext)) as? [String: Any] else {
            return false
        }
        if let title = obj["title"] as? String, !title.isEmpty {
            content.title = String(title.prefix(120))
        }
        if let subtitle = obj["subtitle"] as? String, !subtitle.isEmpty {
            content.subtitle = String(subtitle.prefix(120))
        }
        if let body = obj["body"] as? String, !body.isEmpty {
            content.body = String(body.prefix(400))
        }
        if let category = obj["category"] as? String, !category.isEmpty {
            content.categoryIdentifier = category
        }
        if let threadId = obj["threadId"] as? String, !threadId.isEmpty {
            content.threadIdentifier = threadId
        }
        if let level = obj["interruptionLevel"] as? String {
            content.interruptionLevel = (level == "time-sensitive") ? .timeSensitive : .active
        }
        var info = content.userInfo
        if let yard = obj["yard"] as? [String: Any] {
            info["yard"] = yard
        }
        info.removeValue(forKey: "e2e")
        content.userInfo = info
        return true
    }

    static func base64UrlEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func base64UrlDecode(_ input: String) -> Data? {
        var s = input
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let rem = s.count % 4
        if rem != 0 { s.append(String(repeating: "=", count: 4 - rem)) }
        return Data(base64Encoded: s)
    }

    private static func accessGroups() -> [String?] {
        if let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String, !prefix.isEmpty {
            return ["\(prefix)\(groupSuffix)", nil]
        }
        return [nil]
    }
}
