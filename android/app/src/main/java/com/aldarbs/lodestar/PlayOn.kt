// Play on: your phone as a remote for Lodestar on a TV. Pick a TV and what was playing here moves
// there; from then on, anything you play in the app plays on the TV, and the bar at the bottom
// controls it, until you press X. Commands go through your server, so the phone and TV only need
// to reach it (see server/src/remote.ts). While you're playing on a TV, or the app is open, the
// phone keeps a live line to the server and hears about any change on the TV straight away.
// (Servers from before that only answer when asked, so with those it asks every few seconds.)
// The TV's volume can be set from here too, and from the phone's own volume buttons.
package com.aldarbs.lodestar

import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.RemotePlayer
import com.aldarbs.lodestar.data.RemoteState
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.json
import com.aldarbs.lodestar.playback.PlayerHub
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add

class PlayOn(private val api: Api, private val player: PlayerHub, private val scope: CoroutineScope, private val say: (String) -> Unit) {
    // TVs listening right now (looked up every so often while the app is open).
    private val _players = MutableStateFlow<List<RemotePlayer>>(emptyList())
    val players: StateFlow<List<RemotePlayer>> = _players.asStateFlow()

    // The TV you're playing on, or null for this phone.
    private val _target = MutableStateFlow<RemotePlayer?>(null)
    val target: StateFlow<RemotePlayer?> = _target.asStateFlow()

    // The "Play on" list is open.
    val picking = MutableStateFlow(false)
    // The TV's player is open on the phone: look more often, so it keeps up.
    val remoteOpen = MutableStateFlow(false)

    // When the TV's state was true, on this phone's clock, so the seek bar can move on from it.
    private val _syncedAt = MutableStateFlow(0L)
    val syncedAt: StateFlow<Long> = _syncedAt.asStateFlow()
    // A change made here waits a moment before the TV's word replaces it, so buttons don't flicker.
    // What the TV says meanwhile is kept and shown when the moment's up.
    private var heldUntil = 0L
    private var held: RemotePlayer? = null
    private var holdJob: Job? = null

    // The app is on screen (set by WatchPlayOn).
    val seen = MutableStateFlow(false)
    // The live line works (false: an older server, so ask every few seconds instead).
    @Volatile private var live = false

    init {
        // Keep the line open while it's wanted: the app is open, or you're playing on a TV.
        scope.launch {
            var line: Job? = null
            combine(seen, _target) { s, t -> s || t != null }.distinctUntilChanged().collect { want ->
                line?.cancel()
                line = if (want) scope.launch { keepWatching() } else null
            }
        }
    }

    private suspend fun keepWatching() {
        var wait = 2_000L
        while (true) {
            val opened = android.os.SystemClock.elapsedRealtime()
            val ok = try {
                api.watchPlayers { list -> scope.launch { apply(list) } }
            } catch (e: com.aldarbs.lodestar.data.SignedOut) {
                delay(30_000)
                continue
            } catch (e: ApiError) { false }
            if (!ok) {
                // An older server (or signed out): ask now and then instead.
                live = false
                while (true) {
                    refresh()
                    delay(if (remoteOpen.value) 1_500 else if (_target.value != null || picking.value) 3_000 else 30_000)
                }
            }
            live = true
            // The line dropped: catch up now, then reconnect, backing off if it keeps dropping.
            refresh()
            wait = if (android.os.SystemClock.elapsedRealtime() - opened > 60_000) 2_000L else (wait * 2).coerceAtMost(30_000L)
            delay(wait)
        }
    }

    suspend fun refresh() {
        val list = try { api.players() } catch (e: ApiError) { return }
        apply(list)
    }

    private fun apply(list: List<RemotePlayer>) {
        _players.value = list
        val t = _target.value ?: return
        val now = list.firstOrNull { it.id == t.id }
        val clock = android.os.SystemClock.elapsedRealtime()
        if (now == null) {
            stop(quiet = true)
            remoteOpen.value = false
            say("${t.name} isn't connected any more, so music plays here again")
        } else if (clock >= heldUntil) {
            show(now)
        } else {
            held = now
            holdJob?.cancel()
            holdJob = scope.launch {
                delay(heldUntil - clock)
                held?.let { if (_target.value?.id == it.id) show(it) }
                held = null
            }
        }
    }

    private fun show(tv: RemotePlayer) {
        _target.value = tv
        _syncedAt.value = android.os.SystemClock.elapsedRealtime() - (tv.ageMs ?: 0)
    }

    // Where the TV is in the song now, worked out from what it last said.
    fun positionNow(): Long {
        val s = _target.value?.state ?: return 0
        val moved = if (s.playing) android.os.SystemClock.elapsedRealtime() - _syncedAt.value else 0
        val length = (s.track?.durationS ?: 0) * 1000L
        return (s.positionMs + moved).let { if (length > 0) it.coerceAtMost(length) else it }.coerceAtLeast(0)
    }

    // Shows a change at once, before the TV confirms it.
    private fun guess(change: (RemoteState) -> RemoteState) {
        val t = _target.value ?: return
        val s = t.state ?: return
        val position = positionNow()
        _target.value = t.copy(state = change(s.copy(positionMs = position)))
        _syncedAt.value = android.os.SystemClock.elapsedRealtime()
        heldUntil = android.os.SystemClock.elapsedRealtime() + 1500
        held = null
    }

    fun toggle() { guess { it.copy(playing = !it.playing) }; action("toggle") }
    fun seek(ms: Long) { guess { it.copy(positionMs = ms) }; action("seek", ms) }
    fun setShuffle(on: Boolean) { guess { it.copy(shuffle = on) }; send(buildJsonObject { put("action", "shuffle"); put("on", on) }) }
    fun cycleRepeat() {
        val next = when (_target.value?.state?.repeat) { "off" -> "all"; "all" -> "one"; else -> "off" }
        guess { it.copy(repeat = next) }
        send(buildJsonObject { put("action", "repeat"); put("mode", next) })
    }
    fun next() {
        guess { s -> s.upNext.firstOrNull()?.let { t -> s.copy(track = t, positionMs = 0, upNext = s.upNext.drop(1)) } ?: s }
        action("next")
    }
    fun previous() { guess { it.copy(positionMs = 0) }; action("previous") }
    fun jump(trackId: String) {
        guess { s -> s.upNext.firstOrNull { it.id == trackId }?.let { t -> s.copy(track = t, positionMs = 0, playing = true, upNext = s.upNext.dropWhile { it.id != trackId }.drop(1)) } ?: s }
        send(buildJsonObject { put("action", "jump"); put("trackId", trackId) })
    }

    // The TV's volume: a level in its own steps, or a step up (1) or down (-1). A TV whose sound
    // goes to a TV or amplifier that keeps its own level can only be stepped.
    fun setVolume(level: Int) {
        val v = _target.value?.state?.volume ?: return
        if (v.fixed) return
        val to = level.coerceIn(0, v.max)
        guess { it.copy(volume = v.copy(level = to)) }
        send(buildJsonObject { put("action", "volume"); put("level", to) })
    }
    fun stepVolume(up: Boolean) {
        val v = _target.value?.state?.volume
        if (v != null && !v.fixed) guess { it.copy(volume = v.copy(level = (v.level + if (up) 1 else -1).coerceIn(0, v.max))) }
        send(buildJsonObject { put("action", "volume"); put("step", if (up) 1 else -1) })
    }

    // The TV's sleep timer: minutes as a number, "song", "album", or null for off.
    fun setSleep(choice: String?) {
        guess {
            it.copy(sleep = when (choice) {
                null -> null
                "song", "album" -> com.aldarbs.lodestar.data.RemoteSleep(choice)
                else -> com.aldarbs.lodestar.data.RemoteSleep("minutes", (choice.toLongOrNull() ?: 0) * 60_000L)
            })
        }
        send(buildJsonObject {
            put("action", "sleep")
            val minutes = choice?.toIntOrNull()
            if (minutes != null) put("sleep", minutes) else put("sleep", choice ?: "off")
        })
    }

    // Move to a TV: what's playing here carries on there, and this phone goes quiet.
    fun choose(tv: RemotePlayer) {
        picking.value = false
        val ui = player.ui.value
        _target.value = tv
        player.redirect = object : PlayerHub.Redirect {
            override fun play(tracks: List<Track>, startId: String?, shuffle: Boolean?) = sendPlay(tracks, startId, shuffle, null)
            override fun preview(song: LooseSong) = send(buildJsonObject {
                put("action", "preview")
                put("song", json.encodeToJsonElement(song))
            })
        }
        _syncedAt.value = android.os.SystemClock.elapsedRealtime() - (tv.ageMs ?: 0)
        // The phone's media session follows the TV now (lock screen, notification, volume buttons).
        player.connect()
        val current = ui.current
        if (current != null && !ui.preview) {
            sendPlay(listOf(current) + ui.upNext, current.id, null, player.exo.currentPosition)
            if (ui.playing) player.toggle()
        }
        say("Playing on ${tv.name}")
    }

    fun stop(quiet: Boolean = false) {
        player.redirect = null
        val was = _target.value
        _target.value = null
        if (!quiet && was != null) say("Back to playing on this phone")
    }

    fun action(name: String, positionMs: Long? = null) = send(buildJsonObject {
        put("action", name)
        if (positionMs != null) put("positionMs", positionMs)
    })

    private fun sendPlay(tracks: List<Track>, startId: String?, shuffle: Boolean?, positionMs: Long?) {
        if (tracks.isEmpty()) return
        send(buildJsonObject {
            put("action", "play")
            putJsonArray("trackIds") { tracks.forEach { add(it.id) } }
            if (startId != null) put("startId", startId)
            if (shuffle != null) put("shuffle", shuffle)
            if (positionMs != null) put("positionMs", positionMs)
        })
    }

    private fun send(body: JsonObject) {
        val tv = _target.value ?: return
        scope.launch {
            try {
                api.command(tv.id, body)
                // With the live line the TV's answer arrives by itself; otherwise go and ask.
                if (!live) {
                    delay(700)
                    heldUntil = 0
                    refresh()
                }
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't reach ${tv.name}")
            }
        }
    }
}
