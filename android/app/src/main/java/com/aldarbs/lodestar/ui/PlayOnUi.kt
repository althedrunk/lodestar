// Play on, on the phone: the list of TVs to play on, the bar that controls the TV while you're
// playing there (tap it for the TV's whole player, RemotePlayer.kt), and a nudge when a TV is
// ready and nothing's playing.
package com.aldarbs.lodestar.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import androidx.lifecycle.repeatOnLifecycle

// Tells Play on when the app is on screen, so it keeps a live line to the server for TVs
// coming and going (it also keeps one while you're playing on a TV, app open or not).
@Composable
fun WatchPlayOn(graph: Graph) {
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            graph.playOn.seen.value = true
            try { kotlinx.coroutines.awaitCancellation() } finally { graph.playOn.seen.value = false }
        }
    }
    // Opening the list asks at once, in case the line is still connecting.
    val picking by graph.playOn.picking.collectAsStateWithLifecycle()
    LaunchedEffect(picking) { if (picking) graph.playOn.refresh() }
}

@Composable
fun PlayOnSheet(graph: Graph) {
    val picking by graph.playOn.picking.collectAsStateWithLifecycle()
    if (!picking) return
    val c = Ls.colors
    val players by graph.playOn.players.collectAsStateWithLifecycle()
    val target by graph.playOn.target.collectAsStateWithLifecycle()
    BackHandler { graph.playOn.picking.value = false }
    Box(
        Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f))
            .clickable(remember { MutableInteractionSource() }, null) { graph.playOn.picking.value = false },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(
            Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                .background(c.surface)
                .clickable(remember { MutableInteractionSource() }, null) {}
                .navigationBarsPadding()
                .padding(horizontal = 24.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Play on", style = Type.heading, color = c.ink)
            if (players.isEmpty()) {
                Text("No TVs found. Open Lodestar on your TV and it'll show up here.", style = Type.body, color = c.soft)
            }
            Choice("This phone", if (target == null) "Playing here" else null, target == null) {
                graph.playOn.stop()
                graph.playOn.picking.value = false
            }
            for (p in players) {
                val now = p.state?.track?.let { (if (p.state?.playing == true) "Playing " else "Paused on ") + it.title }
                Choice(p.name, now, target?.id == p.id) { graph.playOn.choose(p) }
            }
        }
    }
}

@Composable
private fun Choice(name: String, sub: String?, on: Boolean, onClick: () -> Unit) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (on) c.raised else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Tv, null, tint = if (on) c.accent else c.muted, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = Type.bodyStrong, color = if (on) c.accent else c.ink)
            if (sub != null) Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (on) Icon(Icons.Tick, "Chosen", tint = c.accent, modifier = Modifier.size(18.dp))
    }
}

// In place of the mini player while you're playing on a TV.
@Composable
fun RemoteBar(graph: Graph) {
    val c = Ls.colors
    val target by graph.playOn.target.collectAsStateWithLifecycle()
    val tv = target ?: return
    val state = tv.state
    val track = state?.track
    Row(
        Modifier.fillMaxWidth().background(c.bar).height(64.dp)
            .clickable { if (track != null) graph.playOn.remoteOpen.value = true else graph.playOn.picking.value = true }.padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (track != null) Cover(track.cover, Modifier.size(44.dp), size = 120)
        else Box(Modifier.size(44.dp).clip(RoundedCornerShape(6.dp)).background(c.raised), contentAlignment = Alignment.Center) {
            Icon(Icons.Tv, null, tint = c.accent, modifier = Modifier.size(22.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(track?.title ?: "Nothing playing yet", style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Tv, null, tint = c.accent, modifier = Modifier.size(13.dp))
                Spacer(Modifier.width(5.dp))
                Text("On ${tv.name}", style = Type.small, color = c.accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (track != null) {
            IconButton(Icons.Prev, "Previous", { graph.playOn.previous() }, tint = c.ink)
            Box(
                Modifier.size(42.dp).clip(CircleShape).background(c.accent).clickable { graph.playOn.toggle() },
                contentAlignment = Alignment.Center,
            ) {
                val on = state?.playing == true
                Icon(if (on) Icons.Pause else Icons.Play, if (on) "Pause" else "Play", tint = c.onAccent, modifier = Modifier.size(18.dp))
            }
            IconButton(Icons.Next, "Next", { graph.playOn.next() }, tint = c.ink)
        }
        IconButton(Icons.Close, "Play on this phone instead", { graph.playOn.stop() }, tint = c.muted)
    }
}

// When a TV is ready and nothing's playing: a slim strip to start playing on it.
@Composable
fun PlayOnNudge(graph: Graph) {
    val c = Ls.colors
    val players by graph.playOn.players.collectAsStateWithLifecycle()
    val first = players.firstOrNull() ?: return
    Row(
        Modifier.fillMaxWidth().background(c.bar).clickable { if (players.size == 1) graph.playOn.choose(first) else graph.playOn.picking.value = true }
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Tv, null, tint = c.accent, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(10.dp))
        Text(
            if (players.size == 1) "Play on ${first.name}" else "Play on a TV",
            style = Type.bodyStrong, color = c.ink, modifier = Modifier.weight(1f),
        )
        Text("Tap to connect", style = Type.small, color = c.muted)
    }
}
