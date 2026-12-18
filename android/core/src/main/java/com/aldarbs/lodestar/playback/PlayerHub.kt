// The player: one ExoPlayer for the whole app, a queue, shuffle and repeat. PlaybackService
// wraps it in a media session, which gives background play, the notification, the lock screen,
// headphones and Bluetooth controls. 30-second previews of songs you don't have play here too,
// so they show in the bar; when one ends, the bar goes back to your song where you left it.
// Even volume turns each song down by the amount the server measured, so they all match.
package com.aldarbs.lodestar.playback

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.PlayLog
import com.aldarbs.lodestar.data.SignedOut
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.coverUrl
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient

data class PlayerUi(
    val current: Track? = null,
    val preview: Boolean = false,
    val playing: Boolean = false,
    val loading: Boolean = false,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val shuffle: Boolean = false,
    val repeat: Int = Player.REPEAT_MODE_OFF,
    val upNext: List<Track> = emptyList(),
) {
    val visible get() = current != null
}

// localSong: a song kept on this device (a file: address), if there is one.
// localCover: a cover kept on this device for a cover address, if there is one.
// service: the app's PlaybackService, which the player binds to so it keeps playing.
class PlayerHub(
    private val context: Context,
    private val api: Api,
    http: OkHttpClient,
    private val localSong: (String) -> String?,
    private val localCover: (String?) -> java.io.File?,
    private val service: Class<*>,
    private val plays: PlayLog,
    private val evenVolume: StateFlow<Boolean>,
    private val scope: CoroutineScope,
    private val say: (String) -> Unit,
) {
    // What the visualiser reads: levels taken from the decoded audio (see AudioLevels).
    val levels = AudioLevels()

    @OptIn(UnstableApi::class)
    private val renderers = object : DefaultRenderersFactory(context) {
        override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
            DefaultAudioSink.Builder(context)
                .setEnableFloatOutput(enableFloatOutput)
                .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                .setAudioProcessors(arrayOf(TeeAudioProcessor(levels)))
                .build()
    }

    @OptIn(UnstableApi::class)
    val exo: ExoPlayer = ExoPlayer.Builder(context, renderers)
        // Downloaded songs play from the phone (file:), the rest stream from the server.
        .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, OkHttpDataSource.Factory(http))))
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
            true,
        )
        .setHandleAudioBecomingNoisy(true)
        .setWakeMode(C.WAKE_MODE_NETWORK)
        .build()

    private val _ui = MutableStateFlow(PlayerUi())
    val ui: StateFlow<PlayerUi> = _ui.asStateFlow()

    // Your songs, by id, for what's in the player.
    private var queue: List<Track> = emptyList()
    private val byId = mutableMapOf<String, Track>()
    private var previewTrack: Track? = null
    // Where your song was when a preview took over (null: nothing was queued).
    private var held: Held? = null
    private data class Held(val index: Int, val positionMs: Long, val repeat: Int, val shuffle: Boolean)

    private var startedAt = 0L
    private var reported = false
    private var announced = false
    private var ticker: Job? = null
    private var controller: ListenableFuture<MediaController>? = null

    init {
        exo.addListener(object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) = publish()

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                applyLevel()
                if (previewTrack != null) return
                startedAt = System.currentTimeMillis() / 1000
                reported = false
                announced = false
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) startTicker() else ticker?.cancel()
                val track = currentSong()
                if (isPlaying && track != null && previewTrack == null && !announced) {
                    announced = true
                    scope.launch { runCatching { api.nowPlaying(track.id) } }
                }
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && previewTrack != null) endPreview(resume = false)
            }

            override fun onPlayerError(error: PlaybackException) {
                if (previewTrack != null) {
                    say("No preview for this song")
                    endPreview(resume = false)
                    return
                }
                val track = currentSong()
                say(if (track != null) "Couldn't play ${track.title}" else "Couldn't play that song")
            }
        })
        // Turning even volume on or off applies to the song that's playing straight away.
        scope.launch { evenVolume.collect { applyLevel() } }
    }

    // The player's own volume (under the phone's): full, or turned down by the song's gain. It
    // only turns down, never up, so nothing can distort. Songs without a level (previews, older
    // downloads) use the middle of what's queued.
    private fun applyLevel() {
        val gain = if (!evenVolume.value) 0.0 else ((previewTrack ?: currentSong())?.gain ?: typicalGain() ?: 0.0)
        exo.volume = Math.pow(10.0, gain / 20).coerceAtMost(1.0).toFloat()
    }

    private fun typicalGain(): Double? = queue.mapNotNull { it.gain }.sorted().let { if (it.isEmpty()) null else it[it.size / 2] }

    // Binds to PlaybackService so it runs (and can keep playing in the background).
    private fun connect() {
        if (controller != null) return
        val token = SessionToken(context, ComponentName(context, service))
        controller = MediaController.Builder(context, token).buildAsync()
    }

    private fun currentSong(): Track? = exo.currentMediaItem?.mediaId?.let { byId[it] }

    private fun item(track: Track, uri: String): MediaItem = MediaItem.Builder()
        .setMediaId(track.id)
        .setUri(uri)
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(track.title)
                .setArtist(track.artist)
                .setAlbumTitle(track.album)
                .setArtworkUri(localCover(track.cover)?.let(Uri::fromFile) ?: coverUrl(track.cover, 500)?.let(Uri::parse))
                .setIsPlayable(true)
                .setIsBrowsable(false)
                .build(),
        )
        .build()

    private fun songItems(tracks: List<Track>) = tracks.map { t ->
        item(t, localSong(t.id) ?: api.streamUrl(t.id))
    }

    // Android Auto (and other controllers) choose songs through the media session, which sets
    // them on the player itself. These keep the app's own list in step, so the app shows
    // what's playing and plays are reported.
    fun queueFor(tracks: List<Track>): List<MediaItem> {
        previewTrack = null
        held = null
        queue = tracks
        byId.clear()
        tracks.forEach { byId[it.id] = it }
        return songItems(tracks)
    }

    fun itemsFor(tracks: List<Track>): List<MediaItem> {
        tracks.forEach { byId[it.id] = it }
        queue = queue + tracks
        return songItems(tracks)
    }

    // Play on: while set, playing something sends it elsewhere (a TV) instead of playing here.
    interface Redirect {
        fun play(tracks: List<Track>, startId: String?, shuffle: Boolean?)
        fun preview(song: LooseSong)
    }
    var redirect: Redirect? = null

    fun playTracks(tracks: List<Track>, startId: String? = null, shuffle: Boolean? = null) {
        redirect?.let { it.play(tracks.filter { t -> t.ready }, startId, shuffle); return }
        val playable = tracks.filter { it.ready }
        if (playable.isEmpty()) {
            say("None of these songs are ready to play yet")
            return
        }
        connect()
        previewTrack = null
        held = null
        queue = playable
        byId.clear()
        playable.forEach { byId[it.id] = it }
        val useShuffle = shuffle ?: exo.shuffleModeEnabled
        val start = when {
            startId != null -> playable.indexOfFirst { it.id == startId }.coerceAtLeast(0)
            useShuffle -> playable.indices.random()
            else -> 0
        }
        exo.shuffleModeEnabled = useShuffle
        exo.setMediaItems(songItems(playable), start, 0)
        exo.prepare()
        exo.play()
    }

    fun playPreview(song: LooseSong) {
        redirect?.let { it.preview(song); return }
        if (previewTrack?.id == song.id) {
            toggle()
            return
        }
        connect()
        if (previewTrack == null) {
            held = if (queue.isNotEmpty()) Held(exo.currentMediaItemIndex, exo.currentPosition, exo.repeatMode, exo.shuffleModeEnabled) else null
        }
        val track = Track(
            id = song.id, title = song.title, artist = song.artist, durationS = 30,
            albumId = song.albumId ?: "", album = song.albumTitle, cover = song.cover,
        )
        previewTrack = track
        exo.repeatMode = Player.REPEAT_MODE_OFF
        exo.shuffleModeEnabled = false
        exo.setMediaItem(item(track, api.previewUrl(song.id)))
        exo.prepare()
        exo.play()
        publish()
    }

    // Back to your song, where it was, paused (or playing, after Next); or an empty bar.
    private fun endPreview(resume: Boolean) {
        if (previewTrack == null) return
        previewTrack = null
        val back = held
        held = null
        if (back == null || queue.isEmpty()) {
            exo.stop()
            exo.clearMediaItems()
            queue = emptyList()
            publish()
            return
        }
        exo.repeatMode = back.repeat
        exo.shuffleModeEnabled = back.shuffle
        exo.setMediaItems(songItems(queue), back.index.coerceIn(0, queue.size - 1), back.positionMs)
        exo.prepare()
        exo.playWhenReady = resume
        publish()
    }

    fun toggle() {
        if (exo.mediaItemCount == 0) return
        if (exo.playbackState == Player.STATE_ENDED) exo.seekTo(0, 0)
        if (exo.isPlaying || (exo.playWhenReady && exo.playbackState == Player.STATE_BUFFERING)) exo.pause() else {
            connect()
            if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
            exo.play()
        }
    }

    fun next() {
        // Skipping a preview goes back to your song and carries on with it.
        if (previewTrack != null) return endPreview(resume = true)
        if (exo.hasNextMediaItem()) exo.seekToNextMediaItem() else if (exo.mediaItemCount > 0) {
            exo.seekTo(0, 0)
            exo.pause()
        }
    }

    fun previous() {
        if (previewTrack != null || exo.currentPosition > 3000 || !exo.hasPreviousMediaItem()) exo.seekTo(0) else exo.seekToPreviousMediaItem()
    }

    fun seekTo(ms: Long) {
        exo.seekTo(ms)
        publish()
    }

    fun jumpTo(trackId: String) {
        if (previewTrack != null) return
        val index = (0 until exo.mediaItemCount).firstOrNull { exo.getMediaItemAt(it).mediaId == trackId } ?: return
        exo.seekTo(index, 0)
        exo.play()
    }

    // Takes a song out of what's coming up (never the one playing).
    fun remove(trackId: String) {
        if (previewTrack != null) return
        val index = (0 until exo.mediaItemCount).firstOrNull { exo.getMediaItemAt(it).mediaId == trackId } ?: return
        if (index == exo.currentMediaItemIndex) return
        exo.removeMediaItem(index)
        publish()
    }

    fun toggleShuffle() {
        if (previewTrack != null) return
        exo.shuffleModeEnabled = !exo.shuffleModeEnabled
    }

    fun cycleRepeat() {
        if (previewTrack != null) return
        exo.repeatMode = when (exo.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    // Signing out stops the music and forgets the queue.
    fun clear() {
        previewTrack = null
        held = null
        queue = emptyList()
        exo.stop()
        exo.clearMediaItems()
        publish()
    }

    private fun startTicker() {
        ticker?.cancel()
        ticker = scope.launch {
            while (isActive) {
                publish()
                maybeReport()
                delay(500)
            }
        }
    }

    // Last.fm's rule for a listen: the song is over 30 seconds and has played half way or for four minutes.
    private fun maybeReport() {
        if (previewTrack != null || reported) return
        val track = currentSong() ?: return
        val length = (exo.duration.takeIf { it > 0 } ?: ((track.durationS ?: 0) * 1000L)) / 1000
        val time = exo.currentPosition / 1000
        if (length > 30 && time >= minOf(length / 2, 240)) {
            reported = true
            val at = startedAt
            // No signal: keep it and send it later (PlayLog), rather than losing the listen.
            scope.launch {
                runCatching { api.played(track.id, at) }
                    .onSuccess { plays.flush(api) }
                    .onFailure { if (it !is SignedOut) plays.add(track.id, at) }
            }
        }
    }

    private fun upNext(): List<Track> {
        if (previewTrack != null || exo.mediaItemCount == 0) return emptyList()
        val timeline = exo.currentTimeline
        if (timeline.isEmpty) return emptyList()
        val out = mutableListOf<Track>()
        var index = timeline.getNextWindowIndex(exo.currentMediaItemIndex, Player.REPEAT_MODE_OFF, exo.shuffleModeEnabled)
        while (index != C.INDEX_UNSET && out.size < 50) {
            exo.getMediaItemAt(index).mediaId.let { byId[it] }?.let(out::add)
            index = timeline.getNextWindowIndex(index, Player.REPEAT_MODE_OFF, exo.shuffleModeEnabled)
        }
        return out
    }

    private fun publish() {
        val current = previewTrack ?: currentSong()
        val duration = exo.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: ((current?.durationS ?: 0) * 1000L)
        _ui.value = PlayerUi(
            current = current,
            preview = previewTrack != null,
            playing = exo.isPlaying,
            loading = exo.playWhenReady && exo.playbackState == Player.STATE_BUFFERING,
            positionMs = exo.currentPosition.coerceAtLeast(0),
            durationMs = duration,
            shuffle = if (previewTrack != null) held?.shuffle ?: false else exo.shuffleModeEnabled,
            repeat = if (previewTrack != null) held?.repeat ?: Player.REPEAT_MODE_OFF else exo.repeatMode,
            upNext = upNext(),
        )
    }
}
