package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.ui.bannerLook
import app.hoshizora.tokizora.ui.cardLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The form-side features of the second list: tentative, running late, after it is done, buckets, alarms, copies, trash. */
class FormsTwoTest {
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
}
