package app.hoshizora.tokizora

import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.NOTE_LIMIT
import app.hoshizora.tokizora.ui.cleanNote
import app.hoshizora.tokizora.ui.noteCount
import java.io.File
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DayNotesTest {
    @Test
    fun aNoteIsOneTrimmedLineOfAtMostTwoHundred() {
        assertEquals("Bring an umbrella", cleanNote("  Bring an umbrella \n"))
        assertEquals("Two lines", cleanNote("Two\n  lines"))
        assertEquals("", cleanNote(" \n "))
        assertEquals(NOTE_LIMIT, cleanNote("x".repeat(500)).length)
    }

    @Test
    fun theSpokenCountIsSingularOrPlural() {
        assertNull(noteCount(0))
        assertEquals("1 note", noteCount(1))
        assertEquals("3 notes", noteCount(3))
    }

    @Test
    fun savingEditingEmptyingAndUndoing() {
        val store = CalendarStore(AppSettings(object : SettingsStorage {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) {}
        }), SnapshotFile(File.createTempFile("notes", ".json").also { it.delete() }))
        val date = LocalDate.now()
        fun notes() = store.day(date, 64.0, 36.0)!!.dayNotes
        assertTrue(store.saveNote(date, "Call the landlord"))
        assertEquals(listOf("Call the landlord"), notes().map { it.text })
        val id = notes().single().id
        store.saveNote(date, "Call the landlord today", id)
        assertEquals(listOf("Call the landlord today"), notes().map { it.text })
        store.saveNote(date, "   ", id)
        assertTrue(notes().isEmpty())
        store.undo()
        assertEquals(1, notes().size)
        // A blank new note adds nothing.
        store.saveNote(date, "  ")
        assertEquals(1, notes().size)
    }
}
