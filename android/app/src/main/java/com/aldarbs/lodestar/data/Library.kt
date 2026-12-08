// Your stars, shared by every screen so a star changes everywhere at once. While any song is
// still being made ready, the list refreshes every few seconds.
package com.aldarbs.lodestar.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

// offline: the server couldn't be reached, so this is what's downloaded on the phone.
data class LibraryState(val loaded: Boolean = false, val tracks: List<Track> = emptyList(), val starred: Set<String> = emptySet(), val offline: Boolean = false) {
    private val byId by lazy { tracks.associateBy { it.id } }
    fun known(id: String): Track? = byId[id]

    // Fresh state for one song from the shared list, falling back to what a screen loaded.
    fun latest(track: Track): Track = (byId[track.id] ?: track).copy(starred = track.id in starred)
}

class Library(private val api: Api, private val downloads: Downloads, private val scope: CoroutineScope, private val say: (String) -> Unit) {
    private var tracks: List<Track> = emptyList()
    private var loaded = false
    private var offline = false
    // Stars pressed but not yet confirmed by the server, so the button answers at once.
    private val pending = mutableMapOf<String, Boolean>()
    private val _state = MutableStateFlow(LibraryState())
    val state: StateFlow<LibraryState> = _state.asStateFlow()
    private var poll: Job? = null

    private fun emit() {
        val starred = tracks.filter { it.starred }.map { it.id }.toMutableSet()
        for ((id, on) in pending) if (on) starred.add(id) else starred.remove(id)
        _state.value = LibraryState(loaded, tracks, starred, offline)
    }

    suspend fun refresh() {
        poll?.cancel()
        try {
            // A song on the phone always plays, even while the server's own copy is missing
            // or being fetched again.
            tracks = api.library().map { t ->
                if (!t.ready && t.starred && downloads.state.value.isSaved(t.id)) t.copy(state = "ready", stage = null) else t
            }
            loaded = true
            offline = false
            emit()
            // Unstarred songs come off the phone too. An empty list is more likely a hiccup
            // than every star gone, so it never clears downloads.
            if (tracks.isNotEmpty()) downloads.keepOnly(tracks.filter { it.starred }.map { it.id }.toSet())
        } catch (e: ApiError) {
            if (e !is SignedOut && (!loaded || offline)) {
                val saved = downloads.savedTracks()
                if (saved.isNotEmpty()) {
                    tracks = saved
                    loaded = true
                    offline = true
                    emit()
                }
            }
            throw e
        } finally {
            if (tracks.any { it.state == "finding" }) {
                poll = scope.launch {
                    delay(5000)
                    runCatching { refresh() }
                }
            }
        }
    }

    fun refreshSoon() { scope.launch { runCatching { refresh() } } }

    fun setTrackStar(id: String, on: Boolean, title: String? = null) {
        pending[id] = on
        emit()
        scope.launch {
            try {
                if (on) api.starTrack(id) else api.unstarTrack(id)
                if (on && title != null) say("Added $title to your stars")
            } catch (e: SignedOut) {
                // The app is going back to sign-in.
            } catch (e: Exception) {
                say(if (on) "Couldn't add that song. Try again in a moment." else "Couldn't remove that song. Try again in a moment.")
            } finally {
                runCatching { refresh() }
                pending.remove(id)
                emit()
            }
        }
    }

    fun setAlbumStar(albumId: String, trackIds: List<String>, on: Boolean, title: String? = null, done: () -> Unit = {}) {
        for (id in trackIds) pending[id] = on
        emit()
        scope.launch {
            try {
                if (on) api.starAlbum(albumId) else api.unstarAlbum(albumId)
                if (on && title != null) say("Added $title to your stars")
            } catch (e: SignedOut) {
            } catch (e: Exception) {
                say("Couldn't change that album. Try again in a moment.")
            } finally {
                runCatching { refresh() }
                for (id in trackIds) pending.remove(id)
                emit()
                done()
            }
        }
    }

    fun clear() {
        poll?.cancel()
        tracks = emptyList()
        loaded = false
        offline = false
        pending.clear()
        emit()
    }
}
