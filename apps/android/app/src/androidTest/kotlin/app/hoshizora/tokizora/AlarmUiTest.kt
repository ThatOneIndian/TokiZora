package app.hoshizora.tokizora

import android.content.Context
import android.content.Intent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.model.Alarms
import app.hoshizora.tokizora.ui.AlarmActivity
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The screen an alarm opens: it names the event and its two buttons answer it. */
@RunWith(AndroidJUnit4::class)
class AlarmUiTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val alert = EventAlert(
        "flight@1", "flight", "Flight to Osaka", location = "Gate 12", startsAt = "10:40", isFloating = false,
        fireAtMs = 1_000, startMs = 2_000, isUrgent = true,
    )

    @get:Rule val rule = createEmptyComposeRule()

    @Test
    fun theAlarmShowsTheEventAndSnoozeKeepsItForFiveMinutes() {
        val storage = TokizoraApp.storage(context)
        Alarms.write(storage, emptyList())
        val intent = Intent(context, AlarmActivity::class.java).putExtra(Alarms.EXTRA_ALERT, Alarms.encode(alert)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ActivityScenario.launch<AlarmActivity>(intent).use {
            rule.onNodeWithText("Flight to Osaka").assertIsDisplayed()
            rule.onNodeWithText("Gate 12").assertIsDisplayed()
            rule.onNodeWithTag("alarm-snooze").performClick()
            val saved = Alarms.read(storage).single()
            assertEquals("flight@1", saved.key)
            assertEquals(true, saved.fireAtMs > System.currentTimeMillis() + 4 * 60_000)
        }
        Alarms.write(storage, emptyList())
    }
}
