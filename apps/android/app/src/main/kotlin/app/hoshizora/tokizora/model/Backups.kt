package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.BackupSummary
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EngineException
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.FileNotFoundException
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** A place copies go to: names, writing one file, deleting one. Failures are exceptions. */
interface BackupFolder {
    /** Files only, never sub-folders. */
    fun names(): List<String>

    /** Writes over a file of the same name. A file that fails half way is removed. */
    fun write(name: String, text: String)

    fun delete(name: String)
}

/** What the settings screen shows about automatic copies; kept in [SettingsStorage]. */
class BackupState(private val storage: SettingsStorage) {
    /** The chosen folder's address, null when not set. */
    var folder by stored("backupFolder")
    var folderName by stored("backupFolderName")
    var problem by stored("backupProblem")

    /** When the last copy was made, in a folder or as a file. */
    var lastMs: Long? by mutableStateOf(storage["backupLastMs"]?.toLongOrNull())
        private set

    /** A new folder starts without a last copy, so its first one is due until it works. */
    fun forgetLast() {
        lastMs = null
        storage["backupLastMs"] = null
    }

    /** [inFolder]: a one-off copy elsewhere says nothing about the folder, so its problem stays. */
    fun succeeded(nowMs: Long, inFolder: Boolean = true) {
        lastMs = nowMs
        storage["backupLastMs"] = nowMs.toString()
        if (inFolder) problem = null
    }

    // Snapshot state, so a Settings screen sees what the worker thread did; the storage is written too.
    private fun stored(key: String) = object {
        private var state by mutableStateOf(storage[key])
        operator fun getValue(thisRef: BackupState, property: Any?) = state
        operator fun setValue(thisRef: BackupState, property: Any?, value: String?) {
            state = value
            storage[key] = value
        }
    }
}

/** Settings that live only as long as the object: what a store gets when nothing else is given. */
class MemoryStorage : SettingsStorage {
    private val values = java.util.concurrent.ConcurrentHashMap<String, String>()
    override fun get(key: String) = values[key]
    override fun set(key: String, value: String?) {
        if (value == null) values.remove(key) else values[key] = value
    }
}

/** What one try at a copy came to. */
sealed interface BackupOutcome {
    data class Saved(val fileName: String) : BackupOutcome

    /** Nothing was asked of us: no folder, or the last copy is recent. */
    data object Skipped : BackupOutcome

    /** The calendar has nothing in it, so a copy would only push good ones out. */
    data object Empty : BackupOutcome

    data class Failed(val text: String) : BackupOutcome
}

/**
 * Copies of the saved calendar into a folder. Reads the calendar file, not the screens, so it works
 * with the app closed. One at a time; nothing a folder throws gets out.
 */
class BackupRunner(
    private val state: BackupState,
    private val calendar: SnapshotFile,
    private val open: (String) -> BackupFolder,
    private val zone: () -> ZoneId = { ZoneId.systemDefault() },
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /** [force]: make a copy now whatever the last one was (Back up now, a new folder, a big import). */
    fun run(force: Boolean): BackupOutcome = synchronized(lock) {
        val uri = state.folder ?: return BackupOutcome.Skipped
        val now = clock()
        if (!force && !Backups.isDue(state.lastMs, now, state.problem != null)) return BackupOutcome.Skipped
        val backup = try {
            val saved = calendar.read() ?: return BackupOutcome.Empty
            Engine.fromSnapshot(saved).exportBackup(zone(), now)
        } catch (_: IOException) {
            return fail(UNREADABLE)
        } catch (_: EngineException) {
            return fail(UNREADABLE)
        }
        if (backup.summary.isEmpty) return BackupOutcome.Empty
        try {
            val folder = open(uri)
            folder.write(backup.fileName, backup.text)
            state.succeeded(now)
            Backups.prune(folder, backup.fileName)
            BackupOutcome.Saved(backup.fileName)
        } catch (_: FileNotFoundException) {
            fail(UNREACHABLE)
        } catch (_: IOException) {
            fail(FULL_OR_BROKEN)
        } catch (_: RuntimeException) {
            // A revoked or deleted folder: SecurityException, IllegalArgumentException, provider surprises.
            fail(UNREACHABLE)
        }
    }

    private fun fail(text: String): BackupOutcome {
        state.problem = text
        return BackupOutcome.Failed(text)
    }

    companion object {
        private val lock = Any()
        const val UNREACHABLE = "The folder can’t be reached, so no copy was made. Choose it again."
        const val FULL_OR_BROKEN = "The copy couldn’t be written. Check that the folder has free space, or choose it again."
        const val UNREADABLE = "Your calendar couldn’t be read, so no copy was made."
    }
}

object Backups {
    const val KEEP = 8
    const val EVERY_MS = 7L * 24 * 60 * 60 * 1000

    /** Only these are ours to delete: `Tokizora 2026-12-13 1830.json`, nothing that merely looks like it. */
    private val OURS = Regex("""Tokizora \d{4}-\d{2}-\d{2} \d{4}\.json""")

    fun isOurs(name: String) = OURS.matches(name)

    /** A week old, never made, the clock was set back since, or the last try failed. */
    fun isDue(lastMs: Long?, nowMs: Long, hasProblem: Boolean = false) =
        hasProblem || lastMs == null || lastMs > nowMs || nowMs - lastMs >= EVERY_MS

    /**
     * Keeps [justWritten] and the newest others up to [KEEP] copies. Names sort by age, but a phone
     * clock that was once wrong must not make the copy just written the first to go. A file that
     * can’t be deleted is left; the copy was made anyway.
     */
    fun prune(folder: BackupFolder, justWritten: String) {
        val others = try {
            folder.names().filter { isOurs(it) && it != justWritten }.sortedDescending()
        } catch (_: Exception) {
            return
        }
        for (name in others.drop(KEEP - 1)) {
            try {
                folder.delete(name)
            } catch (_: Exception) {
                // Next time.
            }
        }
    }

    /** The question before a restore: what is in the file, in the zone on screen. */
    fun question(summary: BackupSummary, zone: ZoneId): String {
        fun date(iso: String) = LocalDate.parse(iso).text("d MMM yyyy")
        fun count(n: Int, one: String, many: String) = if (n == 0) null else "$n ${if (n == 1) one else many}"
        val counts = listOfNotNull(
            count(summary.eventCount, "event", "events"), count(summary.taskCount, "task", "tasks"),
            count(summary.calendarCount, "calendar", "calendars"),
        ).joinToString(", ").ifEmpty { "nothing in it" }
        val first = summary.firstDate
        val last = summary.lastDate
        val range = when {
            first == null && last == null -> null
            first == null || last == null || first == last -> date(first ?: last!!)
            else -> "${date(first)} to ${date(last)}"
        }
        val made = summary.createdMs?.let { "Made " + Instant.ofEpochMilli(it).local(zone).text("d MMM yyyy") }
        val facts = listOfNotNull(made, counts, range).joinToString(" · ").replaceFirstChar { it.uppercase() }
        return "$facts. What you have now is kept first."
    }

    /** `13 Dec 2026, 18:30`, or `13 Dec 2026, 6:30 PM`. */
    fun stamp(ms: Long, zone: ZoneId, hour12: Boolean = false) =
        Instant.ofEpochMilli(ms).local(zone).let { it.text("d MMM yyyy") + ", " + it.clock(hour12) }

    /** The engine’s message for the user as a sentence: capital first, full stop last. */
    fun sentence(message: String): String {
        val text = message.trim().replaceFirstChar { it.uppercase() }
        return if (text.isEmpty() || text.last() in ".!?") text else "$text."
    }
}
