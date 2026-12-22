package app.hoshizora.tokizora.core

import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray

// Account sync, as in crates/tokizora-core/src/cloud.rs. Records stay JSON: only the engine reads them.

@Serializable
data class CloudStatus(
    /** The account this calendar syncs with; null when it stays on the phone. */
    val userId: String? = null,
    val cursor: Long = 0,
    val pendingCount: Int = 0,
    val conflicts: List<CloudConflict> = emptyList(),
)

/** Changed here and elsewhere in ways that could not be combined; [mine] waits for the user's word. */
@Serializable
data class CloudConflict(val itemId: String, val mine: CalendarItem, val atMs: Long)

@Serializable
data class CloudPush(
    val changes: JsonArray = JsonArray(emptyList()),
    val hasMore: Boolean = false,
    /** Nothing yet: the last edit may still be undone. Ask again then. */
    val notBeforeMs: Long? = null,
)

@Serializable
data class CloudApplied(val changed: Boolean = false, val conflictIds: List<String> = emptyList())

enum class CloudKeep(val wire: String) { Mine("mine"), Theirs("theirs"), Both("both") }

class ConflictLine(val label: String, val mine: String, val theirs: String)

/** What is different between the two versions. Without [theirs] it was deleted on the other device. */
fun CloudConflict.lines(theirs: CalendarItem?, zone: ZoneId, hour12: Boolean): List<ConflictLine> {
    if (theirs == null) return listOf(ConflictLine("Item", mine.whenText(zone, hour12), "Deleted"))
    val parts = listOf<Pair<String, (CalendarItem) -> String>>(
        "Title" to { it.title.ifEmpty { "Untitled" } },
        "When" to { it.whenText(zone, hour12) },
        "Where" to { it.location.ifEmpty { "Nowhere" } },
        "Notes" to { it.notes.ifEmpty { "None" } },
        "Done" to { if (it.isCompleted) "Yes" else "No" },
    )
    return parts.map { (label, text) -> ConflictLine(label, text(mine), text(theirs)) }.filter { it.mine != it.theirs }
        .ifEmpty { listOf(ConflictLine("Details", "Changed here", "Changed there")) }
}
