package app.hoshizora.tokizora.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import app.hoshizora.tokizora.core.CloudConflict
import app.hoshizora.tokizora.core.CloudKeep
import app.hoshizora.tokizora.core.lines
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CloudSync

/** Null where there is none to offer, like in a preview. */
internal val LocalSync = staticCompositionLocalOf<CloudSync?> { null }

/** Settings, Sync: the account, the switch, how it is doing, and what was changed on two devices. */
@Composable
fun SyncScreen(store: CalendarStore, sync: CloudSync, back: () -> Unit) {
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle("Sync · Beta", back)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
            if (sync.isCutOff) Card { Note("You were signed out. Sign in again to keep syncing. Nothing on this device is lost.", isError = true) }
            if (sync.user == null) SignIn(sync) else SignedIn(store, sync)
        }
    }
}

@Composable
private fun Action(label: String, tag: String, enabled: Boolean = true, spoken: String = label, run: () -> Unit) {
    val theme = LocalTheme.current
    // As wide as its words, so they line up with the text above.
    TextButton(run, Modifier.defaultMinSize(minWidth = 1.dp).testTag(tag).semantics { contentDescription = spoken }, enabled, contentPadding = PaddingValues()) {
        Text(label, style = ui(16, 500, if (enabled) theme.goldText else theme.textTertiary))
    }
}

@Composable
private fun Answer(sync: CloudSync) {
    val said = sync.said ?: return
    Column(Modifier.testTag("sync-said").semantics { liveRegion = LiveRegionMode.Polite }) { Note(said.text, said.isError) }
}

@Composable
private fun SignIn(sync: CloudSync) = Card {
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    // Not saved with the screen: a password stays in memory only.
    var password by remember { mutableStateOf("") }
    val address = email.trim()
    val isAddress = !sync.isBusy && '@' in address
    val isReady = isAddress && password.isNotEmpty()
    fun signIn() { if (isReady) sync.signIn(address, password) }
    if (!sync.isCutOff) Note("Your calendar is on this device only. Sign in to have it on your other devices too. Nothing is sent until you turn sync on.")
    Field(
        email, "Email", Modifier.testTag("sync-email").semantics { contentType = ContentType.EmailAddress },
        options = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
    ) { email = it }
    Field(
        password, "Password", Modifier.testTag("sync-password").semantics { contentType = ContentType.Password }, isSecret = true,
        options = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
        actions = KeyboardActions { signIn() },
    ) { password = it }
    Answer(sync)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
        Action("Sign in", "sync-sign-in", isReady) { signIn() }
        Action("Create account", "sync-sign-up", isReady) { sync.signUp(address, password) }
        Action("Forgot password", "sync-forgot", isAddress) { sync.sendReset(address) }
    }
    Action("Continue with Google", "sync-google", !sync.isBusy) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, sync.googlePage().toUri()))
        } catch (_: ActivityNotFoundException) {
            sync.said = CloudSync.Said("There is no browser on this device to sign in with.", isError = true)
        }
    }
}

private enum class Question { SignOut, Delete }

@Composable
private fun SignedIn(store: CalendarStore, sync: CloudSync) {
    val theme = LocalTheme.current
    var question by rememberSaveable { mutableStateOf<Question?>(null) }
    val email = sync.user?.email.orEmpty()
    Card {
        Switching("Sync this calendar", sync.isOn, Modifier.testTag("sync-toggle")) { if (it) sync.turnOn() else sync.turnOff() }
        Note(
            if (sync.isOn || store.cloud.userId == null) "Signed in as $email. Events, tasks, calendars and settings are the same on every device you sign in on. Travel addresses stay here."
            else "This calendar was syncing with another account. Turned on, it joins what $email has.",
        )
        if (sync.isOn) {
            Text(
                sync.line(store.settings.viewZone, LocalHour12.current),
                Modifier.padding(vertical = 4.dp).testTag("sync-line").semantics { liveRegion = LiveRegionMode.Polite }, style = ui(14, color = theme.textPrimary),
            )
            Action("Sync now", "sync-now") { sync.syncNow() }
        }
    }
    if (sync.isOn) for (conflict in store.cloud.conflicts) Conflict(store, conflict)
    Card {
        Answer(sync)
        Action("Sign out…", "sync-sign-out", !sync.isBusy) { question = Question.SignOut }
        Action("Delete account…", "sync-delete", !sync.isBusy) { question = Question.Delete }
    }
    val close = { question = null }
    when (question) {
        Question.SignOut -> {
            val waiting = when (val count = sync.waiting) {
                0 -> ""
                1 -> " 1 change made here did not reach them yet."
                else -> " $count changes made here did not reach them yet."
            }
            Ask("Sign out on this device?", "Your account and your other devices keep everything.$waiting", close) {
                Action("Sign out, keep the calendar here", "sync-out-keep") { close(); sync.signOut(clear = false) }
                if (sync.isOn) Action("Sign out and remove it from this device", "sync-out-clear") { close(); sync.signOut(clear = true) }
            }
        }
        Question.Delete -> Ask(
            "Delete your account?",
            "The account and everything it keeps on the server are deleted for good. The calendars on your devices stay where they are.", close,
        ) { Action("Delete account", "sync-delete-yes") { close(); sync.deleteAccount() } }
        null -> Unit
    }
}

@Composable
private fun Ask(title: String, text: String, close: () -> Unit, answers: @Composable () -> Unit) = AlertDialog(
    close, containerColor = LocalTheme.current.elevated,
    title = { Text(title, style = ui(20, 600)) }, text = { Text(text, style = ui(15)) },
    confirmButton = {
        Column(horizontalAlignment = Alignment.End) {
            answers()
            TextButton(close) { Text("Cancel") }
        }
    },
)

/** One item changed here and elsewhere in ways that could not be combined. The other version is on the calendar until this is settled. */
@Composable
private fun Conflict(store: CalendarStore, conflict: CloudConflict) {
    val theme = LocalTheme.current
    val shape = RoundedCornerShape(16.dp)
    val theirs = store.stored(conflict.itemId)
    val title = conflict.mine.title.ifEmpty { "Untitled" }
    Column(
        Modifier.fillMaxWidth().testTag("sync-conflict").background(theme.coral.copy(alpha = 0.12f), shape).border(1.dp, theme.coral, shape).padding(16.dp),
        Arrangement.spacedBy(6.dp),
    ) {
        Text("“$title” was changed on two devices", style = ui(16, 600, theme.textPrimary))
        for (line in conflict.lines(theirs, store.settings.viewZone, LocalHour12.current)) {
            Text(line.label, style = ui(13, 600, theme.textSecondary))
            Text("Here: ${line.mine}", maxLines = 3, style = ui(15, color = theme.textPrimary))
            Text("Other device: ${line.theirs}", maxLines = 3, style = ui(15, color = theme.textPrimary))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Action("Keep this one", "conflict-mine", spoken = "Keep this device’s version of $title") { store.resolve(conflict, CloudKeep.Mine) }
            Action("Keep the other", "conflict-theirs", spoken = "Keep the other device’s version of $title") { store.resolve(conflict, CloudKeep.Theirs) }
            if (theirs != null) Action("Keep both", "conflict-both", spoken = "Keep both versions of $title") { store.resolve(conflict, CloudKeep.Both) }
        }
    }
}
