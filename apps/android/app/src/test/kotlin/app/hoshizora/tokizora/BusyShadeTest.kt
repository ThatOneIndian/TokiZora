package app.hoshizora.tokizora

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import app.hoshizora.tokizora.ui.Theme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BusyShadeTest {
    private fun contrast(a: Color, b: Color): Double {
        val (high, low) = maxOf(a.luminance(), b.luminance()) to minOf(a.luminance(), b.luminance())
        return (high + 0.05) / (low + 0.05)
    }

    @Test
    fun aDayGetsDarkerTheBusierItIs() {
        for (theme in listOf(Theme.Yozora, Theme.Asazora)) {
            assertEquals(Color.Transparent, theme.busyShade(0))
            val alphas = (1..3).map { theme.busyShade(it).alpha }
            assertEquals(alphas.sorted(), alphas)
            assertEquals(3, alphas.toSet().size)
            // Quiet: never more than a seventh of gold.
            assertTrue(alphas.last() <= 0.14f)
            assertEquals(theme.busyShade(3), theme.busyShade(9))
        }
    }

    @Test
    fun textKeepsItsContrastOnEveryLevel() {
        for (theme in listOf(Theme.Yozora, Theme.Asazora)) for (level in 0..3) {
            val cell = theme.busyShade(level).compositeOver(theme.sky)
            val onCell = mapOf("day number" to theme.textSecondary, "plus more" to theme.textTertiary, "today" to theme.goldText)
            for ((what, color) in onCell) assertTrue("$what, level $level, dark ${theme.isDark}", contrast(color, cell) >= 4.5)
            // Pills tint their accent over the cell; the text on them is the primary ink.
            for (accent in listOf(theme.blue, theme.teal, theme.rose, theme.coral, theme.gold)) {
                val pill = accent.copy(alpha = if (theme.isDark) 0.22f else 0.16f).compositeOver(cell)
                assertTrue("pill, level $level", contrast(theme.textPrimary, pill) >= 4.5)
            }
            // A trip ribbon, even where it would lie over a shaded cell.
            val ribbon = theme.gold.copy(alpha = 0.16f).compositeOver(cell)
            assertTrue("ribbon, level $level, dark ${theme.isDark}", contrast(theme.goldText, ribbon) >= 4.5)
        }
    }

    @Test
    fun onlyTheBusierLevelsAreSpoken() {
        assertNull(Theme.busyWord(0))
        assertNull(Theme.busyWord(1))
        assertEquals("busy", Theme.busyWord(2))
        assertEquals("very busy", Theme.busyWord(3))
    }
}
