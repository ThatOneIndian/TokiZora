package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Modifier
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.CalendarStore

/** How the calendar looks: what Month and the widget draw behind busy days. */
@Composable
fun ViewCard(store: CalendarStore, openSky: () -> Unit) = Card("Calendar") {
    val context = LocalContext.current
    val settings = store.settings
    Switching("Shade busy days", settings.shadeBusyDays, Modifier.testTag("shade-busy")) {
        settings.shadeBusyDays = it
        AgendaWidget.refresh(context)
    }
    Note("A faint wash behind days with a lot planned, in Month and the month widget.")
    Switching("Soften repeating events", settings.softenRepeating, Modifier.testTag("soften-repeating")) { settings.softenRepeating = it }
    Note("Repeating events are drawn lighter on the timelines.")
    ValueRow("Moon and sun", store.skyCity?.name ?: "Off", openSky)
    Note("The moon and when the sun rises and sets, under the day.")
    if (store.skyCity != null) {
        Switching("Show golden and blue hour", settings.showSkyBands, Modifier.testTag("sky-bands")) { settings.showSkyBands = it }
        Note("Thin marks beside the hours: gold, blue and the dimmer twilight. Only while the city keeps your clock.")
        Switching("Golden hour ends at the horizon", store.preferences.goldenAboveHorizon, Modifier.testTag("golden-horizon")) { store.setGoldenAboveHorizon(it) }
        Note("Counts golden hour from the horizon up, not from a little below it.")
    }
}

/** Off, or one city to work the moon and sun out for. */
@Composable
internal fun SkyCityPicker(store: CalendarStore, back: () -> Unit) {
    val theme = LocalTheme.current
    var search by rememberSaveable { mutableStateOf("") }
    val chosen = store.preferences.skyCity
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle("Moon and sun", back)
        Field(search, "Search city", Modifier.padding(horizontal = 16.dp)) { search = it }
        val query = search.trim()
        val cities = store.cities.filter { query.isEmpty() || it.name.contains(query, ignoreCase = true) || it.country.contains(query, ignoreCase = true) }
        LazyColumn(Modifier.fillMaxSize().testTag("sky-cities")) {
            if (query.isEmpty()) item { CityRow("Off", null, chosen == null) { store.setSkyCity(null) } }
            items(cities, key = { it.id }) { city -> CityRow(city.name, city.country, chosen == city.id) { store.setSkyCity(city.id) } }
            item { Note("Worked out on this device.") }
        }
    }
}

@Composable
private fun CityRow(name: String, country: String?, isSelected: Boolean, pick: () -> Unit) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(onClick = pick).semantics { selected = isSelected }.padding(horizontal = 20.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text(name, Modifier.weight(1f), style = ui(16, color = theme.textPrimary))
        if (country != null) Text(country, style = ui(14, color = theme.textTertiary))
        if (isSelected) Icon(Icons.Default.Check, null, tint = theme.goldText)
    }
}
