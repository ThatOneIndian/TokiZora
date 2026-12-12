package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.When

/** Tasks and plans without a time yet. */
@Composable
fun TodoScreen(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val items = store.unscheduled
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp), Alignment.CenterStart) {
            Text("To do", Modifier.semantics { heading() }, style = editorial(30, theme.textPrimary))
        }
        if (items.isEmpty()) {
            Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.spacedBy(6.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                Text("Nothing waiting", style = editorial(30, theme.textPrimary))
                Text(
                    "Add “task Book tickets” or “tbd Dinner with Sam” with the + button.",
                    style = ui(15, color = theme.textSecondary), textAlign = TextAlign.Center,
                )
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 96.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                section("Plans to decide", items.filter { it.kind != ItemKind.Task }, store, screens)
                section("Tasks", items.filter { it.kind == ItemKind.Task }, store, screens)
            }
        }
    }
}

private fun LazyListScope.section(title: String, items: List<CalendarItem>, store: CalendarStore, screens: Screens) {
    if (items.isEmpty()) return
    item(title) {
        Text(title, Modifier.padding(top = 8.dp).semantics { heading() }, style = ui(13, 600, LocalTheme.current.textTertiary))
    }
    items(items, key = { it.id }) { Todo(it, store, screens) }
}

@Composable
private fun Todo(item: CalendarItem, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().background(theme.elevated, RoundedCornerShape(14.dp)).padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (item.kind == ItemKind.Task) DoneButton(item.isCompleted, item.shownTitle) { store.toggleDone(item) }
        Column(
            Modifier.weight(1f).heightIn(min = 48.dp).clickable { screens.edit(item, store) }.padding(horizontal = if (item.kind == ItemKind.Task) 4.dp else 12.dp, vertical = 6.dp),
            Arrangement.Center,
        ) {
            Text(
                item.shownTitle, style = ui(16, 500, if (item.isCompleted) theme.textTertiary else theme.textPrimary),
                textDecoration = TextDecoration.LineThrough.takeIf { item.isCompleted },
            )
            if (item.location.isNotEmpty()) Text(item.location, style = ui(13, color = theme.textSecondary))
        }
        if (!item.isCompleted) {
            TextButton({ screens.open(ItemDraft.of(item, isNew = false, zone = store.settings.viewZone).withMode(When.Fixed)) }) {
                Text("Schedule", style = ui(14, 600, theme.goldText))
            }
        }
    }
}
