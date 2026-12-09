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

// How long Undo is offered after unstarring.
const val UNDO_MS = 6000L

class Library(
    private val api: Api,
    private val downloads: Downloads,
    private val scope: CoroutineScope,
    private val say: (String) -> Unit,
    private val offer: (String, String, () -> Unit) -> Unit,
) {
    private var tracks: List<Track> = emptyList()
    private var loaded = false
    private var offline = false
    // Stars pressed but not yet confirmed by the server, so the button answers at once.
    private val pending = mutableMapOf<String, Boolean>()
    private val _state = MutableStateFlow(LibraryState())
    val state: StateFlow<LibraryState> = _state.asStateFlow()
    private var poll: Job? = null
    // Songs just unstarred keep their download until Undo has gone, by when.
    private val holding = mutableMapOf<String, Long>()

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
            if (tracks.isNotEmpty()) {
                val now = System.currentTimeMillis()
                holding.entries.removeAll { it.value < now }
                downloads.keepOnly(tracks.filter { it.starred }.map { it.id }.toSet() + holding.keys)
            }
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
            val finding = tracks.any { it.state == "finding" }
            if (finding || tracks.any { it.upgrade == "looking" }) {
                poll = scope.launch {
                    delay(if (finding) 5000 else 15000)
                    runCatching { refresh() }
                }
            }
        }
    }

    fun refreshSoon() { scope.launch { runCatching { refresh() } } }

    // After an unstar: a message with Undo, which puts the stars back as they were. Downloads
    // stay until Undo has gone, then the next refresh takes them off the phone.
    private fun offerUndo(ids: List<String>, removedAt: Long?, name: String?) {
        val text = if (name != null) "Removed $name from your stars" else "Removed from your stars"
        if (removedAt == null || ids.isEmpty()) return say(text)
        offer(text, "Undo") { restore(ids, removedAt) }
        scope.launch {
            delay(UNDO_MS + 1500)
            runCatching { refresh() }
        }
    }

    private fun hold(ids: Collection<String>) {
        val until = System.currentTimeMillis() + UNDO_MS + 1000
        for (id in ids) holding[id] = until
    }

    private fun restore(ids: List<String>, removedAt: Long) {
        for (id in ids) pending[id] = true
        emit()
        scope.launch {
            try {
                api.restoreStars(ids, removedAt)
                say("Back in your stars")
            } catch (e: SignedOut) {
            } catch (e: Exception) {
                say("Couldn't undo that. Try starring it again.")
            } finally {
                runCatching { refresh() }
                for (id in ids) pending.remove(id)
                emit()
            }
        }
    }

    // Your stars, Quality: ask for a better copy of a song below your quality, or keep it.
    fun findBetter(t: Track) = qualityAction(t, "Looking for a better copy of ${t.title}") { api.findBetter(t.id) }
    fun keepCopy(t: Track) = qualityAction(t, "Keeping ${t.title} as it is") { api.keepCopy(t.id) }

    private fun qualityAction(t: Track, done: String, call: suspend () -> Unit) {
        scope.launch {
            try {
                call()
                say(done)
            } catch (e: SignedOut) {
            } catch (e: Exception) {
                say("Couldn't do that for ${t.title}. Try again in a moment.")
            } finally {
                runCatching { refresh() }
            }
        }
    }

    fun setTrackStar(id: String, on: Boolean, title: String? = null) {
        val name = title ?: tracks.firstOrNull { it.id == id }?.title
        if (!on) hold(listOf(id))
        pending[id] = on
        emit()
        scope.launch {
            try {
                if (on) {
                    api.starTrack(id)
                    if (title != null) say("Added $title to your stars")
                } else {
                    offerUndo(listOf(id), api.unstarTrack(id), name)
                }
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
        // Only the songs that were starred come back with Undo.
        val wereStarred = trackIds.filter { it in _state.value.starred }
        val name = title ?: tracks.firstOrNull { it.albumId == albumId }?.album
        if (!on) hold(wereStarred)
        for (id in trackIds) pending[id] = on
        emit()
        scope.launch {
            try {
                if (on) {
                    api.starAlbum(albumId)
                    if (title != null) say("Added $title to your stars")
                } else {
                    offerUndo(wereStarred, api.unstarAlbum(albumId), name)
                }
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
