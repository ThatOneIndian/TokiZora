package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.TimeZone
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.isMovable
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.withMovable
import app.hoshizora.tokizora.ui.bannerLook
import app.hoshizora.tokizora.ui.cardLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.TemporaryFolder

/** The form-side features of the second list: tentative, running late, after it is done, buckets, alarms, copies, trash. */
class FormsTwoTest {
    @get:Rule val folder = TemporaryFolder()

    /** The core counts "days after it is done" from the phone's day, so the phone is put in the view zone, whatever the machine's is. */
    @get:Rule val deviceZone = object : ExternalResource() {
        private val machine = TimeZone.getDefault()
        override fun before() = TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        override fun after() = TimeZone.setDefault(machine)
    }

    @Test
    fun aTentativeCardIsSofterAndDashedInBothThemes() {
        for (dark in listOf(true, false)) {
            val plain = cardLook(dark, isTentative = false)
            val tentative = cardLook(dark, isTentative = true)
            assertFalse(plain.isDashed)
            assertTrue(tentative.isDashed)
            assertTrue(tentative.fill < plain.fill)
        }
        assertTrue(bannerLook(true).fill < bannerLook(false).fill)
        assertTrue(bannerLook(true).isDashed)
    }

    @Test
    fun aTentativeTitleEndsInAQuestionMark() {
        assertEquals("Lunch ?", CalendarItem("a", title = "Lunch", isTentative = true).markedTitle)
        assertEquals("Lunch", CalendarItem("a", title = "Lunch").markedTitle)
        assertEquals("25th Birthday ?", CalendarItem("a", title = "Birthday", displayTitle = "25th Birthday", isTentative = true).markedTitle)
    }

    @Test
    fun tasksMoveWhenLateAndEventsDoNotUnlessChosen() {
        val event = CalendarItem("e", kind = ItemKind.Event)
        val task = CalendarItem("t", kind = ItemKind.Task)
        assertFalse(event.isMovable)
        assertTrue(task.isMovable)
        assertTrue(event.withMovable(true).isMovable)
        assertFalse(task.withMovable(false).isMovable)
        // Back to what it would be anyway: nothing is kept.
        assertNull(event.withMovable(true).withMovable(false).isFlexible)
        assertNull(task.withMovable(false).withMovable(true).isFlexible)
        assertEquals(true, event.withMovable(true).isFlexible)
        assertEquals(false, task.withMovable(false).isFlexible)
    }

    private fun store() = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json"))).also { it.settings.fixedZone = "UTC" }
    private val zone = ZoneId.of("UTC")

    @Test
    fun tickingOffATaskThatComesBackSaysWhenAndOneUndoTakesBothBack() {
        val store = store()
        val today = LocalDate.now(zone)
        val start = today.atTime(10, 0).toInstant(ZoneOffset.UTC)
        assertTrue(store.save(CalendarItem("water", kind = ItemKind.Task, title = "Water plants", repeatAfterDays = 7,
            timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(1800).toString()))))
        assertTrue(store.toggleDone(store.stored("water")!!))
        assertEquals("Next: ${today.plusDays(7).text("MMM d")}", store.toast?.text)
        assertEquals(CalendarStore.ToastAction.Undo, store.toast?.action)
        assertEquals(true, store.stored("water")!!.isCompleted)
        assertEquals(false, store.stored("water~2")!!.isCompleted)
        store.undo()
        assertNull(store.stored("water~2"))
        assertEquals(false, store.stored("water")!!.isCompleted)
    }

    @Test
    fun anUndatedTaskThatComesBackNamesTheDayItWaitsFor() {
        val store = store()
        assertTrue(store.save(CalendarItem("bins", kind = ItemKind.Task, title = "Bins", repeatAfterDays = 3)))
        assertTrue(store.toggleDone(store.stored("bins")!!))
        assertEquals("Next: ${LocalDate.now(zone).plusDays(3).text("MMM d")}", store.toast?.text)
    }

    @Test
    fun tickingOffAnOrdinaryTaskKeepsTheCoresNote() {
        val store = store()
        assertTrue(store.save(CalendarItem("plain", kind = ItemKind.Task, title = "Plain")))
        assertTrue(store.toggleDone(store.stored("plain")!!))
        assertFalse(store.toast!!.text.startsWith("Next"))
    }

    private fun draft(item: CalendarItem) = ItemDraft.of(item, isNew = true, zone = zone)

    @Test
    fun theDaysAfterAreAWholeNumberFromOneToThreeHundredSixtyFive() {
        val task = draft(CalendarItem("t", kind = ItemKind.Task, title = "Task")).repeatAfter(true)
        assertEquals("7", task.afterDaysText)
        assertEquals(7, task.build().repeatAfterDays)
        assertNull(task.build().rrule)
        assertEquals(30, task.copy(afterDaysText = "30").build().repeatAfterDays)
        for (bad in listOf("", "0", "366")) assertEquals("Days must be from 1 to 365.", task.copy(afterDaysText = bad).problem)
        // Another repeat clears it, an event has no such choice.
        assertNull(task.repeatAfter(false).build().repeatAfterDays)
        assertTrue(task.canRepeatAfter)
        assertFalse(draft(CalendarItem("e", title = "Event")).canRepeatAfter)
    }

    @Test
    fun theYearItCountsFromIsKeptOnlyForYearlyItems() {
        val day = LocalDate.now(zone)
        val birthday = CalendarItem("b", title = "Mom’s Birthday", rrule = "FREQ=YEARLY", timeMode = TimeMode.AllDay(day.toString(), day.toString()))
        val form = draft(birthday)
        assertTrue(form.isYearly)
        assertNull(form.build().startYear)
        assertEquals(1966, form.copy(startYearText = "1966").build().startYear)
        assertNull(form.copy(startYearText = "").problem)
        assertEquals("Counts from needs a year from 1800 to ${day.year}.", form.copy(startYearText = "1799").problem)
        assertEquals("Counts from needs a year from 1800 to ${day.year}.", form.copy(startYearText = "${day.year + 1}").problem)
        assertNull(form.copy(startYearText = "${day.year}").problem)
        // Not yearly any more: the year is dropped.
        assertNull(form.copy(item = birthday.copy(rrule = "FREQ=WEEKLY"), startYearText = "1966").build().startYear)
    }
}
