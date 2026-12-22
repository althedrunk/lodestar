// The TV app's shared parts, made once: settings, the server connection and the player. Like
// the phone app's Graph, without downloads, Android Auto or app updates.
package com.aldarbs.lodestar.tv

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.PairGift
import com.aldarbs.lodestar.data.PlayLog
import com.aldarbs.lodestar.data.Playlists
import com.aldarbs.lodestar.data.SignedOut
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.AlbumDetail
import com.aldarbs.lodestar.data.Store
import com.aldarbs.lodestar.data.StoredCookies
import com.aldarbs.lodestar.data.User
import com.aldarbs.lodestar.data.buildHttp
import com.aldarbs.lodestar.playback.PlayerHub
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

sealed interface TvAuth {
    data object Checking : TvAuth
    data object Out : TvAuth
    data class In(val user: User?) : TvAuth
}

class TvGraph(private val app: Application) {
    val scope = MainScope()
    val store = Store(app)
    val cookies = StoredCookies(store)
    val http = buildHttp(cookies, "Lodestar-TV/${BuildConfig.VERSION_NAME}")

    // The last thing worth telling you, shown briefly at the bottom of the screen.
    private val _note = MutableStateFlow<String?>(null)
    val note: StateFlow<String?> = _note.asStateFlow()
    fun say(text: String) { _note.value = text }
    fun clearNote() { _note.value = null }

    private val _auth = MutableStateFlow<TvAuth>(TvAuth.Checking)
    val auth: StateFlow<TvAuth> = _auth.asStateFlow()

    val api = Api(http, store) { scope.launch { signedOut() } }
    val plays = PlayLog(store)
    // Nothing is kept on the TV: every song streams from your server.
    val player = PlayerHub(
        app, api, http, { null }, { null }, TvPlaybackService::class.java,
        plays, store.evenVolume, scope, ::say, store.keepGoing, store.crossfade,
    )

    val updater = TvUpdater(app, scope, ::say)

    // Play on: your phone plays things here and controls the TV through your server.
    val remote = TvRemote(app, scope, store, http, player, { _library.value }, { api.library().also { setLibrary(it) } }, { changed() }, ::say)

    // Guests adding songs from their phones: turned on by opening the code (ui/Guests.kt), off here.
    // Returns what went wrong, if anything did.
    suspend fun openGuests(): String? = try {
        remote.setGuests(api.openGuests())
        null
    } catch (e: SignedOut) {
        null
    } catch (e: ApiError) {
        if (e.message == "Not found") "Your Lodestar server needs updating before guests can add songs." else e.message ?: "Couldn't get a code just now."
    }

    fun closeGuests() {
        scope.launch {
            try {
                api.closeGuests()
                remote.setGuests(null)
                say("Guests can't add songs any more")
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't turn that off just now")
            }
        }
    }

    // Which of your signed-in devices is this TV, so Settings can say so. The server knows a
    // device by the start of its sign-in's SHA-256, so the TV keeps the same.
    private val prefs = app.getSharedPreferences("tv", android.content.Context.MODE_PRIVATE)
    val deviceId: String? get() = prefs.getString("deviceId", null)

    // Lyrics in the player: on or off, and it stays that way until you change it.
    private val _lyricsOn = MutableStateFlow(prefs.getBoolean("lyrics", false))
    val lyricsOn: StateFlow<Boolean> = _lyricsOn.asStateFlow()
    fun setLyrics(on: Boolean) {
        prefs.edit().putBoolean("lyrics", on).apply()
        _lyricsOn.value = on
    }

    // Whether the player takes its colour from the album cover (on) or always uses your accent.
    private val _coverColours = MutableStateFlow(prefs.getBoolean("coverColours", true))
    val coverColours: StateFlow<Boolean> = _coverColours.asStateFlow()
    fun setCoverColours(on: Boolean) {
        prefs.edit().putBoolean("coverColours", on).apply()
        _coverColours.value = on
    }

    // Whether Your stars lists songs (the default), albums or playlists.
    private val _starsView = MutableStateFlow(prefs.getString("starsView", "songs")!!)
    val starsView: StateFlow<String> = _starsView.asStateFlow()
    fun setStarsView(view: String) {
        prefs.edit().putString("starsView", view).apply()
        _starsView.value = view
    }

    // Your stars, kept here so every screen shows the same and updates when you star something.
    private val _library = MutableStateFlow<List<Track>?>(null)
    val library: StateFlow<List<Track>?> = _library.asStateFlow()
    private val _starred = MutableStateFlow<Set<String>>(emptySet())
    val starred: StateFlow<Set<String>> = _starred.asStateFlow()
    // Goes up after each change to your stars, so open pages can look again.
    private val _starChanges = MutableStateFlow(0)
    val starChanges: StateFlow<Int> = _starChanges.asStateFlow()

    val playlists = Playlists(api, store, scope, ::say)

    fun refreshLibrary() {
        scope.launch {
            runCatching { api.library() }.onSuccess(::setLibrary)
        }
    }

    private fun setLibrary(tracks: List<Track>) {
        _library.value = tracks
        _starred.value = tracks.filter { it.starred }.map { it.id }.toSet()
        // The row on the TV's home screen follows your stars.
        homeJob?.cancel()
        homeJob = scope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val home = runCatching { api.home() }.getOrNull()
            homeRow.update(home, tracks)
        }
    }

    private val homeRow = TvHomeRow(app)
    private var homeJob: kotlinx.coroutines.Job? = null

    // Set when something should open the player (an album picked on the TV's home screen); the
    // screens show it and set it back.
    val showPlayer = MutableStateFlow(false)

    // An album picked from Lodestar's row on the home screen: play your songs from it, in order.
    fun playAlbum(albumId: String) {
        scope.launch {
            if (_auth.first { it != TvAuth.Checking } !is TvAuth.In) return@launch
            val mine = _library.value?.takeIf { lib -> lib.any { it.albumId == albumId } }
                ?: runCatching { api.library().also { setLibrary(it) } }.getOrNull().orEmpty()
            val songs = mine.filter { it.albumId == albumId && it.ready }.sortedWith(compareBy({ it.disc }, { it.number }))
            if (songs.isEmpty()) { say("Nothing from that album is ready to play yet"); return@launch }
            player.playTracks(songs, startId = songs.first().id, shuffle = false)
            showPlayer.value = true
        }
    }

    // Coming back to the app: look again, in case your stars changed while it was away.
    fun backInView() {
        if (_auth.value is TvAuth.In) {
            changed()
            playlists.refreshSoon()
        }
    }

    private fun changed() {
        _starChanges.value++
        refreshLibrary()
    }

    // Hold OK on a song: star it, or take it out of your stars.
    fun toggleSong(id: String, title: String) {
        scope.launch {
            try {
                if (id in _starred.value) {
                    api.unstarTrack(id)?.let { at -> _removed.value = _removed.value + (id to Removed(listOf(id), at)) }
                    _starred.value = _starred.value - id
                    say("Took $title out of your stars. Hold OK on it again to put it back")
                } else {
                    _removed.value = _removed.value - id
                    api.starTrack(id)
                    _starred.value = _starred.value + id
                    say("Starred $title. It'll be ready to play in a moment")
                }
                changed()
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't change that star")
            }
        }
    }

    // Discover's Star all: every song given, in one go.
    fun starAll(ids: List<String>) {
        if (ids.isEmpty()) return
        scope.launch {
            try {
                val done = api.starTracks(ids).starred
                _starred.value = _starred.value + done
                say("Starred ${done.size} ${if (done.size == 1) "song" else "songs"}. Lodestar is getting them ready")
                changed()
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't star those songs")
            }
        }
    }

    // Hold OK on an album: star every song on it, or, when all are starred, unstar them.
    fun toggleAlbum(album: AlbumDetail) {
        val all = album.tracks.isNotEmpty() && album.tracks.all { it.id in _starred.value }
        toggleAlbum(album.id, album.title, all, album.tracks.map { it.id })
    }

    fun toggleAlbum(id: String, title: String, starredNow: Boolean, trackIds: List<String> = emptyList()) {
        scope.launch {
            try {
                if (starredNow) {
                    val at = api.unstarAlbum(id)
                    if (at != null && trackIds.isNotEmpty()) _removed.value = _removed.value + ("album:$id" to Removed(trackIds, at))
                    _starred.value = _starred.value - trackIds.toSet()
                    say(if (trackIds.isEmpty()) "Took $title out of your stars" else "Took $title out of your stars. Hold OK on it again to put it back")
                } else {
                    api.starAlbum(id)
                    _starred.value = _starred.value + trackIds
                    say("Starred $title. Lodestar is getting it ready")
                }
                changed()
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't change that star")
            }
        }
    }

    // Stars taken away just now, so Your stars can keep showing them and put them back exactly
    // as they were (an album's songs you'd starred, not the whole album). Keyed by song id, or
    // "album:<id>".
    class Removed(val trackIds: List<String>, val at: Long)
    private val _removed = MutableStateFlow<Map<String, Removed>>(emptyMap())
    val removed: StateFlow<Map<String, Removed>> = _removed.asStateFlow()
    fun forgetRemoved() { _removed.value = emptyMap() }

    fun putBack(key: String, title: String) {
        val r = _removed.value[key] ?: return
        scope.launch {
            try {
                api.restoreStars(r.trackIds, r.at)
                _removed.value = _removed.value - key
                _starred.value = _starred.value + r.trackIds
                say("Put $title back in your stars")
                changed()
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't put that back")
            }
        }
    }

    fun start() {
        updater.check()
        playlists.follow(_library.map { list -> list.orEmpty().filter { it.starred }.map { it.id }.toSet() })
        if (store.cookies.isEmpty()) {
            _auth.value = TvAuth.Out
            return
        }
        scope.launch {
            _auth.value = try {
                api.session()?.let { store.userName = it.name; TvAuth.In(it) } ?: TvAuth.Out
            } catch (e: SignedOut) {
                TvAuth.Out
            } catch (e: ApiError) {
                // The server can't be reached right now: stay signed in, the screens say so.
                TvAuth.In(store.userName?.let { User(it, "") })
            }
            if (_auth.value is TvAuth.In) {
                scope.launch { plays.flush(api) }
                refreshLibrary()
                remote.start()
            }
        }
    }

    // Signed in with a username and password on the TV itself.
    suspend fun signIn(server: String, username: String, password: String) {
        val address = server.trim().trimEnd('/').let { if (it.startsWith("http")) it else "https://$it" }
        if (address != store.server) {
            cookies.clear()
            store.server = address
            cookies.reload()
        }
        val user = api.signIn(username.trim(), password)
        signedIn(user)
    }

    // Signed in from the phone: it sent the server's address and a sign-in made for this TV.
    fun accept(gift: PairGift) {
        cookies.clear()
        store.server = gift.server
        cookies.reload()
        cookies.adopt(gift.cookie, gift.session, gift.maxAgeDays)
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(gift.session.toByteArray())
        prefs.edit().putString("deviceId", hash.joinToString("") { "%02x".format(it) }.take(16)).apply()
        scope.launch {
            val user = runCatching { api.session() }.getOrNull()
            signedIn(user ?: User(gift.userName ?: "", ""))
        }
    }

    private fun signedIn(user: User) {
        store.userName = user.name
        _auth.value = TvAuth.In(user)
        scope.launch { plays.flush(api) }
        refreshLibrary()
        remote.start()
    }

    private fun signedOut() {
        if (_auth.value == TvAuth.Out) return
        remote.stop()
        player.clear()
        cookies.clear()
        prefs.edit().remove("deviceId").apply()
        playlists.clear()
        _library.value = null
        _starred.value = emptySet()
        homeJob?.cancel()
        scope.launch(kotlinx.coroutines.Dispatchers.IO) { homeRow.clear() }
        _auth.value = TvAuth.Out
    }

    fun signOut() {
        scope.launch {
            api.signOut()
            signedOut()
        }
    }
}

class TvApp : Application(), SingletonImageLoader.Factory {
    lateinit var graph: TvGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = TvGraph(this)
        graph.start()
    }

    // Covers load through the same signed-in connection as everything else.
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { graph.http })) }
            .crossfade(true)
            .build()
}
