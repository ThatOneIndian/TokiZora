package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.LayerSubscription
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.Countdown
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.awayText
import app.hoshizora.tokizora.core.countdownText
import app.hoshizora.tokizora.core.countsDown
import app.hoshizora.tokizora.core.withCountdown
import app.hoshizora.tokizora.model.AlertChoices
import app.hoshizora.tokizora.model.CountdownFace
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.Shortcuts
import java.time.LocalDate
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private val zone = ZoneId.of("UTC")
    private val today = LocalDate.now(zone)

    private fun trip(id: String, from: Long, to: Long, countdown: Boolean? = null) = CalendarItem(
        id, kind = ItemKind.Context, title = id, countdown = countdown,
        timeMode = TimeMode.AllDay(today.plusDays(from).toString(), today.plusDays(to).toString()),
    )

    @Test
    fun countdownsSayTodayTomorrowAndHowManyDays() {
        assertEquals(null, countdownText(-1))
        assertEquals("Today", countdownText(0))
        assertEquals("Tomorrow", countdownText(1))
        assertEquals("in 2 days", countdownText(2))
        assertEquals("in 12 days", countdownText(12))
    }

    @Test
    fun theSwitchStoresNothingWhenItIsWhatWouldHappenAnyway() {
        val trip = trip("t", 5, 8)
        val event = CalendarItem("e", title = "Exam")
        assertTrue(trip.countsDown)
        assertFalse(event.countsDown)
        assertEquals(null, trip.withCountdown(true).countdown)
        assertEquals(false, trip.withCountdown(false).countdown)
        assertFalse(trip.withCountdown(false).countsDown)
        assertEquals(true, event.withCountdown(true).countdown)
        assertEquals(null, event.withCountdown(true).withCountdown(false).countdown)
    }

    @Test
    fun theSwitchIsHiddenForWhatRepeatsEveryDayAndForWhatHasNoDate() {
        fun draft(item: CalendarItem) = ItemDraft.of(item, isNew = true, zone = zone)
        val event = CalendarItem("e", title = "Exam", timeMode = TimeMode.FixedUtc("2027-01-05T09:00:00Z", "2027-01-05T10:00:00Z"))
        assertTrue(draft(event).canCountDown)
        assertTrue(draft(event.copy(rrule = "FREQ=WEEKLY")).canCountDown)
        assertTrue(draft(event.copy(rrule = "FREQ=DAILY;INTERVAL=2")).canCountDown)
        assertTrue(draft(event.copy(rrule = "FREQ=DAILY;BYDAY=MO,TU")).canCountDown)
        assertFalse(draft(event.copy(rrule = "FREQ=DAILY")).canCountDown)
        assertFalse(draft(event.copy(rrule = "FREQ=DAILY;INTERVAL=1")).canCountDown)
        assertFalse(draft(CalendarItem("t", kind = ItemKind.Task, title = "Pack")).canCountDown)
    }

    @Test
    fun aTripPlanSaysHowFarAwayItIsUnlessTheCountdownIsOff() {
        val store = store()
        assertTrue(store.save(trip("far", 12, 14)))
        assertTrue(store.save(trip("near", 1, 2)))
        assertTrue(store.save(trip("quiet", 3, 4, countdown = false)))
        assertEquals("3 days · starts in 12 days", store.tripPlan("far")!!.summary.substringBefore(" · 3 days still"))
        assertEquals("2 days · starts tomorrow", store.tripPlan("near")!!.summary.substringBefore(" · 2 days still"))
        assertEquals("2 days · 2 days still open", store.tripPlan("quiet")!!.summary)
    }

    @Test
    fun theBannerOfATripAheadSaysHowFarAway() {
        assertEquals("in 12 days", trip("t", 12, 14).awayText(today, zone))
        assertEquals("Tomorrow", trip("t", 1, 3).awayText(today, zone))
        assertEquals(null, trip("t", 0, 3).awayText(today, zone))
        assertEquals(null, trip("t", -2, 3).awayText(today, zone))
        assertEquals(null, trip("t", 5, 8, countdown = false).awayText(today, zone))
        assertEquals("in 5 days", CalendarItem("e", title = "Exam", countdown = true, timeMode = TimeMode.FixedUtc("${today.plusDays(5)}T09:00:00Z", "${today.plusDays(5)}T10:00:00Z")).awayText(today, zone))
    }

    @Test
    fun theWidgetShowsTheFirstCountdownAsANumberOrAWord() {
        val engine = Engine()
        engine.create(trip("later", 20, 22))
        engine.create(trip("soon", 4, 6))
        engine.create(CalendarItem("exam", title = "Exam", countdown = true, timeMode = TimeMode.AllDay(today.plusDays(9).toString(), today.plusDays(9).toString())))
        engine.create(CalendarItem("plain", title = "Lunch", timeMode = TimeMode.AllDay(today.plusDays(1).toString(), today.plusDays(1).toString())))
        val all = engine.countdowns(zone)
        assertEquals(listOf("soon", "Exam", "later"), all.map { it.item.title })
        val face = CountdownFace.of(all.first(), today)
        assertEquals("4", face.big)
        assertEquals("days", face.unit)
        assertEquals("soon", face.title)
        assertEquals("4 days until soon", face.spoken)

        fun at(days: Int) = CountdownFace.of(Countdown(CalendarItem("x", title = "Kyoto"), today.plusDays(days.toLong()).toString(), days, ""), today)
        assertEquals("Today", at(0).big)
        assertEquals(null, at(0).unit)
        assertEquals("Tomorrow", at(1).big)
        assertEquals("Kyoto, tomorrow", at(1).spoken)
        // A widget that was not redrawn at midnight does not show a trip that has begun.
        assertEquals(null, at(-1).big)
        val empty = CountdownFace.of(null, today)
        assertEquals(null, empty.big)
        assertEquals("Nothing to count down to", empty.title)
        // The days come from the date, not from the stored number.
        assertEquals("3", CountdownFace.of(Countdown(CalendarItem("x", title = "Kyoto"), today.plusDays(3).toString(), 99, ""), today).big)
    }

    @Test
    fun sharedTextBecomesOneTidyLineOfAtMost300Characters() {
        assertEquals("Dinner with Sam Friday 7pm", Shortcuts.quickAddText("  Dinner with Sam\nFriday 7pm \n"))
        assertEquals("a b c", Shortcuts.quickAddText("a\r\n\r\n  b \n c"))
        assertEquals("", Shortcuts.quickAddText("  \n "))
        assertEquals("", Shortcuts.quickAddText(null, "Subject only"))
        // A bare link comes after the subject; a link inside a sentence, or without a subject, stays as it is.
        assertEquals("Concert tickets https://example.com/e/42", Shortcuts.quickAddText("https://example.com/e/42\n", "Concert tickets"))
        assertEquals("https://example.com/e/42", Shortcuts.quickAddText("https://example.com/e/42", null))
        assertEquals("https://example.com/e/42", Shortcuts.quickAddText("https://example.com/e/42", "  "))
        assertEquals("See https://example.com/e/42", Shortcuts.quickAddText("See https://example.com/e/42", "Concert"))
        val long = "x".repeat(400)
        assertEquals(300, Shortcuts.quickAddText(long).length)
        assertEquals(300, Shortcuts.quickAddText("https://example.com/" + "y".repeat(400), "Tickets").length)
        assertTrue(Shortcuts.quickAddText("https://example.com/" + "y".repeat(400), "Tickets").startsWith("Tickets https://"))
        // Cut where the text is, with no space left hanging.
        assertEquals("a".repeat(299), Shortcuts.quickAddText("a".repeat(299) + " b"))
    }
}
