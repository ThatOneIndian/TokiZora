package app.hoshizora.tokizora

import androidx.compose.ui.graphics.compositeOver
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.ui.Theme
import app.hoshizora.tokizora.ui.cardLook
import app.hoshizora.tokizora.ui.contrast
import app.hoshizora.tokizora.ui.repeats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SoftenTest {
    @Test
    fun onlyWhenAskedForAndOnlyLighter() {
        for (dark in listOf(true, false)) {
            val normal = cardLook(dark, isTentative = false)
            assertEquals(normal, cardLook(dark, isTentative = false, isSoft = false))
            val soft = cardLook(dark, isTentative = false, isSoft = true)
            assertTrue(soft.fill < normal.fill && soft.edge < normal.edge && soft.fill > 0f && soft.edge > 0f)
            assertFalse(soft.isDashed)
        }
    }

    @Test
    fun aTentativeRepeatingCardIsDashedAndSoftened() {
        val tentative = cardLook(isDark = true, isTentative = true)
        val both = cardLook(isDark = true, isTentative = true, isSoft = true)
        assertTrue(both.isDashed)
        assertTrue(both.fill < tentative.fill && both.edge < tentative.edge && both.fill > 0f)
    }

    @Test
    fun anItemRepeatsByItsRuleOrItsMaster() {
        assertTrue(CalendarItem("a", rrule = "FREQ=DAILY").repeats)
        assertTrue(CalendarItem("b", recurrenceMasterId = "a").repeats)
        assertFalse(CalendarItem("c").repeats)
    }

    @Test
    fun textStillReadsOnASoftenedCard() {
        for (theme in listOf(Theme.Yozora, Theme.Asazora)) for (accent in listOf(theme.gold, theme.blue, theme.teal, theme.rose, theme.coral)) {
            val card = accent.copy(alpha = cardLook(theme.isDark, isTentative = false, isSoft = true).fill).compositeOver(theme.surface)
            assertTrue(contrast(theme.textPrimary, card) >= 4.5)
            assertTrue(contrast(theme.textSecondary, card) >= 4.5)
        }
    }
}
