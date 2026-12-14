package app.hoshizora.tokizora.model

import android.content.Context
import android.os.Build
import android.content.pm.PackageManager

/** The calm setup sheet: once per install, and only for a phone that has never had Tokizora's data. */
object FirstRun {
    private const val SEEN = "setupSeen"

    /**
     * Only when nothing was ever marked, there is no saved calendar, no stored setting, and the app was
     * never updated (an update of an install from before this sheet existed brings data along).
     */
    fun isDue(wasSeen: Boolean, hasCalendar: Boolean, hasSettings: Boolean, wasUpdated: Boolean) =
        !wasSeen && !hasCalendar && !hasSettings && !wasUpdated

    /**
     * True when the sheet should show now. It is marked as seen before this returns, so that a crash
     * never brings it back. Call it before anything has been saved.
     */
    fun take(context: Context, storage: SettingsStorage, file: SnapshotFile, wasUpdated: Boolean = wasUpdated(context)): Boolean {
        val due = try {
            isDue(storage[SEEN] != null, file.exists(), !storage.isEmpty(), wasUpdated)
        } catch (_: Exception) {
            false // When in doubt, say nothing.
        }
        // Marked either way: an install that has data never needs asking later.
        if (storage[SEEN] == null) storage[SEEN] = "true"
        return due
    }

    private fun wasUpdated(context: Context): Boolean {
        val info = if (Build.VERSION.SDK_INT >= 33) context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
        else @Suppress("DEPRECATION") context.packageManager.getPackageInfo(context.packageName, 0)
        return info.firstInstallTime != info.lastUpdateTime
    }
}
