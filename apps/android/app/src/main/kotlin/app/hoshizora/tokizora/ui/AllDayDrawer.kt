package app.hoshizora.tokizora.ui

import androidx.compose.runtime.mutableStateListOf

/** All-day items shown before the rest go behind "+n more". */
const val ALL_DAY_SHOWN = 2

/** What the drawer shows of [items] and how many it keeps back. One that would be alone behind the button is shown instead. */
fun <T> allDaySplit(items: List<T>, isOpen: Boolean, limit: Int = ALL_DAY_SHOWN): Pair<List<T>, Int> =
    if (isOpen || items.size <= limit + 1) items to 0 else items.take(limit) to items.size - limit

/** Which drawers are open, by day or band; lives as long as the app, and is not saved. */
object AllDayDrawers {
    private val open = mutableStateListOf<String>()

    fun isOpen(key: String) = key in open

    fun toggle(key: String) {
        if (!open.remove(key)) open.add(key)
    }
}
