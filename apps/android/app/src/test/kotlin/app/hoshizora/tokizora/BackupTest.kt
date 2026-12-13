package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.BackupSummary
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.BackupFolder
import app.hoshizora.tokizora.model.BackupOutcome
import app.hoshizora.tokizora.model.BackupRunner
import app.hoshizora.tokizora.model.BackupState
import app.hoshizora.tokizora.model.Backups
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.time.ZoneId
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val NOW = 1_797_154_200_000L // 2026-12-13T09:30:00Z, 18:30 in Tokyo
private const val DAY = 24L * 60 * 60 * 1000
private val TOKYO = ZoneId.of("Asia/Tokyo")

private fun fixture(): String = BackupTest::class.java.getResource("/backup-fixture.json")!!.readText()

private fun withoutCreated(text: String): JsonObject = JsonObject(Json.parseToJsonElement(text).jsonObject.filterKeys { it != "createdMs" })

class BackupTest {
    @get:Rule val tmp = TemporaryFolder()
    private val file get() = File(tmp.root, "tokizora.json")
    private val kept get() = File(tmp.root, "tokizora.before-restore.json")
    private fun store(onBigImport: () -> Unit = {}) =
        CalendarStore(AppSettings(MapStorage().also { it["fixedZone"] = TOKYO.id }), SnapshotFile(file), onBigImport = onBigImport)
    private fun task(title: String) = CalendarItem(title, ItemKind.Task, title)
    private fun titles(store: CalendarStore) = store.unscheduled.map { it.title }.sorted()

    /** A calendar made by another app, as the file it would give us. */
    private fun fromAnotherApp() = Engine.fromSnapshot(fixture()).exportBackup(TOKYO, NOW).text

    private fun restoreFile(store: CalendarStore, text: String): Boolean = store.ask(text) && store.restore()

    // Restoring

    @Test
    fun aFileFromAnotherAppComesBackWithEveryFieldAndExportsIdentically() {
        val phone = Engine.fromSnapshot(fixture()).exportBackup(TOKYO, NOW)
        val store = store()
        assertTrue(restoreFile(store, phone.text))
        // The engine holds the fixture exactly: every field of every stored type.
        assertEquals(Json.parseToJsonElement(fixture()), Json.parseToJsonElement(file.readText()))
        val again = store.prepareBackup()!!
        assertEquals(withoutCreated(phone.text), withoutCreated(again.text))
        assertNotEquals(phone.text, again.text) // createdMs is the one thing that differs
        assertEquals(phone.summary.copy(createdMs = null), again.summary.copy(createdMs = null))
    }

    @Test
    fun aBareSnapshotFileAlsoRestores() {
        val store = store()
        assertTrue(restoreFile(store, fixture()))
        assertEquals(listOf("Pack"), titles(store))
    }

    @Test
    fun restoreClearsUndoAndSaysSo() {
        val store = store()
        store.save(task("Alpha"))
        assertTrue(store.canUndo)
        assertTrue(restoreFile(store, fromAnotherApp()))
        assertFalse(store.canUndo)
        assertFalse(store.canRedo)
        assertEquals("Calendar restored.", store.toast?.text)
        assertNull(store.toast?.action)
        assertNull(store.offer)
        // And the saved calendar is the new one.
        assertEquals(listOf("Pack"), titles(store()))
    }

    @Test
    fun aDamagedFileChangesNothing() {
        val store = store()
        store.save(task("Alpha"))
        val saved = file.readText()
        val canUndo = store.canUndo
        val damaged = listOf(
            "{ not a backup",
            "",
            """{"format":"tokizora-backup","version":99,"createdMs":1,"snapshot":{"items":[]}}""",
            """{"format":"tokizora-backup","version":1,"createdMs":1,"snapshot":{"items":[{"id":""}]}}""",
            """{"format":"tokizora-backup","version":1,"createdMs":1,"snapshot":{"nothing":true}}""",
            """{"hello":"world"}""",
        )
        for (text in damaged) {
            assertFalse(text, store.ask(text))
            val shown = store.toast!!
            assertTrue(text, shown.isError)
            assertTrue(shown.text, shown.text.first().isUpperCase() && shown.text.endsWith("."))
            assertNull(store.offer)
            assertEquals(saved, file.readText())
            assertEquals(listOf("Alpha"), titles(store))
            assertEquals(canUndo, store.canUndo)
            assertFalse(kept.exists())
        }
        // The core’s words reach the person as they are, tidied into a sentence.
        store.ask("{ not a backup")
        assertEquals("This is not a Tokizora backup.", store.toast?.text)
        store.ask(damaged[2])
        assertEquals("This backup was made by a newer version of Tokizora.", store.toast?.text)
    }

    @Test
    fun theOldCalendarComesBackWithBringBack_twice() {
        val store = store()
        store.save(task("Alpha"))
        assertTrue(restoreFile(store, fromAnotherApp()))
        assertEquals(listOf("Pack"), titles(store))
        assertEquals(1, store.keptSummary?.taskCount)

        // Back to Alpha; what that replaces is kept in turn.
        assertTrue(store.askBringBack())
        assertTrue(store.restore())
        assertEquals(listOf("Alpha"), titles(store))
        assertEquals("Pack", Engine.fromSnapshot(fixture()).unscheduled().single().title)
        assertEquals(2, store.keptSummary?.eventCount) // The fixture: a series (its changed day is part of it) and a dinner.

        // And forward again: the same question, the same result.
        assertTrue(store.askBringBack())
        assertTrue(store.restore())
        assertEquals(listOf("Pack"), titles(store))
        assertEquals(Json.parseToJsonElement(fixture()), Json.parseToJsonElement(file.readText()))
        assertEquals(1, store.keptSummary?.taskCount)
        assertEquals(0, store.keptSummary?.eventCount)
    }

    @Test
    fun aFailedKeepStopsTheRestore() {
        val store = store()
        store.save(task("Alpha"))
        val saved = file.readText()
        File(tmp.root, "tokizora.before-restore.json.new").mkdirs() // The kept file cannot be written.
        assertTrue(store.ask(fromAnotherApp()))
        assertFalse(store.restore())
        assertEquals(true, store.toast?.isError)
        assertEquals(saved, file.readText())
        assertEquals(listOf("Alpha"), titles(store))
        assertTrue(store.canUndo)
        assertFalse(kept.exists())
    }

    @Test
    fun aFailedSaveLeavesEverythingAndPutsTheOlderKeptFileBack() {
        val store = store()
        store.save(task("Alpha"))
        assertTrue(restoreFile(store, fromAnotherApp()))
        store.save(task("Beta"))
        val olderKept = kept.readText()
        val saved = file.readText()
        File(tmp.root, "tokizora.json.new").mkdirs() // The calendar cannot be saved.
        assertTrue(store.ask(fromAnotherApp()))
        assertFalse(store.restore())
        assertEquals(true, store.toast?.isError)
        assertEquals(saved, file.readText())
        assertEquals(olderKept, kept.readText())
        assertEquals(listOf("Beta", "Pack"), titles(store))
        assertTrue(store.canUndo)
    }

    @Test
    fun aFailedSaveLeavesNoKeptFileWhenThereWasNone() {
        val store = store()
        store.save(task("Alpha"))
        File(tmp.root, "tokizora.json.new").mkdirs()
        assertTrue(store.ask(fromAnotherApp()))
        assertFalse(store.restore())
        assertFalse(kept.exists())
        assertNull(store.keptSummary)
        assertEquals(listOf("Alpha"), titles(store))
    }

    @Test
    fun restoringOverNothingLeavesAnOlderKeptFileAlone() {
        val olderKept = Engine().also { it.create(task("Older")) }.exportBackup(TOKYO, NOW - DAY).text
        kept.writeText(olderKept)
        val store = store() // Nothing in it.
        assertEquals(1, store.keptSummary?.taskCount)
        assertFalse(store.restore()) // Nothing was asked yet.
        assertTrue(restoreFile(store, fromAnotherApp()))
        assertEquals(olderKept, kept.readText())
        assertEquals(1, store.keptSummary?.taskCount)
        assertEquals(listOf("Pack"), titles(store))
    }

    @Test
    fun aCalendarThatCouldNotBeOpenedIsNotRestoredOver() {
        file.mkdirs() // Exists but cannot be read.
        val store = store()
        assertFalse(store.isReady)
        assertTrue(store.ask(fromAnotherApp()))
        assertFalse(store.restore())
        assertTrue(file.isDirectory)
    }

    @Test
    fun theKeptCopyIsStillThereAfterARelaunch() {
        val first = store()
        first.save(task("Alpha"))
        assertTrue(restoreFile(first, fromAnotherApp()))
        val next = store()
        assertEquals(first.keptSummary, next.keptSummary)
        assertTrue(next.askBringBack())
    }

    // Copies in a folder

    private fun folder() = tmp.newFolder("copies")

    /** A runner on the saved calendar of [store], with a clock we move by hand. */
    private class Rig(val state: BackupState, val runner: BackupRunner, val clock: LongArray)

    private fun rig(open: (String) -> BackupFolder, calendar: File = file): Rig {
        val state = BackupState(MapStorage()).also { it.folder = "content://tree/copies" }
        val clock = longArrayOf(NOW)
        return Rig(state, BackupRunner(state, SnapshotFile(calendar), open, { TOKYO }, { clock[0] }), clock)
    }

    private fun saved(): Rig {
        store().save(task("Alpha"))
        File(tmp.root, "copies").mkdirs()
        return rig({ DirectoryFolder(File(tmp.root, "copies").also { it.mkdirs() }) })
    }

    private fun ours(dir: File) = dir.list()!!.filter(Backups::isOurs).sorted()

    @Test
    fun aCopyIsNamedAndReadableAndRecorded() {
        val rig = saved()
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(force = false))
        assertEquals(NOW, rig.state.lastMs)
        assertNull(rig.state.problem)
        val text = File(tmp.root, "copies/Tokizora 2026-12-13 1830.json").readText()
        assertEquals(1, Engine.fromSnapshot(file.readText()).exportBackup(TOKYO, NOW).summary.taskCount)
        assertEquals(1, Engine().inspectBackup(text, TOKYO).taskCount)
    }

    @Test
    fun theDueRules() {
        assertTrue(Backups.isDue(null, NOW))
        assertFalse(Backups.isDue(NOW - 6 * DAY, NOW))
        assertFalse(Backups.isDue(NOW - 7 * DAY + 1, NOW))
        assertTrue(Backups.isDue(NOW - 7 * DAY, NOW))
        assertTrue(Backups.isDue(NOW - 30 * DAY, NOW))
        assertTrue("a clock moved back", Backups.isDue(NOW + 3 * DAY, NOW))

        val rig = saved()
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(false))
        rig.clock[0] = NOW + 3 * DAY
        assertEquals(BackupOutcome.Skipped, rig.runner.run(false))
        rig.clock[0] = NOW + 7 * DAY
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-20 1830.json"), rig.runner.run(false))
        // Asked for by hand, a recent copy does not stop it.
        rig.clock[0] = NOW + 7 * DAY + 60_000
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-20 1831.json"), rig.runner.run(true))
        // A clock set back counts as due.
        rig.clock[0] = NOW
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(false))
    }

    @Test
    fun noFolderMeansNoCopy() {
        val rig = saved()
        rig.state.folder = null
        assertEquals(BackupOutcome.Skipped, rig.runner.run(false))
        assertEquals(BackupOutcome.Skipped, rig.runner.run(true))
        assertNull(rig.state.lastMs)
    }

    @Test
    fun anEmptyCalendarNeverPushesGoodCopiesOut() {
        val rig = saved()
        val dir = File(tmp.root, "copies")
        for (i in 1..8) File(dir, "Tokizora 2026-12-0$i 0900.json").writeText("good $i")
        file.delete() // A phone that was reset.
        assertEquals(BackupOutcome.Empty, rig.runner.run(false))
        assertEquals(BackupOutcome.Empty, rig.runner.run(true))
        assertEquals(8, ours(dir).size)
        assertNull(rig.state.lastMs)

        // The same when the calendar exists but has nothing in it.
        val store = store()
        store.save(task("x"))
        store.removeSeries(store.unscheduled.single())
        assertEquals(BackupOutcome.Empty, rig.runner.run(false))
        assertEquals(8, ours(dir).size)
        assertEquals("good 1", File(dir, "Tokizora 2026-12-01 0900.json").readText())
    }

    @Test
    fun aDamagedCalendarFileMakesNoCopyAndShowsAProblem() {
        val rig = saved()
        file.writeText("{ broken")
        val outcome = rig.runner.run(false)
        assertEquals(BackupOutcome.Failed(BackupRunner.UNREADABLE), outcome)
        assertEquals(BackupRunner.UNREADABLE, rig.state.problem)
        assertEquals(0, File(tmp.root, "copies").list()!!.size)
        file.delete()
        file.mkdirs() // Exists but cannot be read.
        assertEquals(BackupOutcome.Failed(BackupRunner.UNREADABLE), rig.runner.run(false))
    }

    @Test
    fun pruningKeepsTheNewestEightAndNeverTouchesOtherFiles() {
        val rig = saved()
        val dir = File(tmp.root, "copies")
        for (day in 1..12) File(dir, "Tokizora 2026-11-${"%02d".format(day)} 0900.json").writeText("old")
        val foreign = listOf(
            "Tokizora 2026-12-13 1830 (1).json", "Tokizora 2026-11-01 0900.ics", "tokizora 2026-01-01 0900.json",
            "Tokizora 2026-01-01 090.json", "Tokizora 2026-01-01 0900.json.bak", " Tokizora 2026-01-01 0900.json", "notes.txt",
        )
        for (name in foreign) File(dir, name).writeText("mine")
        // A sub-folder whose name looks like ours, with a file in it.
        File(dir, "Tokizora 2020-01-01 0000.json").mkdirs()
        File(dir, "Tokizora 2020-01-01 0000.json/inside.txt").writeText("inside")

        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(false))
        val left = ours(dir).filter { File(dir, it).isFile }
        assertEquals(8, left.size)
        assertEquals("Tokizora 2026-12-13 1830.json", left.last())
        assertEquals((6..12).map { "Tokizora 2026-11-${"%02d".format(it)} 0900.json" }, left.dropLast(1))
        for (name in foreign) assertEquals(name, "mine", File(dir, name).readText())
        assertEquals("inside", File(dir, "Tokizora 2020-01-01 0000.json/inside.txt").readText())
    }

    @Test
    fun theCopyJustWrittenSurvivesAWrongClock() {
        val rig = saved()
        val dir = File(tmp.root, "copies")
        // The clock was once years ahead: those names sort after today’s.
        for (m in 1..10) File(dir, "Tokizora 2031-0${m % 9 + 1}-01 0900.json").writeText("future")
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(false))
        val left = ours(dir)
        assertEquals(8, left.size)
        assertTrue(left.contains("Tokizora 2026-12-13 1830.json"))
    }

    @Test
    fun twoCopiesInOneMinuteAreOneFile() {
        val rig = saved()
        assertTrue(rig.runner.run(true) is BackupOutcome.Saved)
        rig.clock[0] = NOW + 20_000
        assertTrue(rig.runner.run(true) is BackupOutcome.Saved)
        assertEquals(listOf("Tokizora 2026-12-13 1830.json"), File(tmp.root, "copies").list()!!.toList())
    }

    private class Failing(val inner: BackupFolder, val failure: () -> Exception?) : BackupFolder {
        var deleteFails = false
        override fun names() = failure()?.let { throw it } ?: inner.names()
        override fun write(name: String, text: String) = failure()?.let { throw it } ?: inner.write(name, text)
        override fun delete(name: String) = if (deleteFails) throw SecurityException("no") else inner.delete(name)
    }

    @Test
    fun aFolderThatFailsShowsAProblemAndTheNextCheckTriesAgain() {
        val dir = File(tmp.root, "copies").also { it.mkdirs() }
        store().save(task("Alpha"))
        val breaks = listOf<Exception>(
            SecurityException("revoked"), IOException("full"), java.io.FileNotFoundException("gone"),
            IllegalArgumentException("not a child"), IllegalStateException("provider"), UnsupportedOperationException(),
        )
        for (error in breaks) {
            var failure: Exception? = error
            val rig = rig({ Failing(DirectoryFolder(dir)) { failure } })
            val outcome = rig.runner.run(false)
            assertTrue(error.toString(), outcome is BackupOutcome.Failed)
            assertEquals((outcome as BackupOutcome.Failed).text, rig.state.problem)
            assertNull(rig.state.lastMs)
            assertEquals(0, dir.list()!!.size)
            // Still due: the next check makes the copy and the problem goes away.
            failure = null
            assertTrue(rig.runner.run(false) is BackupOutcome.Saved)
            assertNull(rig.state.problem)
            assertEquals(NOW, rig.state.lastMs)
            dir.listFiles()!!.forEach { it.delete() }
        }
        val rig = rig({ throw SecurityException("gone") })
        assertEquals(BackupOutcome.Failed(BackupRunner.UNREACHABLE), rig.runner.run(false))
    }

    @Test
    fun aFailedPruneStillCountsAsACopy() {
        val dir = File(tmp.root, "copies").also { it.mkdirs() }
        for (i in 1..9) File(dir, "Tokizora 2026-11-0$i 0900.json").writeText("old")
        store().save(task("Alpha"))
        val folder = Failing(DirectoryFolder(dir)) { null }.also { it.deleteFails = true }
        val rig = rig({ folder })
        assertEquals(BackupOutcome.Saved("Tokizora 2026-12-13 1830.json"), rig.runner.run(false))
        assertEquals(NOW, rig.state.lastMs)
        assertNull(rig.state.problem)
        assertEquals(10, ours(dir).size)
    }

    @Test
    fun aBigImportAsksForACopyAndASmallOneDoesNot() {
        fun ics(count: Int) = buildString {
            append("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//EN\r\n")
            for (i in 1..count) append("BEGIN:VEVENT\r\nUID:e$i@t\r\nDTSTAMP:20261201T000000Z\r\nDTSTART:20270101T0${i % 10}0000Z\r\nDTEND:20270101T0${i % 10}3000Z\r\nSUMMARY:Event $i\r\nEND:VEVENT\r\n")
            append("END:VCALENDAR\r\n")
        }
        var asked = 0
        val store = store { asked++ }
        assertTrue(store.importIcs(ics(19)))
        assertEquals(0, asked)
        assertTrue(store.importIcs(ics(20).replace("@t", "@u")))
        assertEquals(1, asked)
    }

    @Test
    fun aFailedCopyIsDueAgainWhateverTheLastOneWas() {
        assertTrue(Backups.isDue(NOW - 1000, NOW, hasProblem = true))
        val dir = File(tmp.root, "copies").also { it.mkdirs() }
        store().save(task("Alpha"))
        var failure: Exception? = IOException("offline")
        val rig = rig({ Failing(DirectoryFolder(dir)) { failure } })
        rig.state.succeeded(NOW - 1000) // A copy a moment ago, then a forced one fails.
        assertTrue(rig.runner.run(force = true) is BackupOutcome.Failed)
        failure = null
        assertTrue("retried at the next check", rig.runner.run(force = false) is BackupOutcome.Saved)
        assertNull(rig.state.problem)
        assertEquals(BackupOutcome.Skipped, rig.runner.run(force = false))
    }

    @Test
    fun aNewFolderForgetsTheLastCopyUntilItsFirstWorks() {
        val state = BackupState(MapStorage())
        state.succeeded(NOW)
        state.forgetLast()
        assertNull(state.lastMs)
        assertTrue(Backups.isDue(state.lastMs, NOW))
        assertNull(BackupState(MapStorage().also { it["backupLastMs"] = null }).lastMs)
    }

    @Test
    fun aOneOffCopyIsMadeWhenThePickerAnswersAndNothingIsWrittenWithoutOne() {
        val store = store()
        var written: String? = null
        store.backupTo { written = it; true }
        assertNull("empty calendar", written)
        assertEquals("Nothing to back up yet.", store.toast?.text)

        store.save(task("Alpha"))
        store.backupTo { written = it; true }
        assertEquals("Backup saved.", store.toast?.text)
        assertEquals(1, Engine().inspectBackup(written!!, TOKYO).taskCount)
        assertTrue(store.backup.lastMs != null)

        val before = store.backup.lastMs
        store.backupTo { false }
        assertEquals(true, store.toast?.isError)
        assertEquals(before, store.backup.lastMs)
    }

    // Words

    private fun summary(events: Int = 0, tasks: Int = 0, calendars: Int = 0, first: String? = null, last: String? = null, made: Long? = NOW) =
        BackupSummary(made, events, tasks, calendars, first, last)

    @Test
    fun theQuestionReadsAsInTheContract() {
        assertEquals(
            "Made 13 Dec 2026 · 24 events, 5 tasks, 3 calendars · 1 Jan 2026 to 4 Apr 2027. What you have now is kept first.",
            Backups.question(summary(24, 5, 3, "2026-01-01", "2027-04-04"), TOKYO),
        )
    }

    @Test
    fun theQuestionLeavesOutMissingPartsAndMindsSingulars() {
        fun q(s: BackupSummary) = Backups.question(s, TOKYO)
        assertEquals("Made 13 Dec 2026 · 1 event, 1 task, 1 calendar · 4 Apr 2027. What you have now is kept first.", q(summary(1, 1, 1, "2027-04-04", "2027-04-04")))
        assertEquals("Made 13 Dec 2026 · 3 tasks. What you have now is kept first.", q(summary(tasks = 3)))
        assertEquals("Made 13 Dec 2026 · 2 events, 1 calendar · 1 Jan 2026 to 4 Apr 2027. What you have now is kept first.", q(summary(2, 0, 1, "2026-01-01", "2027-04-04")))
        assertEquals("Made 13 Dec 2026 · nothing in it. What you have now is kept first.", q(summary()))
        // A bare snapshot has no date of its own.
        assertEquals("2 events · 1 Jan 2026 to 4 Apr 2027. What you have now is kept first.", q(summary(2, first = "2026-01-01", last = "2027-04-04", made = null)))
        assertEquals("Nothing in it. What you have now is kept first.", q(summary(made = null)))
        // The made date is the one on the person’s calendar: 02:00 on the 14th in Tokyo is still the 13th in Los Angeles.
        assertEquals("Made 13 Dec 2026 · 1 task. What you have now is kept first.", Backups.question(summary(tasks = 1, made = NOW + 7 * 3_600_000), ZoneId.of("America/Los_Angeles")))
    }

    @Test
    fun stampsAndSentences() {
        assertEquals("13 Dec 2026, 18:30", Backups.stamp(NOW, TOKYO))
        assertEquals("This is not a Tokizora backup.", Backups.sentence("this is not a Tokizora backup"))
        assertEquals("Already done.", Backups.sentence("Already done."))
        assertEquals("", Backups.sentence("  "))
    }

    @Test
    fun onlyOurOwnNamesAreOurs() {
        assertTrue(Backups.isOurs("Tokizora 2026-12-13 1830.json"))
        for (name in listOf("Tokizora 2026-12-13 1830 (1).json", "Tokizora 2026-12-13 1830.JSON", "Tokizora 2026-12-13 183.json", "Tokizora 2026-12-13  1830.json", "x Tokizora 2026-12-13 1830.json", "Tokizora 2026-12-13 1830.json ")) {
            assertFalse(name, Backups.isOurs(name))
        }
    }
}

/** A real folder of files. */
private class DirectoryFolder(private val dir: File) : BackupFolder {
    override fun names(): List<String> =
        (dir.listFiles() ?: throw FileNotFoundException("${dir.name} can’t be listed")).filter { it.isFile }.map { it.name }

    override fun write(name: String, text: String) {
        val target = File(dir, name)
        try {
            target.writeText(text)
        } catch (e: IOException) {
            target.delete()
            throw e
        }
    }

    override fun delete(name: String) {
        File(dir, name).takeIf { it.isFile }?.delete()
    }
}
