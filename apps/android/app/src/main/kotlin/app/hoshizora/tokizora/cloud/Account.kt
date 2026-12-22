package app.hoshizora.tokizora.cloud

import app.hoshizora.tokizora.model.SettingsStorage
import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Who is signed in, over Supabase Auth's REST calls. Every failure is a [CloudException] whose message
 * can be shown. The session is kept in [storage], which stays on the phone (`backup.xml`).
 */
class Account(
    private val storage: SettingsStorage,
    private val http: Http = overTheNetwork,
    private val now: () -> Long = System::currentTimeMillis,
    /** Signed in, out, or as somebody else. */
    var onChange: () -> Unit = {},
) {
    data class User(val id: String, val email: String)

    private class Session(val access: String, val refresh: String, val expiresMs: Long, val user: User)

    private var session: Session? = storage[SESSION]?.let(::read)
    private val renewing = Mutex()
    val user: User? get() = session?.user

    suspend fun signIn(email: String, password: String) = begin(auth("token?grant_type=password", credentials(email, password)))

    /** False when the address has to be confirmed first. */
    suspend fun signUp(email: String, password: String): Boolean {
        val answer = auth("signup?redirect_to=${encode(SITE)}", credentials(email, password))
        if (answer.text("access_token") != null) {
            begin(answer)
            return true
        }
        // Supabase does not say outright that the address is taken: the user it answers with has no way to sign in.
        if ((answer["identities"] as? JsonArray)?.isEmpty() == true) throw CloudException(WORDS.getValue("user_already_exists"))
        return false
    }

    suspend fun sendReset(email: String) {
        auth("recover?redirect_to=${encode(SITE)}", buildJsonObject { put("email", email) })
    }

    /** The page to open in the browser. It answers with a link to this app for [finish]. */
    fun googlePage(): String {
        val verifier = url(ByteArray(48).also(SecureRandom()::nextBytes))
        storage[VERIFIER] = verifier
        val challenge = url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        return "${Project.URL}/auth/v1/authorize?provider=google&redirect_to=${encode(LINK)}&code_challenge=$challenge&code_challenge_method=s256"
    }

    /** Takes the link the browser opened the app with. The code in it is worthless without this phone's verifier. */
    suspend fun finish(link: String) {
        val code = URI(link).rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("code=") }?.substringAfter('=')
        val verifier = storage[VERIFIER]
        storage[VERIFIER] = null
        if (code.isNullOrEmpty() || verifier == null) throw CloudException("Signing in was cancelled.")
        begin(auth("token?grant_type=pkce", buildJsonObject {
            put("auth_code", URLDecoder.decode(code, "UTF-8"))
            put("code_verifier", verifier)
        }))
    }

    /** Only this phone. It is signed out here even when the server can't be told. */
    suspend fun signOut() {
        val token = session?.access
        end()
        if (token != null) try { http.send("/auth/v1/logout?scope=local", JsonObject(emptyMap()), token) } catch (_: IOException) { }
    }

    /** The account and everything stored for it on the server. */
    suspend fun delete() {
        authorized("/rest/v1/rpc/delete_my_account", JsonObject(emptyMap()))
        end()
    }

    /** A token that is good for at least another minute. */
    suspend fun token(): String = renewing.withLock {
        val current = session ?: throw CloudException(SIGNED_OUT)
        if (current.expiresMs - now() > 60_000) return current.access
        val answer = send("/auth/v1/token?grant_type=refresh_token", buildJsonObject { put("refresh_token", current.refresh) }, null)
        // Somebody signed out or in while this was on its way.
        if (session !== current) return session?.access ?: throw CloudException(SIGNED_OUT)
        if (answer.status in 400..499 && answer.status != 429) {
            end()
            throw CloudException(SIGNED_OUT)
        }
        if (answer.status !in 200..299) throw CloudException("the account server answered ${answer.status}")
        keep(answer.body.fields)
        return session!!.access
    }

    /** A call as the signed-in user. */
    suspend fun authorized(path: String, body: JsonElement?): JsonElement {
        val answer = send(path, body, token())
        if (answer.status !in 200..299) throw CloudException(answer.body.fields.text("message") ?: "the server answered ${answer.status}")
        return answer.body
    }

    private suspend fun auth(path: String, body: JsonObject): JsonObject {
        val answer = send("/auth/v1/$path", body, null)
        if (answer.status in 200..299) return answer.body.fields
        throw CloudException(WORDS[answer.body.fields.text("error_code")] ?: "That didn’t work. Try again in a moment.")
    }

    private suspend fun send(path: String, body: JsonElement?, token: String?): Http.Answer = try {
        http.send(path, body, token)
    } catch (_: IOException) {
        throw CloudException("Can’t reach Tokizora sync. Check your connection.", isOffline = true)
    }

    private fun credentials(email: String, password: String) = buildJsonObject {
        put("email", email)
        put("password", password)
    }

    private fun begin(answer: JsonObject) {
        keep(answer)
        onChange()
    }

    private fun keep(answer: JsonObject) {
        val lasts = answer.text("expires_in")?.toLongOrNull() ?: 3600
        val kept = JsonObject(answer + ("expires_ms" to JsonPrimitive(now() + lasts * 1000)))
        session = read(kept.toString()) ?: throw CloudException("That didn’t work. Try again in a moment.")
        storage[SESSION] = kept.toString()
    }

    private fun end() {
        if (session == null) return
        session = null
        storage[SESSION] = null
        onChange()
    }

    private fun read(text: String): Session? {
        val saved = runCatching { Json.parseToJsonElement(text).fields }.getOrNull() ?: return null
        val user = saved["user"]?.fields ?: return null
        return Session(
            saved.text("access_token") ?: return null,
            saved.text("refresh_token") ?: return null,
            saved.text("expires_ms")?.toLongOrNull() ?: 0,
            User(user.text("id") ?: return null, user.text("email").orEmpty()),
        )
    }

    companion object {
        /** Where mails lead: the web app confirms the address and takes a new password. */
        private const val SITE = "https://tokizora.hoshizora.app/app/"
        const val SCHEME = "com.hoshizora.tokizora.app"
        private const val LINK = "$SCHEME://auth-callback"
        private const val SESSION = "cloudSession"
        private const val VERIFIER = "cloudVerifier"
        private const val SIGNED_OUT = "You were signed out."

        private fun encode(text: String) = URLEncoder.encode(text, "UTF-8")
        private fun url(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

        private val WORDS = mapOf(
            "invalid_credentials" to "That email and password don’t match an account.",
            "email_not_confirmed" to "Open the link in the email we sent you first, then sign in.",
            "user_already_exists" to "There is already an account with that email. Sign in instead.",
            "email_exists" to "There is already an account with that email. Sign in instead.",
            "weak_password" to "Use at least 8 characters, with letters and numbers.",
            "email_address_invalid" to "That email address doesn’t look right.",
            "validation_failed" to "That email address doesn’t look right.",
            "email_address_not_authorized" to "Tokizora can’t send mail to that address during the beta. Continue with Google instead.",
            "over_email_send_rate_limit" to "Too many emails were sent just now. Try again in an hour.",
            "over_request_rate_limit" to "Too many tries. Wait a few minutes.",
        )
    }
}
