// The TV's player, on the phone: while you're playing on a TV, tapping the bar at the bottom
// opens this. It shows what the TV shows (the song, where it is, shuffle, repeat, what's up next)
// and every button controls the TV. Changes show at once and the TV confirms them a moment later.
package com.aldarbs.lodestar.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.RemoteState
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.StarButton
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.duration
import kotlinx.coroutines.delay

@Composable
fun RemotePlayer(graph: Graph, go: Go, close: () -> Unit) {
    val c = Ls.colors
    val target by graph.playOn.target.collectAsStateWithLifecycle()
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val lyricsOn by graph.store.lyrics.collectAsStateWithLifecycle()
    val tv = target
    BackHandler(onBack = close)
    // The TV went away, or you went back to the phone: close.
    LaunchedEffect(tv == null) { if (tv == null) close() }
    if (tv == null) return
    val state = tv.state ?: RemoteState()
    val track = state.track
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    var scrub by remember { mutableStateOf<Float?>(null) }
    // The seek bar moves on between the TV's updates.
    var position by remember { mutableLongStateOf(graph.playOn.positionNow()) }
    LaunchedEffect(Unit) { while (true) { position = graph.playOn.positionNow(); delay(250) } }
    val lengthMs = (track?.durationS ?: 0) * 1000L

    BoxWithConstraints(Modifier.fillMaxSize().background(c.bg).pointerInput(Unit) { detectTapGestures { } }) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 8.dp, bottom = bottom + 24.dp)) {
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(Icons.Down, "Close", close, tint = c.ink)
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Tv, null, tint = c.accent, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Playing on ${tv.name}", style = Type.small, color = c.accent, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                    IconButton(Icons.Tv, "Choose where to play", { graph.playOn.picking.value = true }, tint = c.soft)
                    val synced by graph.playOn.syncedAt.collectAsStateWithLifecycle()
                    val sleep = state.sleep.let { sl ->
                        when (sl?.mode) {
                            "minutes" -> SleepSetting(((sl.endsInMs ?: 0) / 60_000L).coerceAtLeast(1).toString(), synced + (sl.endsInMs ?: 0))
                            "song", "album" -> SleepSetting(sl.mode)
                            else -> SleepSetting(null)
                        }
                    }
                    var sleepOpen by remember { mutableStateOf(false) }
                    IconButton(Icons.Moon, sleepLabel(sleep) ?: "Sleep timer", { sleepOpen = true }, tint = if (sleep.choice != null) c.accent else c.soft)
                    if (sleepOpen) SleepSheet(sleep, tv.name, { graph.playOn.setSleep(it) }) { sleepOpen = false }
                    IconButton(Icons.Lyrics, if (lyricsOn) "Hide lyrics" else "Show lyrics", { graph.store.setLyrics(!lyricsOn) }, tint = if (lyricsOn) c.accent else c.soft)
                }
                Spacer(Modifier.height(20.dp))
                if (track == null) {
                    Text(
                        "Nothing's playing on ${tv.name}. Play something here and it plays there.",
                        style = Type.body, color = c.soft, modifier = Modifier.padding(28.dp),
                    )
                    return@item
                }
                if (lyricsOn) {
                    LyricsBox(graph, track.asTrack(), Modifier.fillMaxWidth().height(maxWidth - 32.dp).padding(horizontal = 28.dp)) { graph.playOn.positionNow() }
                } else {
                    Box(Modifier.fillMaxWidth().padding(horizontal = 28.dp)) {
                        Cover(track.cover, Modifier.fillMaxWidth().shadow(28.dp, RoundedCornerShape(14.dp)), size = 1000, corner = 14.dp)
                    }
                }
                Spacer(Modifier.height(28.dp))
                val starred = track.id in lib.starred
                Row(Modifier.fillMaxWidth().padding(start = 28.dp, end = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(track.title, style = Type.heading.copy(fontSize = 26.sp, lineHeight = 31.sp, letterSpacing = (-0.9).sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            (if (state.preview) "Preview · " else "") + track.artist + (track.album?.let { " · $it" } ?: ""),
                            style = Type.body, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clickable(enabled = !track.albumId.isNullOrEmpty()) { close(); go.album(track.albumId!!) },
                        )
                    }
                    if (!state.preview) StarButton(starred, track.title) { graph.library.setTrackStar(track.id, !starred, if (starred) null else track.title) }
                }
                Spacer(Modifier.height(18.dp))
                val fraction = scrub ?: if (lengthMs > 0) position.toFloat() / lengthMs else 0f
                SeekBar(fraction, onScrub = { scrub = it }, onDone = { f ->
                    scrub = null
                    if (lengthMs > 0) graph.playOn.seek((f * lengthMs).toLong())
                })
                Row(Modifier.fillMaxWidth().padding(horizontal = 28.dp)) {
                    Text(duration(((fraction * lengthMs) / 1000).toInt()), style = Type.small, color = c.faint, modifier = Modifier.weight(1f))
                    Text(duration(track.durationS), style = Type.small, color = c.faint)
                }
                Spacer(Modifier.height(14.dp))
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                    horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(Icons.Shuffle, "Shuffle", { graph.playOn.setShuffle(!state.shuffle) }, tint = if (state.shuffle) c.accent else c.muted, size = 48.dp, enabled = !state.preview)
                    IconButton(Icons.Prev, "Previous", { graph.playOn.previous() }, tint = c.ink, size = 56.dp, iconSize = 28.dp)
                    Box(
                        Modifier.size(72.dp).clip(CircleShape).background(c.accent).clickable { graph.playOn.toggle() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(if (state.playing) Icons.Pause else Icons.Play, if (state.playing) "Pause" else "Play", tint = c.onAccent, modifier = Modifier.size(28.dp))
                    }
                    IconButton(Icons.Next, "Next", { graph.playOn.next() }, tint = c.ink, size = 56.dp, iconSize = 28.dp)
                    IconButton(
                        if (state.repeat == "one") Icons.RepeatOne else Icons.Repeat,
                        when (state.repeat) { "all" -> "Repeat: all"; "one" -> "Repeat: one"; else -> "Repeat: off" },
                        { graph.playOn.cycleRepeat() }, tint = if (state.repeat != "off") c.accent else c.muted, size = 48.dp, enabled = !state.preview,
                    )
                }
                state.volume?.let { v ->
                    Spacer(Modifier.height(12.dp))
                    TvVolume(v, { graph.playOn.setVolume(it) }, { graph.playOn.stepVolume(it) })
                }
                Spacer(Modifier.height(30.dp))
                if (state.upNext.isNotEmpty()) {
                    Text("Up next on ${tv.name}", style = Type.heading.copy(fontSize = 19.sp), color = c.ink, modifier = Modifier.padding(horizontal = 28.dp))
                    Spacer(Modifier.height(6.dp))
                }
            }
            if (track != null) itemsIndexed(state.upNext, key = { i, t -> "next$i${t.id}" }) { _, t ->
                Row(
                    Modifier.fillMaxWidth().clickable { graph.playOn.jump(t.id) }.padding(horizontal = 28.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Cover(t.cover, Modifier.size(46.dp), size = 120)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(t.title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(t.artist, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text(duration(t.durationS), style = Type.small, color = c.faint)
                }
            }
            item {
                Spacer(Modifier.height(24.dp))
                Text(
                    "Play on this phone instead", style = Type.bodyStrong, color = c.accent,
                    modifier = Modifier.padding(horizontal = 28.dp).clickable { graph.playOn.stop(); close() }.padding(vertical = 8.dp),
                )
            }
        }
    }
}

// The TV's volume: a slider, or just down and up where the TV's sound goes to a TV or amplifier
// that keeps its own level. The phone's volume buttons do the same while this is open.
@Composable
private fun TvVolume(v: com.aldarbs.lodestar.data.RemoteVolume, set: (Int) -> Unit, step: (Boolean) -> Unit) {
    val c = Ls.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(Icons.VolumeLow, "TV volume down", { step(false) }, tint = c.muted, size = 44.dp)
        if (v.fixed) {
            Text("TV volume", style = Type.small, color = c.faint, modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        } else {
            var scrub by remember { mutableStateOf<Float?>(null) }
            Box(Modifier.weight(1f)) {
                SeekBar(scrub ?: (v.level.toFloat() / v.max.coerceAtLeast(1)), onScrub = { scrub = it }, onDone = { f ->
                    scrub = null
                    set(Math.round(f * v.max))
                })
            }
        }
        IconButton(Icons.Volume, "TV volume up", { step(true) }, tint = c.muted, size = 44.dp)
    }
}
