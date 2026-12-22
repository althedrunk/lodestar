// The app's shared parts, made once: settings, the server connection, your stars and the player.
package com.aldarbs.lodestar

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.aldarbs.lodestar.data.AlbumDetail
import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.Downloads
import com.aldarbs.lodestar.data.PlayLog
import com.aldarbs.lodestar.data.Library
import com.aldarbs.lodestar.data.Playlists
import com.aldarbs.lodestar.data.SignedOut
import com.aldarbs.lodestar.data.Store
import com.aldarbs.lodestar.data.StoredCookies
import com.aldarbs.lodestar.data.User
import com.aldarbs.lodestar.data.buildHttp
import com.aldarbs.lodestar.playback.PlayerHub
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

sealed interface Auth {
    data object Checking : Auth
    data object Out : Auth
    data class In(val user: User?) : Auth
}

// A short message shown above the player, with an optional button.
class Message(val text: String, val action: String? = null, val run: (() -> Unit)? = null)

class Graph(private val app: Application) {
    val scope = MainScope()
    val store = Store(app, BuildConfig.DEFAULT_SERVER)
    val cookies = StoredCookies(store)
    val http = buildHttp(cookies, "Lodestar-Android/${BuildConfig.VERSION_NAME}")

    private val _messages = MutableSharedFlow<Message>(extraBufferCapacity = 8)
    val messages: SharedFlow<Message> = _messages.asSharedFlow()
    fun say(text: String) { _messages.tryEmit(Message(text)) }
    // A message with one button, such as Undo.
    fun offer(text: String, action: String, run: () -> Unit) { _messages.tryEmit(Message(text, action, run)) }

    // Whether the phone has any connection; downloads and the offline library use it.
    private val _online = MutableStateFlow(true)
    val online: StateFlow<Boolean> = _online.asStateFlow()

    // A TV's sign-in code, opened from the phone's camera, waiting for you to approve it.
    val tvRequest = MutableStateFlow<com.aldarbs.lodestar.data.PairCode?>(null)

    // Signs the TV in: a new sign-in from the server, sent to the TV. Null when it worked,
    // otherwise what went wrong.
    suspend fun approveTv(code: com.aldarbs.lodestar.data.PairCode): String? {
        val login = try {
            api.addDevice(code.name)
        } catch (e: ApiError) {
            return e.message
        }
        val gift = com.aldarbs.lodestar.data.PairGift(store.server, login.cookie, login.session, login.maxAgeDays, login.user?.name)
        if (!TvLink.send(code, gift)) {
            // The TV never got it, so don't leave an unused sign-in behind.
            runCatching { api.devices().firstOrNull { it.name == code.name }?.let { api.removeDevice(it.id) } }
            return "Couldn't reach the TV. Check it's on the same Wi-Fi and still showing its code."
        }
        tvRequest.value = null
        say("${code.name} is signed in")
        return null
    }

    // Asks the Library page to show a tab (say "saved" for Downloaded).
    val libraryTab = MutableStateFlow<String?>(null)

    private val _auth = MutableStateFlow<Auth>(Auth.Checking)
    val auth: StateFlow<Auth> = _auth.asStateFlow()

    val api = Api(http, store) { scope.launch { signedOut() } }
    val downloads = Downloads(app, store, ::say)
    val plays = PlayLog(store)
    val library = Library(api, downloads, scope, ::say, ::offer)
    val playlists = Playlists(api, store, scope, ::say, ::offer).apply {
        follow(library.state.map { s -> s.tracks.filter { it.starred }.map { it.id }.toSet() })
    }
    // Songs waiting for you to choose a playlist (see PlaylistUi.kt).
    val addTo = MutableStateFlow<com.aldarbs.lodestar.ui.PlaylistAsk?>(null)
    val player = PlayerHub(
        app, api, http, downloads::playable, com.aldarbs.lodestar.data.OfflineCovers::find,
        com.aldarbs.lodestar.playback.PlaybackService::class.java, plays, store.evenVolume, scope, ::say, store.keepGoing, store.crossfade,
    )
    val updater = Updater(app, api, http, store, scope, ::say)
    val playOn = PlayOn(api, player, scope, ::say)

    // On launch: with a saved session, check it's still good. Without a signal, carry on as
    // signed in so the app still opens; the screens say when they can't reach the server.
    fun start() {
        watchConnection()
        if (store.cookies.isEmpty()) {
            _auth.value = Auth.Out
            return
        }
        scope.launch {
            _auth.value = try {
                val user = api.session()
                if (user == null) Auth.Out else {
                    store.userName = user.name
                    Auth.In(user)
                }
            } catch (e: SignedOut) {
                Auth.Out
            } catch (e: Exception) {
                Auth.In(store.userName?.let { User(it, "") })
            }
            if (_auth.value is Auth.In) afterSignIn()
        }
    }

    fun signedIn(user: User) {
        store.userName = user.name
        _auth.value = Auth.In(user)
        afterSignIn()
    }

    private fun afterSignIn() {
        library.refreshSoon()
        scope.launch { updater.check() }
        scope.launch { plays.flush(api) }
        downloads.schedule()
    }

    // An album's page, or what's on the phone of it when the server can't be reached.
    suspend fun album(id: String): AlbumDetail = try {
        api.album(id)
    } catch (e: ApiError) {
        if (e is com.aldarbs.lodestar.data.SignedOut) throw e
        downloads.album(id) ?: throw e
    }

    // When the signal comes back: refresh your stars and send plays made offline.
    private fun watchConnection() {
        val connectivity = app.getSystemService(ConnectivityManager::class.java) ?: return
        var lost = connectivity.activeNetwork == null
        _online.value = !lost
        runCatching {
            connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onLost(network: Network) {
                    lost = true
                    _online.value = false
                }
                override fun onAvailable(network: Network) {
                    _online.value = true
                    if (!lost || _auth.value !is Auth.In) return
                    lost = false
                    scope.launch {
                        runCatching { library.refresh() }
                        playlists.refresh()
                        plays.flush(api)
                    }
                }
            })
        }
    }

    private fun signedOut() {
        if (_auth.value == Auth.Out) return
        playOn.stop(quiet = true)
        player.clear()
        library.clear()
        playlists.clear()
        addTo.value = null
        downloads.removeAll()
        cookies.clear()
        _auth.value = Auth.Out
    }

    // Debug builds only: the screenshot script (android/tools/shots) steers the app with
    // commands sent as intent extras. Release builds never call this.
    private val _shots = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val shots: SharedFlow<String> = _shots.asSharedFlow()
    fun shot(command: String) {
        if (!BuildConfig.DEBUG) return
        when {
            command == "signin" -> scope.launch { runCatching { signedIn(api.signIn("sam", "sample-pass")) } }
            command.startsWith("look:") -> store.setLook(store.look.value.copy(theme = command.substringAfter(":")))
            command.startsWith("library:") -> libraryTab.value = command.substringAfter(":")
            command.startsWith("vis:") -> store.setVisualiser(command.substringAfter(":"))
            command == "auto" -> scope.launch { com.aldarbs.lodestar.playback.CarCheck.run(app) }
            command == "play:stars" -> player.playTracks(library.state.value.tracks.filter { it.ready })
            command.startsWith("mobile:") -> {
                store.downloadOnMobile = command == "mobile:on"
                downloads.schedule(replace = true)
            }
            else -> _shots.tryEmit(command)
        }
    }

    fun signOut() {
        scope.launch {
            api.signOut()
            signedOut()
        }
    }
}

class LodestarApp : Application(), SingletonImageLoader.Factory {
    lateinit var graph: Graph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = Graph(this)
        graph.start()
        // Back in the app after a while: look for an update again.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                if (graph.auth.value is Auth.In) graph.updater.checkIfStale()
            }
        })
    }

    // Covers load through the same connection as everything else.
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { graph.http })) }
            .crossfade(true)
            .build()
}
