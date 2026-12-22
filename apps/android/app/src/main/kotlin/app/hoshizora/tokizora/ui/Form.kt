@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.SeriesScope
import android.content.res.Configuration
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import app.hoshizora.tokizora.core.WeekStart
import java.util.Locale

/** Building blocks shared by the editor and Settings. */
@Composable
fun Card(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val theme = LocalTheme.current
    Column {
        if (title != null) Text(title, Modifier.padding(start = 4.dp, bottom = 6.dp).semantics { heading() }, style = ui(13, 600, theme.textTertiary))
        Column(Modifier.fillMaxWidth().background(theme.elevated, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp, vertical = 8.dp), content = content)
    }
}

@Composable
fun Note(text: String, isError: Boolean = false) {
    val theme = LocalTheme.current
    Text(text, Modifier.padding(vertical = 4.dp), style = ui(13, color = if (isError) theme.coralText else theme.textSecondary))
}

@Composable
fun Field(
    value: String, label: String, modifier: Modifier = Modifier, size: Int = 16, isMultiline: Boolean = false, isSecret: Boolean = false,
    decoration: TextDecoration? = null, options: KeyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
    actions: KeyboardActions = KeyboardActions.Default, change: (String) -> Unit,
) {
    val theme = LocalTheme.current
    val source = remember { MutableInteractionSource() }
    val colors = TextFieldDefaults.colors(
        focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
        focusedIndicatorColor = theme.gold, unfocusedIndicatorColor = theme.border,
    )
    val shown = if (isSecret) PasswordVisualTransformation() else VisualTransformation.None
    // A Material text field without its side margins, so text lines up with the rows around it.
    BasicTextField(
        value, change, modifier.fillMaxWidth().heightIn(min = 56.dp), singleLine = !isMultiline, maxLines = if (isMultiline) 8 else 1,
        textStyle = ui(size, if (size > 16) 500 else 400, theme.textPrimary).copy(textDecoration = decoration),
        keyboardOptions = options, keyboardActions = actions, interactionSource = source, cursorBrush = SolidColor(theme.gold),
        visualTransformation = shown,
    ) { inner ->
        TextFieldDefaults.DecorationBox(
            value, inner, enabled = true, singleLine = !isMultiline, shown, source, label = { Text(label) }, colors = colors,
            contentPadding = TextFieldDefaults.contentPaddingWithLabel(start = 0.dp, end = 0.dp),
        )
    }
}

/** A row that shows its value and opens a menu of the others. */
@Composable
fun <T> Choice(label: String, options: List<Pair<T, String>>, selected: T, modifier: Modifier = Modifier, pick: (T) -> Unit) {
    val theme = LocalTheme.current
    var isOpen by remember { mutableStateOf(false) }
    Box(modifier) {
        ValueRow(label, options.firstOrNull { it.first == selected }?.second.orEmpty()) { isOpen = true }
        Box(Modifier.align(Alignment.BottomEnd)) {
            DropdownMenu(isOpen, { isOpen = false }, containerColor = theme.surface) {
                for ((value, name) in options) {
                    DropdownMenuItem(
                        { Text(name, style = ui(16, if (value == selected) 600 else 400, if (value == selected) theme.goldText else theme.textPrimary)) },
                        { isOpen = false; pick(value) },
                    )
                }
            }
        }
    }
}

@Composable
fun ValueRow(label: String, value: String, open: (() -> Unit)? = null) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).then(if (open != null) Modifier.clickable(role = Role.Button, onClick = open) else Modifier.semantics(true) { }),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, Modifier.padding(end = 16.dp), style = ui(16, color = theme.textPrimary))
        Text(value, Modifier.weight(1f), style = ui(16, color = if (open != null) theme.goldText else theme.textSecondary), textAlign = TextAlign.End)
    }
}

@Composable
fun Switching(label: String, isOn: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, detail: String? = null, change: (Boolean) -> Unit) {
    val theme = LocalTheme.current
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(isOn, enabled, Role.Switch, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = ui(16, color = if (enabled) theme.textPrimary else theme.textTertiary))
            if (detail != null) Text(detail, style = ui(13, color = theme.textSecondary))
        }
        Switch(isOn, null, enabled = enabled, colors = SwitchDefaults.colors(checkedTrackColor = theme.gold, checkedThumbColor = theme.onGold, uncheckedTrackColor = theme.surface))
    }
}

@Composable
fun DoneButton(isDone: Boolean, name: String, toggle: () -> Unit) {
    val theme = LocalTheme.current
    IconButton(toggle) {
        Icon(
            painterResource(if (isDone) R.drawable.ic_done else R.drawable.ic_open), if (isDone) "Mark $name not done" else "Mark $name done",
            Modifier.size(24.dp), if (isDone) theme.goldText else theme.textTertiary,
        )
    }
}

/**
 * The phone's language with this app's first day of the week, for pickers that take both from the
 * locale (the Material date picker). `-u-fw-` is the standard way to say it.
 */
@Composable
fun WeekStartLocale(content: @Composable () -> Unit) {
    val configuration = LocalConfiguration.current
    val start = LocalWeekStart.current
    val adjusted = remember(configuration, start) {
        Configuration(configuration).apply { setLocale(weekLocale(configuration.locales[0], start)) }
    }
    CompositionLocalProvider(LocalConfiguration provides adjusted, content = content)
}

fun weekLocale(base: Locale, start: WeekStart): Locale =
    Locale.Builder().setLocale(base).setUnicodeLocaleKeyword("fw", start.name.take(3).lowercase()).build()

/** Asks which occurrences a change is for. */
@Composable
fun ScopeDialog(title: String, scopes: List<SeriesScope>, close: () -> Unit, choose: (SeriesScope) -> Unit) = AlertDialog(
    close, containerColor = LocalTheme.current.elevated,
    title = { Text(title, style = ui(20, 600)) },
    confirmButton = {
        Column(horizontalAlignment = Alignment.End) {
            for (scope in scopes) TextButton({ close(); choose(scope) }) { Text(scope.label, color = LocalTheme.current.goldText) }
            TextButton(close) { Text("Cancel") }
        }
    },
)
