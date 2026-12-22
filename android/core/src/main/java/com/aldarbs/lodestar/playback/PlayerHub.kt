// The player: one ExoPlayer for the whole app, a queue, shuffle and repeat. Shuffle reorders the
// queue itself (the song playing first, the rest mixed up after it) rather than using the
// player's own shuffle mode, so everything that shows the queue (the app, Android Auto, the TV)
// shows it in the order it'll actually play; turning it off puts the original order back.
// PlaybackService
// wraps it in a media session, which gives background play, the notification, the lock screen,
// headphones and Bluetooth controls. 30-second previews of songs you don't have play here too,
// so they show in the bar; when one ends, the bar goes back to your song where you left it.
// Even volume turns each song down by the amount the server measured, so they all match.
// Keep going: when the last song you queued starts, more of your songs like the last few are
// added after it (the server picks them, server/src/radio.ts). Songs already run into each other
// with no gap; crossfade, when it's on, fades each song out over the start of the next instead.
// That takes a second player for the song that's ending (the tail): it picks up the end of the
// song while the main player moves on to the next, and the two are faded across. Songs that
// follow each other on an album aren't crossfaded, so albums that flow straight on still do.
// Guests (on the TV): songs people add from their phones go straight after the song that's
// playing, behind any other guests' songs, and keep that place through shuffle and through you
// starting something else.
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

// The sleep timer: stop after some minutes (fading out over the last few seconds), at the end of
// the song that's playing, or at the end of the album (when the next song is from another one).
sealed interface Sleep {
    data class After(val minutes: Int, val endsAt: Long) : Sleep
    data object EndOfSong : Sleep
    data object EndOfAlbum : Sleep
}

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
    // Who added a song, by its id, for the ones guests added.
    val guests: Map<String, String> = emptyMap(),
) {
    val visible get() = current != null
}

// localSong: a song kept on this device (a file: address), if there is one.
// localCover: a cover kept on this device for a cover address, if there is one.
// service: the app's PlaybackService, which the player binds to so it keeps playing.
class PlayerHub(
    private val context: Context,
    private val api: Api,
    private val http: OkHttpClient,
    private val localSong: (String) -> String?,
    private val localCover: (String?) -> java.io.File?,
    private val service: Class<*>,
    private val plays: PlayLog,
    private val evenVolume: StateFlow<Boolean>,
    private val scope: CoroutineScope,
    private val say: (String) -> Unit,
    private val keepGoing: StateFlow<Boolean> = MutableStateFlow(false),
    private val crossfade: StateFlow<Int> = MutableStateFlow(0),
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

    // Your songs, by id, for what's in the player. queue is in the order they'll play; original
    // is the order they came in, to go back to when shuffle is turned off.
    private var queue: List<Track> = emptyList()
    private var original: List<Track> = emptyList()
    private var shuffled = false
    private val byId = mutableMapOf<String, Track>()
    // Songs guests added that haven't played yet, and who added each song still in the queue.
    private var waiting: Set<String> = emptySet()
    private var addedBy: Map<String, String> = emptyMap()
    // The album of the last song that played which wasn't a guest's.
    private var ownAlbum: String? = null
    private var previewTrack: Track? = null
    // Where your song was when a preview took over (null: nothing was queued).
    private var held: Held? = null
    private data class Held(val index: Int, val positionMs: Long, val repeat: Int)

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
                waiting = guestSongs().map { it.id }.toSet()
                currentSong()?.let { if (it.id !in addedBy) ownAlbum = it.albumId }
                startedAt = System.currentTimeMillis() / 1000
                reported = false
                announced = false
                mediaItem?.mediaId?.let { id -> lately = (lately.filter { it != id } + id).takeLast(10) }
                topUp()
                stopAtEndIfDue()
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                // The sleep timer's stop at the end of a song or album has happened.
                if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) setSleep(null)
            }

            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                // You moved the song yourself mid-fade: drop the fade and play on as normal.
                if (reason == Player.DISCONTINUITY_REASON_SEEK && !ownSeek) endFade()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) { startTicker(); watchEnd() } else {
                    ticker?.cancel()
                    // Paused (not just catching up on the next song mid-fade): stop the fade too.
                    if (!exo.playWhenReady) { fadeWatch?.cancel(); endFade() }
                }
                val track = currentSong()
                if (isPlaying && track != null && previewTrack == null && !announced) {
                    announced = true
                    scope.launch { runCatching { api.nowPlaying(track.id) } }
                }
            }

            // Something outside the app (a car, a watch, a voice request) asked the player itself to
            // shuffle: shuffle the queue instead, so it shows in the order it'll play.
            override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
                if (!shuffleModeEnabled) return
                exo.shuffleModeEnabled = false
                setShuffle(true)
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && previewTrack != null) endPreview(resume = false)
                // Ran out before more could be found (no signal then, say): try again now.
                else if (state == Player.STATE_ENDED) topUp(resume = true)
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
        if (!fading) exo.volume = levelFor(previewTrack ?: currentSong()) * dim
    }

    // ---- Sleep timer

    private val _sleep = MutableStateFlow<Sleep?>(null)
    val sleep: StateFlow<Sleep?> = _sleep.asStateFlow()
    private var sleepJob: Job? = null
    // How far the sleep timer has turned the music down as it fades out (1: not at all).
    private var dim = 1f

    // minutes: stop after this long. Or EndOfSong / EndOfAlbum; null turns it off.
    fun setSleep(sleep: Sleep?) {
        sleepJob?.cancel()
        sleepJob = null
        if (dim != 1f) { dim = 1f; applyLevel() }
        _sleep.value = sleep
        stopAtEndIfDue()
        if (sleep is Sleep.After) sleepJob = scope.launch {
            val fadeMs = 12_000L
            delay((sleep.endsAt - android.os.SystemClock.elapsedRealtime() - fadeMs).coerceAtLeast(0))
            val start = android.os.SystemClock.elapsedRealtime()
            while (isActive && exo.isPlaying) {
                val f = ((android.os.SystemClock.elapsedRealtime() - start).toFloat() / fadeMs).coerceIn(0f, 1f)
                dim = 1f - f
                applyLevel()
                tail?.let { if (it.isPlaying) it.volume = it.volume.coerceAtMost(dim) }
                if (f >= 1f) break
                delay(100)
            }
            if (exo.isPlaying) exo.pause()
            endFade()
            dim = 1f
            applyLevel()
            _sleep.value = null
            sleepJob = null
        }
    }

    // Stopping at the end of the song, or of the album when the next song is from another one.
    // Songs guests slip in between don't count as the album ending.
    private fun stopAtEndIfDue() {
        exo.pauseAtEndOfMediaItems = when (_sleep.value) {
            Sleep.EndOfSong -> true
            Sleep.EndOfAlbum -> {
                val album = (if (currentSong()?.id in addedBy) ownAlbum else null) ?: currentSong()?.albumId
                album.isNullOrEmpty() || nextSong { it.id !in addedBy }?.albumId != album
            }
            else -> false
        }
    }

    private fun levelFor(track: Track?): Float {
        val gain = if (!evenVolume.value) 0.0 else (track?.gain ?: typicalGain() ?: 0.0)
        return Math.pow(10.0, gain / 20).coerceAtMost(1.0).toFloat()
    }

    // ---- Keep going

    // The songs played lately, oldest first, to pick more like them.
    private var lately: List<String> = emptyList()
    private var toppingUp = false

    // When the song that's starting is the last one queued, find more to follow it.
    private fun topUp(resume: Boolean = false) {
        if (!keepGoing.value || toppingUp || previewTrack != null || redirect != null) return
        if (exo.mediaItemCount == 0 || exo.repeatMode != Player.REPEAT_MODE_OFF || exo.hasNextMediaItem()) return
        toppingUp = true
        scope.launch {
            try {
                val more = runCatching { api.radio(lately.reversed(), queue.map { it.id }) }.getOrDefault(emptyList()).filter { it.ready }
                if (more.isEmpty() || previewTrack != null || exo.mediaItemCount == 0) return@launch
                exo.addMediaItems(itemsFor(more))
                if (resume && exo.playbackState == Player.STATE_ENDED && exo.hasNextMediaItem()) {
                    exo.seekToNextMediaItem()
                    exo.play()
                }
                publish()
            } finally {
                toppingUp = false
            }
        }
    }

    // ---- Crossfade

    // The second player, made the first time a fade needs it, playing the end of the song that's going.
    private var tail: ExoPlayer? = null
    private var tailFor: String? = null
    private var fading = false
    private var ownSeek = false
    private var fadeWatch: Job? = null
    private var fadeRamp: Job? = null

    private fun tailPlayer(): ExoPlayer = tail ?: ExoPlayer.Builder(context)
        .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, OkHttpDataSource.Factory(http))))
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
        .setWakeMode(C.WAKE_MODE_NETWORK)
        .build().also { tail = it }

    // Songs that follow on from each other on an album run straight on, with no fade.
    private fun flowsOn(a: Track?, b: Track?): Boolean =
        a != null && b != null && a.albumId.isNotEmpty() && a.albumId == b.albumId &&
            ((b.disc == a.disc && b.number == a.number + 1) || (b.disc == a.disc + 1 && b.number == 1))

    // The next song, or the next one that will do.
    private fun nextSong(want: (Track) -> Boolean = { true }): Track? {
        val timeline = exo.currentTimeline
        if (timeline.isEmpty) return null
        var index = exo.currentMediaItemIndex
        repeat(exo.mediaItemCount) {
            index = timeline.getNextWindowIndex(index, exo.repeatMode, exo.shuffleModeEnabled)
            if (index == C.INDEX_UNSET) return null
            byId[exo.getMediaItemAt(index).mediaId]?.takeIf(want)?.let { return it }
        }
        return null
    }

    // While playing, watches for the end of the song to start the fade in time.
    private fun watchEnd() {
        fadeWatch?.cancel()
        fadeWatch = scope.launch {
            while (isActive) {
                val fadeMs = crossfade.value * 1000L
                val duration = exo.duration
                if (fadeMs <= 0 || duration == C.TIME_UNSET || fading) { delay(1_000); continue }
                val left = duration - exo.currentPosition
                val current = currentSong()
                val id = exo.currentMediaItem?.mediaId
                val worthIt = previewTrack == null && exo.repeatMode != Player.REPEAT_MODE_ONE && exo.hasNextMediaItem() && !exo.pauseAtEndOfMediaItems &&
                    duration > fadeMs * 3 && !flowsOn(current, nextSong())
                when {
                    !worthIt || id == null -> delay(1_000)
                    left > fadeMs + 8_000 -> delay((left - fadeMs - 7_000).coerceAtMost(2_000))
                    tailFor != id && left > fadeMs + 500 -> {
                        // Get the end of this song ready on the tail, paused where the fade starts.
                        val t = tailPlayer()
                        t.setMediaItem(exo.currentMediaItem!!)
                        t.seekTo(duration - fadeMs)
                        t.volume = levelFor(current)
                        t.playWhenReady = false
                        t.prepare()
                        tailFor = id
                        delay(100)
                    }
                    left <= fadeMs && tailFor == id -> {
                        val t = tail
                        if (t != null && t.playbackState == Player.STATE_READY) startFade(t, current, fadeMs) else tailFor = "$id:skip"
                        delay(100)
                    }
                    else -> delay(100)
                }
            }
        }
    }

    private fun startFade(t: ExoPlayer, going: Track?, fadeMs: Long) {
        val outLevel = levelFor(going) * dim
        fading = true
        t.play()
        exo.volume = 0f
        ownSeek = true
        try { exo.seekToNextMediaItem() } finally { ownSeek = false }
        val inLevel = levelFor(currentSong()) * dim
        fadeRamp?.cancel()
        fadeRamp = scope.launch {
            val start = android.os.SystemClock.elapsedRealtime()
            while (isActive) {
                val f = ((android.os.SystemClock.elapsedRealtime() - start).toFloat() / fadeMs).coerceIn(0f, 1f)
                // Equal power, so the middle of the fade doesn't dip.
                t.volume = outLevel * Math.cos(f * Math.PI / 2).toFloat()
                exo.volume = inLevel * Math.sin(f * Math.PI / 2).toFloat()
                if (f >= 1f) break
                delay(40)
            }
            endFade()
        }
    }

    private fun endFade() {
        fadeRamp?.cancel()
        fadeRamp = null
        tail?.let { it.stop(); it.clearMediaItems() }
        tailFor = null
        if (fading) {
            fading = false
            applyLevel()
        }
    }

    private fun typicalGain(): Double? = queue.mapNotNull { it.gain }.sorted().let { if (it.isEmpty()) null else it[it.size / 2] }

    // Binds to PlaybackService so it runs (and can keep playing in the background).
    fun connect() {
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
    // With shuffle on, the chosen song comes first and the rest are mixed up after it; returns
    // the songs to set and where to start. shuffle turns shuffle on or off first (on: starting
    // from a random song), as "Shuffle all" does.
    fun queueFor(tracks: List<Track>, start: Int, shuffle: Boolean? = null): Pair<List<MediaItem>, Int> {
        previewTrack = null
        held = null
        waiting = emptySet()
        addedBy = emptyMap()
        original = tracks
        byId.clear()
        tracks.forEach { byId[it.id] = it }
        if (shuffle != null) shuffled = shuffle
        val (order, from) = ordered(tracks, if (shuffle == true) tracks.indices.random() else start)
        queue = order
        return songItems(order) to from
    }

    fun itemsFor(tracks: List<Track>): List<MediaItem> {
        tracks.forEach { byId[it.id] = it }
        queue = queue + tracks
        original = original + tracks
        return songItems(tracks)
    }

    // The order to play tracks in, starting from the one at start, and where that one is.
    private fun ordered(tracks: List<Track>, start: Int): Pair<List<Track>, Int> {
        if (!shuffled || tracks.size < 2) return tracks to start
        return (listOf(tracks[start]) + tracks.filterIndexed { i, _ -> i != start }.shuffled()) to 0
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
        endFade()
        val guests = guestSongs()
        previewTrack = null
        held = null
        byId.clear()
        (playable + guests).forEach { byId[it.id] = it }
        shuffled = shuffle ?: shuffled
        val first = when {
            startId != null -> playable.indexOfFirst { it.id == startId }.coerceAtLeast(0)
            shuffled -> playable.indices.random()
            else -> 0
        }
        val (order, start) = ordered(playable, first)
        // Songs guests are still waiting for come along, right after the one you picked.
        val opener = order[start]
        val kept = guests.filter { it.id != opener.id }
        val ids = kept.map { it.id }.toSet()
        fun withKept(songs: List<Track>): List<Track> {
            if (kept.isEmpty()) return songs
            val rest = songs.filter { it.id !in ids }
            val at = rest.indexOfFirst { it.id == opener.id } + 1
            return rest.take(at) + kept + rest.drop(at)
        }
        waiting = ids
        addedBy = addedBy.filterKeys { it in ids }
        original = withKept(playable)
        queue = withKept(order)
        exo.shuffleModeEnabled = false
        exo.playlistMetadata = MediaMetadata.EMPTY
        exo.setMediaItems(songItems(queue), queue.indexOfFirst { it.id == opener.id }, 0)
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
        endFade()
        if (previewTrack == null) {
            held = if (queue.isNotEmpty()) Held(exo.currentMediaItemIndex, exo.currentPosition, exo.repeatMode) else null
        }
        val track = Track(
            id = song.id, title = song.title, artist = song.artist, durationS = 30,
            albumId = song.albumId ?: "", album = song.albumTitle, cover = song.cover,
        )
        previewTrack = track
        exo.repeatMode = Player.REPEAT_MODE_OFF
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
            original = emptyList()
            publish()
            return
        }
        exo.repeatMode = back.repeat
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
        if (queue.size == exo.mediaItemCount + 1) queue = queue.filterIndexed { i, _ -> i != index }
        original.indexOfFirst { it.id == trackId }.takeIf { it >= 0 }?.let { at -> original = original.filterIndexed { i, _ -> i != at } }
        waiting = waiting - trackId
        addedBy = addedBy - trackId
        stopAtEndIfDue()
        publish()
    }

    // ---- Guests

    // Where your song is in the queue: the one playing, or the one a preview is holding up.
    private fun place(): Int = if (previewTrack != null) held?.index ?: -1 else exo.currentMediaItemIndex

    // The songs guests are still waiting for, in the order they'll play.
    private fun guestSongs(): List<Track> =
        if (waiting.isEmpty() || queue.isEmpty()) emptyList() else queue.drop(place() + 1).filter { it.id in waiting }

    // A guest added a song: it plays after this one and any other guests' songs. If it was coming
    // up later anyway, it moves forward. With nothing left to play it starts straight away, when
    // start says so; it never un-pauses you.
    fun addForGuest(track: Track, by: String, start: Boolean) {
        if (!track.ready) return
        val preview = previewTrack != null
        // Keep the list in step with the player, should something else have changed it.
        if (!preview && queue.size != exo.mediaItemCount) queue = (0 until exo.mediaItemCount).mapNotNull { byId[exo.getMediaItemAt(it).mediaId] }
        waiting = guestSongs().map { it.id }.toSet()
        if (track.id in waiting || queue.getOrNull(place())?.id == track.id) return
        byId[track.id] = track
        addedBy = addedBy + (track.id to by)
        if (queue.isEmpty()) {
            queue = listOf(track)
            original = queue
            // A preview with nothing behind it: the song is there when the preview ends.
            if (preview) { held = Held(0, 0, Player.REPEAT_MODE_OFF); return publish() }
            connect()
            exo.shuffleModeEnabled = false
            exo.setMediaItems(songItems(queue))
            exo.prepare()
            exo.playWhenReady = start
            return publish()
        }
        val old = queue.indexOfFirst { it.id == track.id }
        if (old >= 0) {
            queue = queue.filterIndexed { i, _ -> i != old }
            if (!preview) exo.removeMediaItem(old) else held?.let { if (old < it.index) held = it.copy(index = it.index - 1) }
        }
        original = original.filter { it.id != track.id }
        val at = (queue.indexOfLast { it.id in waiting }.takeIf { waiting.isNotEmpty() } ?: place()) + 1
        val before = queue[at - 1]
        queue = queue.take(at) + track + queue.drop(at)
        val from = original.indexOfFirst { it.id == before.id }.let { if (it < 0) original.size else it + 1 }
        original = original.take(from) + track + original.drop(from)
        waiting = waiting + track.id
        if (!preview) {
            val over = exo.playbackState == Player.STATE_ENDED
            exo.addMediaItem(at, songItems(listOf(track)).first())
            if (over && start) {
                exo.seekTo(at, 0)
                exo.play()
            }
            stopAtEndIfDue()
        }
        publish()
    }

    // A guest changed their mind about a song they added.
    fun removeForGuest(trackId: String) {
        if (guestSongs().none { it.id == trackId }) return
        if (previewTrack == null) return remove(trackId)
        queue = queue.filter { it.id != trackId }
        original = original.filter { it.id != trackId }
        waiting = waiting - trackId
        addedBy = addedBy - trackId
    }

    fun toggleShuffle() = setShuffle(!shuffled)

    // Reorders what's around the song that's playing, without stopping it: shuffled, the song
    // playing comes first and the rest are mixed up after it; unshuffled, it goes back to its
    // place in the original order and carries on from there.
    private fun setShuffle(on: Boolean) {
        if (previewTrack != null || on == shuffled) return
        shuffled = on
        val count = exo.mediaItemCount
        val cur = exo.currentMediaItemIndex
        val current = queue.getOrNull(cur)
        if (count > 1 && queue.size == count && current != null && current.id == exo.currentMediaItem?.mediaId) {
            var before: List<Track>
            var after: List<Track>
            if (on) {
                before = emptyList()
                after = queue.filterIndexed { i, _ -> i != cur }.shuffled()
            } else {
                // The original order, of the songs still queued (any it doesn't know go at the end).
                val left = queue.toMutableList()
                val order = original.mapNotNull { t -> left.indexOfFirst { it.id == t.id }.takeIf { it >= 0 }?.let { left.removeAt(it) } } + left
                val at = order.indexOfFirst { it.id == current.id }
                before = order.subList(0, at)
                after = order.subList(at + 1, order.size)
            }
            // Guests' songs stay next either way.
            val guests = guestSongs()
            if (guests.isNotEmpty()) {
                val ids = guests.map { it.id }.toSet()
                before = before.filter { it.id !in ids }
                after = guests + after.filter { it.id !in ids }
            }
            if (cur + 1 < count) exo.removeMediaItems(cur + 1, count)
            if (cur > 0) exo.removeMediaItems(0, cur)
            if (before.isNotEmpty()) exo.addMediaItems(0, songItems(before))
            if (after.isNotEmpty()) exo.addMediaItems(songItems(after))
            queue = before + current + after
        }
        publish()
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
        endFade()
        previewTrack = null
        held = null
        queue = emptyList()
        original = emptyList()
        waiting = emptySet()
        addedBy = emptyMap()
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
            shuffle = shuffled,
            repeat = if (previewTrack != null) held?.repeat ?: Player.REPEAT_MODE_OFF else exo.repeatMode,
            upNext = upNext(),
            guests = addedBy,
        )
    }
}
