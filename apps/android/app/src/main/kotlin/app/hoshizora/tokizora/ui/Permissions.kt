package app.hoshizora.tokizora.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable

/** One way to ask for a permission, for Settings and the setup sheet alike: call it, and [answered] hears yes or no. */
@Composable
fun rememberAsk(permission: String, answered: (Boolean) -> Unit): () -> Unit {
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission(), answered)
    return { launcher.launch(permission) }
}
