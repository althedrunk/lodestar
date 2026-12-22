// While you're playing on a TV, the phone's media session follows the TV instead of the phone's
// own player: the notification and lock screen show what the TV is playing, their buttons
// control the TV, and the phone's volume buttons turn the TV up and down (even with the screen
// off), since the session says the sound is playing somewhere else. PlaybackService swaps this
// in while Play on has a TV, and the phone's player back in after.
package com.aldarbs.lodestar.playback

import android.net.Uri
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.DeviceInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import com.aldarbs.lodestar.PlayOn
import com.aldarbs.lodestar.data.RemoteTrack
import com.aldarbs.lodestar.ui.coverUrl
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

@OptIn(UnstableApi::class)
class TvSessionPlayer(private val playOn: PlayOn, scope: CoroutineScope) : SimpleBasePlayer(Looper.getMainLooper()) {
    init {
        // scope runs on the main thread, as the session needs.
        scope.launch { combine(playOn.target, playOn.syncedAt) { _, _ -> }.collect { invalidateState() } }
    }

    override fun getState(): State {
        val tv = playOn.target.value
        val s = tv?.state
        val track = s?.track
        val volume = s?.volume
        val commands = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE, Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_METADATA,
            Player.COMMAND_GET_TIMELINE, Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_MEDIA_ITEM, Player.COMMAND_GET_DEVICE_VOLUME, Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
        )
        if (volume != null && !volume.fixed) commands.add(Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS)
        val state = State.Builder()
            .setAvailableCommands(commands.build())
            .setDeviceInfo(DeviceInfo.Builder(DeviceInfo.PLAYBACK_TYPE_REMOTE).setMinVolume(0).setMaxVolume(volume?.max ?: 15).build())
            .setDeviceVolume(volume?.level ?: 0)
        if (track == null) return state.setPlaybackState(Player.STATE_IDLE).build()
        // What the TV has coming up, in the order it'll play, so Next is there when there's a next.
        // Shuffle is already in that order, so the session itself isn't told to shuffle.
        val items = (listOf(track) + s.upNext).mapIndexed { i, t -> item(i, t) }
        val position = playOn.positionNow()
        return state
            .setPlaylist(items)
            .setCurrentMediaItemIndex(0)
            .setPlaybackState(Player.STATE_READY)
            .setPlayWhenReady(s.playing, Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE)
            .setContentPositionMs(
                if (s.playing) PositionSupplier.getExtrapolating(position, 1f) else PositionSupplier.getConstant(position),
            )
            .setRepeatMode(when (s.repeat) { "all" -> Player.REPEAT_MODE_ALL; "one" -> Player.REPEAT_MODE_ONE; else -> Player.REPEAT_MODE_OFF })
            .build()
    }

    private fun item(index: Int, t: RemoteTrack): MediaItemData =
        MediaItemData.Builder("$index:${t.id}")
            .setMediaItem(
                MediaItem.Builder().setMediaId(t.id).setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(t.title)
                        .setArtist(t.artist)
                        .setAlbumTitle(t.album)
                        .setArtworkUri(coverUrl(t.cover, 500)?.let(Uri::parse))
                        .setIsPlayable(true)
                        .setIsBrowsable(false)
                        .build(),
                ).build(),
            )
            .setDurationUs(t.durationS?.let { it * 1_000_000L } ?: C.TIME_UNSET)
            .setIsSeekable(true)
            .build()

    private val done: ListenableFuture<*> get() = Futures.immediateVoidFuture()

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        if (playOn.target.value?.state?.playing != playWhenReady) playOn.toggle()
        return done
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val s = playOn.target.value?.state
        when (seekCommand) {
            Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> playOn.next()
            Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> playOn.previous()
            Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM -> playOn.seek(positionMs.coerceAtLeast(0))
            Player.COMMAND_SEEK_TO_MEDIA_ITEM -> {
                if (mediaItemIndex == 0) playOn.seek(positionMs.coerceAtLeast(0))
                else s?.upNext?.getOrNull(mediaItemIndex - 1)?.let { playOn.jump(it.id) }
            }
        }
        return done
    }

    override fun handleSetDeviceVolume(deviceVolume: Int, flags: Int): ListenableFuture<*> {
        playOn.setVolume(deviceVolume)
        return done
    }

    override fun handleIncreaseDeviceVolume(flags: Int): ListenableFuture<*> {
        playOn.stepVolume(true)
        return done
    }

    override fun handleDecreaseDeviceVolume(flags: Int): ListenableFuture<*> {
        playOn.stepVolume(false)
        return done
    }

    override fun handleRelease(): ListenableFuture<*> = done
}
