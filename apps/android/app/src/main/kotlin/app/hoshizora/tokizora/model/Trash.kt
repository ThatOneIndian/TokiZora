package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TrashLine
import app.hoshizora.tokizora.core.TrashLine.Kind
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.text
import java.time.LocalDate
import java.time.ZoneId

/** What the Trash page says about each thing in it. */
object Trash {
    fun kind(line: TrashLine): String = when (line.kind) {
        Kind.Item -> if (line.item?.kind == ItemKind.Task) "Task" else "Event"
        Kind.Series -> "Repeating"
        Kind.Occurrence -> "One day of a series"
        Kind.Following -> "From that day on"
        Kind.Calendar -> if (line.count == 1) "Calendar · 1 item" else "Calendar · ${line.count} items"
        Kind.DayNote -> "Day note"
    }

    /** The day it was on, or null when it had none (a calendar, a task without a day). */
    fun date(line: TrashLine, zone: ZoneId): String? {
        val day = line.item?.firstDay(zone) ?: line.note?.date?.let(LocalDate::parse)
        return day?.text("EEE, MMM d, yyyy")
    }

    fun daysLeft(days: Int): String = when {
        days <= 0 -> "Goes today"
        days == 1 -> "1 day left"
        else -> "$days days left"
    }

    /** Under the line a person reads: where the thing went, and what it was. */
    fun movedNote(title: String): String = "Moved to Trash · $title"

    fun title(line: TrashLine): String = line.title.ifBlank { "Untitled" }
}
