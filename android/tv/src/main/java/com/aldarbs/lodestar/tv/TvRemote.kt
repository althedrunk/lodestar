// Play on: while signed in, the TV keeps a line open to your server so your phone can play things
// here and control it, and tells the server what it's playing so the phone can show it. The line
// reconnects on its own, backing off when the server can't be reached. The phone can also set
// the TV's volume. Where the Shield's sound goes to a TV or amplifier that keeps its own level
// (HDMI-CEC), Android can't say what that level is, but stepping it still works: Android passes
// the step on to the TV, as the remote's own volume buttons do.
// The same line carries guests' songs: with the guest link on (ui/Guests.kt), people who scan
// the TV's code add songs from their phones, and the server passes each one on to here.
package com.aldarbs.lodestar.tv

import com.aldarbs.lodestar.data.GuestLink
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.Store
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.json
import com.aldarbs.lodestar.playback.PlayerHub
import com.aldarbs.lodestar.playback.Sleep
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import androidx.media3.common.Player
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

@Serializable
private data class RemoteCommand(
    val action: String,
    val trackIds: List<String> = emptyList(),
    val startId: String? = null,
    val shuffle: Boolean? = null,
    val positionMs: Long? = null,
    val song: LooseSong? = null,
    val on: Boolean? = null,
    val mode: String? = null,
    val trackId: String? = null,
    val level: Int? = null,
    val step: Int? = null,
    val by: String? = null,
    val link: GuestLink? = null,
    val sleep: String? = null,
)

// The first thing the server says: which TV this is, and its guest link if that's on.
@Serializable
private data class Hello(val id: String = "", val guests: GuestLink? = null)

class TvRemote(
    context: android.content.Context,
    private val scope: CoroutineScope,
    private val store: Store,
    http: OkHttpClient,
    private val player: PlayerHub,
    // Your stars, to find the songs the phone asks for (fetched again if one isn't there yet).
    private val library: () -> List<Track>?,
    private val fetchLibrary: suspend () -> List<Track>,
    // Your stars changed somewhere else (the phone, the website): load them again.
    private val onLibrary: () -> Unit = {},
    private val say: (String) -> Unit = {},
) {
    // The line stays open as long as it likes; only connecting has a time limit.
    private val stream = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    private val http = http
    private var listening: Job? = null
    // The open line itself, so signing out can cut it at once rather than when it next goes quiet.
    @Volatile private var call: okhttp3.Call? = null
    private var reporting: Job? = null
    private val audio = context.getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager

    // Fires when the phone starts something, so the TV can show the player.
    // Kept until the screens hear it: just after opening, the TV can take a command before they're up.
    private val _played = Channel<Unit>(Channel.CONFLATED)
    val played: Flow<Unit> = _played.receiveAsFlow()

    // The guest link while it's on. The server has the last word: it says when it ends.
    private val _guests = MutableStateFlow<GuestLink?>(null)
    val guests: StateFlow<GuestLink?> = _guests.asStateFlow()
    fun setGuests(link: GuestLink?) { _guests.value = link }

    // Whether Lodestar is what's on the TV's screen (TvActivity says). Guests can't start music on
    // a TV that's quiet and showing something else.
    var onScreen = false
        set(value) {
            if (field == value) return
            field = value
            if (reporting?.isActive == true) scope.launch { report() }
        }

    fun start() {
        if (listening?.isActive == true) return
        listening = scope.launch(Dispatchers.IO) {
            var wait = 2_000L
            while (isActive) {
                val opened = System.currentTimeMillis()
                runCatching { listen() }
                // A line that stayed up a while was fine: try again soon. Otherwise back off.
                wait = if (System.currentTimeMillis() - opened > 60_000) 2_000L else (wait * 2).coerceAtMost(60_000L)
                delay(wait)
            }
        }
        reporting = scope.launch {
            // Say what's playing when the song or play/pause changes, and every so often while it plays.
            launch {
                player.ui.map { listOf(it.current?.id, it.playing, it.shuffle, it.repeat, it.preview, it.upNext.map { t -> t.id }) }
                    .distinctUntilChanged().collect { report() }
            }
            launch { player.sleep.collect { report() } }
            // Seeking on the TV itself (scrubbing with the remote) moves the phone's seek bar too.
            player.exo.addListener(object : Player.Listener {
                override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
                    if (reason == Player.DISCONTINUITY_REASON_SEEK) scope.launch { report() }
                }
            })
            // Every 10 seconds while playing, and as soon as the volume changes (the remote's buttons too).
            var heard = volumeNow()
            var ticks = 0
            while (isActive) {
                delay(2_000)
                ticks++
                val v = volumeNow()
                if (v != heard || (ticks % 5 == 0 && player.ui.value.playing)) { heard = v; report() }
            }
        }
    }

    fun stop() {
        listening?.cancel()
        call?.cancel()
        call = null
        reporting?.cancel()
        listening = null
        reporting = null
        _guests.value = null
    }

    private fun listen() {
        val base = store.server.trimEnd('/')
        if (base.isEmpty()) return
        val request = Request.Builder().url("$base/api/remote/listen").header("Accept", "text/event-stream").build()
        val open = stream.newCall(request).also { call = it }
        open.execute().use { response ->
            if (!response.isSuccessful) return
            val source = response.body?.source() ?: return
            var event = ""
            val data = StringBuilder()
            while (true) {
                val line = source.readUtf8Line() ?: break
                when {
                    line.startsWith("event:") -> event = line.removePrefix("event:").trim()
                    line.startsWith("data:") -> data.append(line.removePrefix("data:").trim())
                    line.isEmpty() -> {
                        if (event == "command") handle(data.toString())
                        if (event == "hello") {
                            _guests.value = runCatching { json.decodeFromString<Hello>(data.toString()) }.getOrNull()?.guests
                            scope.launch { report() }
                        }
                        event = ""
                        data.clear()
                    }
                }
            }
        }
    }

    private fun handle(text: String) {
        val command = runCatching { json.decodeFromString<RemoteCommand>(text) }.getOrNull() ?: return
        if (command.action == "library") { scope.launch { onLibrary() }; return }
        if (command.action == "guests") { _guests.value = command.link; return }
        scope.launch {
            when (command.action) {
                "play" -> {
                    var mine = library().orEmpty().associateBy { it.id }
                    if (command.trackIds.any { it !in mine }) mine = runCatching { fetchLibrary() }.getOrDefault(emptyList()).associateBy { it.id }
                    val tracks = command.trackIds.mapNotNull { mine[it] }.filter { it.ready }
                    if (tracks.isEmpty()) return@launch
                    player.playTracks(tracks, startId = command.startId, shuffle = command.shuffle)
                    command.positionMs?.takeIf { it > 1000 }?.let { at -> delay(400); player.seekTo(at) }
                    _played.trySend(Unit)
                }
                "preview" -> command.song?.let { player.playPreview(it); _played.trySend(Unit) }
                "toggle" -> player.toggle()
                "pause" -> if (player.ui.value.playing) player.toggle()
                "resume" -> if (!player.ui.value.playing) player.toggle()
                "next" -> player.next()
                "previous" -> player.previous()
                "seek" -> command.positionMs?.let { player.seekTo(it) }
                "shuffle" -> command.on?.let { if (player.ui.value.shuffle != it) player.toggleShuffle() }
                "repeat" -> {
                    val want = when (command.mode) { "all" -> Player.REPEAT_MODE_ALL; "one" -> Player.REPEAT_MODE_ONE; else -> Player.REPEAT_MODE_OFF }
                    repeat(3) { if (player.exo.repeatMode != want) player.cycleRepeat() }
                }
                "guest-add" -> {
                    val id = command.trackId ?: return@launch
                    val track = library().orEmpty().find { it.id == id && it.ready }
                        ?: runCatching { fetchLibrary() }.getOrDefault(emptyList()).find { it.id == id && it.ready }
                        ?: return@launch
                    val by = command.by ?: "A guest"
                    player.addForGuest(track, by, start = onScreen)
                    say("$by added ${track.title}")
                }
                "guest-remove" -> command.trackId?.let { player.removeForGuest(it) }
                "jump" -> command.trackId?.let { player.jumpTo(it) }
                "sleep" -> player.setSleep(
                    when (val v = command.sleep) {
                        "song" -> Sleep.EndOfSong
                        "album" -> Sleep.EndOfAlbum
                        null, "off" -> null
                        else -> v.toIntOrNull()?.let { Sleep.After(it, android.os.SystemClock.elapsedRealtime() + it * 60_000L) }
                    },
                )
                "volume" -> {
                    val stream = android.media.AudioManager.STREAM_MUSIC
                    when {
                        command.step != null -> audio.adjustStreamVolume(
                            stream,
                            if (command.step > 0) android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER,
                            android.media.AudioManager.FLAG_SHOW_UI,
                        )
                        command.level != null && !audio.isVolumeFixed ->
                            audio.setStreamVolume(stream, command.level.coerceIn(0, audio.getStreamMaxVolume(stream)), android.media.AudioManager.FLAG_SHOW_UI)
                    }
                }
            }
            delay(300)
            report()
        }
    }

    private fun volumeNow(): Triple<Int, Int, Boolean> {
        val stream = android.media.AudioManager.STREAM_MUSIC
        return Triple(audio.getStreamVolume(stream), audio.getStreamMaxVolume(stream), audio.isVolumeFixed)
    }

    private suspend fun report() {
        val base = store.server.trimEnd('/')
        if (base.isEmpty()) return
        val ui = player.ui.value
        fun JsonObjectBuilder.song(t: Track) {
            put("id", t.id); put("title", t.title); put("artist", t.artist); put("album", t.album)
            put("cover", t.cover); put("durationS", t.durationS); put("albumId", t.albumId.ifEmpty { null })
            ui.guests[t.id]?.let { put("by", it) }
        }
        val body = buildJsonObject {
            put("playing", ui.playing)
            put("positionMs", player.exo.currentPosition)
            put("shuffle", ui.shuffle)
            put("repeat", when (ui.repeat) { Player.REPEAT_MODE_ALL -> "all"; Player.REPEAT_MODE_ONE -> "one"; else -> "off" })
            put("preview", ui.preview)
            put("onScreen", onScreen)
            val t = ui.current
            if (t != null) putJsonObject("track") { song(t) }
            putJsonArray("upNext") { ui.upNext.take(30).forEach { u -> addJsonObject { song(u) } } }
            val (level, max, fixed) = volumeNow()
            putJsonObject("volume") { put("level", level); put("max", max); put("fixed", fixed) }
            when (val sl = player.sleep.value) {
                is Sleep.After -> putJsonObject("sleep") { put("mode", "minutes"); put("endsInMs", (sl.endsAt - android.os.SystemClock.elapsedRealtime()).coerceAtLeast(0)) }
                Sleep.EndOfSong -> putJsonObject("sleep") { put("mode", "song") }
                Sleep.EndOfAlbum -> putJsonObject("sleep") { put("mode", "album") }
                null -> Unit
            }
        }.toString()
        withContext(Dispatchers.IO) {
            runCatching {
                http.newCall(
                    Request.Builder().url("$base/api/remote/state").post(body.toRequestBody("application/json".toMediaType())).build(),
                ).execute().close()
            }
        }
    }
}
