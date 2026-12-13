package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.Agenda
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

class AgendaTest {
    private val engine = Engine()
    private val day = LocalDate.parse("2026-12-12")

    private fun event(id: String, start: String, end: String, done: Boolean = false) =
        engine.create(CalendarItem(id, title = id, timeMode = TimeMode.FixedUtc(start, end), isCompleted = done))

    private fun agenda(clock: String) = Agenda.of(engine.range(day, day.plusDays(1), ZoneId.of("UTC")).days, LocalDateTime.parse(clock))
    private fun Agenda.texts() = lines.map { "${it.date.dayOfMonth} ${it.time} ${it.title}" }

    @Test
    fun theWidgetShowsWhatIsLeftOfTodayThenTomorrow() {
        engine.create(CalendarItem("trip", ItemKind.Context, "Kyoto", timeMode = TimeMode.AllDay("2026-12-11", "2026-12-14")))
        event("Standup", "2026-12-12T09:00:00Z", "2026-12-12T09:15:00Z")
        event("Review", "2026-12-12T10:00:00Z", "2026-12-12T11:00:00Z")
        event("Done", "2026-12-12T12:00:00Z", "2026-12-12T13:00:00Z", done = true)
        event("Night train", "2026-12-12T22:00:00Z", "2026-12-13T06:00:00Z")
        event("Museum", "2026-12-13T10:00:00Z", "2026-12-13T12:00:00Z")

        val morning = agenda("2026-12-12T10:30:00")
        assertEquals(listOf("12 All day ✦ Kyoto", "12 10:00 Review", "12 22:00 Night train", "13 10:00 Museum"), morning.texts())
        assertEquals(LocalDateTime.parse("2026-12-12T11:00:00"), morning.nextChange)

        val evening = agenda("2026-12-12T23:00:00")
        assertEquals(listOf("12 All day ✦ Kyoto", "12 22:00 Night train", "13 10:00 Museum"), evening.texts())
        assertEquals(LocalDateTime.parse("2026-12-13T00:00:00"), evening.nextChange)
    }
}
