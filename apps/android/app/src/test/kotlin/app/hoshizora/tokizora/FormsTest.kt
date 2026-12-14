package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.LayerSubscription
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AlertChoices
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** The form-side features of section 2: free times as text, alerts per calendar, countdowns, shortcuts, templates. */
class FormsTest {
    @get:Rule val folder = TemporaryFolder()
    private fun store() = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json"))).also { it.settings.fixedZone = "UTC" }

    @Test
    fun freeTimesAreTextForEveryResultShown() {
        val store = store()
        val times = store.findTime(FindTimeOptions(days = 14, weekdaysOnly = false))
        val text = store.freeTimesText(times)!!
        assertTrue(text, times.first().startLabel in text)
        assertEquals(null, store.freeTimesText(emptyList()))
        // A second zone adds its hours to the text.
        val other = store.freeTimesText(store.findTime(FindTimeOptions(days = 14, otherTz = "America/New_York")), "America/New_York")!!
        assertTrue(other, " ET)" in other)
        assertNull(store.toast)
    }

    @Test
    fun theFirstAlertChoiceSaysWhoseNoticeApplies() {
        assertEquals("As in Settings: 5 min before", AlertChoices.inherited("Work", null, 5))
        assertEquals("As in Settings: on time", AlertChoices.inherited("Work", null, 0))
        assertEquals("As in Work: 30 min before", AlertChoices.inherited("Work", 30, 5))
        assertEquals("As in Work: no alert", AlertChoices.inherited("Work", -1, 5))
        assertEquals("As in Work: 1 hour before", AlertChoices.inherited("Work", 60, 5))
        assertEquals("As in Work: 2 days before", AlertChoices.inherited("Work", 2880, 5))
        assertEquals("As in Work: 1 week before", AlertChoices.inherited("Work", 10080, 5))
        assertEquals("As in Work: 45 min before", AlertChoices.inherited("Work", 45, 5))
    }

    @Test
    fun bothFormsOfferTheSameChoices() {
        val plain = AlertChoices.options(null, "As in Settings")
        assertEquals("As in Settings", plain.first().second)
        assertEquals(null, plain.first().first)
        assertEquals(listOf(-1, 0, 5, 15, 30, 60, 120, 1440, 2880, 10080), plain.drop(1).map { it.first })
        // A value from an import stays visible as it is.
        assertEquals(40 to "Custom", AlertChoices.options(40, "x").last())
    }

    @Test
    fun anEventIsAnnouncedByItsCalendarAndTheNoticeSurvivesRenamingAndHiding() {
        val zone = ZoneId.of("UTC")
        val start = Instant.now().plus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS)
        fun event(calendar: String, id: String, lead: Int? = null) = CalendarItem(
            id, title = id, calendarId = calendar, alertLeadMin = lead,
            timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(3600).toString()),
        )
        fun Engine.fire(id: String) = alerts(zone, 5, 5).firstOrNull { it.occurrenceId == id }?.let { start.toEpochMilli() - it.fireAtMs }

        val engine = Engine()
        engine.saveLayer(Layer("work", "Work", subscription = LayerSubscription(showOnHome = true, muted = false, alertLeadMin = 30)))
        engine.saveLayer(Layer("quiet", "Quiet", subscription = LayerSubscription(showOnHome = true, muted = false, alertLeadMin = -1)))
        engine.saveLayer(Layer("plain", "Plain"))
        engine.create(event("work", "a"))
        engine.create(event("work", "own", lead = 10))
        engine.create(event("quiet", "q"))
        engine.create(event("plain", "p"))
        assertEquals(30 * 60_000L, engine.fire("a"))
        assertEquals(10 * 60_000L, engine.fire("own"))
        assertEquals(null, engine.fire("q"))
        assertEquals(5 * 60_000L, engine.fire("p"))

        // Through the store: the notice is saved with the name and colour, in one undo step.
        val store = store()
        assertTrue(store.saveCalendar(null, "Work", "#7C9EF8", alertLead = 30))
        var work = store.calendars.single { it.layer.displayName == "Work" }.layer
        assertEquals(30, work.subscription.alertLeadMin)
        assertEquals("Create calendar \"Work\"", store.toast?.text)
        store.undo()
        assertTrue(store.calendars.none { it.layer.displayName == "Work" })
        store.redo()
        work = store.calendars.single { it.layer.displayName == "Work" }.layer
        assertTrue(store.saveCalendar(work, "Office", "#E684A7"))
        work = store.calendars.single { it.layer.displayName == "Office" }.layer
        assertEquals(30, work.subscription.alertLeadMin)
        assertTrue(store.setShown(work, false))
        assertEquals(30, store.layer(work.id)?.subscription?.alertLeadMin)
        // Changing it later, and back to the Settings value.
        assertTrue(store.saveCalendar(work, "Office", "#E684A7", alertLead = null))
        assertEquals(null, store.layer(work.id)?.subscription?.alertLeadMin)
    }
}
