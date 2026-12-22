package app.hoshizora.tokizora.cloud

import app.hoshizora.tokizora.core.CloudPush
import app.hoshizora.tokizora.core.EngineException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

/** The engine's side of the sync; each call that changes something also saves. Throws [EngineException]. */
interface SyncedCalendar {
    val cursor: Long
    fun apply(records: JsonArray, cursor: Long)
    fun toPush(nowMs: Long): CloudPush
    fun pushed(sent: JsonArray, taken: JsonArray)
}

enum class SyncPhase { Idle, Syncing, Offline, Failed }

/**
 * Carries records between the engine and the server (docs/SYNC.md section 11). The engine decides what
 * to send and how to merge; this only runs the round trips, one at a time, and tries again later.
 * Lives on one thread, that of [scope].
 */
class SyncRunner(
    private val scope: CoroutineScope,
    private val server: CloudServer,
    private val calendar: SyncedCalendar,
    private val now: () -> Long = System::currentTimeMillis,
    /** The time is when this phone last had everything. */
    private val onState: (SyncPhase, Long?) -> Unit,
) {
    private enum class Again { Edited, Sync }

    private var running: Job? = null
    private var again: Again? = null
    private var timer: Job? = null
    private var listener: Job? = null
    private var isStopped = false
    private var failures = 0
    private var cursor = 0L
    private var syncedMs: Long? = null

    /** The app is on screen: hears of changes at once. */
    fun listen() {
        if (isStopped || listener != null) return
        listener = scope.launch {
            // Our own push is news too; it was counted already.
            server.listen { revision -> if (revision == null || revision > cursor) sync() }
        }
        sync()
    }

    /** The app left the screen. What was just edited is still sent. */
    fun stopListening() {
        listener?.cancel()
        listener = null
    }

    fun stop() {
        isStopped = true
        stopListening()
        timer?.cancel()
        running?.cancel()
    }

    /** Something may have been edited here: syncs once the edit can no longer be undone by the toast. */
    fun edited() {
        if (isStopped) return
        if (running != null) {
            again = again ?: Again.Edited
            return
        }
        val push = try { calendar.toPush(now()) } catch (_: EngineException) { return }
        if (push.notBeforeMs != null) later(push.notBeforeMs - now())
        else if (push.changes.isNotEmpty() && failures == 0) sync()
    }

    /** Fetches and sends everything. Asked for while running, it runs once more afterwards. */
    fun sync() {
        if (isStopped) return
        if (running != null) {
            again = Again.Sync
            return
        }
        timer?.cancel()
        // Set before it starts: on the main thread `launch` runs at once.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            run()
            running = null
            val next = again
            again = null
            // After a failure the next try is already planned.
            if (failures == 0) when (next) {
                Again.Sync -> sync()
                Again.Edited -> edited()
                null -> Unit
            }
        }
        running = job
        job.start()
    }

    private fun later(ms: Long) {
        if (isStopped) return
        timer?.cancel()
        timer = scope.launch {
            delay(ms.coerceAtLeast(0) + 25)
            timer = null
            sync()
        }
    }

    private suspend fun run() {
        onState(SyncPhase.Syncing, syncedMs)
        val phase = try {
            roundTrips()
            failures = 0
            syncedMs = now()
            SyncPhase.Idle
        } catch (e: CloudException) {
            if (e.isOffline) SyncPhase.Offline else SyncPhase.Failed
        } catch (_: EngineException) {
            SyncPhase.Failed
        } catch (_: IllegalArgumentException) {
            // An answer that is not what was asked for.
            SyncPhase.Failed
        } catch (_: NoSuchElementException) {
            SyncPhase.Failed
        }
        // Signed out on the way.
        if (isStopped) return
        if (phase != SyncPhase.Idle) {
            failures++
            later((RETRY_FIRST_MS shl (failures - 1).coerceAtMost(10)).coerceAtMost(RETRY_MAX_MS))
        }
        onState(phase, syncedMs)
    }

    private suspend fun roundTrips() {
        for (round in 0 until MAX_ROUNDS) {
            val isNew = pull()
            if (push()) return
            if (round > 0 && !isNew) break
        }
        throw CloudException("the server refused some changes")
    }

    /** True when something new came. */
    private suspend fun pull(): Boolean {
        cursor = calendar.cursor
        var isNew = false
        while (true) {
            val records = server.pull(cursor)
            if (records.isEmpty()) return isNew
            isNew = true
            val last = records.last().revision
            calendar.apply(records, last)
            cursor = last
            if (records.size < CloudServer.PAGE_SIZE) return true
        }
    }

    /** False when the server refused something: it has newer records. */
    private suspend fun push(): Boolean {
        while (true) {
            val push = calendar.toPush(now())
            if (push.notBeforeMs != null) {
                later(push.notBeforeMs - now())
                return true
            }
            if (push.changes.isEmpty()) return true
            val taken = server.push(push.changes)
            calendar.pushed(push.changes, taken)
            skipOwn(taken)
            if (taken.isEmpty() || !push.hasMore && taken.size < push.changes.size) return false
        }
    }

    /** Nobody else wrote in between, so there is no need to fetch our own records back. */
    private fun skipOwn(taken: JsonArray) {
        val revisions = taken.map { it.revision }.sorted()
        if (revisions.isEmpty() || revisions.withIndex().any { (i, revision) -> revision != cursor + i + 1 }) return
        calendar.apply(JsonArray(emptyList()), revisions.last())
        cursor = revisions.last()
    }

    private val JsonElement.revision get() = jsonObject.getValue("revision").jsonPrimitive.long

    private companion object {
        /** Pull and push again after another device got in between. More means something is wrong. */
        const val MAX_ROUNDS = 8
        const val RETRY_FIRST_MS = 5_000L
        const val RETRY_MAX_MS = 300_000L
    }
}
