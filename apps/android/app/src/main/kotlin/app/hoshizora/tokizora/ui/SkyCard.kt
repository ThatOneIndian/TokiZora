package app.hoshizora.tokizora.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.LightBand
import app.hoshizora.tokizora.core.SkyCity
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.minuteOfDay
import app.hoshizora.tokizora.core.toInstant
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.roundToInt

/** A band of the sky's light on the day on screen, in minutes of that day in the zone on screen. */
data class SkyMark(val kind: LightBand.Kind, val from: Int, val to: Int)

/** True while [city] keeps the same clock as [zone]: only then the city's twilight lies where the timeline says. */
fun sameClock(city: ZoneId, zone: ZoneId, at: Instant) = city.rules.getOffset(at) == zone.rules.getOffset(at)

/** The bands of [day] that belong on the timeline of [date]; the part after midnight is cut. */
fun skyMarks(day: SkyDay, date: LocalDate, zone: ZoneId, city: ZoneId): List<SkyMark> = day.bands.mapNotNull { band ->
    val (start, end) = band.startUtc.toInstant() to band.endUtc.toInstant()
    if (!sameClock(city, zone, start)) return@mapNotNull null
    val (from, to) = start.local(zone) to end.local(zone)
    if (from.toLocalDate() != date) return@mapNotNull null
    SkyMark(band.kind, from.minuteOfDay, if (to.toLocalDate() > date) 1440 else to.minuteOfDay).takeIf { it.to > it.from }
}

/** The parts of [from] to [to] that are not folded away with the quiet hours. */
fun GridScale.unfolded(from: Int, to: Int): List<Pair<Int, Int>> {
    if (!quiet.collapsed) return listOf(from to to)
    return listOf(from to minOf(to, quiet.startMin), maxOf(from, quiet.endMin) to to).filter { it.second > it.first }
}

/** "Golden hour · 6:20–7:15" in the city's own clock; a time never breaks between its number and AM or PM. */
fun bandLine(band: LightBand) = "${band.name} · ${band.startLabel.unbroken()}–${band.endLabel.unbroken()}"

private fun String.unbroken() = replace(' ', '\u00A0')

private fun bandSpoken(band: LightBand) = "${band.name}, ${band.startLabel} to ${band.endLabel}"

/** The moon, the sun and the light of the day in one place, opened from the line under the Day header. */
@Composable
fun SkyCard(city: SkyCity, day: SkyDay, close: () -> Unit) {
    val theme = LocalTheme.current
    AlertDialog(
        close, containerColor = theme.elevated,
        title = { Text(city.name, style = ui(20, 600)) },
        text = {
            Column(Modifier.testTag("sky-card").verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Row(Modifier.spokenAs("${day.moon.name}, ${(day.moon.lit * 100).roundToInt()}% lit"), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    MoonDisc(day.moon, city.lat >= 0, 56.dp)
                    Column {
                        Text(day.moon.name, style = ui(17, 500, theme.textPrimary))
                        Text("${(day.moon.lit * 100).roundToInt()}% lit", style = ui(14, color = theme.textSecondary))
                    }
                }
                if (day.polar != null) Text(day.polar, style = ui(15, color = theme.textPrimary))
                day.sunriseLabel?.let { Text("Sunrise · $it", style = ui(15, color = theme.textPrimary)) }
                day.sunsetLabel?.let { Text("Sunset · $it", style = ui(15, color = theme.textPrimary)) }
                for (band in day.bands) Text(bandLine(band), Modifier.spokenAs(bandSpoken(band)), style = ui(15, color = theme.textSecondary))
            }
        },
        confirmButton = { TextButton(close, Modifier.testTag("sky-close")) { Text("Close", color = theme.goldText) } },
    )
}
