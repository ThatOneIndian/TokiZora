import CryptoKit
import Foundation

/// Who is signed in, over Supabase Auth's REST calls. Every failure is a `CloudError` whose text can be shown.
@MainActor
final class Account {
    struct User: Codable, Equatable { var id: String, email: String? }

    private struct Session: Codable, Equatable {
        var access: String
        var refresh: String
        var expires: Date
        var user: User
    }

    private let secrets: SecretStore
    private let http: Http
    private let now: () -> Date
    private var session: Session?
    private var renewing: Task<String, Error>?
    /// Signed in, out, or as somebody else.
    var onChange: () -> Void = {}
    var user: User? { session?.user }

    init(secrets: SecretStore, http: @escaping Http = SupabaseProject.overTheNetwork, now: @escaping () -> Date = { .now }) {
        (self.secrets, self.http, self.now) = (secrets, http, now)
        session = secrets.secret.flatMap { try? JSONDecoder().decode(Session.self, from: $0) }
    }

    func signIn(_ email: String, _ password: String) async throws {
        try begin(await auth("token?grant_type=password", ["email": email, "password": password]))
    }

    /// False when the address has to be confirmed first.
    func signUp(_ email: String, _ password: String) async throws -> Bool {
        let answer = try await auth("signup?redirect_to=\(Self.site)", ["email": email, "password": password])
        if answer["access_token"] != nil {
            try begin(answer)
            return true
        }
        // Supabase does not say outright that the address is taken: the user it answers with has no way to sign in.
        if let ways = answer["identities"] as? [Any], ways.isEmpty { throw Self.refusal("user_already_exists") }
        return false
    }

    func sendReset(_ email: String) async throws { _ = try await auth("recover?redirect_to=\(Self.site)", ["email": email]) }

    /// A page to sign in with Google, which ends at a link with `scheme`, and the word that makes its code worth something.
    static func googlePage() -> (url: URL, verifier: String) {
        let verifier = random()
        let challenge = base64(Data(SHA256.hash(data: Data(verifier.utf8))))
        let page = "https://\(SupabaseProject.host)/auth/v1/authorize?provider=google&redirect_to=\(scheme)%3A%2F%2Fauth-callback&code_challenge=\(challenge)&code_challenge_method=s256"
        return (URL(string: page)!, verifier)
    }

    func finishGoogle(_ link: URL, verifier: String) async throws {
        let parts = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems
        guard let code = parts?.first(where: { $0.name == "code" })?.value else { throw CloudError(text: "Signing in was cancelled.") }
        try begin(await auth("token?grant_type=pkce", ["auth_code": code, "code_verifier": verifier]))
    }

    /// `nonce` is the word whose hash Apple was given.
    func signInWithApple(token: Data?, nonce: String) async throws {
        guard let token else { throw Self.refusal(nil) }
        try begin(await auth("token?grant_type=id_token", ["provider": "apple", "id_token": String(decoding: token, as: UTF8.self), "nonce": nonce]))
    }

    /// Only this phone. It is signed out here even when the server can't be told.
    func signOut() async {
        let token = session?.access
        end()
        if let token { _ = try? await http("/auth/v1/logout?scope=local", [:], token) }
    }

    /// The account and everything stored for it on the server.
    func delete() async throws {
        _ = try await authorized("/rest/v1/rpc/delete_my_account", [:])
        end()
    }

    /// A token that is good for at least another minute.
    func token() async throws -> String {
        guard let current = session else { throw Self.signedOut }
        if current.expires.timeIntervalSince(now()) > 60 { return current.access }
        if let renewing { return try await renewing.value }
        let task = Task { try await renew(current) }
        renewing = task
        defer { renewing = nil }
        return try await task.value
    }

    private func renew(_ current: Session) async throws -> String {
        let answer = try await send("/auth/v1/token?grant_type=refresh_token", ["refresh_token": current.refresh], nil)
        // Somebody signed out or in while this was on its way.
        guard session == current else {
            if let session { return session.access }
            throw Self.signedOut
        }
        if (400..<500).contains(answer.status), answer.status != 429 {
            end()
            throw Self.signedOut
        }
        guard (200..<300).contains(answer.status) else { throw CloudError(text: "the account server answered \(answer.status)") }
        return try keep(answer.fields).access
    }

    /// A call as the signed-in user.
    func authorized(_ path: String, _ body: [String: Any]?) async throws -> HttpAnswer {
        let answer = try await send(path, body, token())
        guard (200..<300).contains(answer.status) else { throw CloudError(text: answer.fields["message"] as? String ?? "the server answered \(answer.status)") }
        return answer
    }

    private func auth(_ path: String, _ body: [String: Any]) async throws -> [String: Any] {
        let answer = try await send("/auth/v1/\(path)", body, nil)
        guard (200..<300).contains(answer.status) else { throw Self.refusal(answer.fields["error_code"] as? String) }
        return answer.fields
    }

    private func send(_ path: String, _ body: [String: Any]?, _ token: String?) async throws -> HttpAnswer {
        do { return try await http(path, body, token) } catch {
            throw CloudError(text: "Can’t reach Tokizora sync. Check your connection.", isOffline: true)
        }
    }

    private func begin(_ answer: [String: Any]) throws {
        _ = try keep(answer)
        onChange()
    }

    private func keep(_ answer: [String: Any]) throws -> Session {
        guard let access = answer["access_token"] as? String, let refresh = answer["refresh_token"] as? String,
              let user = answer["user"] as? [String: Any], let id = user["id"] as? String else { throw Self.refusal(nil) }
        let lasts = (answer["expires_in"] as? NSNumber)?.doubleValue ?? 3600
        let next = Session(access: access, refresh: refresh, expires: now().addingTimeInterval(lasts), user: User(id: id, email: user["email"] as? String))
        session = next
        secrets.secret = try? JSONEncoder().encode(next)
        return next
    }

    private func end() {
        guard session != nil else { return }
        session = nil
        secrets.secret = nil
        onChange()
    }

    static let scheme = "com.hoshizora.tokizora.app"
    /// Where mails lead: the web app confirms the address and takes a new password.
    private static let site = "https%3A%2F%2Ftokizora.hoshizora.app%2Fapp%2F"
    private static let signedOut = CloudError(text: "You were signed out.")

    /// A word nobody can guess.
    static func random() -> String { base64(Data((0..<48).map { _ in UInt8.random(in: .min ... .max) })) }
    static func hash(_ word: String) -> String { SHA256.hash(data: Data(word.utf8)).map { String(format: "%02x", $0) }.joined() }

    /// Base64 as links take it.
    private static func base64(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func refusal(_ code: String?) -> CloudError {
        let text = switch code {
        case "invalid_credentials": "That email and password don’t match an account."
        case "email_not_confirmed": "Open the link in the email we sent you first, then sign in."
        case "user_already_exists", "email_exists": "There is already an account with that email. Sign in instead."
        case "weak_password": "Use at least 8 characters, with letters and numbers."
        case "email_address_invalid", "validation_failed": "That email address doesn’t look right."
        case "email_address_not_authorized": "Tokizora can’t send mail to that address during the beta. Continue with Apple or Google instead."
        case "over_email_send_rate_limit": "Too many emails were sent just now. Try again in an hour."
        case "over_request_rate_limit": "Too many tries. Wait a few minutes."
        default: "That didn’t work. Try again in a moment."
        }
        return CloudError(text: text)
    }
}
