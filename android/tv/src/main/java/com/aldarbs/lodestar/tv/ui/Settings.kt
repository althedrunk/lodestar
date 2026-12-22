// Settings: everything from the phone's settings that makes sense on a TV (accent, visualiser, even
// volume, quality), how Your stars is laid out, plus the TV's own: updates and test builds, your signed-in devices, and
// signing this TV out. One long page; the remote scrolls it.
package com.aldarbs.lodestar.tv.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.Device
import com.aldarbs.lodestar.data.Look
import com.aldarbs.lodestar.data.Preferences
import com.aldarbs.lodestar.data.fallbackDetail
import com.aldarbs.lodestar.tv.BuildConfig
import com.aldarbs.lodestar.tv.TvAuth
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.tv.UpdateState
import com.aldarbs.lodestar.ui.ACCENTS
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.accentName
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private val VISUALISERS = listOf(
    Triple("aurora", "Aurora", "Soft waves of colour rise behind the player with the music."),
    Triple("spectrum", "Spectrum", "A row of bars, bass on the left and treble on the right."),
    Triple("halo", "Halo", "A gentle glow behind the cover that swells with the beat."),
    Triple("off", "Off", "No visualiser. The player stays still."),
)

private val QUALITIES = listOf(
    Triple("lossless", "Lossless", "CD quality FLAC. Exactly what's on the disc. About 300 MB an album."),
    Triple("hires", "Hi-Res", "24-bit FLAC where it exists, CD quality where it doesn't. Up to 1 to 2 GB an album."),
    Triple("compact", "High quality", "320 kbps MP3. Smaller files, about 100 MB an album."),
)

@Composable
fun SettingsScreen(graph: TvGraph, go: Go, activity: ComponentActivity) {
    val c = Ls.colors
    val first = remember { FocusRequester() }
    FocusFirst(first, Unit)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = ScreenPadding, verticalArrangement = Arrangement.spacedBy(20.dp)) {
        item { Text("Settings", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink) }
        item { LookSection(graph, first) }
        item { BrowsingSection(graph) }
        item { SoundSection(graph) }
        item { GuestsSection(graph, go) }
        item { QualitySection(graph) }
        item { UpdatesSection(graph, activity) }
        item { DevicesSection(graph) }
        item { AccountSection(graph) }
    }
}

// A titled card holding one group of settings.
@Composable
private fun Section(title: String, note: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Ls.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(c.surface).padding(horizontal = 28.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(title, style = Headline.copy(fontSize = 24.sp), color = c.ink)
        if (note != null) Text(note, style = Body.copy(fontSize = 16.sp), color = c.muted)
        content()
    }
}

@Composable
private fun Label(text: String, modifier: Modifier = Modifier) {
    Text(text, style = BodyStrong.copy(fontSize = 17.sp), color = Ls.colors.soft, modifier = modifier.padding(top = 6.dp))
}

@Composable
private fun Choice(text: String, on: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) =
    PillButton(text, modifier, filled = on, icon = if (on) Icons.Tick else null, onClick = onClick)

@Composable
private fun LookSection(graph: TvGraph, first: FocusRequester) {
    val c = Ls.colors
    val look by graph.store.look.collectAsStateWithLifecycle()
    val style by graph.store.visualiser.collectAsStateWithLifecycle()
    Section("Look", "Lodestar on the TV always uses the night look. These change this TV only.") {
        Label("Accent: ${accentName(look.accent)}")
        Row(horizontalArrangement = Arrangement.spacedBy(18.dp), modifier = Modifier.padding(vertical = 4.dp)) {
            for ((i, accent) in ACCENTS.withIndex()) {
                val (id, night, _) = accent
                val on = look.accent == id
                Box(
                    Modifier.let { if (i == 0) it.focusRequester(first) else it }
                        .size(52.dp).tvPick(CircleShape, grow = 1.15f) { graph.store.setLook(Look(look.theme, id)) }
                        .clip(CircleShape).background(night),
                    contentAlignment = Alignment.Center,
                ) { if (on) Icon(Icons.Tick, accentName(id), tint = c.bg, modifier = Modifier.size(22.dp)) }
            }
        }
        Label("Visualiser")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((value, label) in VISUALISERS.map { it.first to it.second }) Choice(label, style == value) { graph.store.setVisualiser(value) }
        }
        Text(
            (VISUALISERS.firstOrNull { it.first == style }?.third ?: "") + " In Full screen, press left and right to switch.",
            style = Body.copy(fontSize = 15.sp), color = c.muted,
        )
        val fromCover by graph.coverColours.collectAsStateWithLifecycle()
        Label("Colours from the cover")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Choice("On", fromCover) { graph.setCoverColours(true) }
            Choice("Off", !fromCover) { graph.setCoverColours(false) }
        }
        Text(
            if (fromCover) "The player and Full screen glow in the colours of the album playing." else "The player and Full screen use your accent.",
            style = Body.copy(fontSize = 15.sp), color = c.muted,
        )
    }
}

@Composable
private fun BrowsingSection(graph: TvGraph) {
    val view by graph.starsView.collectAsStateWithLifecycle()
    Section("Browsing") {
        Label("Your stars shows")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Choice("Songs", view == "songs") { graph.setStarsView("songs") }
            Choice("Albums", view == "albums") { graph.setStarsView("albums") }
            Choice("Playlists", view == "playlists") { graph.setStarsView("playlists") }
        }
        Text(
            when (view) {
                "songs" -> "Every song you've starred, newest first."
                "playlists" -> "The playlists you've made from your stars."
                else -> "Your starred songs grouped into their albums, newest first."
            },
            style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted,
        )
    }
}

@Composable
private fun SoundSection(graph: TvGraph) {
    val even by graph.store.evenVolume.collectAsStateWithLifecycle()
    Section("Sound") {
        Label("Even volume")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Choice("On", even) { graph.store.setEvenVolume(true) }
            Choice("Off", !even) { graph.store.setEvenVolume(false) }
        }
        Text(
            if (even) "Every song plays at the same loudness, so you don't have to keep reaching for the remote." else "Songs play as loud as they were made.",
            style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted,
        )
        val keep by graph.store.keepGoing.collectAsStateWithLifecycle()
        Label("Keep the music going")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Choice("On", keep) { graph.store.setKeepGoing(true) }
            Choice("Off", !keep) { graph.store.setKeepGoing(false) }
        }
        Text(
            if (keep) "When what you're playing runs out, more of your songs like it play next." else "Music stops when what you're playing runs out.",
            style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted,
        )
        val fade by graph.store.crossfade.collectAsStateWithLifecycle()
        Label("Crossfade")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((value, label) in listOf(0 to "Off", 3 to "3s", 6 to "6s", 10 to "10s")) {
                Choice(label, fade == value) { graph.store.setCrossfade(value) }
            }
        }
        Text(
            if (fade == 0) "Songs run straight into each other, with no gap." else "Each song fades into the next over $fade seconds. Songs that follow on from each other on an album still run straight on.",
            style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted,
        )
    }
}

@Composable
private fun GuestsSection(graph: TvGraph, go: Go) {
    val link by graph.remote.guests.collectAsStateWithLifecycle()
    Section("Guests", "Friends scan a code on this TV and add songs from your stars to what's playing. They don't need an account.") {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PillButton(if (link != null) "Show the code" else "Let guests add songs", filled = link == null) { go.guests() }
            if (link != null) PillButton("Turn off") { graph.closeGuests() }
        }
        link?.let { Text("On until ${endsAt(it)}.", style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted) }
    }
}

@Composable
private fun QualitySection(graph: TvGraph) {
    val scope = rememberCoroutineScope()
    var prefs by remember { mutableStateOf<Preferences?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { prefs = graph.api.preferences() } catch (e: ApiError) { failed = true }
    }
    Section("Quality", "Which kind of copy Lodestar looks for first when you star something. This is for your whole account, not just this TV.") {
        val shown = prefs
        if (shown == null) {
            Quiet(if (failed) "Couldn't load this just now." else "Loading…")
            return@Section
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((value, label) in QUALITIES.map { it.first to it.second }) {
                Choice(label, shown.quality == value) {
                    if (shown.quality == value) return@Choice
                    val before = shown
                    prefs = shown.copy(quality = value)
                    scope.launch {
                        try {
                            prefs = graph.api.setQuality(value)
                        } catch (e: ApiError) {
                            prefs = before
                            graph.say(e.message ?: "Couldn't change the quality")
                        }
                    }
                }
            }
        }
        Text(QUALITIES.firstOrNull { it.first == shown.quality }?.third ?: "", style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted)
        Label("If there's no copy of that kind")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for ((value, label) in listOf("next-best" to "Next best", "wait" to "Keep waiting")) {
                Choice(label, shown.fallback == value) {
                    if (shown.fallback == value) return@Choice
                    val before = shown
                    prefs = shown.copy(fallback = value)
                    scope.launch {
                        try {
                            prefs = graph.api.setFallback(value)
                        } catch (e: ApiError) {
                            prefs = before
                            graph.say(e.message ?: "Couldn't change that")
                        }
                    }
                }
            }
        }
        Text(fallbackDetail(shown.quality, shown.fallback), style = Body.copy(fontSize = 15.sp), color = Ls.colors.muted)
    }
}

@Composable
private fun UpdatesSection(graph: TvGraph, activity: ComponentActivity) {
    val c = Ls.colors
    val updater = graph.updater
    val state by updater.state.collectAsStateWithLifecycle()
    val progress by updater.progress.collectAsStateWithLifecycle()
    val tests by updater.testBuilds.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { if (state == UpdateState.Idle) updater.check() }
    Section("Updates", "Lodestar for TV ${BuildConfig.VERSION_NAME}") {
        val line = when (val s = state) {
            UpdateState.Idle, UpdateState.Checking -> "Looking for updates…"
            UpdateState.UpToDate -> "You're up to date."
            UpdateState.Failed -> "Couldn't reach GitHub to look for updates. Check the TV's connection."
            is UpdateState.Available -> "Version ${s.release.versionName} is ready to install" + if (s.test) " (a test build)." else "."
        }
        Text(line, style = Body.copy(fontSize = 18.sp), color = if (state is UpdateState.Available) c.accent else c.soft)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val available = state as? UpdateState.Available
            if (available != null) {
                val label = progress?.let { "Downloading ${(it * 100).toInt()}%" } ?: "Update to ${available.release.versionName}"
                PillButton(label, filled = true, icon = Icons.Download) { updater.install(activity) }
            }
            PillButton(if (available != null) "Check again" else "Check for updates") { updater.check() }
        }
        Label("Test builds")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Choice("On", tests) { if (!tests) updater.setTestBuilds(true) }
            Choice("Off", !tests) { if (tests) updater.setTestBuilds(false) }
        }
        Text("Early versions for trying new things. They can have rough edges.", style = Body.copy(fontSize = 15.sp), color = c.muted)
    }
}

@Composable
private fun DevicesSection(graph: TvGraph) {
    val c = Ls.colors
    val scope = rememberCoroutineScope()
    var devices by remember { mutableStateOf<List<Device>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { devices = graph.api.devices() } catch (e: ApiError) { failed = true }
    }
    Section("Signed-in TVs", "TVs you've signed in from your phone. Sign one out if you've lost track of it.") {
        val list = devices
        when {
            list == null -> Quiet(if (failed) "Couldn't load this just now." else "Loading…")
            list.isEmpty() -> Quiet("None yet.")
            else -> for (d in list) {
                val mine = d.id == graph.deviceId
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(d.name + if (mine) " (this TV)" else "", style = BodyStrong.copy(fontSize = 18.sp), color = c.ink)
                        val seen = if (d.lastSeen > 0) "Last used ${DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(d.lastSeen))}" else ""
                        Text(seen, style = Body.copy(fontSize = 15.sp), color = c.muted)
                    }
                    if (!mine) {
                        PillButton("Sign out", Modifier.widthIn(min = 120.dp)) {
                            scope.launch {
                                try {
                                    graph.api.removeDevice(d.id)
                                    devices = list - d
                                    graph.say("Signed out ${d.name}")
                                } catch (e: ApiError) {
                                    graph.say(e.message ?: "Couldn't sign that TV out")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AccountSection(graph: TvGraph) {
    val auth by graph.auth.collectAsStateWithLifecycle()
    var sure by remember { mutableStateOf(false) }
    LaunchedEffect(sure) { if (sure) { kotlinx.coroutines.delay(4000); sure = false } }
    val name = (auth as? TvAuth.In)?.user?.name?.takeIf { it.isNotBlank() }
    val server = graph.store.server.removePrefix("https://").removePrefix("http://")
    Section("Account", (if (name != null) "Signed in as $name" else "Signed in") + " to $server") {
        PillButton(if (sure) "Press again to sign out" else "Sign out of this TV", filled = sure) {
            if (sure) graph.signOut() else sure = true
        }
    }
}
