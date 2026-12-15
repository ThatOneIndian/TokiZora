package app.hoshizora.tokizora

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import app.hoshizora.tokizora.core.LightStop
import app.hoshizora.tokizora.ui.SkyBackdrop
import app.hoshizora.tokizora.ui.Theme
import app.hoshizora.tokizora.ui.cardLook
import app.hoshizora.tokizora.ui.contrast
import app.hoshizora.tokizora.ui.isDaylight
import app.hoshizora.tokizora.ui.skyAccent
import app.hoshizora.tokizora.ui.skyCanvas
import app.hoshizora.tokizora.ui.skyInk
import app.hoshizora.tokizora.ui.skyShade
import kotlin.math.PI
import kotlin.math.cos
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DynamicSkyTest {
    /** A plain day: dark at midnight, full light at noon, in the core's 97 quarter-hour stops. */
    private val stops = (0..96).map { LightStop(it * 15, ((1 - cos(it * 15 / 1440.0 * 2 * PI)) / 2).let { x -> x * x * (3 - 2 * x) }) }

    @Test
    fun theShadeGoesFromNightToDayWithoutStepping() {
        assertEquals(0.0, skyShade(0.0), 0.0)
        assertEquals(1.0, skyShade(1.0), 0.0)
        val shades = (0..1000).map { skyShade(it / 1000.0) }
        assertEquals(shades.sorted(), shades)
        assertEquals(Theme.Yozora.sky, skyCanvas(0.0))
        assertEquals(Theme.Asazora.sky, skyCanvas(1.0))
    }

    @Test
    fun inkReadsOnEveryStopAndEveryLight() {
        val backdrop = SkyBackdrop(stops)
        for (stop in stops) assertTrue("stop ${stop.min}", contrast(backdrop.ink(stop.min), backdrop.canvas(stop.min)) >= 4.5)
        for (i in 0..1000) {
            val canvas = skyCanvas(i / 1000.0)
            assertTrue("light ${i / 1000.0}", contrast(skyInk(canvas), canvas) >= 4.5)
        }
    }

    @Test
    fun goldIsKeptWhereItReadsAndGivenUpWhereItDoesNot() {
        val gold = listOf(Theme.Yozora.goldText, Theme.Asazora.goldText)
        assertEquals(Theme.Yozora.goldText, skyAccent(skyCanvas(0.0), gold))
        assertEquals(Theme.Asazora.goldText, skyAccent(skyCanvas(1.0), gold))
        for (i in 0..1000) assertTrue(contrast(skyAccent(skyCanvas(i / 1000.0), gold), skyCanvas(i / 1000.0)) >= 4.5)
    }

    @Test
    fun cardsKeepTheirOwnSurfaceAndTheirTextReadsOnIt() {
        for (theme in listOf(Theme.Yozora, Theme.Asazora)) {
            for (accent in listOf(theme.gold, theme.blue, theme.teal, theme.rose, theme.coral, theme.textTertiary)) {
                val card = accent.copy(alpha = cardLook(theme.isDark, isTentative = false).fill).compositeOver(theme.surface)
                assertEquals(1f, card.alpha, 0f)
                assertTrue("title on $accent", contrast(theme.textPrimary, card) >= 4.5)
                assertTrue("time on $accent", contrast(theme.textSecondary, card) >= 4.5)
            }
        }
    }

    @Test
    fun lightIsBetweenTheStopsAndDaylightBeginsAtHalf() {
        val backdrop = SkyBackdrop(listOf(LightStop(0, 0.0), LightStop(60, 1.0), LightStop(120, 0.0)))
        assertEquals(0.5, backdrop.light(30), 1e-9)
        assertEquals(1.0, backdrop.light(60), 1e-9)
        assertEquals(0.0, backdrop.light(1000), 1e-9)
        assertFalse(isDaylight(stops, 0))
        assertTrue(isDaylight(stops, 12 * 60))
        assertFalse(isDaylight(emptyList(), 12 * 60))
    }
}
