package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.Bucket
import app.hoshizora.tokizora.core.BucketSpan
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.ParsedQuickAdd
import app.hoshizora.tokizora.core.TaskBuckets
import app.hoshizora.tokizora.core.TimeMode
import java.time.LocalDate

/** The places something without a date waits, as the core's `taskBuckets` sorts them. */
enum class TaskSection(val label: String, val span: BucketSpan?) {
    ThisWeek("This week", BucketSpan.Week),
    ThisMonth("This month", BucketSpan.Month),
    Later("Later", null),
    Someday("Someday", null),
    ;

    /** Where something can be put: Later is only something that was set for a later week or month. */
    val canChoose get() = this != Later

    /** The bucket to store for it, [today] being any day in the week or month meant. */
    fun bucket(today: LocalDate): Bucket? = span?.let { Bucket(it, today.toString()) }

    companion object {
        fun of(bucket: Bucket?): TaskSection = when (bucket?.span) {
            BucketSpan.Week -> ThisWeek
            BucketSpan.Month -> ThisMonth
            null -> Someday
        }

        /** Words in the toast that says where it went. */
        val shown = listOf(ThisWeek, ThisMonth, Later, Someday)
    }
}

fun TaskBuckets.items(section: TaskSection): List<CalendarItem> = when (section) {
    TaskSection.ThisWeek -> thisWeek
    TaskSection.ThisMonth -> thisMonth
    TaskSection.Later -> later
    TaskSection.Someday -> someday
}

fun TaskBuckets.sectionOf(id: String): TaskSection? = TaskSection.entries.firstOrNull { section -> items(section).any { it.id == id } }

/** What Quick Add makes for a section that was added to: undated, in that section, unless a day was typed (then the day wins). */
fun placed(parsed: ParsedQuickAdd, section: TaskSection?, today: LocalDate): CalendarItem {
    val draft = parsed.draft
    val hasDay = parsed.tokens.any { it.kind in DAY_TOKENS }
    if (section == null || hasDay || draft.timeMode == TimeMode.Unscheduled || draft.kind == ItemKind.Context) return draft
    return draft.copy(
        timeMode = TimeMode.Unscheduled, rrule = null, bucket = section.bucket(today),
        kind = if (draft.kind == ItemKind.Event) ItemKind.Task else draft.kind,
    )
}

private val DAY_TOKENS = setOf("date", "time", "timeMode", "repeat")
