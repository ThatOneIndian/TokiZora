package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.ItemCopy

/** The same event in several calendars is shown once; these are the words and the limit for the others. */
object Copies {
    /** Strips at an edge: no more than this many, the rest are in the words. */
    const val STRIPS = 3

    /**
     * "Also in Work, Family"; null when there are no other copies. [names] are the calendars as the app names them, by id:
     * the core names a calendar it only knows from its items, such as an imported file, by its id.
     */
    fun note(copies: List<ItemCopy>, names: Map<String, String>): String? =
        copies.takeIf { it.isNotEmpty() }?.joinToString(", ", "Also in ") { names[it.calendarId] ?: it.calendarName }

    fun strips(copies: List<ItemCopy>): List<ItemCopy> = copies.take(STRIPS)
}
