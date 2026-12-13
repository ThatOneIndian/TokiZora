package app.hoshizora.tokizora.model

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.util.Log
import androidx.core.net.toUri
import app.hoshizora.tokizora.TokizoraApp
import app.hoshizora.tokizora.core.EngineException
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.Executors

/**
 * A folder the user chose with the system picker, reached through its tree address with
 * [DocumentsContract] and the content resolver only. The provider may be a slow cloud app, so
 * callers must be off the main thread.
 */
class TreeFolder(private val resolver: ContentResolver, private val tree: Uri) : BackupFolder {
    private class Doc(val id: String, val name: String)

    private val rootId = DocumentsContract.getTreeDocumentId(tree)
    private fun uriOf(id: String) = DocumentsContract.buildDocumentUriUsingTree(tree, id)

    /** Files only. A missing folder is an error: some providers answer with nothing instead of a cursor. */
    private fun files(): List<Doc> {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, rootId)
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val cursor = resolver.query(children, columns, null, null, null) ?: throw FileNotFoundException("the folder is gone")
        return cursor.use {
            buildList {
                while (it.moveToNext()) {
                    if (it.getString(2) != DocumentsContract.Document.MIME_TYPE_DIR) add(Doc(it.getString(0), it.getString(1)))
                }
            }
        }
    }

    override fun names(): List<String> = files().map { it.name }

    override fun write(name: String, text: String) {
        val existing = files().firstOrNull { it.name == name }
        val target = existing?.let { uriOf(it.id) }
            ?: DocumentsContract.createDocument(resolver, uriOf(rootId), MIME, name)
            ?: throw IOException("could not create $name")
        try {
            // "wt" also shortens a longer file that is being replaced.
            (resolver.openOutputStream(target, "wt") ?: throw IOException("could not open $name")).use { it.write(text.toByteArray()) }
        } catch (e: Exception) {
            try {
                DocumentsContract.deleteDocument(resolver, target)
            } catch (_: Exception) {
                // Nothing more to do for a half file we cannot remove.
            }
            throw e
        }
    }

    override fun delete(name: String) {
        files().firstOrNull { it.name == name }?.let { DocumentsContract.deleteDocument(resolver, uriOf(it.id)) }
    }

    companion object {
        const val MIME = "application/json"

        /** The name to show for a chosen folder. */
        fun nameOf(resolver: ContentResolver, tree: Uri): String = try {
            resolver.query(
                DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)),
                arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null,
            )?.use { if (it.moveToFirst()) it.getString(0) else null }
        } catch (_: RuntimeException) {
            null
        } ?: tree.lastPathSegment?.substringAfterLast(':')?.substringAfterLast('/')?.ifEmpty { null } ?: "Chosen folder"
    }
}

/** Automatic copies: when one is due, and the alarm that makes it happen with the app closed. */
object BackupJob {
    const val ACTION = "app.hoshizora.tokizora.BACKUP"
    private const val DAY_MS = 24L * 60 * 60 * 1000

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    fun runner(app: TokizoraApp) = BackupRunner(
        app.backupState, TokizoraApp.snapshotFile(app), { TreeFolder(app.contentResolver, it.toUri()) },
        { AppSettings(TokizoraApp.storage(app)).viewZone },
    )

    /**
     * Makes a copy if one is due (or [force]d) and sets the next check. Safe to call any time, from
     * anywhere; the work is on another thread and [done] comes back on the main one.
     */
    fun check(context: Context, force: Boolean = false, done: (BackupOutcome) -> Unit = {}) {
        val app = context.applicationContext as TokizoraApp
        worker.execute {
            val outcome = try {
                runner(app).run(force)
            } catch (e: Exception) {
                Log.w("Tokizora", "Backup not made", e)
                BackupOutcome.Failed(if (e is EngineException) BackupRunner.UNREADABLE else BackupRunner.UNREACHABLE)
            } finally {
                // Whatever went wrong, the weekly check goes on.
                try { schedule(app) } catch (e: Exception) { Log.w("Tokizora", "Backup alarm not set", e) }
            }
            main.post { done(outcome) }
        }
    }

    private const val BOTH = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    /**
     * A folder was chosen: keep the permission, let go of the old folder's, and make a copy at once
     * (a one-off copy elsewhere must not delay the first one here).
     */
    fun choose(context: Context, tree: Uri, done: (BackupOutcome) -> Unit) {
        val app = context.applicationContext as TokizoraApp
        worker.execute {
            val state = app.backupState
            val outcome = try {
                app.contentResolver.takePersistableUriPermission(tree, BOTH)
                state.folder?.takeIf { it != tree.toString() }?.let { release(app, it) }
                state.folder = tree.toString()
                state.folderName = TreeFolder.nameOf(app.contentResolver, tree)
                state.problem = null
                state.forgetLast()
                runner(app).run(force = true)
            } catch (e: RuntimeException) {
                Log.w("Tokizora", "Folder not usable", e)
                BackupOutcome.Failed("That folder can’t be used. Choose another one.").also { state.problem = it.text }
            }
            try { schedule(app) } catch (e: Exception) { Log.w("Tokizora", "Backup alarm not set", e) }
            main.post { done(outcome) }
        }
    }

    /** No more automatic copies. What is already in the folder stays. */
    fun stop(context: Context) {
        val app = context.applicationContext as TokizoraApp
        worker.execute {
            val state = app.backupState
            state.folder?.let { release(app, it) }
            state.folder = null
            state.folderName = null
            state.problem = null
            schedule(app)
        }
    }

    private fun release(app: TokizoraApp, uri: String) {
        try {
            app.contentResolver.releasePersistableUriPermission(uri.toUri(), BOTH)
        } catch (_: RuntimeException) {
            // Already gone.
        }
    }

    /** Looks again in a day, or stops looking when there is no folder. Not exact, and never the alert alarm. */
    private fun schedule(app: TokizoraApp) {
        val alarm = PendingIntent.getBroadcast(
            app, 1, Intent(app, AlertReceiver::class.java).setAction(ACTION), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val manager = app.getSystemService(AlarmManager::class.java)
        if (app.backupState.folder == null) manager.cancel(alarm)
        else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + DAY_MS, alarm)
    }
}
