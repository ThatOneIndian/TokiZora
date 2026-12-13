@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.SearchHit
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.toInstant
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate
import java.time.LocalDateTime

/** Finds items by title, place, checklist or notes. */
@Composable
fun SearchScreen(query: String, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val hits = store.search(query)
    fun close() { screens.query = null }
    fun open(hit: SearchHit) {
        hit.date?.let {
            store.selectedDay = LocalDate.parse(it)
            screens.tab = Tab.Day
        }
        close()
        screens.edit(hit.item, store)
    }
    BackHandler(onBack = ::close)
    Scaffold(
        Modifier.fillMaxSize().imePadding(), containerColor = theme.sky,
        topBar = {
            TopAppBar(
                { Text("Search", style = ui(18, 600)) },
                navigationIcon = { IconButton(::close) { Icon(Icons.Default.Close, "Close search") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = theme.sky),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Box(Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(theme.elevated, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp)) {
                Field(
                    query, "Titles, places and notes", Modifier.focusRequester(focus).testTag("search-field"), size = 17,
                    options = KeyboardOptions(imeAction = ImeAction.Search), actions = KeyboardActions { keyboard?.hide() },
                ) { screens.query = it }
            }
            if (hits.isEmpty() && query.isNotBlank()) {
                Text("Nothing found for “$query”", Modifier.padding(32.dp).fillMaxWidth(), style = editorial(24, theme.textSecondary), textAlign = TextAlign.Center)
            }
            LazyColumn(contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                section("Coming up", hits.filter { it.date != null && !it.isPast }, store, ::open)
                section("No date", hits.filter { it.date == null }, store, ::open)
                section("Earlier", hits.filter { it.isPast }, store, ::open)
            }
        }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
}

private fun LazyListScope.section(title: String, hits: List<SearchHit>, store: CalendarStore, open: (SearchHit) -> Unit) {
    if (hits.isEmpty()) return
    item { Text(title, Modifier.padding(top = 8.dp).semantics { heading() }, style = ui(13, 600, LocalTheme.current.textTertiary)) }
    items(hits) { Hit(it, store) { open(it) } }
}

@Composable
private fun Hit(hit: SearchHit, store: CalendarStore, open: () -> Unit) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).height(IntrinsicSize.Min).clip(RoundedCornerShape(14.dp)).background(theme.elevated)
            .clickable(onClick = open).testTag("search-hit").padding(horizontal = 12.dp, vertical = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(4.dp).fillMaxHeight().background(theme.accent(hit.item), CircleShape))
        Column(Modifier.weight(1f)) {
            Text(
                hit.item.shownTitle, style = ui(16, 600, theme.textPrimary), maxLines = 2, overflow = TextOverflow.Ellipsis,
                textDecoration = TextDecoration.LineThrough.takeIf { hit.item.isCompleted },
            )
            val detail = detail(hit, store)
            if (detail.isNotEmpty()) Text(detail, style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

private fun detail(hit: SearchHit, store: CalendarStore): String {
    val day = hit.date?.let(LocalDate::parse)
    val zone = store.settings.viewZone
    val h12 = store.hour12
    val time = when (val time = hit.item.timeMode) {
        is TimeMode.FixedUtc -> "${time.startUtc.toInstant().local(zone).clock(h12)}–${time.endUtc.toInstant().local(zone).clock(h12)}"
        is TimeMode.FloatingLocal -> "${LocalDateTime.parse(time.startLocal).clock(h12)}–${LocalDateTime.parse(time.endLocal).clock(h12)}"
        is TimeMode.AllDay -> "All day"
        TimeMode.Unscheduled -> null
    }
    return listOfNotNull(
        day?.text(if (day.year == store.today.year) "EEE, MMM d" else "EEE, MMM d, yyyy"), time,
        "Repeats".takeIf { hit.isRepeating }, hit.item.location.takeIf { it.isNotEmpty() },
    ).joinToString(" · ")
}
