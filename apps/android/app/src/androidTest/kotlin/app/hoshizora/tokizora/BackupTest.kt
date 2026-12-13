package app.hoshizora.tokizora

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performScrollTo
import androidx.core.app.ActivityOptionsCompat
import androidx.core.net.toUri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.BackupOutcome
import app.hoshizora.tokizora.model.BackupRunner
import app.hoshizora.tokizora.model.BackupState
import app.hoshizora.tokizora.model.Backups
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.MemoryStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.model.TreeFolder
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The whole path through the screens: back up, change, restore, bring back. Pickers are answered by the test. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class BackupScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun task(title: String) = CalendarItem(title, ItemKind.Task, title)

    /** Scrolls to a control and presses it by its action: scrolled just into view it can sit under the tab bar, which a touch would hit instead. */
    private fun tap(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    @Test
    fun backUpChangeRestoreAndBringBack() {
        val cache = rule.activity.cacheDir
        val calendar = File(cache, "backup-screen.json").also { it.delete() }
        File(cache, "backup-screen.before-restore.json").delete()
        val picked = File(cache, "picked.json").also { it.delete() }
        val store = CalendarStore(AppSettings(MemoryStorage()), SnapshotFile(calendar))
        store.save(task("Alpha"))

        // The picker answers with a file of ours: creating and opening both give `picked`.
        val registry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                assertTrue(contract is ActivityResultContracts.CreateDocument || contract is ActivityResultContracts.OpenDocument)
                @Suppress("UNCHECKED_CAST")
                dispatchResult(requestCode, Uri.fromFile(picked) as O)
            }
        }
        val owner = object : ActivityResultRegistryOwner { override val activityResultRegistry = registry }
        rule.setContent { CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) { Root(store, Screens()) } }

        rule.onNodeWithText("Settings").performClick()
        tap("backup-now")
        // (The test clock runs the toast’s five seconds at once, so the toast itself is not checked here.)
        rule.waitUntil(5_000) { store.backup.lastMs != null }
        assertTrue(picked.readText().contains("Alpha"))

        store.save(task("Beta"))
        assertEquals(listOf("Alpha", "Beta"), store.unscheduled.map { it.title }.sorted())

        tap("backup-restore")
        rule.waitUntilExactlyOneExists(hasText("Replace your calendar with this backup?"), 5_000)
        rule.onNodeWithText("1 task", substring = true).assertIsDisplayed()
        rule.onNodeWithText("What you have now is kept first.", substring = true).assertIsDisplayed()
        // Cancel changes nothing.
        rule.onNodeWithTag("restore-cancel").performClick()
        assertEquals(2, store.unscheduled.size)

        tap("backup-restore")
        rule.onNodeWithTag("restore-confirm").performClick()
        rule.waitUntil(5_000) { store.unscheduled.size == 1 }
        assertEquals(listOf("Alpha"), store.unscheduled.map { it.title })
        assertFalse(store.canUndo)

        rule.onNodeWithTag("backup-bring-back").performScrollTo()
        rule.onNodeWithText("Before the last restore", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("backup-bring-back").performClick()
        rule.waitUntilExactlyOneExists(hasText("Replace your calendar with this backup?"), 5_000)
        rule.onNodeWithTag("restore-confirm").performClick()
        rule.waitUntil(5_000) { store.unscheduled.size == 2 }
        assertEquals(listOf("Alpha", "Beta"), store.unscheduled.map { it.title }.sorted())
    }
}

/** The folder code against a real documents provider, through `DocumentsContract` and the content resolver only. */
@RunWith(AndroidJUnit4::class)
class BackupFolderTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val dir = File(context.cacheDir, "testdocs")
    private val tree: Uri = DocumentsContract.buildTreeDocumentUri("${context.packageName}.testdocs", TestDocumentsProvider.ROOT)
    private fun folder() = TreeFolder(context.contentResolver, tree)

    @Before fun fresh() {
        dir.deleteRecursively()
        dir.mkdirs()
        TestDocumentsProvider.failOpen = false
    }

    @After fun clean() {
        TestDocumentsProvider.failOpen = false
        dir.deleteRecursively()
    }

    @Test
    fun writesOverTheSameNameAndListsFilesOnly() {
        val folder = folder()
        assertEquals(emptyList<String>(), folder.names())
        folder.write("Tokizora 2026-12-13 1830.json", "a longer first text")
        folder.write("Tokizora 2026-12-13 1830.json", "short")
        assertEquals(listOf("Tokizora 2026-12-13 1830.json"), folder.names())
        assertEquals("short", File(dir, "Tokizora 2026-12-13 1830.json").readText())
        File(dir, "Tokizora 2020-01-01 0000.json").mkdirs()
        assertEquals(listOf("Tokizora 2026-12-13 1830.json"), folder.names())
    }

    @Test
    fun pruningKeepsEightOfOursAndNothingElse() {
        val folder = folder()
        for (day in 1..11) folder.write("Tokizora 2026-11-${"%02d".format(day)} 0900.json", "x")
        folder.write("Tokizora 2026-12-13 1830 (1).json", "mine")
        folder.write("calendar.ics", "mine")
        File(dir, "Tokizora 2020-01-01 0000.json").mkdirs()
        folder.write("Tokizora 2026-12-13 1830.json", "new")
        Backups.prune(folder, "Tokizora 2026-12-13 1830.json")
        val left = dir.list()!!.toList()
        assertEquals(8, left.count { Backups.isOurs(it) && File(dir, it).isFile })
        assertTrue(left.containsAll(listOf("Tokizora 2026-12-13 1830 (1).json", "calendar.ics", "Tokizora 2020-01-01 0000.json", "Tokizora 2026-12-13 1830.json")))
        assertFalse(left.contains("Tokizora 2026-11-01 0900.json"))
    }

    @Test
    fun aFileThatFailsHalfWayIsRemoved() {
        val folder = folder()
        TestDocumentsProvider.failOpen = true
        try {
            folder.write("Tokizora 2026-12-13 1830.json", "text")
            throw AssertionError("should have failed")
        } catch (_: java.io.IOException) {
        }
        assertEquals(emptyList<String>(), dir.list()!!.toList())
    }

    @Test
    fun aVanishedFolderIsAProblemNotACrash() {
        val state = BackupState(MemoryStorage()).also { it.folder = tree.toString() }
        val calendar = File(context.cacheDir, "folder-test.json")
        val store = CalendarStore(AppSettings(MemoryStorage()), SnapshotFile(calendar))
        store.save(CalendarItem("a", ItemKind.Task, "A"))
        val runner = BackupRunner(state, SnapshotFile(calendar), { TreeFolder(context.contentResolver, it.toUri()) })
        assertTrue(runner.run(force = true) is BackupOutcome.Saved)
        assertEquals(1, dir.list()!!.size)
        dir.deleteRecursively()
        assertEquals(BackupOutcome.Failed(BackupRunner.UNREACHABLE), runner.run(force = true))
        assertEquals(BackupRunner.UNREACHABLE, state.problem)
        // The folder comes back: the next copy works and the problem goes.
        dir.mkdirs()
        assertTrue(runner.run(force = true) is BackupOutcome.Saved)
        assertEquals(null, state.problem)
        calendar.delete()
    }
}
