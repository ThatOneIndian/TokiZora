package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Bucket
import app.hoshizora.tokizora.core.BucketSpan
import app.hoshizora.tokizora.core.DayNote
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.LayerSubscription
import app.hoshizora.tokizora.core.OpenTime
import app.hoshizora.tokizora.core.TrashLine
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.core.whenText
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.When
import app.hoshizora.tokizora.ui.GridScale
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val la = ZoneId.of("America/Los_Angeles")
private val tokyo = ZoneId.of("Asia/Tokyo")

class ModelTest {
    private val quiet = Engine.QuietConfig(collapsed = true, pxPerHour = 64.0, seamPx = 36.0)

    private fun event(title: String, start: String, end: String) =
        CalendarItem(title, title = title, timeMode = TimeMode.FixedUtc(start, end))

    /** An edit sends the whole item back, so a field Kotlin does not know would be erased. */
    @Test
    fun everyEngineFieldSurvivesAKotlinEdit() {
        val snapshot = """
            {"version":1,"items":[{"id":"a","calendarId":"work","externalId":"ext","icalUid":"uid","kind":"event","title":"T",
            "notes":"n","location":"l","timeMode":{"kind":"fixedUtc","startUtc":"2026-12-12T17:00:00Z","endUtc":"2026-12-12T18:00:00Z"},
            "buffers":{"prepMin":1,"travelMin":2,"recoveryMin":3},"rrule":"FREQ=DAILY","recurrenceMasterId":null,"originalStartUtc":null,
            "isCancelled":false,"isCompleted":true,"checklist":[{"id":"c","label":"x","done":true}],"colorHex":"#E684A7","syncState":"localOnly",
            "importSource":{"uid":"u","recurrenceId":"r","calendarName":"Cal","importId":"i"},"alertLeadMin":60,"originTz":"Asia/Tokyo","recurrenceTzMode":"followCurrent",
            "countdown":false,"isTentative":true,"isFlexible":true,"isUrgent":true,"bucket":null,"completedAt":"2026-12-12T18:05:00Z",
            "repeatAfterDays":null,"startYear":2001,"tripId":"trip","tripRole":"transit","zones":["America/Los_Angeles","Asia/Tokyo"]}]}
        """
        fun Engine.fields(): JsonObject = Json.parseToJsonElement(snapshot()).jsonObject.getValue("items").jsonArray.first().jsonObject
        val engine = Engine.fromSnapshot(snapshot)
        val before = engine.fields()
        assertEquals("CalendarItem gained a field: add it to Models.kt", 31, before.size)
        engine.update(engine.item("a")!!)
        assertEquals(before, engine.fields())
    }

    /** Fields that only something without a date can have. */
    @Test
    fun bucketsAndRepeatAfterDoneSurviveAKotlinEdit() {
        val engine = Engine()
        engine.create(CalendarItem("t", ItemKind.Task, "Filter", bucket = Bucket(BucketSpan.Month, "2026-12-13"), repeatAfterDays = 14))
        val before = engine.snapshot()
        engine.update(engine.item("t")!!.also { assertEquals(BucketSpan.Month to 14, it.bucket?.span to it.repeatAfterDays) })
        assertEquals(before, engine.snapshot())
    }

    /** Templates, day notes, the trash, a calendar's alert and the newer preferences come back with the saved calendar. */
    @Test
    fun theNewerPartsOfTheCalendarAreSaved() {
        val engine = Engine()
        val call = CalendarItem("call", title = "Call", timeMode = TimeMode.FixedUtc("2026-12-14T17:00:00Z", "2026-12-14T17:30:00Z"))
        engine.create(call)
        engine.saveLayer(Layer("work", "Work"))
        engine.subscribe("work", LayerSubscription(showOnHome = true, muted = false, alertLeadMin = 30))
        val template = engine.template(call).copy(id = "t1", isUrgent = true, checklist = listOf("Agenda"), location = "Room 2", notes = "Weekly", alertLeadMin = 10, colorHex = "#7C9EF8")
        engine.saveTemplate(template)
        val note = DayNote("n1", "2026-12-14", "Car battery replaced")
        engine.saveDayNote(note)
        engine.delete("call")
        engine.editPreferences { it.copy(skyCity = "tokyo", goldenAboveHorizon = true, showEveryCopy = true) }

        val again = Engine.fromSnapshot(engine.snapshot())
        assertEquals(engine.snapshot(), again.snapshot())
        assertEquals(listOf(template), again.templates())
        assertEquals(30, again.layers().single { it.id == "work" }.subscription.alertLeadMin)
        assertEquals(listOf(note), again.day(LocalDate.parse("2026-12-14"), la, quiet).dayNotes)
        assertEquals("tokyo", again.preferences().skyCity)
        // The trash holds the whole item.
        val line = again.trash().single()
        assertEquals("Call" to TrashLine.Kind.Item, line.title to line.kind)
        again.restoreFromTrash(line.id)
        assertEquals("Call", again.item("call")?.title)
        assertEquals(emptyList<TrashLine>(), again.trash())
        // A calendar that is renamed or hidden keeps its alert.
        val work = again.layers().single { it.id == "work" }
        again.saveLayer(work.copy(name = "Office"))
        again.subscribe("work", work.subscription.copy(showOnHome = false))
        assertEquals(30, again.layers().single { it.id == "work" }.subscription.alertLeadMin)
    }

    /** Every request of the newer features is understood on both sides. */
    @Test
    fun theNewerRequestsAnswer() {
        val engine = Engine()
        val day = LocalDate.parse("2026-12-14")
        engine.create(CalendarItem("trip", ItemKind.Context, "Kyoto", TimeMode.AllDay("2030-12-14", "2030-12-18")))
        assertEquals(listOf("trip"), engine.countdowns(la).map { it.item.id })
        val tokyoCity = engine.cities().single { it.id == "tokyo" }
        val sky = engine.sky(day, day, tokyoCity.id).single()
        assertTrue(sky.sunriseLabel != null && sky.bands.isNotEmpty() && sky.moon.lit in 0.0..1.0)
        assertEquals(97, engine.skyLight(day, la).size)
        assertTrue(engine.taskBuckets(la).someday.isEmpty())
        assertEquals("Kyoto", engine.searchLog("kyoto", la).upcoming.single().title)
        assertEquals(365, engine.year(2030, la).days.size)
        assertEquals("trip", engine.year(2030, la, listOf("local")).bars.single().itemId)
        assertEquals(0, engine.insights(day, day.plusDays(6), la).totalMin)
        assertTrue(engine.tripText("trip", la, isMarkdown = true).fileName.endsWith(".md"))
        assertEquals("Nothing left to move today.", engine.runLate(day.atTime(9, 0), 15, la).summary)
        val copy = engine.duplicateTo(engine.item("trip")!!, day, null, la)
        assertEquals(TimeMode.AllDay("2026-12-14", "2026-12-18"), copy.timeMode)
        assertEquals(0, engine.purgeTrash())
        val open = OpenTime("2026-12-14", "2026-12-14T17:00:00Z", "2026-12-14T18:00:00Z", "09:00", "10:00")
        assertTrue(engine.formatSlots(listOf(open), la, "Asia/Tokyo").contains("09:00"))
    }

    @Test
    fun quickAddParsesAndTheGridMatchesTheEngine() {
        val engine = Engine()
        val parsed = engine.parse("Dentist 2pm 1h +25m drive", LocalDateTime.parse("2026-12-12T09:00:00"), la)
        assertEquals("Dentist", parsed.draft.title)
        assertEquals(25, parsed.draft.buffers.travelMin)
        engine.save(parsed.draft)
        val day = engine.day(LocalDate.parse("2026-12-12"), la, quiet)
        assertEquals(listOf("14:00"), day.timedItems.map { it.startLabel })
        val scale = GridScale(day.quietHours, 64.0)
        assertEquals(day.timedItems[0].coreSpan.topPx, scale.y(14 * 60), 0.01)
        assertEquals(14 * 60, scale.minute(scale.y(14 * 60) + 1))
        assertEquals(6 * 60, scale.minute(10.0))

        // Dragging: whole quarter hours, both ways, at least one, and never into the folded hours.
        fun drag(from: Int, to: Int) = scale.span(scale.y(from), scale.y(to))
        assertEquals(840..930, drag(842, 927))
        assertEquals(840..930, drag(927, 842))
        assertEquals(1425..1440, drag(1440, 1440))
        assertEquals(360..480, drag(480, 100))
        assertEquals(840..900, scale.holdSpan(scale.y(847)))
        val open = GridScale(day.quietHours.copy(collapsed = false), 64.0)
        assertEquals(90..480, open.span(open.y(480), open.y(100)))
    }

    @Test
    fun editingAndDeletingOneOccurrenceLeavesTheSeries() {
        val engine = Engine()
        engine.save(event("Standup", "2026-12-07T17:00:00Z", "2026-12-07T17:30:00Z").copy(rrule = "FREQ=DAILY", originTz = la.id))
        fun occurrence(day: Int) = engine.day(LocalDate.of(2026, 12, day), la, quiet).timedItems.firstOrNull()?.item
        engine.save(occurrence(9)!!.copy(title = "Standup (moved)"))
        assertEquals("Standup (moved)", occurrence(9)?.title)
        assertEquals("Standup", occurrence(10)?.title)

        engine.remove(occurrence(9)!!)
        engine.remove(occurrence(10)!!)
        assertNull("deleting an edited occurrence must not bring the original back", occurrence(9))
        assertNull(occurrence(10))
        assertEquals("Standup", occurrence(11)?.title)
    }

    @Test
    fun draggingAnEventSnapsAndStopsAtQuietHours() {
        val engine = Engine()
        engine.save(event("Lunch", "2026-12-12T20:10:00Z", "2026-12-12T21:10:00Z"))
        val day = engine.day(LocalDate.parse("2026-12-12"), la, quiet)
        val (scale, lunch) = GridScale(day.quietHours, 64.0) to day.timedItems[0]
        assertTrue(scale.move(lunch, scale.y(12 * 60 + 13)).isUnchanged)
        val later = scale.move(lunch, scale.y(13 * 60 + 20))
        assertEquals(listOf(795, 855, 65, 0), listOf(later.start, later.end, later.minutes, later.lengthDelta))
        assertEquals("13:15–14:15", later.label(false))
        assertEquals("1:15 PM–2:15 PM", later.label(true))
        assertEquals(6 * 60, scale.move(lunch, 0.0).start)
        assertEquals("23:45–00:45", scale.move(lunch, 5000.0).label(false))
        assertEquals("11:45 PM–12:45 AM", scale.move(lunch, 5000.0).label(true))
        assertEquals(50, scale.resize(lunch, scale.y(14 * 60 + 2)).lengthDelta)
        assertEquals(12 * 60 + 25, scale.resize(lunch, 0.0).end)
        assertEquals(TimeMode.FixedUtc("2026-12-12T21:15:00Z", "2026-12-12T21:45:00Z"), engine.adjusted(lunch.item.timeMode, la, 65, -30))
        assertFalse("the same time on another day is a move", scale.move(lunch, scale.y(12 * 60 + 10)).copy(days = 1).isUnchanged)
        // Across the change to summer time the clock stays the same.
        assertEquals(
            TimeMode.FixedUtc("2026-03-08T16:00:00Z", "2026-03-08T17:00:00Z"),
            engine.adjusted(TimeMode.FixedUtc("2026-03-07T17:00:00Z", "2026-03-07T18:00:00Z"), la, 0, 0, days = 1),
        )
    }

    @Test
    fun savingAnOccurrenceAsksOnlyWhatMakesSense() {
        val base = event("Standup", "2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z")
            .copy(rrule = "FREQ=DAILY", recurrenceMasterId = "s", originalStartUtc = "2026-12-12T17:00:00Z")
        val draft = ItemDraft.of(base, isNew = false, zone = la)
        fun choices(item: CalendarItem) = SeriesScope.choices(draft.original, draft.copy(item = item).build())
        assertEquals(emptyList<SeriesScope>(), choices(base))
        assertEquals(listOf(SeriesScope.One), choices(base.copy(isCompleted = true)))
        assertEquals(SeriesScope.entries.toList(), choices(base.copy(title = "Sync")))
        assertEquals(listOf(SeriesScope.Following), choices(base.copy(rrule = null)))
        assertEquals(listOf(SeriesScope.Following, SeriesScope.All), choices(base.copy(rrule = "FREQ=WEEKLY")))
    }

    @Test
    fun draftsRoundTripAndKeepTheClockTimeWhenSwitching() {
        val modes = listOf(
            TimeMode.FixedUtc("2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z"),
            // The second 01:30 of the night clocks go back.
            TimeMode.FixedUtc("2026-11-01T09:30:00Z", "2026-11-01T10:30:00Z"),
            // 02:30 does not exist in Los Angeles on this day; floating time must survive anyway.
            TimeMode.FloatingLocal("2027-03-14T02:30:00", "2027-03-14T03:30:00", "Asia/Tokyo"),
            TimeMode.AllDay("2026-12-12", "2026-12-14"),
            TimeMode.Unscheduled,
        )
        for (mode in modes) {
            assertEquals(mode, ItemDraft.of(CalendarItem("x", title = "x", timeMode = mode), isNew = false, zone = la).build().timeMode)
        }
        val fixed = ItemDraft.of(event("x", "2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z"), isNew = false, zone = la)
        val floating = fixed.withMode(When.Floating)
        assertEquals(TimeMode.FloatingLocal("2026-12-12T09:00:00", "2026-12-12T10:00:00", la.id), floating.build().timeMode)
        assertEquals(fixed.build().timeMode, floating.withMode(When.Fixed).build().timeMode)
    }

    @Test
    fun movingTheStartKeepsTheLengthAndRepeatsGetAHomeZone() {
        var draft = ItemDraft.of(event("x", "2026-12-12T17:00:00Z", "2026-12-12T18:30:00Z"), isNew = true, zone = tokyo)
        draft = draft.withStart(draft.start.plusHours(2)).let { it.copy(item = it.item.copy(rrule = "FREQ=WEEKLY")) }
        assertEquals(TimeMode.FixedUtc("2026-12-12T19:00:00Z", "2026-12-12T20:30:00Z"), draft.build().timeMode)
        assertEquals("Asia/Tokyo", draft.build().originTz)
        assertNull(draft.problem)
        assertNotNull(draft.copy(end = draft.start.minusMinutes(5)).problem)
        assertNotNull(draft.copy(item = draft.item.copy(title = "  ")).problem)
    }

    @Test
    fun datesReadTheWayPeopleWriteThem() {
        assertEquals(LocalDate.parse("2026-12-07"), LocalDate.parse("2026-12-13").weekStart(WeekStart.Monday))
        assertEquals(LocalDate.parse("2026-12-07"), LocalDate.parse("2026-12-07").weekStart(WeekStart.Monday))
        assertEquals(LocalDate.parse("2026-12-13"), LocalDate.parse("2026-12-13").weekStart(WeekStart.Sunday))
        assertEquals(LocalDate.parse("2026-12-12"), LocalDate.parse("2026-12-13").weekStart(WeekStart.Saturday))
        val late = event("Late call", "2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z")
        assertEquals(LocalDate.parse("2026-12-12"), late.firstDay(la))
        assertEquals(LocalDate.parse("2026-12-13"), late.firstDay(tokyo))
        assertEquals("Sat, Dec 12 · 09:00–10:00", late.whenText(la, hour12 = false))
        assertEquals("Sat, Dec 12 · 9:00 AM–10:00 AM", late.whenText(la, hour12 = true))
    }
}
