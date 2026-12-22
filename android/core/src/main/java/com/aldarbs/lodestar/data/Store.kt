// What the app remembers between launches: the server, the sign-in cookie, and how it looks.
package com.aldarbs.lodestar.data

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class Look(val theme: String, val accent: String)

// defaultServer: the address to use before one is set (debug builds point at the stand-in).
class Store(context: Context, private val defaultServer: String = "") {
    private val prefs = context.getSharedPreferences("lodestar", Context.MODE_PRIVATE)

    var server: String
        get() = prefs.getString("server", null) ?: defaultServer
        set(value) = prefs.edit { putString("server", value.trimEnd('/')) }

    var cookies: Set<String>
        get() = prefs.getStringSet("cookies", emptySet()) ?: emptySet()
        set(value) = prefs.edit { putStringSet("cookies", value) }

    var userName: String?
        get() = prefs.getString("userName", null)
        set(value) = prefs.edit { putString("userName", value) }

    // Downloads wait for Wi-Fi unless this is on.
    // Where downloads go: "phone", "card", or the address of a folder you picked.
    var downloadPlace: String?
        get() = prefs.getString("downloadPlace", null)
        set(value) = prefs.edit { putString("downloadPlace", value) }

    var downloadOnMobile: Boolean
        get() = prefs.getBoolean("downloadOnMobile", false)
        set(value) = prefs.edit { putBoolean("downloadOnMobile", value) }

    // Plays made with no signal, sent to your history once the server can be reached.
    var pendingPlays: String
        get() = prefs.getString("pendingPlays", "[]") ?: "[]"
        set(value) = prefs.edit { putString("pendingPlays", value) }

    // Your playlists as the server last sent them, to open them with no signal.
    var playlists: String?
        get() = prefs.getString("playlists", null)
        set(value) = prefs.edit { putString("playlists", value) }

    // The full player's visualiser: aurora, spectrum, halo or off. This phone only.
    private val _visualiser = MutableStateFlow(prefs.getString("visualiser", "aurora")!!)
    val visualiser: StateFlow<String> = _visualiser.asStateFlow()

    fun setVisualiser(style: String) {
        prefs.edit { putString("visualiser", style) }
        _visualiser.value = style
    }

    // The app version last opened, to show what's new once after an update.
    var seenVersion: String?
        get() = prefs.getString("seenVersion", null)
        set(value) = prefs.edit { putString("seenVersion", value) }

    // Even volume: every song at the same loudness. This phone only, on unless turned off.
    private val _evenVolume = MutableStateFlow(prefs.getBoolean("evenVolume", true))
    val evenVolume: StateFlow<Boolean> = _evenVolume.asStateFlow()

    fun setEvenVolume(on: Boolean) {
        prefs.edit { putBoolean("evenVolume", on) }
        _evenVolume.value = on
    }

    // When what you queued runs out, carry on with more of your songs like the last ones.
    private val _keepGoing = MutableStateFlow(prefs.getBoolean("keepGoing", true))
    val keepGoing: StateFlow<Boolean> = _keepGoing.asStateFlow()

    fun setKeepGoing(on: Boolean) {
        prefs.edit { putBoolean("keepGoing", on) }
        _keepGoing.value = on
    }

    // Crossfade between songs, in seconds (0: off, songs run straight into each other).
    private val _crossfade = MutableStateFlow(prefs.getInt("crossfade", 0))
    val crossfade: StateFlow<Int> = _crossfade.asStateFlow()

    fun setCrossfade(seconds: Int) {
        prefs.edit { putInt("crossfade", seconds) }
        _crossfade.value = seconds
    }

    // Lyrics in the full player: stays on or off until you change it.
    private val _lyrics = MutableStateFlow(prefs.getBoolean("lyrics", false))
    val lyrics: StateFlow<Boolean> = _lyrics.asStateFlow()

    fun setLyrics(on: Boolean) {
        prefs.edit { putBoolean("lyrics", on) }
        _lyrics.value = on
    }

    private val _look = MutableStateFlow(Look(prefs.getString("theme", "night")!!, prefs.getString("accent", "polar")!!))
    val look: StateFlow<Look> = _look.asStateFlow()

    fun setLook(look: Look) {
        prefs.edit { putString("theme", look.theme); putString("accent", look.accent) }
        _look.value = look
    }
}
