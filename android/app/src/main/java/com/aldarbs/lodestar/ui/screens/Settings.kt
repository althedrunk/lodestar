package com.aldarbs.lodestar.ui.screens

import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Auth
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.Look
import com.aldarbs.lodestar.data.Place
import com.aldarbs.lodestar.data.Preferences
import com.aldarbs.lodestar.data.fallbackDetail
import com.aldarbs.lodestar.ui.ACCENTS
import com.aldarbs.lodestar.ui.AppUpdateCard
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.accentName
import com.aldarbs.lodestar.ui.rememberLoad
import kotlinx.coroutines.launch
import androidx.compose.runtime.LaunchedEffect
import kotlinx.coroutines.delay
import com.aldarbs.lodestar.ui.sizeText
import com.aldarbs.lodestar.ui.plural

private data class QualityOption(val value: String, val title: String, val detail: String, val size: String)

private val QUALITIES = listOf(
    QualityOption("lossless", "Lossless", "CD quality FLAC. Exactly what's on the disc.", "About 300 MB an album"),
    QualityOption("hires", "Hi-Res", "24-bit FLAC where it exists, CD quality where it doesn't. Most ears won't hear the difference.", "Up to 1 to 2 GB an album"),
    QualityOption("compact", "High quality", "320 kbps MP3. Starts faster and is far kinder to mobile data.", "About 100 MB an album"),
)

// The full player's visualisers, with what each looks like (as on the website).
private val VISUALISERS = listOf(
    Triple("aurora", "Aurora", "Soft waves of colour rise from the bottom of the player with the music."),
    Triple("spectrum", "Spectrum", "A row of bars, bass on the left and treble on the right."),
    Triple("halo", "Halo", "A gentle glow behind the artwork that swells with the beat."),
    Triple("off", "Off", "No visualiser. The player stays still."),
)

@Composable
fun SettingsScreen(graph: Graph, activity: Activity) {
    val c = Ls.colors
    val scope = rememberCoroutineScope()
    val look by graph.store.look.collectAsStateWithLifecycle()
    val auth by graph.auth.collectAsStateWithLifecycle()
    val prefsLoad = rememberLoad(Unit) { graph.api.preferences() }
    var prefs by remember { mutableStateOf<Preferences?>(null) }
    val shown = prefs ?: prefsLoad.data
    var checking by remember { mutableStateOf(false) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 20.dp, bottom = 28.dp)) {
        item {
            Text("Settings", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(8.dp))
        }

        item {
            Heading("Account")
            Card {
            val user = (auth as? Auth.In)?.user
            Line(user?.name ?: graph.store.userName ?: "Signed in", "Signed in to ${graph.store.server.removePrefix("https://")}")
            Box(Modifier.padding(horizontal = 20.dp, vertical = 6.dp)) {
                LsButton("Sign out", { graph.signOut() }, primary = false)
            }
            }
        }

        item {
            Heading("Appearance")
            Card {
            Text("Theme", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf("night" to "Night", "day" to "Day")) {
                    Choice(label, look.theme == value, Modifier.weight(1f)) { graph.store.setLook(look.copy(theme = value)) }
                }
            }
            Spacer(Modifier.height(20.dp))
            Text("Accent", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(accentName(look.accent), style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(12.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                for ((id, nightShade, dayShade) in ACCENTS) {
                    val on = look.accent == id
                    Box(
                        Modifier.size(38.dp).clip(CircleShape)
                            .border(2.dp, if (on) c.ink else c.line, CircleShape)
                            .padding(5.dp).clip(CircleShape)
                            .background(if (c.night) nightShade else dayShade)
                            .clickable { graph.store.setLook(Look(look.theme, id)) },
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
            val style by graph.store.visualiser.collectAsStateWithLifecycle()
            Text("Visualiser", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(
                VISUALISERS.firstOrNull { it.first == style }?.third ?: "",
                style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            Spacer(Modifier.height(12.dp))
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (pair in VISUALISERS.chunked(2)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        for ((value, label) in pair) {
                            Choice(label, style == value, Modifier.weight(1f)) { graph.store.setVisualiser(value) }
                        }
                    }
                }
            }
            Text(
                "These change the app only. The website keeps its own look.",
                style = Type.small, color = c.faint, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
            )
            }
        }

        item {
            Heading("Sound")
            Card {
            val even by graph.store.evenVolume.collectAsStateWithLifecycle()
            Text("Even volume", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(
                if (even) "Every song plays at the same loudness, so you don't have to keep changing the volume." else "Songs play as loud as they were made.",
                style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            Spacer(Modifier.height(12.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf(true to "On", false to "Off")) {
                    Choice(label, even == value, Modifier.weight(1f)) { graph.store.setEvenVolume(value) }
                }
            }
            Text(
                "This phone only. Loud songs are turned down to match the rest, so you may want the volume a little higher.",
                style = Type.small, color = c.faint, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
            )
            val keep by graph.store.keepGoing.collectAsStateWithLifecycle()
            Spacer(Modifier.height(8.dp))
            Text("Keep the music going", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(
                if (keep) "When what you're playing runs out, more of your songs like it play next." else "Music stops when what you're playing runs out.",
                style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            Spacer(Modifier.height(12.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf(true to "On", false to "Off")) {
                    Choice(label, keep == value, Modifier.weight(1f)) { graph.store.setKeepGoing(value) }
                }
            }
            val fade by graph.store.crossfade.collectAsStateWithLifecycle()
            Spacer(Modifier.height(20.dp))
            Text("Crossfade", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(
                if (fade == 0) "Songs run straight into each other, with no gap." else "Each song fades into the next over $fade seconds. Songs that follow on from each other on an album still run straight on.",
                style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            Spacer(Modifier.height(12.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf(0 to "Off", 3 to "3s", 6 to "6s", 10 to "10s")) {
                    Choice(label, fade == value, Modifier.weight(1f)) { graph.store.setCrossfade(value) }
                }
            }
            Spacer(Modifier.height(16.dp))
            }
        }

        item {
            Heading("Downloads")
            Card {
            val dl by graph.downloads.state.collectAsStateWithLifecycle()
            var mobile by remember { mutableStateOf(graph.store.downloadOnMobile) }
            var confirm by remember { mutableStateOf(false) }
            LaunchedEffect(confirm) { if (confirm) { delay(4000); confirm = false } }
            Line(
                if (dl.saved.isEmpty()) "Nothing downloaded yet" else "${plural(dl.saved.size, "song")} on this phone",
                when {
                    dl.saved.isEmpty() && dl.queue.isEmpty() -> "Download an album or a song to play it with no signal."
                    dl.queue.isEmpty() -> "Using ${sizeText(dl.bytes)}"
                    else -> "Using ${sizeText(dl.bytes)} · ${plural(dl.queue.size, "song")} still to download"
                },
            )
            Spacer(Modifier.height(14.dp))
            Text("Download using", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf(false to "Wi-Fi only", true to "Any connection")) {
                    Choice(label, mobile == value, Modifier.weight(1f)) {
                        mobile = value
                        graph.store.downloadOnMobile = value
                        graph.downloads.schedule(replace = true)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
            val place by graph.downloads.place.collectAsStateWithLifecycle()
            val moving by graph.downloads.moving.collectAsStateWithLifecycle()
            val hasCard = remember(place) { graph.downloads.hasCard() } || place is Place.Card
            val free = remember(place, dl.bytes, moving) { graph.downloads.freeSpace() }
            val folder = (place as? Place.Folder)?.let { remember(it) { graph.downloads.folderName(it.uri) } }
            val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                if (uri != null) graph.downloads.choose(Place.Folder(uri))
            }
            Text("Save downloads to", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Choice("Phone", place is Place.Phone, Modifier.weight(1f)) { if (place !is Place.Phone) graph.downloads.choose(Place.Phone) }
                if (hasCard) Choice("SD card", place is Place.Card, Modifier.weight(1f)) { if (place !is Place.Card) graph.downloads.choose(Place.Card) }
                Choice("Folder", place is Place.Folder, Modifier.weight(1f)) {
                    runCatching { pickFolder.launch((place as? Place.Folder)?.uri) }
                        .onFailure { graph.say("This phone can't open a folder picker") }
                }
            }
            val freeText = free?.let { ", ${sizeText(it)} free" } ?: ""
            Text(
                moving?.let { "Moving your downloads, ${it.done} of ${plural(it.total, "song")}" } ?: when (place) {
                    Place.Phone -> "Lodestar's own space on this phone$freeText. Only Lodestar can see these songs, and they're removed if you uninstall the app."
                    Place.Card -> "Lodestar's own space on your memory card$freeText. Only Lodestar can see these songs, and they're removed if you uninstall the app."
                    is Place.Folder -> "${folder ?: "Your folder"}. Other apps can see these songs too. Lodestar still looks after them, so unstarring a song removes it. Tap Folder to pick a different one."
                },
                style = Type.small, color = if (moving != null) c.accent else c.muted,
                modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 10.dp),
            )
            Text(
                "Downloads are the same files you stream, at full quality, so a lossless album takes about 300 MB.",
                style = Type.small, color = c.faint, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
            )
            if (dl.saved.isNotEmpty() || dl.queue.isNotEmpty()) {
                Box(Modifier.padding(horizontal = 20.dp, vertical = 2.dp)) {
                    LsButton(if (confirm) "Press again to remove all" else "Remove all downloads", {
                        if (confirm) {
                            confirm = false
                            graph.downloads.removeAll()
                            graph.say("Removed all downloads from this phone")
                        } else confirm = true
                    }, primary = false, lit = confirm)
                }
            }
            }
        }

        item {
            Heading("Quality")
            Card {
            Text("Which kind of copy Lodestar looks for first when you star something.", style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(12.dp))
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (q in QUALITIES) {
                    val on = shown?.quality == q.value
                    val shape = RoundedCornerShape(12.dp)
                    Row(
                        Modifier.fillMaxWidth().clip(shape).border(1.dp, if (on) c.accent else c.line, shape)
                            .clickable(enabled = shown != null && !on) {
                                val before = shown
                                prefs = before?.copy(quality = q.value)
                                scope.launch {
                                    runCatching { graph.api.setQuality(q.value) }
                                        .onSuccess { prefs = it; graph.say("Saved") }
                                        .onFailure { prefs = before; graph.say("Couldn't save that. Try again in a moment.") }
                                }
                            }
                            .padding(14.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Box(
                            Modifier.padding(top = 2.dp).size(18.dp).clip(CircleShape).border(2.dp, if (on) c.accent else c.dim, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) { if (on) Box(Modifier.size(8.dp).clip(CircleShape).background(c.accent)) }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(q.title, style = Type.bodyStrong, color = c.ink)
                            Text(q.detail, style = Type.small, color = c.muted)
                            Spacer(Modifier.height(4.dp))
                            Text(q.size, style = Type.small, color = c.faint)
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
            Text("If there's no copy of that kind", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(4.dp))
            Text(fallbackDetail(shown?.quality ?: "lossless", shown?.fallback ?: "next-best"), style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((value, label) in listOf("next-best" to "Next best", "wait" to "Keep waiting")) {
                    Choice(label, shown?.fallback == value, Modifier.weight(1f)) {
                        val before = shown ?: return@Choice
                        if (before.fallback == value) return@Choice
                        prefs = before.copy(fallback = value)
                        scope.launch {
                            runCatching { graph.api.setFallback(value) }
                                .onSuccess { prefs = it; graph.say("Saved") }
                                .onFailure { prefs = before; graph.say("Couldn't save that. Try again in a moment.") }
                        }
                    }
                }
            }
            Text(
                "Applies to music you star from now on. Discover's sections, scrobbling and imports are on the website.",
                style = Type.small, color = c.faint, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
            )
            }
        }

        item {
            Heading("App")
            AppUpdateCard(
                graph = graph,
                activity = activity,
                modifier = Modifier.padding(horizontal = 12.dp),
                expanded = true,
                checking = checking,
                onCheck = {
                        checking = true
                        scope.launch {
                            val found = graph.updater.check()
                            checking = false
                            if (found == null) graph.say("You have the latest version")
                        }
                },
            )
            Spacer(Modifier.height(12.dp))
            Card {
                val tests by graph.updater.testBuilds.collectAsStateWithLifecycle()
                Text("Test builds", style = Type.bodyStrong, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
                Spacer(Modifier.height(4.dp))
                Text(
                    if (tests) "Lodestar also offers test builds from GitHub, to try new things before a proper release. They can be rough around the edges."
                    else "Only proper releases are offered.",
                    style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
                )
                Spacer(Modifier.height(12.dp))
                Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for ((value, label) in listOf(true to "On", false to "Off")) {
                        Choice(label, tests == value, Modifier.weight(1f)) { if (tests != value) graph.updater.setTestBuilds(value) }
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(text, style = Type.heading, color = Ls.colors.ink, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 30.dp, bottom = 12.dp))
}

// Each group of settings sits on its own panel, as on the website.
@Composable
private fun Card(content: @Composable ColumnScope.() -> Unit) {
    val c = Ls.colors
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.line, shape).padding(vertical = 14.dp),
        content = content,
    )
}

@Composable
private fun Line(title: String, detail: String) {
    val c = Ls.colors
    Column(Modifier.padding(horizontal = 20.dp, vertical = 4.dp)) {
        Text(title, style = Type.bodyStrong, color = c.ink)
        Text(detail, style = Type.small, color = c.muted)
    }
}

@Composable
private fun Choice(label: String, on: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val c = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    Box(
        modifier.height(46.dp).clip(shape).border(1.dp, if (on) c.accent else c.line, shape)
            .background(if (on) c.accent.copy(alpha = 0.08f) else c.bg).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Type.bodyStrong, color = if (on) c.ink else c.muted)
    }
}
