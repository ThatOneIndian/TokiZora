@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemTemplate
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.summary
import app.hoshizora.tokizora.core.whenText
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.Templates
import app.hoshizora.tokizora.model.placed
import java.time.ZoneId

private val EXAMPLES = listOf("Dentist Thu 2pm 1h +25m drive", "task Book tickets", "tbd Dinner with Sam", "Yoga every Tue 6 pm", "trip: Kyoto Dec 14-18")

@Composable
fun QuickAddSheet(store: CalendarStore, start: String, section: TaskSection?, close: () -> Unit) {
    val theme = LocalTheme.current
    var text by rememberSaveable(start, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue(start, TextRange(start.length))) }
    val focus = remember { FocusRequester() }
    val parsed = store.parse(text.text)
    val draft = parsed?.let { placed(it, section, store.today) }?.takeIf { it.title.isNotEmpty() }
    fun add() {
        if (draft == null) return
        // Goes through the draft so a repeating item gets its home time zone.
        val item = ItemDraft.of(draft.copy(id = Engine.newId("qa")), isNew = true, zone = store.settings.viewZone).build().copy(kind = draft.kind)
        if (!store.save(item)) return
        item.firstDay(store.settings.viewZone)?.let { store.selectedDay = it }
        close()
    }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = theme.sky) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 20.dp), Arrangement.spacedBy(16.dp)) {
            Text("✦ Quick add", Modifier.semantics { heading() }, style = ui(18, 600, theme.textPrimary))
            OutlinedTextField(
                text, { text = it }, Modifier.fillMaxWidth().focusRequester(focus).testTag("quick-add-field"),
                textStyle = ui(18, color = theme.textPrimary), singleLine = true,
                placeholder = { Text("Dentist Thu 2pm 1h", style = ui(18, color = theme.textTertiary)) },
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions { add() },
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = theme.elevated, unfocusedContainerColor = theme.elevated,
                    focusedBorderColor = theme.gold.copy(alpha = 0.6f), unfocusedBorderColor = theme.border,
                ),
            )
            val offered = Templates.matching(store.templates, text.text)
            if (offered.isNotEmpty()) TemplateChips(offered) { text = TextFieldValue(Templates.typing(it), TextRange(Templates.typing(it).length)) }
            val used = parsed?.tokens?.lastOrNull { it.kind == "template" }?.label
            if (draft != null) Preview(draft, parsed.repeatText, store.settings.viewZone, store.hour12, used) else Examples { text = TextFieldValue(it, TextRange(it.length)) }
            for (warning in parsed?.warnings.orEmpty()) {
                Text(warning, Modifier.testTag("quick-add-warning"), style = ui(14, color = theme.coralText))
            }
            Button(
                ::add, Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("quick-add-save"), enabled = draft != null, shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(theme.gold, theme.onGold, theme.gold.copy(alpha = 0.3f), theme.textTertiary),
            ) { Text("Add to calendar", style = ui(17, 600)) }
        }
        LaunchedEffect(Unit) { focus.requestFocus() }
    }
}

/** Saved templates in one row that scrolls; a tap starts the text with the slash and the name. */
@Composable
private fun TemplateChips(templates: List<ItemTemplate>, pick: (ItemTemplate) -> Unit) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("template-chips"), Arrangement.spacedBy(8.dp)) {
        for (template in templates) {
            Box(
                Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp)).background(theme.surface).clickable(role = Role.Button) { pick(template) }
                    .padding(horizontal = 16.dp).testTag("template-chip-${template.name}"),
                Alignment.Center,
            ) { Text("/${template.name}", style = ui(15, color = theme.goldText)) }
        }
    }
}

@Composable
private fun Examples(pick: (String) -> Unit) {
    val theme = LocalTheme.current
    Column {
        Text("Try", style = ui(13, 500, theme.textTertiary))
        for (example in EXAMPLES) {
            Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { pick(example) }, Alignment.CenterStart) {
                Text(example, style = ui(15, color = theme.textSecondary))
            }
        }
    }
}

@Composable
private fun Preview(item: CalendarItem, repeatText: String?, zone: ZoneId, hour12: Boolean, template: String?) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(RoundedCornerShape(12.dp)).background(theme.surface)
            .semantics(mergeDescendants = true) { }.testTag("quick-add-preview"),
    ) {
        Spacer(Modifier.width(4.dp).fillMaxHeight().background(theme.accent(item)))
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(6.dp)) {
            Text(item.title, style = ui(17, 600, theme.textPrimary))
            for (line in listOfNotNull(item.whenText(zone, hour12), repeatText, item.location.ifEmpty { null }, item.buffers.summary, template?.let { "From /$it" })) {
                Text(line, style = ui(15, color = theme.textSecondary))
            }
        }
    }
}
