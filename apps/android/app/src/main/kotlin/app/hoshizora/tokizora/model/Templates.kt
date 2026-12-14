package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.ItemTemplate
import app.hoshizora.tokizora.core.durationText

/** The rules for a template's name and what Quick Add offers while someone types a slash. */
object Templates {
    const val MAX_NAME = 40
    private val LENGTHS = listOf(15, 30, 45, 60, 90, 120, 180, 240, 480)

    /** What the engine keeps: no slash in front, one space between words. */
    fun tidy(name: String): String = name.trimStart('/', ' ').split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")

    /** Why [name] cannot be saved, or null. */
    fun problem(name: String): String? = if (tidy(name).length > MAX_NAME) "Keep the name under $MAX_NAME characters." else null

    /** The template [name] would replace: another one with the same name, whatever the case. */
    fun replaced(name: String, all: List<ItemTemplate>, own: String? = null): ItemTemplate? =
        tidy(name).lowercase().let { wanted -> all.firstOrNull { it.id != own && it.name.lowercase() == wanted } }

    /**
     * The templates to offer for [typed]: all of them while it is empty, and those that fit what follows the slash once it
     * starts with one. Anything else is a title being written, and gets no chips.
     */
    fun matching(all: List<ItemTemplate>, typed: String): List<ItemTemplate> {
        if (typed.isEmpty()) return all
        if (!typed.startsWith("/")) return emptyList()
        val wanted = typed.drop(1).trimStart().lowercase().replace(' ', '-')
        return all.filter { it.name.lowercase().replace(' ', '-').startsWith(wanted) }
    }

    /** What a chip puts in the field. */
    fun typing(template: ItemTemplate) = "/${template.name} "

    /** Whether the template has a length at all: not for all-day and unscheduled ones. */
    fun hasLength(template: ItemTemplate) = template.time == ItemTemplate.Time.Fixed || template.time == ItemTemplate.Time.Floating

    fun lengthOptions(current: Int?): List<Pair<Int?, String>> {
        val custom = current?.takeIf { it !in LENGTHS }?.let { listOf<Pair<Int?, String>>(it to durationText(it)) }.orEmpty()
        return listOf<Pair<Int?, String>>(null to "As usual") + (LENGTHS.map { it to durationText(it) } + custom).sortedBy { it.first }
    }

    /** "1h" or "All day", for the list. */
    fun lengthText(template: ItemTemplate): String? = when (template.time) {
        ItemTemplate.Time.AllDay -> "All day"
        ItemTemplate.Time.Unscheduled -> null
        else -> template.durationMin?.let(::durationText)
    }
}
