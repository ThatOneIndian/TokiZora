package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TrashLine
import app.hoshizora.tokizora.model.Trash
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.placed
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

    @Test
    fun taskSectionsSortWhatWaitsAndFoldedOnesAreRemembered() {
        val store = store()
        assertEquals(setOf("Later"), store.settings.foldedTodo)
        store.settings.foldedTodo = emptySet()
        assertEquals(emptySet<String>(), store.settings.foldedTodo)
        assertTrue(store.save(CalendarItem("a", kind = ItemKind.Task, title = "A")))
        assertTrue(store.save(CalendarItem("b", kind = ItemKind.Task, title = "B", bucket = TaskSection.ThisWeek.bucket(LocalDate.now(zone)))))
        assertTrue(store.save(CalendarItem("c", kind = ItemKind.Task, title = "C", bucket = TaskSection.ThisMonth.bucket(LocalDate.now(zone)))))
        assertTrue(store.save(CalendarItem("d", kind = ItemKind.Task, title = "D", bucket = TaskSection.ThisMonth.bucket(LocalDate.now(zone).plusMonths(2)))))
        assertEquals(TaskSection.Someday, store.sectionOf("a"))
        assertEquals(TaskSection.ThisWeek, store.sectionOf("b"))
        assertEquals(TaskSection.ThisMonth, store.sectionOf("c"))
        assertEquals(TaskSection.Later, store.sectionOf("d"))
        assertTrue(store.moveTo(store.stored("a")!!, TaskSection.ThisWeek))
        assertEquals(TaskSection.ThisWeek, store.sectionOf("a"))
        assertTrue(store.moveTo(store.stored("a")!!, TaskSection.Someday))
        assertEquals(TaskSection.Someday, store.sectionOf("a"))
        assertFalse(TaskSection.Later.canChoose)
    }

    @Test
    fun quickAddFromASectionPutsWhatHasNoDayThereAndLetsATypedDayWin() {
        val store = store()
        val today = LocalDate.now(zone)
        fun made(text: String, section: TaskSection?) = placed(store.parse(text)!!, section, today)

        val week = made("Call the bank", TaskSection.ThisWeek)
        assertEquals(TimeMode.Unscheduled, week.timeMode)
        assertEquals(TaskSection.ThisWeek, TaskSection.of(week.bucket))
        assertEquals(ItemKind.Task, week.kind)
        assertEquals(TaskSection.ThisMonth, TaskSection.of(made("Call the bank", TaskSection.ThisMonth).bucket))
        val someday = made("Call the bank", TaskSection.Someday)
        assertEquals(TimeMode.Unscheduled, someday.timeMode)
        assertNull(someday.bucket)
        // A typed day wins, and so does the core's own "this week".
        assertTrue(made("Call the bank tomorrow 3pm", TaskSection.ThisWeek).timeMode is TimeMode.FixedUtc)
        assertEquals(TaskSection.ThisMonth, TaskSection.of(made("Call the bank this month", TaskSection.ThisWeek).bucket))
        // Without a section nothing changes.
        assertTrue(made("Call the bank", null).timeMode is TimeMode.FixedUtc)
    }

    /** What is called Dentist in the coming week. */
    private fun CalendarStore.dentists() =
        range(LocalDate.now(zone), LocalDate.now(zone).plusDays(7))!!.days.flatMap { day -> day.timedItems.map { it.item } }.filter { it.title == "Dentist" }

    @Test
    fun duplicateToSavesACopyOnTheChosenDayAtItsClockTimeWithOneUndo() {
        val store = store()
        val day = LocalDate.now(zone).plusDays(3)
        val start = LocalDate.now(zone).plusDays(1).atTime(9, 30).atZone(zone).toInstant()
        val item = CalendarItem("a", title = "Dentist", timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(1800).toString()))
        assertTrue(store.save(item))
        assertTrue(store.duplicateTo(store.stored("a")!!, day, 9 * 60 + 30))
        val copy = store.dentists().single { it.id != "a" }
        val at = (copy.timeMode as TimeMode.FixedUtc).startUtc
        assertEquals("$day" + "T09:30", java.time.Instant.parse(at).atZone(zone).toLocalDateTime().toString())
        assertEquals("Duplicated to ${day.text("EEE, MMM d")}", store.toast!!.text)
        assertTrue(store.undo())
        assertEquals(1, store.dentists().size)
    }

    @Test
    fun aTemplateKeepsItsAlarmChoice() {
        val store = store()
        val made = store.templateFrom(CalendarItem("a", title = "Flight", isUrgent = true, alertLeadMin = 10))!!
        assertTrue(made.isUrgent)
        assertTrue(store.saveTemplate(made.copy(isUrgent = false)))
        assertFalse(store.templates.single().isUrgent)
    }

    @Test
    fun aDeletionSaysItWentToTheTrashAndCanComeBackOrGoForGood() {
        val store = store()
        val start = LocalDate.now(zone).plusDays(1).atTime(9, 30).atZone(zone).toInstant()
        val item = CalendarItem("a", title = "Dentist", timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(1800).toString()))
        assertTrue(store.save(item))
        assertTrue(store.remove(store.stored("a")!!))
        assertEquals("Moved to Trash · Dentist", store.toast!!.text)
        assertTrue(store.dentists().isEmpty())
        val line = store.trash.single()
        assertEquals("Event", Trash.kind(line))
        assertEquals(30, line.daysLeft)
        assertTrue(store.restore(line.id))
        assertEquals(1, store.dentists().size)
        assertTrue(store.trash.isEmpty())
        assertTrue(store.remove(store.stored("a")!!))
        store.deleteForGood(store.trash.single().id)
        assertTrue(store.trash.isEmpty())
        // What went for good is gone after a restart too.
        val again = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json")))
        assertTrue(again.trash.isEmpty())
    }

    @Test
    fun trashWordsAreShortAndPlain() {
        assertEquals("30 days left", Trash.daysLeft(30))
        assertEquals("1 day left", Trash.daysLeft(1))
        assertEquals("Goes today", Trash.daysLeft(0))
        fun line(kind: TrashLine.Kind, count: Int = 0) = TrashLine("t", kind, "x", 0, 5, count)
        assertEquals("Repeating", Trash.kind(line(TrashLine.Kind.Series)))
        assertEquals("One day of a series", Trash.kind(line(TrashLine.Kind.Occurrence)))
        assertEquals("From that day on", Trash.kind(line(TrashLine.Kind.Following)))
        assertEquals("Calendar · 12 items", Trash.kind(line(TrashLine.Kind.Calendar, 12)))
        assertEquals("Day note", Trash.kind(line(TrashLine.Kind.DayNote)))
    }
}
