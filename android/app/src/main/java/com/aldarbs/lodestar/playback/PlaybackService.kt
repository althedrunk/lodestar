// Keeps music playing with the app in the background, and gives the player a media session:
// the notification, lock screen, headphones, Bluetooth and Android Auto all go through it.
// It's a library session, so Android Auto can also browse your music (CarLibrary), and it
// offers a shuffle button that stays lit while shuffle is on. While you're playing on a TV, the
// session follows the TV instead (TvSessionPlayer), without the shuffle button. There's a star
// button beside shuffle for the song playing, and the queue is remembered so play can pick it up.
package com.aldarbs.lodestar.playback

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import com.aldarbs.lodestar.LodestarApp
import com.aldarbs.lodestar.MainActivity
import com.aldarbs.lodestar.R
import androidx.media3.session.MediaLibraryService.MediaLibrarySession

class PlaybackService : MediaLibraryService() {
    private var session: MediaLibrarySession? = null
    private val scope = MainScope()
    private var tvPlayer: TvSessionPlayer? = null
    private var remembering: Player.Listener? = null

    // Which buttons show, compared to skip resending the same ones.
    private sealed interface Buttons {
        data class Shuffle(val on: Boolean) : Buttons
        data class Star(val on: Boolean) : Buttons
    }

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        val graph = (application as LodestarApp).graph
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        setMediaNotificationProvider(DefaultMediaNotificationProvider.Builder(this).build().also { it.setSmallIcon(R.drawable.ic_notification) })
        val exo = graph.player.exo
        val car = CarLibrary(this, graph, scope)
        session = MediaLibrarySession.Builder(this, exo, car)
            .setSessionActivity(open)
            .setMediaButtonPreferences(listOf(CarLibrary.shuffleButton(graph.player.ui.value.shuffle)))
            .build()
        exo.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = car.remember()
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (!isPlaying) car.remember() }
        }.also { remembering = it })
        val tv = TvSessionPlayer(graph.playOn, scope).also { tvPlayer = it }
        scope.launch {
            graph.playOn.target.map { it != null }.distinctUntilChanged().collect { onTv ->
                session?.player = if (onTv) tv else exo
            }
        }
        // The shuffle button follows the player's shuffle (which reorders the queue, so the
        // player's own shuffle mode stays off), and the star whether the song playing is starred
        // (none for a preview); neither shows while the TV is playing.
        scope.launch {
            combine(graph.player.ui, graph.library.state, graph.playOn.target) { ui, lib, target ->
                when {
                    target != null -> emptyList()
                    ui.current == null || ui.preview -> listOf(Buttons.Shuffle(ui.shuffle))
                    else -> listOf(Buttons.Shuffle(ui.shuffle), Buttons.Star(lib.starred.contains(ui.current?.id ?: "")))
                }
            }
                .distinctUntilChanged()
                .collect { buttons ->
                    session?.setMediaButtonPreferences(buttons.map {
                        when (it) {
                            is Buttons.Shuffle -> CarLibrary.shuffleButton(it.on)
                            is Buttons.Star -> CarLibrary.starButton(it.on)
                        }
                    })
                }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? = session

    // Swiping the app away stops the service unless music is playing.
    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = session?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        remembering?.let { (application as LodestarApp).graph.player.exo.removeListener(it) }
        session?.release()
        session = null
        tvPlayer?.release()
        tvPlayer = null
        scope.cancel()
        super.onDestroy()
    }
}
