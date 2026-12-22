package app.hoshizora.tokizora.cloud

import kotlinx.serialization.json.JsonArray

/** [isOffline]: there was no answer at all. */
class CloudException(message: String, val isOffline: Boolean = false) : Exception(message)

/** What the sync needs from a server. The records are the engine's own JSON; nothing here looks inside. */
interface CloudServer {
    /** Records above [cursor], lowest revision first, at most [PAGE_SIZE]. */
    suspend fun pull(cursor: Long): JsonArray

    /** Answers with the changes it took. */
    suspend fun push(changes: JsonArray): JsonArray

    /** Calls [onNews] when the account changed (with its revision, if known) until it is cancelled. */
    suspend fun listen(onNews: (Long?) -> Unit)

    companion object {
        const val PAGE_SIZE = 500
    }
}
