// Your playlists, for the phone and the TV: songs from your stars, in an order you chose. As on
// the website (web/src/playlists.ts), a change shows at once and goes to the server after the
// ones before it; when the last is in, the list is read again.
package com.aldarbs.lodestar.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString

@Serializable
data class Playlist(val id: Int, val name: String, val createdAt: Long = 0, val updatedAt: Long = 0, val trackIds: List<String> = emptyList()) {
    // Its songs as your stars have them, in order.
    fun songs(library: List<Track>, starred: Set<String>): List<Track> {
        val known = library.associateBy { it.id }
        return trackIds.mapNotNull { id -> known[id]?.takeIf { id in starred }?.copy(starred = true) }
    }
}

@Serializable
data class PlaylistsReply(val playlists: List<Playlist> = emptyList())

// failed: never loaded, and the last try didn't work.
data class PlaylistsState(val loaded: Boolean = false, val list: List<Playlist> = emptyList(), val failed: Boolean = false) {
    fun find(id: Int): Playlist? = list.firstOrNull { it.id == id }
}

const val PLAYLIST_NAME_MAX = 80

// offer: a message with one button (Undo), where the app has them; otherwise it's just said.
class Playlists(
    private val api: Api,
    private val store: Store,
    private val scope: CoroutineScope,
    private val say: (String) -> Unit,
    private val offer: (String, String, () -> Unit) -> Unit = { text, _, _ -> say(text) },
) {
    // What the server last said, to go back to when a change can't be made. Kept on the device
    // too, so playlists still open with no signal.
    private var confirmed: List<Playlist>? =
        runCatching { json.decodeFromString<List<Playlist>>(store.playlists ?: "") }.getOrNull()
    private val _state = MutableStateFlow(PlaylistsState(confirmed != null, confirmed.orEmpty()))
    val state: StateFlow<PlaylistsState> = _state.asStateFlow()

    private val turn = Mutex()
    private var waiting = 0

    suspend fun refresh() {
        val fresh = try {
            api.playlists()
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            if (waiting == 0) confirmed.let { _state.value = PlaylistsState(it != null, it.orEmpty(), failed = it == null) }
            return
        }
        // Something changed while this was on its way: that change reads the list again itself.
        if (waiting > 0) return
        confirmed = fresh
        store.playlists = json.encodeToString(fresh)
        _state.value = PlaylistsState(true, fresh)
    }

    fun refreshSoon() { scope.launch { refresh() } }

    // Starring and unstarring change what's in a playlist, so look again each time that has.
    fun follow(starred: Flow<Set<String>>) {
        scope.launch { starred.distinctUntilChanged().collect { if (store.cookies.isNotEmpty()) refresh() } }
    }

    private fun send(problem: String, work: suspend () -> Unit) {
        waiting++
        scope.launch {
            try {
                turn.withLock { work() }
            } catch (e: SignedOut) {
                // The app is going back to sign-in.
            } catch (e: Exception) {
                say(problem)
            } finally {
                waiting--
                if (waiting == 0) refreshSoon()
            }
        }
    }

    private fun change(id: Int, to: (Playlist) -> Playlist) {
        _state.value = _state.value.copy(list = _state.value.list.map { if (it.id == id) to(it) else it })
    }

    fun create(name: String, trackIds: List<String> = emptyList(), done: (Playlist?) -> Unit = {}) {
        var made: Playlist? = null
        send("Couldn't make that playlist. Try again in a moment.") {
            try {
                val p = api.createPlaylist(name.trim(), trackIds)
                made = p
                _state.value = _state.value.let { s -> s.copy(loaded = true, failed = false, list = listOf(p) + s.list.filter { it.id != p.id }) }
            } finally {
                done(made)
            }
        }
    }

    fun rename(id: Int, name: String) {
        val to = name.trim()
        if (to.isEmpty() || to == _state.value.find(id)?.name) return
        change(id) { it.copy(name = to) }
        send("Couldn't rename it. Try again in a moment.") { api.changePlaylist(id, name = to) }
    }

    fun add(id: Int, trackIds: List<String>, at: Int? = null) {
        change(id) { p ->
            val fresh = trackIds.filter { it !in p.trackIds }
            val spot = (at ?: p.trackIds.size).coerceIn(0, p.trackIds.size)
            p.copy(trackIds = p.trackIds.take(spot) + fresh + p.trackIds.drop(spot))
        }
        send("Couldn't add that to the playlist. Try again in a moment.") { api.addToPlaylist(id, trackIds, at) }
    }

    // Takes a song out, and says where it was so it can go back there.
    fun remove(id: Int, track: Track, undo: Boolean = false): Int {
        val at = _state.value.find(id)?.trackIds?.indexOf(track.id) ?: -1
        if (at < 0) return at
        change(id) { it.copy(trackIds = it.trackIds - track.id) }
        if (undo) offer("Took ${track.title} out of the playlist", "Undo") { add(id, listOf(track.id), at) }
        send("Couldn't take ${track.title} out. Try again in a moment.") { api.removeFromPlaylist(id, track.id) }
        return at
    }

    fun reorder(id: Int, trackIds: List<String>) {
        if (trackIds == _state.value.find(id)?.trackIds) return
        change(id) { it.copy(trackIds = trackIds) }
        send("Couldn't save the new order. Try again in a moment.") { api.changePlaylist(id, trackIds = trackIds) }
    }

    fun delete(playlist: Playlist) {
        _state.value = _state.value.copy(list = _state.value.list.filter { it.id != playlist.id })
        send("Couldn't delete ${playlist.name}. Try again in a moment.") {
            api.deletePlaylist(playlist.id)
            offer("Deleted ${playlist.name}", "Undo") {
                send("Couldn't bring it back. Try again in a moment.") {
                    api.restorePlaylist(playlist.id)
                    say("${playlist.name} is back")
                }
            }
        }
    }

    fun clear() {
        confirmed = null
        store.playlists = null
        _state.value = PlaylistsState()
    }
}
