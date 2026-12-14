package app.hoshizora.tokizora.model

/** The notice an event or a calendar can ask for, shared by both forms. `null` is "not chosen here", a negative number no alert. */
object AlertChoices {
    private val LEADS = listOf(
        -1 to "None", 0 to "On time", 5 to "5 min early", 15 to "15 min early", 30 to "30 min early", 60 to "1 hour early",
        120 to "2 hours early", 1440 to "1 day early", 2880 to "2 days early", 10080 to "1 week early",
    )

    /** [first] stands for `null`; a value that is not in the list (from an import) stays selectable as "Custom". */
    fun options(current: Int?, first: String): List<Pair<Int?, String>> {
        val custom = current?.takeIf { lead -> LEADS.none { it.first == lead } }?.let { listOf(it to "Custom") }.orEmpty()
        return listOf<Pair<Int?, String>>(null to first) + LEADS + custom
    }

    /** What the first choice of an event says: whose notice applies when the event has none of its own. */
    fun inherited(calendarName: String, calendarLead: Int?, settingsLead: Int): String =
        if (calendarLead != null) "As in $calendarName: ${phrase(calendarLead)}" else "As in Settings: ${phrase(settingsLead)}"

    fun phrase(lead: Int): String = when {
        lead < 0 -> "no alert"
        lead == 0 -> "on time"
        lead % 10080 == 0 -> plural(lead / 10080, "week")
        lead % 1440 == 0 -> plural(lead / 1440, "day")
        lead % 60 == 0 -> plural(lead / 60, "hour")
        else -> "$lead min before"
    }

    private fun plural(n: Int, unit: String) = "$n ${if (n == 1) unit else "${unit}s"} before"
}
