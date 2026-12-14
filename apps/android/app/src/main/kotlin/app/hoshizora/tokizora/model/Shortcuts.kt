package app.hoshizora.tokizora.model

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import app.hoshizora.tokizora.MainActivity

/** What other apps and the launcher can ask of Tokizora: a way in that works from a cold start and while it runs. */
object Shortcuts {
    const val SHOW_TODAY = "app.hoshizora.tokizora.SHOW_TODAY"
    const val FIND_TIME = "app.hoshizora.tokizora.FIND_TIME"
    private const val MAX = 300
    private val link = Regex("""https?://\S+""")
    private val breaks = Regex("""\s*[\r\n]+\s*""")

    /**
     * The text for Quick Add from what another app shares: line breaks become spaces, ends are trimmed,
     * at most 300 characters. A bare link comes after the subject, if there is one ("Concert tickets https://…").
     */
    fun quickAddText(text: String?, subject: String? = null): String {
        val body = text.orEmpty().replace(breaks, " ").trim()
        val title = subject.orEmpty().replace(breaks, " ").trim()
        val joined = if (title.isNotEmpty() && link.matches(body)) "$title $body" else body
        return joined.take(MAX).trim()
    }
}

/** A Quick Settings tile that opens Quick Add, also with the phone locked (after it is unlocked). */
class AddTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() }
    }

    override fun onClick() {
        if (isLocked) unlockAndRun(::open) else open()
    }

    private fun open() {
        val intent = Intent(this, MainActivity::class.java).setAction(AgendaWidget.QUICK_ADD).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        // Android 14 takes only a PendingIntent here.
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        } else {
            @SuppressLint("StartActivityAndCollapseDeprecated")
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }
}
