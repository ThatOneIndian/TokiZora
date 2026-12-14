package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.Moon
import app.hoshizora.tokizora.core.MoonPhase
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.ui.litOutline
import app.hoshizora.tokizora.ui.principalMoon
import app.hoshizora.tokizora.ui.skyLine
import app.hoshizora.tokizora.ui.skySpoken
import java.time.LocalDate
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.hypot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MoonSkyTest {
    private fun area(points: List<Pair<Double, Double>>): Double =
        abs(points.indices.sumOf { i -> val (x1, y1) = points[i]; val (x2, y2) = points[(i + 1) % points.size]; x1 * y2 - x2 * y1 }) / 2

    @Test
    fun aNewMoonHasNothingLit() {
        assertTrue(litOutline(0.0, isWaxing = true, isNorth = true).isEmpty())
    }

    @Test
    fun aFullMoonIsTheWholeDisc() {
        val outline = litOutline(1.0, isWaxing = true, isNorth = true)
        assertTrue(outline.all { (x, y) -> abs(hypot(x, y) - 1) < 1e-9 })
        assertEquals(PI, area(outline), 0.05)
    }

    @Test
    fun aQuarterIsHalfTheDiscOnItsSide() {
        val waxing = litOutline(0.5, isWaxing = true, isNorth = true)
        assertTrue(waxing.all { it.first > -1e-9 })
        assertEquals(PI / 2, area(waxing), 0.03)
        assertTrue(litOutline(0.5, isWaxing = false, isNorth = true).all { it.first < 1e-9 })
    }

    @Test
    fun theLitShareIsTheShareOfTheArea() {
        for (lit in listOf(0.14, 0.3, 0.7, 0.93)) {
            assertEquals("lit $lit", PI * lit, area(litOutline(lit, isWaxing = true, isNorth = true, steps = 64)), 0.02)
        }
    }

    @Test
    fun aCrescentStaysOnItsSideAndAGibbousCrossesTheMiddle() {
        assertTrue(litOutline(0.14, isWaxing = true, isNorth = true).all { it.first >= -1e-9 })
        assertTrue(litOutline(0.8, isWaxing = true, isNorth = true).any { it.first < -0.1 })
    }

    @Test
    fun southOfTheEquatorItIsMirrored() {
        val north = litOutline(0.3, isWaxing = true, isNorth = true)
        val south = litOutline(0.3, isWaxing = true, isNorth = false)
        assertEquals(north.map { -it.first }, south.map { it.first })
        assertEquals(north.map { it.second }, south.map { it.second })
        assertTrue(litOutline(0.3, isWaxing = false, isNorth = false).all { it.first >= -1e-9 })
    }

    private fun sky(phase: MoonPhase, polar: String? = null) = SkyDay(
        "2026-12-13", Moon(phase, "Waxing crescent", 0.14, true), sunriseLabel = "6:47", sunsetLabel = "16:44", polar = polar,
    )

    @Test
    fun theLineAndTheSpokenLabelSayTheSameThing() {
        assertEquals("6:47 ↑ 16:44 ↓", skyLine(sky(MoonPhase.WaxingCrescent)))
        assertEquals("Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44.", skySpoken(sky(MoonPhase.WaxingCrescent)))
        assertEquals("Sun stays down", skyLine(sky(MoonPhase.WaxingCrescent, polar = "Sun stays down")))
        assertEquals("Waxing crescent, 14% lit. Sun stays down.", skySpoken(sky(MoonPhase.WaxingCrescent, polar = "Sun stays down")))
    }

    @Test
    fun onlyThePrincipalPhasesAreNamedInTheMonth() {
        assertNull(principalMoon(sky(MoonPhase.WaxingCrescent)))
        assertNull(principalMoon(null))
        assertEquals("waxing crescent", principalMoon(sky(MoonPhase.FirstQuarter)))
    }

    @Test
    fun theEngineGivesOneDayPerDateInTheChosenCityAndNothingWithout() {
        val engine = Engine()
        val day = LocalDate.parse("2026-12-13")
        assertTrue(engine.sky(day, day.plusDays(2)).isEmpty())
        val tokyo = engine.cities().first { it.name == "Tokyo" }
        engine.editPreferences { it.copy(skyCity = tokyo.id) }
        val days = engine.sky(day, day.plusDays(2))
        assertEquals(listOf("2026-12-13", "2026-12-14", "2026-12-15"), days.map { it.date })
        assertTrue(days.all { it.sunriseLabel != null && it.sunsetLabel != null })
    }
}
