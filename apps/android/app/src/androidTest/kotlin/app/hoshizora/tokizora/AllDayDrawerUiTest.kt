package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Four all-day items: two show, "+2 more" opens the rest in place, "Show less" closes them. */
@RunWith(AndroidJUnit4::class)
class AllDayDrawerUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theDrawerOpensAndCloses() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "all-day.json").also { it.delete() }))
        val day = store.today.toString()
        for (name in listOf("Alpha", "Bravo", "Charlie", "Delta")) store.save(CalendarItem("id-$name", title = name, timeMode = TimeMode.AllDay(day, day)))
        rule.setContent { Root(store, Screens()) }
        rule.openView("Day")

        rule.onNodeWithText("Bravo").assertExists()
        rule.onNodeWithText("Charlie").assertDoesNotExist()
        rule.onNodeWithText("+2 more").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Delta").assertExists()
        rule.onNodeWithText("Show less").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Delta").assertDoesNotExist()
    }
}
