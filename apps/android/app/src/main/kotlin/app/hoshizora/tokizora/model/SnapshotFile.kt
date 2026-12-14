package app.hoshizora.tokizora.model

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** The calendar on disk: one engine snapshot, replaced in one step on every change. */
class SnapshotFile(private val file: File) {
    /**
     * `null` when nothing was saved yet. Throws when a file exists but cannot be read; callers must
     * not save over it then.
     */
    fun read(): String? = if (file.exists()) file.readText() else null

    /** Another file in the same folder, written the same way. */
    fun beside(name: String) = SnapshotFile(File(file.parentFile, name))

    fun delete() {
        file.delete()
    }

    /** A calendar was saved here, readable or not. */
    fun exists() = file.exists()

    fun write(json: String) {
        val next = File(file.path + ".new")
        FileOutputStream(next).use {
            it.write(json.toByteArray())
            it.fd.sync()
        }
        if (!next.renameTo(file)) throw IOException("could not replace ${file.name}")
    }

    /** Moves an unreadable calendar out of the way so it is kept, never overwritten. */
    fun setAside(nowMs: Long = System.currentTimeMillis()) {
        val copy = File(file.parentFile, "${file.nameWithoutExtension}.damaged-$nowMs.json")
        if (!file.renameTo(copy)) throw IOException("could not keep ${file.name} aside")
    }
}
