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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.When
import app.hoshizora.tokizora.model.items

/** Tasks and plans without a time yet, by the week or month they are meant for. */
@Composable
fun TodoScreen(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val buckets = store.taskBuckets
    val folded = store.settings.foldedTodo
    val isEmpty = TaskSection.entries.all { buckets.items(it).isEmpty() }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp), Alignment.CenterStart) {
            Text("To do", Modifier.semantics { heading() }, style = editorial(30, theme.textPrimary))
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 96.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (isEmpty) item("empty") {
                Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
                    Text("Nothing waiting", style = editorial(30, theme.textPrimary))
                    Text("Add “task Book tickets” or “tbd Dinner with Sam” with the + button.", style = ui(15, color = theme.textSecondary), textAlign = TextAlign.Center)
                }
            }
            for (section in TaskSection.entries) {
                val list = buckets.items(section)
                // Later only appears when something waits there; the others stay as places to add to.
                if (list.isEmpty() && section == TaskSection.Later) continue
                val isFolded = section.name in folded
                section(section, list.size, isFolded, { store.settings.foldedTodo = if (isFolded) folded - section.name else folded + section.name }, screens)
                if (!isFolded) items(list, key = { it.id }) { Todo(it, section, store, screens) }
            }
        }
    }
}

private fun LazyListScope.section(section: TaskSection, count: Int, isFolded: Boolean, toggle: () -> Unit, screens: Screens) {
    item(section.name) {
        val theme = LocalTheme.current
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).heightIn(min = 48.dp).clickable(onClickLabel = if (isFolded) "Unfold" else "Fold", onClick = toggle)
                    .spokenAs("${section.label}, $count${if (isFolded) ", folded" else ""}").testTag("todo-${section.name}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Default.KeyboardArrowDown, null, Modifier.rotate(if (isFolded) -90f else 0f), theme.textTertiary)
                Text(section.label, Modifier.semantics { heading() }, style = ui(13, 600, theme.textTertiary))
                Text(" · $count", style = ui(13, color = theme.textTertiary))
            }
            if (section != TaskSection.Later) {
                IconButton({ screens.quickAddSection = section; screens.quickAdd = "" }, Modifier.testTag("todo-add-${section.name}")) {
                    Icon(Icons.Default.Add, "Add to ${section.label}", tint = theme.goldText)
                }
            }
        }
    }
}

@Composable
internal fun Todo(item: CalendarItem, section: TaskSection, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    var isMenuOpen by remember { mutableStateOf(false) }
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
        if (!item.isCompleted) Box {
            IconButton({ isMenuOpen = true }, Modifier.testTag("todo-menu")) { Icon(Icons.Default.MoreVert, "More for ${item.shownTitle}", tint = theme.textSecondary) }
            DropdownMenu(isMenuOpen, { isMenuOpen = false }, containerColor = theme.elevated) {
                DropdownMenuItem({ Text("Schedule") }, { isMenuOpen = false; screens.open(store.draft(item).withMode(When.Fixed)) })
                Text("Move to…", Modifier.padding(horizontal = 12.dp, vertical = 8.dp), style = ui(13, color = theme.textSecondary))
                for (target in TaskSection.entries.filter { it.canChoose && it != section }) {
                    DropdownMenuItem({ Text(target.label) }, { isMenuOpen = false; store.moveTo(item, target) })
                }
            }
        }
    }
}
