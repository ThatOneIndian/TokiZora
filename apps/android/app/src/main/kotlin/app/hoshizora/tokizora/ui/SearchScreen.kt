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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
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
import app.hoshizora.tokizora.core.LogHit
import app.hoshizora.tokizora.core.LifeLog
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

/** Finds what the words are about: the last time, what is coming up and what is still open. */
@Composable
fun SearchScreen(query: String, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val log = store.searchLog(query)
    fun close() { screens.query = null }
    fun open(hit: LogHit) {
        hit.date?.let {
            store.selectedDay = LocalDate.parse(it)
            screens.tab = Tab.Day
        }
        close()
        // A note has no screen of its own: its day is the place.
        hit.item?.let { screens.edit(it, store) }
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
                    query, "Search, or ask “dentist” for the last time", Modifier.focusRequester(focus).testTag("search-field"), size = 17,
                    options = KeyboardOptions(imeAction = ImeAction.Search), actions = KeyboardActions { keyboard?.hide() },
                ) { screens.query = it }
            }
            if (query.isNotBlank() && log.isNothing) {
                Text("Nothing found for “$query”", Modifier.padding(32.dp).fillMaxWidth(), style = editorial(24, theme.textSecondary), textAlign = TextAlign.Center)
            }
            LazyColumn(contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                section("Last time", log.last, isFirstLarge = true, ::open)
                section("Coming up", log.upcoming, isFirstLarge = false, ::open)
                section("Open", log.open, isFirstLarge = false, ::open)
            }
        }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
}

/** Nothing in any of the three lists. */
internal val LifeLog.isNothing: Boolean get() = last.isEmpty() && upcoming.isEmpty() && open.isEmpty()

private fun LazyListScope.section(title: String, hits: List<LogHit>, isFirstLarge: Boolean, open: (LogHit) -> Unit) {
    if (hits.isEmpty()) return
    item { Text(title, Modifier.padding(top = 8.dp).semantics { heading() }, style = ui(13, 600, LocalTheme.current.textTertiary)) }
    itemsIndexed(hits) { i, hit -> Hit(hit, isLarge = isFirstLarge && i == 0) { open(hit) } }
}

@Composable
private fun Hit(hit: LogHit, isLarge: Boolean, open: () -> Unit) {
    val theme = LocalTheme.current
    val color = hit.item?.let { theme.accent(it) } ?: theme.textTertiary
    val isDone = hit.item?.isCompleted == true
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).height(IntrinsicSize.Min).clip(RoundedCornerShape(14.dp)).background(theme.elevated)
            .clickable(onClick = open).testTag("search-hit").padding(horizontal = 12.dp, vertical = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(4.dp).fillMaxHeight().background(color, CircleShape))
        Column(Modifier.weight(1f)) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                if (hit.note != null) Icon(Icons.Default.Edit, "Note", Modifier.size(14.dp), tint = theme.textTertiary)
                if (isLarge) {
                    Text(hit.whenText, Modifier.weight(1f, fill = false), style = ui(24, 600, theme.goldText), maxLines = 2)
                    Text(hit.dateLabel, style = ui(14, color = theme.textSecondary), maxLines = 1)
                } else {
                    Text(
                        listOfNotNull(hit.whenText, hit.dateLabel, "Repeats".takeIf { hit.isRepeating }).joinToString(" · "),
                        style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Text(
                hit.title, style = ui(16, 600, theme.textPrimary), maxLines = 2, overflow = TextOverflow.Ellipsis,
                textDecoration = TextDecoration.LineThrough.takeIf { isDone },
            )
            if (isLarge && hit.isRepeating) Text("Repeats", style = ui(13, color = theme.textSecondary))
        }
    }
}
