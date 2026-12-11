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
import com.aldarbs.lodestar.data.SignedOut
import com.aldarbs.lodestar.data.Store
import com.aldarbs.lodestar.data.StoredCookies
import com.aldarbs.lodestar.data.User
import com.aldarbs.lodestar.data.buildHttp
import com.aldarbs.lodestar.playback.PlayerHub
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
        plays, store.evenVolume, scope, ::say,
    )

    val updater = TvUpdater(app, scope, ::say)

    fun start() {
        updater.check()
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
            if (_auth.value is TvAuth.In) scope.launch { plays.flush(api) }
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
        scope.launch {
            val user = runCatching { api.session() }.getOrNull()
            signedIn(user ?: User(gift.userName ?: "", ""))
        }
    }

    private fun signedIn(user: User) {
        store.userName = user.name
        _auth.value = TvAuth.In(user)
        scope.launch { plays.flush(api) }
    }

    private fun signedOut() {
        if (_auth.value == TvAuth.Out) return
        player.clear()
        cookies.clear()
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
