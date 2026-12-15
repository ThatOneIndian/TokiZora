package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.LightBand
import app.hoshizora.tokizora.core.Moon
import app.hoshizora.tokizora.core.MoonPhase
import app.hoshizora.tokizora.core.QuietHours
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.ui.GridScale
import app.hoshizora.tokizora.ui.SkyMark
import app.hoshizora.tokizora.ui.bandLine
import app.hoshizora.tokizora.ui.sameClock
import app.hoshizora.tokizora.ui.skyMarks
import app.hoshizora.tokizora.ui.unfolded
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SkyBandsTest {
    private val tokyo = ZoneId.of("Asia/Tokyo")
    private val day = LocalDate.of(2026, 12, 14)

    private fun band(kind: LightBand.Kind, from: String, to: String, utcDay: String = "2026-12-13") =
        LightBand(kind, kind.name, true, "${utcDay}T$from:00Z", "${utcDay}T$to:00Z", from, to)

    private val sky = SkyDay(
        "2026-12-14", Moon(MoonPhase.Full, "Full moon", 1.0, true),
        bands = listOf(band(LightBand.Kind.Blue, "20:10", "20:33"), band(LightBand.Kind.Golden, "20:33", "21:25")),
    )

    private fun quiet(collapsed: Boolean) = QuietHours(0, 360, collapsed, 36.0, 0, 1536.0, 0, "")

    @Test
    fun marksLieWhereTheTimelineIsInTheZoneOnScreen() {
        // 20:10 UTC is 05:10 in Tokyo.
        assertEquals(
            listOf(SkyMark(LightBand.Kind.Blue, 5 * 60 + 10, 5 * 60 + 33), SkyMark(LightBand.Kind.Golden, 5 * 60 + 33, 6 * 60 + 25)),
            skyMarks(sky, day, tokyo, tokyo),
        )
    }

    @Test
    fun noMarksWhenTheCityKeepsAnotherClock() {
        assertTrue(skyMarks(sky, day, ZoneId.of("Europe/London"), tokyo).isEmpty())
        assertFalse(sameClock(tokyo, ZoneId.of("America/New_York"), Instant.parse("2026-12-14T00:00:00Z")))
        assertTrue(sameClock(ZoneId.of("Asia/Kolkata"), ZoneId.of("Asia/Calcutta"), Instant.parse("2026-12-14T00:00:00Z")))
    }

    @Test
    fun clocksAreComparedAtTheMomentNotInGeneral() {
        val (london, abidjan) = ZoneId.of("Europe/London") to ZoneId.of("Africa/Abidjan")
        assertTrue(sameClock(london, abidjan, Instant.parse("2026-12-01T00:00:00Z")))
        assertFalse(sameClock(london, abidjan, Instant.parse("2026-07-01T00:00:00Z")))
    }

    @Test
    fun aBandPastMidnightIsCutAndOneOnAnotherDayLeftOut() {
        val late = SkyDay("2026-12-14", sky.moon, bands = listOf(band(LightBand.Kind.Astronomical, "14:30", "16:30", "2026-12-14")))
        assertEquals(listOf(SkyMark(LightBand.Kind.Astronomical, 23 * 60 + 30, 1440)), skyMarks(late, day, tokyo, tokyo))
        assertTrue(skyMarks(late, day.plusDays(1), tokyo, tokyo).isEmpty())
    }

    @Test
    fun foldedHoursTakeTheirPartOfAMarkAway() {
        val folded = GridScale(quiet(true), 64.0)
        assertEquals(listOf(360 to 385), folded.unfolded(310, 385))
        assertTrue(folded.unfolded(310, 350).isEmpty())
        val open = GridScale(quiet(false), 64.0)
        assertEquals(listOf(310 to 385), open.unfolded(310, 385))
    }

    @Test
    fun aBandReadsAsNameAndTimes() {
        assertEquals("Golden hour · 6:20–7:15", bandLine(band(LightBand.Kind.Golden, "6:20", "7:15").copy(name = "Golden hour", startLabel = "6:20", endLabel = "7:15")))
    }
}
