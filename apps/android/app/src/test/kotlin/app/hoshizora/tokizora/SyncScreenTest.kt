package app.hoshizora.tokizora

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import app.hoshizora.tokizora.cloud.Account
import app.hoshizora.tokizora.cloud.Http
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CloudSync
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import app.hoshizora.tokizora.ui.Tab
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings, Sync as it is drawn. Pictures go to app/build/reports/sync/ to be looked at. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], application = android.app.Application::class, qualifiers = "w411dp-h891dp-port-xhdpi")
class SyncScreenTest {
    @get:Rule(order = 0) val folder = TemporaryFolder()
    @get:Rule(order = 1) val rule = createAndroidComposeRule<ComponentActivity>()

    private val scope = CoroutineScope(Dispatchers.Main.immediate)
    private val cloud = FakeCloud()
    private var clock = 0L
    private lateinit var store: CalendarStore
    private lateinit var sync: CloudSync

    @After fun end() = scope.cancel()

    private fun open(answer: Http.Answer = Http.Answer(200, Json.parseToJsonElement(session()))) {
        var opened: CloudSync? = null
        store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json"))) { opened?.edited() }
        sync = CloudSync(store, Account(MapStorage(), { _, _, _ -> answer }), cloud, scope) { System.currentTimeMillis() + clock }.also { opened = it }
        rule.setContent { Root(store, Screens { Tab.Settings }.also { it.tab = Tab.Settings }, sync) }
        rule.onNodeWithText("Sync · Beta").performScrollTo().performClick()
    }

    private fun signIn() {
        rule.onNodeWithTag("sync-sign-in").assertIsNotEnabled()
        rule.onNodeWithTag("sync-email").performTextInput("me@example.com")
        rule.onNodeWithTag("sync-password").performTextInput("secret")
        rule.onNodeWithTag("sync-sign-in").assertIsEnabled()
        picture("sign-in")
        rule.onNodeWithTag("sync-sign-in").performClick()
        rule.waitForIdle()
    }

    private fun picture(name: String) {
        rule.waitForIdle()
        val view = rule.activity.window.decorView
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        rule.runOnIdle { view.draw(Canvas(bitmap)) }
        val file = File("build/reports/sync/$name.png").apply { parentFile!!.mkdirs() }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun signingInSendsNothingUntilTheSwitchIsOnAndAClashIsSettledHere() {
        open()
        rule.runOnIdle { store.save(CalendarItem("t1", ItemKind.Task, "Dinner")); store.toast = null }
        signIn()
        rule.onNodeWithTag("sync-toggle").assertIsOff()
        assertEquals(0, cloud.pulls)

        clock = 10_000
        rule.onNodeWithTag("sync-toggle").performClick().assertIsOn()
        rule.waitForIdle()
        assertEquals("Dinner", cloud.title("t1"))
        rule.onNodeWithTag("sync-line").assertIsDisplayed()

        val body = cloud.records.getValue("item/t1").getValue("body").jsonObject
        cloud.put("item", "t1", JsonObject(body + ("title" to JsonPrimitive("Breakfast"))))
        rule.runOnIdle { store.save(store.stored("t1")!!.copy(title = "Lunch")); store.toast = null }
        rule.waitForIdle()
        rule.runOnIdle { sync.syncNow(); store.toast = null }
        rule.onNodeWithText("“Lunch” was changed on two devices").assertIsDisplayed()
        picture("clash")
        rule.onNodeWithTag("conflict-theirs").performClick()
        rule.onNodeWithTag("sync-conflict").assertDoesNotExist()
        assertEquals("Breakfast", store.stored("t1")?.title)

        rule.onNodeWithTag("sync-sign-out").performScrollTo().performClick()
        picture("sign-out")
        rule.onNodeWithTag("sync-out-clear").performClick()
        rule.onNodeWithTag("sync-email").assertIsDisplayed()
        assertEquals(null, store.stored("t1"))
        assertEquals("Breakfast", cloud.title("t1"))
    }

    @Test
    fun aRefusedSignInSaysWhy() {
        open(Http.Answer(400, Json.parseToJsonElement("""{"error_code":"invalid_credentials"}""")))
        signIn()
        rule.onNodeWithText("That email and password don’t match an account.").assertIsDisplayed()
    }
}
