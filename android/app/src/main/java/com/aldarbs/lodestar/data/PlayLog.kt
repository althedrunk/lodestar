// Plays that couldn't be sent (no signal), kept on the phone and sent once the server can be
// reached, so listening offline still counts in your history, Stats and scrobbles.
package com.aldarbs.lodestar.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString

@Serializable
private data class Play(val id: String, val startedAt: Long)

class PlayLog(private val store: Store) {
    private val lock = Any()

    private fun read(): List<Play> = runCatching { json.decodeFromString<List<Play>>(store.pendingPlays) }.getOrDefault(emptyList())
    private fun write(plays: List<Play>) { store.pendingPlays = json.encodeToString(plays.takeLast(1000)) }

    fun add(id: String, startedAt: Long) = synchronized(lock) { write(read() + Play(id, startedAt)) }

    // Sends what's waiting, oldest first; stops at the first failure and keeps the rest.
    suspend fun flush(api: Api) {
        while (true) {
            val next = synchronized(lock) { read().firstOrNull() } ?: return
            try {
                api.played(next.id, next.startedAt)
            } catch (e: SignedOut) {
                return
            } catch (e: ApiError) {
                // The server refused this one for good (say the song was removed): drop it.
                if (e.message?.startsWith("Can't reach") == true) return
            }
            synchronized(lock) { write(read().drop(1)) }
        }
    }
}
