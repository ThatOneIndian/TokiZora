package app.hoshizora.tokizora

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OpenedDayTest {
    @Test
    fun aWidgetDayIsReadAndAnythingElseIsIgnored() {
        assertEquals(LocalDate.parse("2026-12-17"), openedDay("2026-12-17"))
        for (bad in listOf(null, "", "tomorrow", "2026-13-01", "2026-12-17T09:00")) assertNull(bad, openedDay(bad))
    }
}
