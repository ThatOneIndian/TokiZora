package app.hoshizora.tokizora

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.filterToOne
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import app.hoshizora.tokizora.ui.Tab
import java.io.File
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val UPRIGHT = "w800dp-h1280dp-port-xhdpi"
private const val ON_ITS_SIDE = "w1280dp-h800dp-land-xhdpi"
private const val PHONE = "w411dp-h891dp-port-xhdpi"

/**
 * The real screens at tablet sizes, without an emulator. Each picture is written to
 * app/build/reports/tablet/ to be looked at; nothing is compared with it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], application = android.app.Application::class)
class TabletTest {
    @get:Rule(order = 0) val folder = TemporaryFolder()
    @get:Rule(order = 1) val rule = createAndroidComposeRule<ComponentActivity>()

    private lateinit var store: CalendarStore
    private lateinit var screens: Screens

    private fun open(tab: Tab, appearance: Appearance = Appearance.Yozora) {
        store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tablet.json")))
        store.settings.appearance = appearance
        val zone = store.settings.viewZone
        val monday = store.today.weekStart(store.weekStart)
        fun event(title: String, day: LocalDate, from: String, to: String, local: Boolean = false, buffers: Buffers = Buffers(), location: String = "") {
            val (start, end) = "${day}T$from:00" to "${day}T$to:00"
            fun utc(text: String) = java.time.LocalDateTime.parse(text).atZone(zone).toInstant().toString()
            val time = if (local) TimeMode.FloatingLocal(start, end) else TimeMode.FixedUtc(utc(start), utc(end))
            assertTrue(store.save(CalendarItem("$title-$day", title = title, timeMode = time, buffers = buffers, location = location)))
        }
        for (i in 0L..4L) event("Team standup", monday.plusDays(i), "09:00", "09:30")
        event("Design sync", monday, "11:00", "12:00", location = "Room 3B")
        event("Customer call", monday.plusDays(2), "10:30", "11:30")
        event("Lunch with Maya", store.today, "12:30", "13:30", local = true, buffers = Buffers(travelMin = 20))
        event("Product review", store.today, "10:00", "11:00", location = "Room 3B")
        event("Gym", store.today, "15:00", "16:00")
        event("Piano lesson", store.today, "17:00", "18:00")
        event("Book club", store.today, "19:00", "20:00")
        assertTrue(store.save(CalendarItem("trip", ItemKind.Context, "Kyoto trip", timeMode = TimeMode.AllDay("${store.today.plusDays(1)}", "${store.today.plusDays(9)}"))))
        assertTrue(store.save(CalendarItem("birthday", title = "Mum’s birthday", timeMode = TimeMode.AllDay("${store.today}", "${store.today}"))))
        val task = CalendarItem("task", ItemKind.Task, "Book tickets", timeMode = TimeMode.Unscheduled)
        assertTrue(store.save(task) && store.moveTo(task, TaskSection.ThisWeek))
        store.toast = null
        screens = Screens { tab }
        rule.setContent { Root(store, screens) }
        rule.waitForIdle()
    }

    private fun count(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size
    private fun day(date: LocalDate) = hasTestTag("month-day") and hasContentDescription(date.text("EEEE, MMMM d") + ",", substring = true)
    private fun tap(matcher: SemanticsMatcher) = rule.onNode(matcher).performSemanticsAction(SemanticsActions.OnClick)

    private fun picture(name: String) {
        rule.waitForIdle()
        val view = rule.activity.window.decorView
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        rule.runOnIdle { view.draw(Canvas(bitmap)) }
        val file = File("build/reports/tablet/$name.png").apply { parentFile!!.mkdirs() }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test @Config(qualifiers = ON_ITS_SIDE)
    fun monthOpensAnEventFromItsTitleAndADayInThePanel() {
        open(Tab.Month)
        rule.onNodeWithTag("side-panel").assertIsDisplayed()
        assertEquals(0, count("small-month-day"))
        picture("month-side")
        val other = store.today.weekStart(store.weekStart).let { if (it == store.today) it.plusDays(1) else it }
        tap(day(other))
        assertEquals(Tab.Month, screens.tab)
        assertEquals(other, store.selectedDay)
        tap(day(other))
        assertEquals(Tab.Day, screens.tab)

        rule.runOnIdle { screens.tab = Tab.Month }
        rule.onAllNodesWithTag("month-item").filterToOne(hasContentDescription("Mum’s birthday", substring = true)).performClick()
        assertEquals("Mum’s birthday", screens.draft?.item?.title)
        picture("form-side")
    }

    @Test @Config(qualifiers = ON_ITS_SIDE)
    fun weekHasSevenDaysArrowsAndAPanelThatCanBeHidden() {
        open(Tab.Week)
        assertEquals(7, count("hour-grid"))
        picture("week-side")
        rule.onNodeWithText("Book tickets").performScrollTo().assertIsDisplayed()
        val start = store.selectedDay
        rule.onNodeWithContentDescription("Next week").performClick()
        rule.waitForIdle()
        assertEquals(start.plusWeeks(1), store.selectedDay)
        rule.onNodeWithText("Today").performClick()
        // The small month chooses a day.
        val first = start.withDayOfMonth(1)
        rule.onAllNodesWithTag("small-month-day").filterToOne(SemanticsMatcher(first.toString()) { node -> node.config[SemanticsProperties.ContentDescription].any { it.split(", ").take(2).joinToString(", ") == first.text("EEEE, MMMM d") } }).performClick()
        rule.waitForIdle()
        assertEquals(first, store.selectedDay)
        rule.onNodeWithTag("panel-toggle").performClick()
        rule.onNodeWithTag("side-panel").assertDoesNotExist()
        assertEquals(false, store.settings.sidePanel)
    }

    @Test @Config(qualifiers = ON_ITS_SIDE)
    fun anEventCanBeDraggedToAnotherDay() {
        open(Tab.Week)
        val column = rule.onAllNodesWithTag("hour-grid")[0].fetchSemanticsNode().size.width.toFloat()
        // Two days on, or back when the week ends before that.
        val days = if (store.today.plusDays(2) < store.today.weekStart(store.weekStart).plusWeeks(1)) 2 else -2
        val id = "Gym-${store.today}"
        fun start() = (store.stored(id)!!.timeMode as TimeMode.FixedUtc).startUtc.let { java.time.Instant.parse(it).atZone(store.settings.viewZone).toLocalDateTime() }
        val before = start()
        val card = rule.onAllNodesWithTag("event-card").filterToOne(hasContentDescription("Gym,", substring = true)).performScrollTo()
        card.performTouchInput {
            down(Offset(width / 2f, 12f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            repeat(4) { moveBy(Offset(column * days / 4, 0f)) }
        }
        rule.onNodeWithTag("landing-time").assertIsDisplayed()
        picture("week-drag")
        card.performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(before.plusDays(days.toLong()), start())
        rule.runOnIdle { store.undo() }
        assertEquals(before, start())
    }

    @Test @Config(qualifiers = ON_ITS_SIDE)
    fun dayAndTheOtherPagesOnItsSide() {
        open(Tab.Day)
        rule.onNodeWithTag("side-panel").assertIsDisplayed()
        rule.onNodeWithTag("panel-day").assertDoesNotExist()
        picture("day-side")
        for (tab in listOf(Tab.Agenda, Tab.Year, Tab.Todo, Tab.Settings)) {
            rule.runOnIdle { screens.tab = tab }
            rule.waitForIdle()
            rule.onNodeWithTag("side-panel").assertDoesNotExist()
            picture("${tab.name.lowercase()}-side")
        }
    }

    @Test @Config(qualifiers = UPRIGHT)
    fun uprightThereIsNoPanelAndADayOpensAtOnce() {
        open(Tab.Month, Appearance.Asazora)
        rule.onNodeWithTag("side-panel").assertDoesNotExist()
        rule.onNodeWithTag("panel-toggle").assertDoesNotExist()
        picture("month-upright")
        rule.runOnIdle { screens.tab = Tab.Week }
        rule.waitForIdle()
        assertEquals(7, count("hour-grid"))
        picture("week-upright")
        rule.runOnIdle { screens.tab = Tab.Month }
        val other = store.today.withDayOfMonth(if (store.today.dayOfMonth == 1) 2 else 1)
        tap(day(other))
        assertEquals(Tab.Day, screens.tab)
        assertEquals(other, store.selectedDay)
    }

    @Test @Config(qualifiers = ON_ITS_SIDE)
    fun aTouchBesideTheFormIsBackAndNeverLosesWords() {
        open(Tab.Week)
        val item = store.stored("birthday")!!
        rule.runOnIdle { screens.edit(item, store) }
        rule.onNodeWithTag("beside-page").performTouchInput { click(Offset(8f, height / 2f)) }
        rule.waitForIdle()
        assertNull(screens.draft)
        rule.runOnIdle {
            screens.edit(item, store)
            screens.change(screens.draft!!.let { it.copy(item = it.item.copy(title = "Changed")) })
        }
        rule.onNodeWithTag("beside-page").performTouchInput { click(Offset(8f, height / 2f)) }
        rule.waitForIdle()
        assertNotNull(screens.draft)
    }

    @Test @Config(qualifiers = PHONE)
    fun aPhoneKeepsItsLayout() {
        open(Tab.Month)
        rule.onNodeWithTag("side-panel").assertDoesNotExist()
        assertEquals(0, count("month-item"))
        picture("month-phone")
        rule.runOnIdle { screens.tab = Tab.Week }
        rule.waitForIdle()
        assertEquals(3, count("hour-grid"))
    }
}
