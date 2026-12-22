package app.hoshizora.tokizora.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.hoshizora.tokizora.cloud.Account
import app.hoshizora.tokizora.cloud.CloudException
import app.hoshizora.tokizora.cloud.CloudServer
import app.hoshizora.tokizora.cloud.SyncPhase
import app.hoshizora.tokizora.cloud.SyncRunner
import java.time.ZoneId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The account, and whether and how this calendar syncs with it. One for the whole app, on the main thread. */
class CloudSync(
    private val store: CalendarStore,
    private val account: Account,
    private val server: CloudServer,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** Null while signed out. */
    var user: Account.User? by mutableStateOf(account.user)
        private set
    var phase by mutableStateOf(SyncPhase.Idle)
        private set
    /** When this phone last had everything. */
    private var syncedMs: Long? by mutableStateOf(null)

    /** Signing in, out or up is on its way. */
    var isBusy by mutableStateOf(false)
        private set

    /** The answer to the last of those. */
    class Said(val text: String, val isError: Boolean)
    var said: Said? by mutableStateOf(null)

    private var runner: SyncRunner? = null
    private var runsFor: String? = null
    private var isListening = false

    init {
        account.onChange = {
            user = account.user
            follow()
        }
        follow()
    }

    /** This calendar syncs with the account that is signed in. */
    val isOn: Boolean get() = user.let { it != null && it.id == store.cloud.userId }

    /** It was syncing and the server ended the session. */
    val isCutOff: Boolean get() = user == null && store.cloud.userId != null

    fun turnOn() {
        store.link(user?.id)
        follow()
    }

    /** The calendar stays here and on the server; they go separate ways. */
    fun turnOff() {
        store.link(null)
        follow()
    }

    fun syncNow() = runner?.sync()

    /** Something was saved. */
    fun edited() {
        follow()
        runner?.edited()
    }

    /** The app is on screen. */
    fun listen() {
        isListening = true
        follow()
        runner?.listen()
    }

    fun stopListening() {
        isListening = false
        runner?.stopListening()
    }

    /** Runs exactly while the sync is on. */
    private fun follow() {
        val wanted = user?.id.takeIf { isOn }
        if (wanted == runsFor) return
        runner?.stop()
        runsFor = wanted
        phase = SyncPhase.Idle
        syncedMs = null
        runner = if (wanted == null) null else SyncRunner(scope, server, store.synced, now) { next, at ->
            phase = next
            syncedMs = at
        }
        if (isListening) runner?.listen()
    }

    fun signIn(email: String, password: String) = act { account.signIn(email, password); null }

    fun signUp(email: String, password: String) = act {
        if (account.signUp(email, password)) null else "Open the link we sent to $email, then sign in here."
    }

    fun sendReset(email: String) = act {
        account.sendReset(email)
        "If $email has an account, a link to choose a new password is on its way."
    }

    /** The page to open in the browser; it comes back with [finish]. */
    fun googlePage(): String {
        said = null
        return account.googlePage()
    }

    fun finish(link: String) = act { account.finish(link); null }

    /** [clear] also takes the calendar off this phone. */
    fun signOut(clear: Boolean) = act {
        // First, or an empty calendar would look like everything was deleted here.
        turnOff()
        if (!clear || store.clear()) account.signOut()
        null
    }

    fun deleteAccount() = act {
        account.delete()
        store.link(null)
        "Your account is deleted. The calendar is still on this device."
    }

    private fun act(body: suspend () -> String?) {
        if (isBusy) return
        isBusy = true
        said = null
        scope.launch {
            try {
                said = body()?.let { Said(it, isError = false) }
            } catch (e: CloudException) {
                said = Said(e.message.orEmpty(), isError = true)
            } finally {
                isBusy = false
            }
        }
    }

    /** Edits that did not reach the account yet. */
    val waiting: Int get() = if (isOn) store.cloud.pendingCount else 0

    /** A word or two for the row in Settings. */
    val summary: String get() {
        val conflicts = if (isOn) store.cloud.conflicts.size else 0
        return when {
            isCutOff -> "Signed out"
            conflicts > 0 -> "$conflicts to choose"
            isOn -> "On"
            else -> "Off"
        }
    }

    /** One line on how it is doing. */
    fun line(zone: ZoneId, hour12: Boolean): String = syncLine(phase, waiting, syncedMs?.let { Backups.stamp(it, zone, hour12) })
}

internal fun syncLine(phase: SyncPhase, waiting: Int, synced: String?): String {
    val changes = if (waiting == 1) "1 change" else "$waiting changes"
    val rest = if (waiting > 0) " $changes waiting." else ""
    return when (phase) {
        SyncPhase.Syncing -> "Syncing…"
        SyncPhase.Offline -> "Offline." + rest.ifEmpty { " Everything here is sent." }
        SyncPhase.Failed -> "Sync isn’t working right now. It tries again by itself.$rest"
        SyncPhase.Idle -> if (waiting > 0) "Sending $changes in a moment" else if (synced == null) "Starting…" else "Up to date · $synced"
    }
}
