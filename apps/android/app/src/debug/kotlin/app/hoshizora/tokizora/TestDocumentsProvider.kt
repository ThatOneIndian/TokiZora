package app.hoshizora.tokizora

import android.database.Cursor
import android.database.MatrixCursor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import java.io.File
import java.io.FileNotFoundException

/**
 * A folder of the app's cache as a documents provider, the way a cloud app or the file manager
 * offers one, so the backup folder code can be tested against the real [android.provider.DocumentsContract]
 * calls. Debug builds only; it lists no roots, so no picker ever shows it.
 */
class TestDocumentsProvider : DocumentsProvider() {
    companion object {
        const val ROOT = "root"
        /** Opening a file fails, as a cloud provider may when it is offline. */
        @Volatile var failOpen = false
    }

    private val base get() = File(context!!.cacheDir, "testdocs")

    override fun onCreate() = true

    private fun fileOf(id: String): File {
        val file = if (id == ROOT) base else File(base, id.removePrefix("$ROOT/"))
        if (!file.exists()) throw FileNotFoundException(id)
        return file
    }

    private fun idOf(file: File) = if (file == base) ROOT else "$ROOT/${file.relativeTo(base).path}"

    private fun row(cursor: MatrixCursor, file: File) {
        cursor.newRow()
            .add(Document.COLUMN_DOCUMENT_ID, idOf(file))
            .add(Document.COLUMN_DISPLAY_NAME, if (file == base) "Backups" else file.name)
            .add(Document.COLUMN_MIME_TYPE, if (file.isDirectory) Document.MIME_TYPE_DIR else "application/json")
            .add(Document.COLUMN_FLAGS, if (file.isDirectory) Document.FLAG_DIR_SUPPORTS_CREATE else Document.FLAG_SUPPORTS_DELETE or Document.FLAG_SUPPORTS_WRITE)
            .add(Document.COLUMN_SIZE, file.length())
            .add(Document.COLUMN_LAST_MODIFIED, file.lastModified())
    }

    private val columns = arrayOf(
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
        Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED,
    )

    override fun queryRoots(projection: Array<out String>?): Cursor = MatrixCursor(projection ?: arrayOf(Root.COLUMN_ROOT_ID))

    override fun queryDocument(documentId: String, projection: Array<out String>?): Cursor =
        MatrixCursor(columns).also { row(it, fileOf(documentId)) }

    override fun queryChildDocuments(parentDocumentId: String, projection: Array<out String>?, sortOrder: String?): Cursor {
        val cursor = MatrixCursor(columns)
        (fileOf(parentDocumentId).listFiles() ?: throw FileNotFoundException(parentDocumentId)).forEach { row(cursor, it) }
        return cursor
    }

    override fun openDocument(documentId: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
        if (failOpen) throw FileNotFoundException("offline")
        return ParcelFileDescriptor.open(fileOf(documentId), ParcelFileDescriptor.parseMode(mode))
    }

    override fun createDocument(parentDocumentId: String, mimeType: String, displayName: String): String {
        val file = File(fileOf(parentDocumentId), displayName)
        if (mimeType == Document.MIME_TYPE_DIR) file.mkdirs() else file.createNewFile()
        return idOf(file)
    }

    override fun deleteDocument(documentId: String) {
        fileOf(documentId).deleteRecursively()
    }

    override fun isChildDocument(parentDocumentId: String, documentId: String) = documentId.startsWith(parentDocumentId)
}
