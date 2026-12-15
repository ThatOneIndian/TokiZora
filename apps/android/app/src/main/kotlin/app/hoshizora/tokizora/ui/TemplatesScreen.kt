package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.ItemTemplate
import app.hoshizora.tokizora.model.AlertChoices
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.Templates

/** Saved starting points for Quick Add: the list, and each one in a form. */
@Composable
fun TemplatesScreen(store: CalendarStore, back: () -> Unit) {
    val theme = LocalTheme.current
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle("Templates", back)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
            val templates = store.templates
            if (templates.isEmpty()) {
                Note("Save an event as a template from its menu, then type / in Quick Add.")
            } else {
                Card {
                    for (template in templates) {
                        val calendar = store.templateCalendars(template.calendarId).firstOrNull { it.id == template.calendarId }?.displayName
                        Column(
                            Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button) { editing = template.id }.padding(vertical = 8.dp)
                                .testTag("template-${template.name}"),
                            Arrangement.Center,
                        ) {
                            Text(template.name, style = ui(16, color = theme.textPrimary))
                            val detail = listOfNotNull(Templates.lengthText(template), calendar).joinToString(" · ")
                            if (detail.isNotEmpty()) Text(detail, style = ui(13, color = theme.textSecondary))
                        }
                    }
                }
                Note("Type / and a name in Quick Add. What you type there wins over what the template says.")
            }
        }
    }
    editing?.let { id -> store.templates.firstOrNull { it.id == id }?.let { TemplateForm(it, store) { editing = null } } }
}

@Composable
private fun TemplateForm(template: ItemTemplate, store: CalendarStore, close: () -> Unit) {
    val theme = LocalTheme.current
    var name by rememberSaveable { mutableStateOf(template.name) }
    var title by rememberSaveable { mutableStateOf(template.title) }
    var length by rememberSaveable { mutableStateOf(template.durationMin) }
    var calendar by rememberSaveable { mutableStateOf(template.calendarId) }
    var alert by rememberSaveable { mutableStateOf(template.alertLeadMin) }
    var isUrgent by rememberSaveable { mutableStateOf(template.isUrgent) }
    val problem = Templates.problem(name)
    val replaced = Templates.replaced(name, store.templates, template.id)
    AlertDialog(
        close, containerColor = theme.elevated,
        title = { Text("Edit template", style = ui(20, 600)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Field(name, "Name", Modifier.testTag("template-name"), size = 18) { name = it }
                NameNote(problem, replaced)
                Field(title, "Title", Modifier.testTag("template-title"), size = 18) { title = it }
                if (Templates.hasLength(template)) Choice("Length", Templates.lengthOptions(length), length) { length = it }
                val calendars = store.templateCalendars(template.calendarId)
                if (calendars.size > 1) Choice("Calendar", calendars.map { it.id to it.displayName }, calendar) { calendar = it }
                Choice("Alert", AlertChoices.options(alert, "As usual"), alert) { alert = it; isUrgent = isUrgent && (it ?: 0) >= 0 }
                if ((alert ?: 0) >= 0) AlarmRow(isUrgent, store) { isUrgent = it }
                TextButton({ close(); store.deleteTemplate(template.id) }, Modifier.testTag("template-delete"), contentPadding = androidx.compose.foundation.layout.PaddingValues()) {
                    Text("Delete", style = ui(16, 500, theme.coralText))
                }
            }
        },
        confirmButton = {
            TextButton(
                { if (store.saveTemplate(template.copy(name = name, title = title.trim(), durationMin = length, calendarId = calendar, alertLeadMin = alert, isUrgent = isUrgent))) close() },
                Modifier.testTag("template-save"), enabled = problem == null && Templates.tidy(name).isNotEmpty() && title.isNotBlank(),
            ) { Text("Save") }
        },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    )
}

@Composable
private fun NameNote(problem: String?, replaced: ItemTemplate?) {
    Note(problem ?: if (replaced != null) "Replaces the one with this name." else "Typed after a slash in Quick Add.", isError = problem != null)
}

/** The menu's Save as template: a name, suggested from the title. */
@Composable
fun SaveTemplateDialog(template: ItemTemplate, store: CalendarStore, close: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(Templates.tidy(template.name).take(Templates.MAX_NAME)) }
    val problem = Templates.problem(name)
    val replaced = Templates.replaced(name, store.templates)
    AlertDialog(
        close, containerColor = LocalTheme.current.elevated,
        title = { Text("Save as template", style = ui(20, 600)) },
        text = {
            Column {
                Field(name, "Name", Modifier.testTag("template-name"), size = 18) { name = it }
                NameNote(problem, replaced)
                Note("Keeps the length, calendar, alert, prep and travel, checklist, place and notes, not the day.")
            }
        },
        confirmButton = {
            TextButton(
                { if (store.saveTemplate(template.copy(name = name))) close() }, Modifier.testTag("template-save"),
                enabled = problem == null && Templates.tidy(name).isNotEmpty(),
            ) { Text("Save") }
        },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    )
}
