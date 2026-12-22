import Foundation
import Security

/// Where the sign-in is kept. Tests use one in memory.
protocol SecretStore: AnyObject {
    var secret: Data? { get set }
}

final class MemorySecrets: SecretStore {
    var secret: Data?
}

/// The Keychain of this iPhone alone: it is not in backups and does not move to a new phone, where two
/// devices would share one sign-in and the server would end both.
final class KeychainSecrets: SecretStore {
    private let defaults: UserDefaults
    /// The Keychain outlives a deleted app, the defaults do not: without this mark, what it holds is from
    /// an earlier install and is not used.
    private static let mark = "signedIn"
    private static let query: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: "tokizora.account", kSecAttrAccount: "session",
    ]

    init(defaults: UserDefaults) { self.defaults = defaults }

    var secret: Data? {
        get {
            guard defaults.bool(forKey: Self.mark) else { return nil }
            var found: CFTypeRef?
            let wanted = Self.query.merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
            return SecItemCopyMatching(wanted as CFDictionary, &found) == errSecSuccess ? found as? Data : nil
        }
        set {
            SecItemDelete(Self.query as CFDictionary)
            defaults.set(newValue != nil, forKey: Self.mark)
            guard let newValue else { return }
            // Readable while locked, once unlocked after a restart: an edit may still be on its way out.
            let item = Self.query.merging([kSecValueData: newValue, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
            SecItemAdd(item as CFDictionary, nil)
        }
    }
}
