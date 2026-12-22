import Foundation

/// Tokizora's hosted Supabase project (docs/SUPABASE.md). The key is public: Row Level Security decides
/// what a user can read.
enum SupabaseProject {
    static let host = "slcmgxjqikichsekvylu.supabase.co"
    static let key = "sb_publishable_al8SFvFGrDlXvH-Dt_krIg_F7tC3mLa"

    /// Nothing the server says is kept in a cache on the phone.
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }()

    static let overTheNetwork: Http = { path, body, token in
        guard let url = URL(string: "https://\(host)\(path)") else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue(key, forHTTPHeaderField: "apikey")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        let answer = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
        return HttpAnswer(status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: answer ?? NSNull())
    }
}

struct HttpAnswer {
    var status: Int
    var body: Any
    var fields: [String: Any] { body as? [String: Any] ?? [:] }
}

/// One request to the project; a body makes it a POST. Throws when there is no answer. Tests answer it themselves.
typealias Http = @MainActor (_ path: String, _ body: [String: Any]?, _ token: String?) async throws -> HttpAnswer

/// The two calls of `supabase/migrations`' account sync, and its change feed.
@MainActor
final class SupabaseServer: CloudServer {
    private let account: Account
    init(account: Account) { self.account = account }

    func pull(after cursor: Int64) async throws -> CloudRecords {
        try await records("/rest/v1/sync_records?select=kind,id,revision,body&revision=gt.\(cursor)&order=revision&limit=\(cloudPageSize)", nil)
    }

    func push(_ changes: CloudRecords) async throws -> CloudRecords {
        try await records("/rest/v1/rpc/sync_push", ["p_changes": changes])
    }

    private func records(_ path: String, _ body: [String: Any]?) async throws -> CloudRecords {
        guard let records = try await account.authorized(path, body).body as? CloudRecords else { throw CloudError(text: "the server’s answer can’t be read") }
        return records
    }

    /// Supabase Realtime: joins one channel and hears of every new revision. Connects again after a break.
    func listen(_ onNews: @escaping @MainActor (Int64?) -> Void) async {
        while !Task.isCancelled {
            // The sync itself says when there is no connection.
            try? await connect(onNews)
            try? await Task.sleep(for: .seconds(10))
        }
    }

    private func connect(_ onNews: @MainActor (Int64?) -> Void) async throws {
        let token = try await account.token()
        guard let user = account.user, let url = URL(string: "wss://\(SupabaseProject.host)/realtime/v1/websocket?apikey=\(SupabaseProject.key)&vsn=1.0.0") else { return }
        let socket = SupabaseProject.session.webSocketTask(with: url)
        let beat = Task {
            var said = token
            do {
                while true {
                    try await Task.sleep(for: .seconds(25))
                    try await socket.send(.string(Self.message("phoenix", "heartbeat", [:])))
                    // The channel closes with the token it knows.
                    let now = try await account.token()
                    if now != said { try await socket.send(.string(Self.message(Self.topic, "access_token", ["access_token": now]))) }
                    said = now
                }
            } catch { socket.cancel() }
        }
        defer {
            beat.cancel()
            socket.cancel()
        }
        try await withTaskCancellationHandler {
            socket.resume()
            try await socket.send(.string(Self.join(userId: user.id, token: token)))
            while !Task.isCancelled {
                guard case let .string(text) = try await socket.receive(), let news = Self.news(text) else { continue }
                onNews(news.revision)
            }
        } onCancel: { socket.cancel() }
    }

    private static let topic = "realtime:sync"

    private static func message(_ topic: String, _ event: String, _ payload: [String: Any]) -> String {
        let data = try? JSONSerialization.data(withJSONObject: ["topic": topic, "event": event, "payload": payload, "ref": "1"] as [String: Any])
        return String(decoding: data ?? Data(), as: UTF8.self)
    }

    static func join(userId: String, token: String) -> String {
        let changes = ["event": "*", "schema": "public", "table": "sync_accounts", "filter": "user_id=eq.\(userId)"]
        return message(topic, "phx_join", ["config": ["postgres_changes": [changes]], "access_token": token])
    }

    struct News: Equatable { var revision: Int64? }

    /// Connected (something may have been missed) or changed; nil for everything else that is said.
    static func news(_ text: String) -> News? {
        guard let message = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let payload = message["payload"] as? [String: Any] else { return nil }
        switch message["event"] as? String {
        case "postgres_changes":
            let record = (payload["data"] as? [String: Any])?["record"] as? [String: Any]
            return News(revision: (record?["revision"] as? NSNumber)?.int64Value)
        case "system": return payload["status"] as? String == "ok" ? News(revision: nil) : nil
        default: return nil
        }
    }
}
