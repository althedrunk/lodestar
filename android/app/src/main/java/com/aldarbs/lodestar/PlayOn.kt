// Play on: your phone as a remote for Lodestar on a TV. Pick a TV and what was playing here moves
// there; from then on, anything you play in the app plays on the TV, and the bar at the bottom
// controls it, until you press X. Commands go through your server, so the phone and TV only need
// to reach it (see server/src/remote.ts).
package com.aldarbs.lodestar

import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.RemotePlayer
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.json
import com.aldarbs.lodestar.playback.PlayerHub
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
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

    suspend fun refresh() {
        val list = try { api.players() } catch (e: ApiError) { return }
        _players.value = list
        val t = _target.value ?: return
        val now = list.firstOrNull { it.id == t.id }
        if (now == null) {
            stop(quiet = true)
            say("${t.name} isn't connected any more, so music plays here again")
        } else _target.value = now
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
                kotlinx.coroutines.delay(700)
                refresh()
            } catch (e: ApiError) {
                say(e.message ?: "Couldn't reach ${tv.name}")
            }
        }
    }
}
