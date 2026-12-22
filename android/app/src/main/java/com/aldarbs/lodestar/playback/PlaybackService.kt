// Keeps music playing with the app in the background, and gives the player a media session:
// the notification, lock screen, headphones, Bluetooth and Android Auto all go through it.
// It's a library session, so Android Auto can also browse your music (CarLibrary), and it
// offers a shuffle button that stays lit while shuffle is on. While you're playing on a TV, the
// session follows the TV instead (TvSessionPlayer), without the shuffle button.
package com.aldarbs.lodestar.playback

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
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
    private val shuffleWatch = object : Player.Listener {
        @OptIn(UnstableApi::class)
        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
            if (session?.player !is TvSessionPlayer) session?.setMediaButtonPreferences(listOf(CarLibrary.shuffleButton(shuffleModeEnabled)))
        }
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
        session = MediaLibrarySession.Builder(this, exo, CarLibrary(graph, scope))
            .setSessionActivity(open)
            .setMediaButtonPreferences(listOf(CarLibrary.shuffleButton(exo.shuffleModeEnabled)))
            .build()
        exo.addListener(shuffleWatch)
        val tv = TvSessionPlayer(graph.playOn, scope).also { tvPlayer = it }
        scope.launch {
            graph.playOn.target.map { it != null }.distinctUntilChanged().collect { onTv ->
                val s = session ?: return@collect
                s.player = if (onTv) tv else exo
                s.setMediaButtonPreferences(if (onTv) emptyList() else listOf(CarLibrary.shuffleButton(exo.shuffleModeEnabled)))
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
        (application as LodestarApp).graph.player.exo.removeListener(shuffleWatch)
        session?.release()
        session = null
        tvPlayer?.release()
        tvPlayer = null
        scope.cancel()
        super.onDestroy()
    }
}
