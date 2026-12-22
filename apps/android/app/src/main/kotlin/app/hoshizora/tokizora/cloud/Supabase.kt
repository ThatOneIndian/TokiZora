package app.hoshizora.tokizora.cloud

import java.io.IOException
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** Tokizora's hosted Supabase project (docs/SUPABASE.md). The key is public: Row Level Security decides what a user can read. */
internal object Project {
    const val URL = "https://slcmgxjqikichsekvylu.supabase.co"
    const val KEY = "sb_publishable_al8SFvFGrDlXvH-Dt_krIg_F7tC3mLa"
}

/** One request to the project. Tests answer it themselves. */
fun interface Http {
    class Answer(val status: Int, val body: JsonElement)

    /** [body] makes it a POST. Throws [IOException] when there is no answer. */
    suspend fun send(path: String, body: JsonElement?, token: String?): Answer
}

internal val client by lazy { OkHttpClient.Builder().pingInterval(25.seconds).readTimeout(30.seconds).build() }

internal val overTheNetwork = Http { path, body, token ->
    val request = Request.Builder().url(Project.URL + path).header("apikey", Project.KEY)
        .apply { if (token != null) header("Authorization", "Bearer $token") }
        .apply { if (body != null) post(body.toString().toRequestBody("application/json".toMediaType())) }
        .build()
    withContext(Dispatchers.IO) {
        client.newCall(request).execute().use { answer ->
            val text = answer.body.string()
            Http.Answer(answer.code, if (text.isBlank()) JsonNull else runCatching { Json.parseToJsonElement(text) }.getOrDefault(JsonNull))
        }
    }
}

internal val JsonElement.fields: JsonObject get() = this as? JsonObject ?: JsonObject(emptyMap())
internal fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.contentOrNull

/** The two calls of `supabase/migrations`' account sync, and its change feed. */
class SupabaseServer(private val account: Account) : CloudServer {
    override suspend fun pull(cursor: Long): JsonArray =
        ask("/rest/v1/sync_records?select=kind,id,revision,body&revision=gt.$cursor&order=revision&limit=${CloudServer.PAGE_SIZE}", null).jsonArray

    override suspend fun push(changes: JsonArray): JsonArray = ask("/rest/v1/rpc/sync_push", buildJsonObject { put("p_changes", changes) }).jsonArray

    private suspend fun ask(path: String, body: JsonElement?): JsonElement = account.authorized(path, body)

    /** Supabase Realtime: joins one channel and hears of every new revision. Connects again after a break. */
    override suspend fun listen(onNews: (Long?) -> Unit) {
        while (true) {
            try {
                connect(onNews)
            } catch (_: CloudException) {
                // The sync itself says when there is no connection.
            } catch (_: IOException) {
            }
            delay(RECONNECT)
        }
    }

    private suspend fun connect(onNews: (Long?) -> Unit) = coroutineScope {
        val token = account.token()
        val user = account.user ?: throw CloudException("signed out")
        val texts = Channel<String>(Channel.UNLIMITED)
        val request = Request.Builder().url("${Project.URL}/realtime/v1/websocket?apikey=${Project.KEY}&vsn=1.0.0".replaceFirst("https", "wss")).build()
        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { texts.trySend(text) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { texts.close() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { texts.close() }
        })
        val beat = launch {
            var said = token
            while (true) {
                delay(HEARTBEAT)
                socket.send(message("phoenix", "heartbeat") {})
                // The channel closes with the token it knows.
                val now = account.token()
                if (now != said) socket.send(message(TOPIC, "access_token") { put("access_token", now) })
                said = now
            }
        }
        try {
            socket.send(join(user.id, token))
            for (text in texts) news(text)?.let { onNews(it.revision) }
        } finally {
            beat.cancel()
            socket.cancel()
        }
    }

    internal class News(val revision: Long?)

    companion object {
        private const val TOPIC = "realtime:sync"
        private val HEARTBEAT = 25.seconds
        private val RECONNECT = 10.seconds

        private fun message(topic: String, event: String, payload: JsonObjectBuilder.() -> Unit) = buildJsonObject {
            put("topic", topic)
            put("event", event)
            putJsonObject("payload", payload)
            put("ref", "1")
        }.toString()

        internal fun join(userId: String, token: String) = message(TOPIC, "phx_join") {
            putJsonObject("config") {
                putJsonArray("postgres_changes") {
                    add(buildJsonObject {
                        put("event", "*")
                        put("schema", "public")
                        put("table", "sync_accounts")
                        put("filter", "user_id=eq.$userId")
                    })
                }
            }
            put("access_token", token)
        }

        /** Connected (something may have been missed) or changed; null for everything else that is said. */
        internal fun news(text: String): News? {
            val message = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
            val payload = message["payload"]?.fields ?: return null
            return when (message.text("event")) {
                "postgres_changes" -> News(payload["data"]?.fields?.get("record")?.fields?.get("revision")?.jsonPrimitive?.longOrNull)
                "system" -> News(null).takeIf { payload.text("status") == "ok" }
                else -> null
            }
        }
    }
}
