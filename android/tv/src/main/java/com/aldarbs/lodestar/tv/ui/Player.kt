// The player, and Full screen. The player fills the TV: the cover, what's playing, a progress bar
// you can scrub with left and right, the controls, and what's next, with your visualiser rising
// behind. Full screen is the visualiser on its own, for when the music is the point: it stays
// until you press Back, keeps the TV awake, and left and right switch the visualiser.
package com.aldarbs.lodestar.tv.ui

import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.Player
import com.aldarbs.lodestar.playback.PlayerUi
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Aurora
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Spectrum
import com.aldarbs.lodestar.ui.SpectrumBars
import com.aldarbs.lodestar.ui.rememberSpectrum
import kotlinx.coroutines.delay

// The cover with lyrics off, and the size of the buttons under play, previous and next.
private val COVER = 380.dp
private const val EXTRA = 48

@Composable
fun PlayerScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    val style by graph.store.visualiser.collectAsStateWithLifecycle()
    val lyricsOn by graph.lyricsOn.collectAsStateWithLifecycle()
    val spectrum = rememberSpectrum(graph.player.levels, active = style != "off" && ui.playing)
    val play = remember { FocusRequester() }
    val queueButton = remember { FocusRequester() }
    val lyricsButton = remember { FocusRequester() }
    var queueOpen by remember { mutableStateOf(false) }
    val track = ui.current
    LaunchedEffect(track != null) { runCatching { play.requestFocus() } }
    // Turning lyrics on or off moves the buttons, so keep focus on the Lyrics button.
    val firstLyrics = remember { booleanArrayOf(true) }
    LaunchedEffect(lyricsOn) {
        if (firstLyrics[0]) firstLyrics[0] = false else runCatching { lyricsButton.requestFocus() }
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(c.bg)) {
        // A wash of the accent from the top-left, so the page never looks flat.
        Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(c.accent.copy(alpha = 0.12f), Color.Transparent), center = Offset(0f, 0f), radius = 1100f)))
        when (style) {
            "spectrum" -> SpectrumBars(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.34f))
            "off", "halo" -> Unit
            else -> Aurora(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.5f))
        }
        if (track == null) {
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Nothing playing", style = Headline.copy(fontSize = 34.sp), color = c.ink)
                Quiet("Press Back to find something to play.")
            }
            return@BoxWithConstraints
        }
        val isStarred = track.id in starred || (track.starred && !ui.preview)
        // Two rows: play, previous and next on their own, then the rest, all one size.
        val transport: @Composable () -> Unit = {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                RoundButton(Icons.Prev, "Previous", size = 64) { graph.player.previous() }
                RoundButton(if (ui.playing) Icons.Pause else Icons.Play, if (ui.playing) "Pause" else "Play", size = 80, filled = true, modifier = Modifier.focusRequester(play)) { graph.player.toggle() }
                RoundButton(Icons.Next, "Next", size = 64) { graph.player.next() }
            }
        }
        val extras: @Composable () -> Unit = {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                RoundButton(if (isStarred) Icons.StarFilled else Icons.StarOutline, if (isStarred) "Starred" else "Star", size = EXTRA, lit = isStarred) {
                    graph.toggleSong(track.id, track.title)
                }
                if (!ui.preview) {
                    RoundButton(Icons.Shuffle, if (ui.shuffle) "Shuffle: on" else "Shuffle: off", size = EXTRA, lit = ui.shuffle) { graph.player.toggleShuffle() }
                    RoundButton(
                        if (ui.repeat == Player.REPEAT_MODE_ONE) Icons.RepeatOne else Icons.Repeat,
                        when (ui.repeat) { Player.REPEAT_MODE_ONE -> "Repeat: this song"; Player.REPEAT_MODE_ALL -> "Repeat: all"; else -> "Repeat: off" },
                        size = EXTRA, lit = ui.repeat != Player.REPEAT_MODE_OFF,
                    ) { graph.player.cycleRepeat() }
                    RoundButton(Icons.Queue, "Up next", size = EXTRA, lit = queueOpen, modifier = Modifier.focusRequester(queueButton)) { queueOpen = true }
                }
                RoundButton(Icons.Lyrics, if (lyricsOn) "Lyrics: on" else "Lyrics: off", size = EXTRA, lit = lyricsOn, modifier = Modifier.focusRequester(lyricsButton)) { graph.setLyrics(!lyricsOn) }
                RoundButton(Icons.Expand, "Full screen", size = EXTRA) { go.fullScreen() }
                if (track.albumId.isNotEmpty() && !ui.preview) RoundButton(Icons.Library, "Go to album", size = EXTRA) { go.album(track.albumId) }
            }
        }
        val upNext: @Composable () -> Unit = {
            Text(
                ui.upNext.firstOrNull()?.let { "Next: ${it.title} · ${it.artist}" } ?: " ", style = Body.copy(fontSize = 16.sp), color = c.muted,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        val label = if (ui.preview) "PREVIEW · 30 SECONDS" else "NOW PLAYING"
        if (lyricsOn) {
            // Lyrics on: the cover and song sit left, the words take the middle, the controls stay
            // the same as with lyrics off, under the words.
            Row(Modifier.fillMaxSize().padding(horizontal = 72.dp, vertical = 52.dp), horizontalArrangement = Arrangement.spacedBy(56.dp)) {
                Column(Modifier.width(300.dp).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Box(contentAlignment = Alignment.Center) {
                        if (style == "halo") Glow(spectrum, Modifier.size(300.dp), reach = 1.5f)
                        Cover(track.cover, 300.dp, RoundedCornerShape(20.dp))
                    }
                    Text(label, style = BodyStrong.copy(fontSize = 12.sp, letterSpacing = 1.6.sp), color = c.accent, modifier = Modifier.padding(top = 22.dp))
                    Text(track.title, style = Headline.copy(fontSize = 26.sp, lineHeight = 30.sp, letterSpacing = (-0.8).sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp))
                    Text(listOfNotNull(track.artist, track.album).joinToString(" · "), style = Body.copy(fontSize = 17.sp), color = c.soft, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
                }
                Column(Modifier.weight(1f).fillMaxHeight()) {
                    LyricsPanel(graph, track, ui.preview, Modifier.weight(1f).fillMaxWidth())
                    Spacer(Modifier.height(12.dp))
                    Scrubber(graph, ui)
                    Spacer(Modifier.height(10.dp))
                    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(36.dp)) {
                        transport()
                        Box(Modifier.padding(top = 14.dp)) { extras() }
                    }
                }
            }
        } else Row(
            Modifier.fillMaxSize().padding(horizontal = 88.dp, vertical = 56.dp),
            horizontalArrangement = Arrangement.spacedBy(64.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(contentAlignment = Alignment.Center) {
                if (style == "halo") Glow(spectrum, Modifier.size(COVER), reach = 1.5f)
                Cover(track.cover, COVER, RoundedCornerShape(22.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(label, style = BodyStrong.copy(fontSize = 13.sp, letterSpacing = 1.6.sp), color = c.accent)
                Text(track.title, style = Headline.copy(fontSize = 42.sp, lineHeight = 46.sp, letterSpacing = (-1.4).sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp))
                Text(listOfNotNull(track.artist, track.album).joinToString(" · "), style = Body.copy(fontSize = 20.sp), color = c.soft, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp))
                Spacer(Modifier.height(28.dp))
                Scrubber(graph, ui)
                Spacer(Modifier.height(16.dp))
                transport()
                Spacer(Modifier.height(6.dp))
                extras()
                Spacer(Modifier.height(10.dp))
                upNext()
            }
        }
        if (queueOpen) {
            QueuePanel(graph, ui, Modifier.align(Alignment.CenterEnd)) {
                queueOpen = false
                runCatching { queueButton.requestFocus() }
            }
        }
    }
}

// What's coming up, in a panel over the right of the player. OK plays a song now; hold OK takes it
// out of the queue. Back closes the panel.
@Composable
private fun QueuePanel(graph: TvGraph, ui: PlayerUi, modifier: Modifier, close: () -> Unit) {
    val c = Ls.colors
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
    LaunchedEffect(ui.upNext.isEmpty()) { if (ui.upNext.isEmpty()) runCatching { first.requestFocus() } }
    Column(
        modifier.width(480.dp).fillMaxHeight()
            .background(c.surface.copy(alpha = 0.94f))
            .onPreviewKeyEvent { e ->
                val key = e.nativeKeyEvent
                if (key.keyCode == KeyEvent.KEYCODE_BACK) { if (key.action == KeyEvent.ACTION_UP) close(); true } else false
            }
            .padding(horizontal = 28.dp, vertical = 40.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Up next", style = Headline.copy(fontSize = 28.sp), color = c.ink)
        Quiet(if (ui.upNext.isEmpty()) "Nothing after this song." else "OK plays it now. Hold OK to take it out.")
        if (ui.upNext.isEmpty()) {
            PillButton("Close", Modifier.focusRequester(first)) { close() }
            return@Column
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(vertical = 6.dp, horizontal = 4.dp)) {
            itemsIndexed(ui.upNext, key = { i, t -> "$i:${t.id}" }) { i, t ->
                SongRow(
                    number = "", title = t.title, sub = t.artist, length = minutes(t.durationS), starred = false,
                    cover = t.cover, showCover = true, modifier = if (i == 0) Modifier.focusRequester(first) else Modifier,
                    onLongClick = { graph.player.remove(t.id); graph.say("Took ${t.title} out of the queue") },
                ) { graph.player.jumpTo(t.id) }
            }
        }
    }
}

// The words, with the line being sung lit and kept in the middle. Lyrics without timings scroll
// gently through the song instead.
@Composable
private fun LyricsPanel(graph: TvGraph, track: com.aldarbs.lodestar.data.Track, preview: Boolean, modifier: Modifier) {
    val c = Ls.colors
    var lyrics by remember(track.id) { mutableStateOf<Load<com.aldarbs.lodestar.data.Lyrics?>>(Load.Busy) }
    LaunchedEffect(track.id) {
        lyrics = try { Load.Done(graph.api.lyrics(track)) } catch (e: com.aldarbs.lodestar.data.ApiError) { Load.Failed(e.message ?: "") }
    }
    // The player's position, read often enough for the words to land on the beat.
    var position by remember { mutableLongStateOf(0L) }
    LaunchedEffect(track.id) {
        while (true) {
            position = graph.player.exo.currentPosition
            delay(100)
        }
    }
    val list = rememberLazyListState()
    val l = (lyrics as? Load.Done)?.value
    val synced = l?.synced
    val lines = remember(l) { synced?.map { it.text } ?: l?.plain?.lines() ?: emptyList() }
    // Shown a touch early, so the line is up as it's sung.
    val current = if (synced != null) synced.indexOfLast { it.at <= position + 300 } else -1
    val length = (track.durationS ?: 0) * 1000L
    LaunchedEffect(current, lines.size) {
        if (synced != null && current >= 0) list.animateScrollToItem(current, -160)
    }
    LaunchedEffect(lines.size, synced == null, position / 2000) {
        if (synced == null && lines.isNotEmpty() && length > 0) {
            list.animateScrollToItem(((position.toFloat() / length) * lines.size).toInt().coerceIn(0, lines.lastIndex), -160)
        }
    }
    Box(modifier) {
        val message = when (val s = lyrics) {
            Load.Busy -> "Finding the lyrics…"
            is Load.Failed -> "Couldn't get the lyrics just now."
            is Load.Done -> when {
                s.value == null -> "No lyrics found for this song."
                s.value.instrumental && lines.isEmpty() -> "Instrumental"
                lines.isEmpty() -> "No lyrics found for this song."
                else -> null
            }
        }
        if (message != null) {
            Text(message, style = Headline.copy(fontSize = 26.sp), color = c.muted, modifier = Modifier.align(Alignment.CenterStart))
            return@Box
        }
        LazyColumn(state = list, userScrollEnabled = false, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 160.dp)) {
            itemsIndexed(lines) { i, line ->
                val lit = synced == null || i == current
                val past = synced != null && i < current
                Text(
                    line.ifBlank { "♪" },
                    style = Headline.copy(fontSize = if (i == current) 32.sp else 26.sp, lineHeight = 38.sp, letterSpacing = (-0.6).sp),
                    color = when { i == current -> c.inkHi; lit -> c.soft; past -> c.faint; else -> c.muted },
                    modifier = Modifier.padding(vertical = 6.dp),
                )
            }
        }
        if (preview) Quiet("Preview: 30 seconds of the song", Modifier.align(Alignment.TopStart))
    }
}

// The progress bar. Focus it and press left or right to skip back or ahead ten seconds.
@Composable
private fun Scrubber(graph: TvGraph, ui: PlayerUi) {
    val c = Ls.colors
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val length = ui.durationMs.takeIf { it > 0 } ?: ((ui.current?.durationS ?: 0) * 1000L)
    val fraction = if (length > 0) (ui.positionMs.toFloat() / length).coerceIn(0f, 1f) else 0f
    Column(
        Modifier.fillMaxWidth()
            .onPreviewKeyEvent { e ->
                val key = e.nativeKeyEvent
                if (key.action != KeyEvent.ACTION_DOWN || length <= 0) return@onPreviewKeyEvent false
                when (key.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> { graph.player.seekTo((ui.positionMs - 10_000).coerceAtLeast(0)); true }
                    KeyEvent.KEYCODE_DPAD_RIGHT -> { graph.player.seekTo((ui.positionMs + 10_000).coerceAtMost(length - 1000)); true }
                    else -> false
                }
            }
            .focusable(interactionSource = source)
            .clip(RoundedCornerShape(12.dp))
            .border(2.dp, if (focused) c.accent else Color.Transparent, RoundedCornerShape(12.dp))
            .padding(horizontal = 10.dp, vertical = 10.dp),
    ) {
        Box(Modifier.fillMaxWidth().height(if (focused) 8.dp else 5.dp).clip(RoundedCornerShape(4.dp)).background(c.raised)) {
            Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().clip(RoundedCornerShape(4.dp)).background(c.accent))
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            Text(clock(ui.positionMs), style = Body.copy(fontSize = 14.sp), color = c.muted)
            Text(
                if (focused) "◀ 10 s   ▶ 10 s" else "", style = Body.copy(fontSize = 14.sp), color = c.soft,
                modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            Text(if (length > 0) clock(length) else "", style = Body.copy(fontSize = 14.sp), color = c.muted)
        }
    }
}

private val STYLES = listOf("aurora" to "Aurora", "spectrum" to "Spectrum", "halo" to "Halo")

@Composable
fun FullScreen(graph: TvGraph, close: () -> Unit) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    val saved by graph.store.visualiser.collectAsStateWithLifecycle()
    var style by remember { mutableStateOf(saved.takeIf { s -> STYLES.any { it.first == s } } ?: "aurora") }
    val spectrum = rememberSpectrum(graph.player.levels, active = true)
    val focus = remember { FocusRequester() }
    // Any key brings the song's name back for a moment; so does a new song.
    var poke by remember { mutableIntStateOf(0) }
    var showSong by remember { mutableStateOf(true) }
    var showStyle by remember { mutableStateOf(false) }
    val track = ui.current

    val view = LocalView.current
    DisposableEffect(Unit) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
    BackHandler { close() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    LaunchedEffect(track?.id, poke) {
        showSong = true
        delay(6000)
        showSong = false
    }
    LaunchedEffect(style) {
        if (style == saved) return@LaunchedEffect
        showStyle = true
        delay(1800)
        showStyle = false
    }

    fun switch(by: Int) {
        val i = STYLES.indexOfFirst { it.first == style }
        style = STYLES[(i + by + STYLES.size) % STYLES.size].first
        graph.store.setVisualiser(style)
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().background(Color(0xFF05060A))
            .onPreviewKeyEvent { e ->
                val key = e.nativeKeyEvent
                when (key.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> { if (key.action == KeyEvent.ACTION_DOWN) switch(-1); true }
                    KeyEvent.KEYCODE_DPAD_RIGHT -> { if (key.action == KeyEvent.ACTION_DOWN) switch(1); true }
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> { if (key.action == KeyEvent.ACTION_UP) { graph.player.toggle(); poke++ }; true }
                    KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> { if (key.action == KeyEvent.ACTION_DOWN) poke++; true }
                    else -> false
                }
            }
            .focusRequester(focus).focusable(),
    ) {
        when (style) {
            "spectrum" -> SpectrumBars(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.82f), loud = true)
            "halo" -> Halo(spectrum, track?.cover, Modifier.align(Alignment.Center))
            else -> Aurora(spectrum, Modifier.fillMaxSize(), loud = true)
        }

        // The song, in the corner. Always shown with the Halo, which is built around the cover.
        AnimatedVisibility(
            visible = (showSong || !ui.playing) && style != "halo" && track != null,
            enter = fadeIn(), exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomStart).padding(56.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                Cover(track?.cover, 96.dp, RoundedCornerShape(12.dp))
                Column {
                    Text(track?.title ?: "", style = Headline.copy(fontSize = 28.sp), color = c.inkHi, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(track?.artist ?: "", style = Body.copy(fontSize = 18.sp), color = c.soft, maxLines = 1)
                }
            }
        }
        if (style == "halo" && track != null) {
            Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 56.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(track.title, style = Headline.copy(fontSize = 28.sp), color = c.inkHi, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(track.artist, style = Body.copy(fontSize = 18.sp), color = c.soft, maxLines = 1)
            }
        }
        if (!ui.playing && track != null) {
            Text("Paused", style = BodyStrong.copy(fontSize = 16.sp, letterSpacing = 1.4.sp), color = c.soft, modifier = Modifier.align(Alignment.TopEnd).padding(48.dp))
        }
        AnimatedVisibility(visible = showStyle, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.align(Alignment.TopCenter).padding(top = 48.dp)) {
            Text(
                "◀  ${STYLES.first { it.first == style }.second}  ▶", style = BodyStrong.copy(fontSize = 18.sp), color = c.ink,
                modifier = Modifier.clip(RoundedCornerShape(24.dp)).background(Color.Black.copy(alpha = 0.5f)).padding(horizontal = 24.dp, vertical = 10.dp),
            )
        }
    }
}

// Halo: the cover in the middle with a glow of your accent behind it that swells with the beat.
@Composable
private fun Halo(spectrum: Spectrum, cover: String?, modifier: Modifier) {
    Box(modifier.size(720.dp), contentAlignment = Alignment.Center) {
        Glow(spectrum, Modifier.fillMaxSize())
        Cover(cover, 300.dp, RoundedCornerShape(24.dp))
    }
}

// The Halo's glow: a soft circle of your accent that swells with the beat. `reach` lets it spill
// past its own box, behind a cover.
@Composable
private fun Glow(spectrum: Spectrum, modifier: Modifier, reach: Float = 1f) {
    val c = Ls.colors
    Canvas(modifier) {
        spectrum.frame // redraw whenever the levels move
        val glow = 0.35f + spectrum.energy * 0.65f
        val radius = size.minDimension / 2f * reach * (0.62f + spectrum.energy * 0.38f)
        drawCircle(Brush.radialGradient(listOf(c.accent.copy(alpha = 0.55f * glow), Color.Transparent), center = center, radius = radius), radius = radius)
    }
}
