// The full-screen player: large artwork, the song, the seek bar, controls and what's up next.
package com.aldarbs.lodestar.ui.screens

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import com.aldarbs.lodestar.playback.AudioLevels
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.Player
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Glow
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.data.Lyrics
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.PlaylistAsk
import com.aldarbs.lodestar.ui.StarButton
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.Spectrum
import com.aldarbs.lodestar.ui.rememberSpectrum
import com.aldarbs.lodestar.ui.Aurora
import com.aldarbs.lodestar.ui.SpectrumBars
import com.aldarbs.lodestar.ui.duration
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.pow
import com.aldarbs.lodestar.ui.LocalSaves
import com.aldarbs.lodestar.ui.SaveTarget
import com.aldarbs.lodestar.ui.SaveMark
import com.aldarbs.lodestar.data.SaveState
import androidx.compose.ui.draw.drawBehind

@Composable
fun NowPlaying(graph: Graph, go: Go, close: () -> Unit) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val track = ui.current ?: return
    val starred = track.id in lib.starred
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    var scrub by remember { mutableStateOf<Float?>(null) }
    var artworkDragX by remember(track.id) { mutableFloatStateOf(0f) }
    var playerDragY by remember(track.id) { mutableFloatStateOf(0f) }
    var gestureJob by remember { mutableStateOf<Job?>(null) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val style by graph.store.visualiser.collectAsStateWithLifecycle()
    val lyricsOn by graph.store.lyrics.collectAsStateWithLifecycle()
    val spectrum = rememberSpectrum(graph.player.levels, active = style != "off")

    // The cover's colours wash the whole screen, as on the website's full-screen player.
    BoxWithConstraints(
        Modifier.fillMaxSize()
            .graphicsLayer { translationY = playerDragY }
            .background(c.bg)
            .pointerInput(Unit) { detectTapGestures { } },
    ) {
    val widthPx = with(LocalDensity.current) { maxWidth.toPx() }
    val heightPx = with(LocalDensity.current) { maxHeight.toPx() }
    val threshold = with(LocalDensity.current) { 48.dp.toPx() }

    fun springBack(after: () -> Unit = {}) {
        gestureJob?.cancel()
        gestureJob = scope.launch {
            val startX = artworkDragX
            val startY = playerDragY
            launch {
                animate(
                    initialValue = startX,
                    targetValue = 0f,
                    animationSpec = spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMedium),
                ) { value, _ -> artworkDragX = value }
            }
            animate(
                initialValue = startY,
                targetValue = 0f,
                animationSpec = spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMedium),
            ) { value, _ -> playerDragY = value }
            after()
        }
    }

    fun finishSwipe(axis: SwipeAxis?, distance: Offset) {
        when {
            axis == SwipeAxis.Horizontal && abs(distance.x) > threshold -> {
                gestureJob?.cancel()
                if (distance.x < 0f) graph.player.next() else graph.player.previous()
                artworkDragX = 0f
            }
            axis == SwipeAxis.Vertical && distance.y > threshold -> {
                gestureJob?.cancel()
                gestureJob = scope.launch {
                    animate(
                        initialValue = playerDragY,
                        targetValue = heightPx,
                        animationSpec = tween(180),
                    ) { value, _ -> playerDragY = value }
                    close()
                }
            }
            else -> springBack()
        }
    }

    Glow(track.cover, Modifier.fillMaxSize(), strength = if (c.night) 0.42f else 0.3f, fade = false)
    Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Brush.verticalGradient(0f to Color.Transparent, 0.55f to c.bg.copy(alpha = 0.35f), 1f to c.bg.copy(alpha = 0.9f))))
    when (style) {
        "aurora" -> Aurora(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.44f))
        "spectrum" -> SpectrumBars(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.26f))
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        state = list,
        contentPadding = PaddingValues(top = top + 8.dp, bottom = bottom + 24.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(Icons.Down, "Close", close, tint = c.ink)
                Text(
                    if (ui.preview) "30-second preview" else track.album?.let { "Playing from $it" } ?: "",
                    style = Type.small, color = c.soft, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f).clickable(enabled = !ui.preview && track.albumId.isNotEmpty()) { close(); go.album(track.albumId) },
                )
                val tvs by graph.playOn.players.collectAsStateWithLifecycle()
                if (tvs.isNotEmpty()) IconButton(Icons.Tv, "Play on a TV", { close(); graph.playOn.picking.value = true }, tint = c.soft)
                val sleep by graph.player.sleep.collectAsStateWithLifecycle()
                var sleepOpen by remember { mutableStateOf(false) }
                IconButton(Icons.Moon, sleepLabel(sleep.asSetting()) ?: "Sleep timer", { sleepOpen = true }, tint = if (sleep != null) c.accent else c.soft)
                if (sleepOpen) SleepSheet(sleep.asSetting(), null, { graph.player.setSleep(sleepFrom(it)) }) { sleepOpen = false }
                IconButton(Icons.Lyrics, if (lyricsOn) "Hide lyrics" else "Show lyrics", { graph.store.setLyrics(!lyricsOn) }, tint = if (lyricsOn) c.accent else c.soft)
            }
            Spacer(Modifier.height(20.dp))
            if (lyricsOn) LyricsBox(graph, track, Modifier.fillMaxWidth().height(maxWidth - 32.dp).padding(horizontal = 28.dp))
            else SwipeArtwork(
                cover = track.cover,
                trackId = track.id,
                offsetX = artworkDragX,
                glow = { if (style == "halo") spectrum.energy else 0f },
                onDragStart = { gestureJob?.cancel() },
                onDrag = { axis, amount ->
                    when (axis) {
                        SwipeAxis.Horizontal -> artworkDragX = (artworkDragX + amount.x).coerceIn(-widthPx, widthPx)
                        SwipeAxis.Vertical -> {
                            val next = playerDragY + amount.y
                            playerDragY = if (next >= 0f) next.coerceAtMost(heightPx) else next.coerceAtLeast(-heightPx * 0.08f)
                        }
                    }
                },
                onDragEnd = ::finishSwipe,
                onDragCancel = { springBack() },
            )
            Spacer(Modifier.height(28.dp))
            Row(Modifier.fillMaxWidth().padding(start = 28.dp, end = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(track.title, style = Type.heading.copy(fontSize = 26.sp, lineHeight = 31.sp, letterSpacing = (-0.9).sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        (if (ui.preview) "Preview · " else "") + track.artist, style = Type.body, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable(enabled = track.artistId != null) { close(); go.artist(track.artistId) },
                    )
                }
                if (!ui.preview && starred) {
                    IconButton(Icons.AddTo, "Add to a playlist", { graph.addTo.value = PlaylistAsk(listOf(track), track.title) }, tint = c.soft, iconSize = 20.dp)
                }
                // Download this song: saves it, or once saved (or saving) opens its sheet.
                val saves = LocalSaves.current
                if (saves != null && !ui.preview && starred && track.ready) {
                    val saved = saves.state.summary(listOf(track.id))
                    val target = SaveTarget.song(track.copy(starred = true))
                    Box(
                        Modifier.size(40.dp).clip(RoundedCornerShape(10.dp))
                            .clickable(onClickLabel = "Download") { if (saved.state == SaveState.None) saves.save(target) else saves.open(target) },
                        contentAlignment = Alignment.Center,
                    ) { SaveMark(saved, size = 19.dp) }
                }
                StarButton(starred, track.title) { graph.library.setTrackStar(track.id, !starred, if (starred) null else track.title) }
            }
            Spacer(Modifier.height(18.dp))
            val fraction = scrub ?: if (ui.durationMs > 0) ui.positionMs.toFloat() / ui.durationMs else 0f
            SeekBar(fraction, onScrub = { scrub = it }, onDone = { f ->
                scrub = null
                graph.player.seekTo((f * ui.durationMs).toLong())
            })
            Row(Modifier.fillMaxWidth().padding(horizontal = 28.dp)) {
                Text(duration(((fraction * ui.durationMs) / 1000).toInt()), style = Type.small, color = c.faint, modifier = Modifier.weight(1f))
                Text(duration((ui.durationMs / 1000).toInt()), style = Type.small, color = c.faint)
            }
            Spacer(Modifier.height(14.dp))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(Icons.Shuffle, "Shuffle", { graph.player.toggleShuffle() }, tint = if (ui.shuffle) c.accent else c.muted, size = 48.dp, enabled = !ui.preview)
                IconButton(Icons.Prev, "Previous", { graph.player.previous() }, tint = c.ink, size = 56.dp, iconSize = 28.dp)
                Box(
                    Modifier.size(72.dp).clip(CircleShape).background(c.accent).clickable { graph.player.toggle() },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(if (ui.playing || ui.loading) Icons.Pause else Icons.Play, if (ui.playing) "Pause" else "Play", tint = c.onAccent, modifier = Modifier.size(28.dp))
                }
                IconButton(Icons.Next, "Next", { graph.player.next() }, tint = c.ink, size = 56.dp, iconSize = 28.dp)
                IconButton(
                    if (ui.repeat == Player.REPEAT_MODE_ONE) Icons.RepeatOne else Icons.Repeat,
                    when (ui.repeat) { Player.REPEAT_MODE_ALL -> "Repeat: all"; Player.REPEAT_MODE_ONE -> "Repeat: one"; else -> "Repeat: off" },
                    { graph.player.cycleRepeat() }, tint = if (ui.repeat != Player.REPEAT_MODE_OFF) c.accent else c.muted, size = 48.dp, enabled = !ui.preview,
                )
            }
        }
    }
    }
}

// The words, with the line being sung lit and kept in the middle. Lyrics without timings scroll
// gently through the song instead.
// position: where the song is, by default this phone's player (the TV's when it's the remote).
@Composable
internal fun LyricsBox(graph: Graph, track: Track, modifier: Modifier, position: () -> Long = { graph.player.exo.currentPosition }) {
    val c = Ls.colors
    var lyrics by remember(track.id) { mutableStateOf<Lyrics?>(null) }
    var state by remember(track.id) { mutableStateOf("busy") }
    LaunchedEffect(track.id) {
        state = try { lyrics = graph.api.lyrics(track); "done" } catch (e: com.aldarbs.lodestar.data.ApiError) { "failed" }
    }
    var at by remember { mutableLongStateOf(0L) }
    LaunchedEffect(track.id) {
        while (true) { at = position(); kotlinx.coroutines.delay(100) }
    }
    val synced = lyrics?.synced
    val lines = remember(lyrics) { synced?.map { it.text } ?: lyrics?.plain?.lines() ?: emptyList() }
    val current = if (synced != null) synced.indexOfLast { it.at <= at + 300 } else -1
    val length = (track.durationS ?: 0) * 1000L
    val list = rememberLazyListState()
    LaunchedEffect(current) { if (synced != null && current >= 0) list.animateScrollToItem(current, -120) }
    LaunchedEffect(lines.size, at / 2000) {
        if (synced == null && lines.isNotEmpty() && length > 0) list.animateScrollToItem(((at.toFloat() / length) * lines.size).toInt().coerceIn(0, lines.lastIndex), -120)
    }
    Box(modifier) {
        val message = when {
            state == "busy" -> "Finding the lyrics…"
            state == "failed" -> "Couldn't get the lyrics just now."
            lines.isEmpty() -> if (lyrics?.instrumental == true) "Instrumental" else "No lyrics found for this song."
            else -> null
        }
        if (message != null) {
            Text(message, style = Type.heading.copy(fontSize = 20.sp), color = c.muted, modifier = Modifier.align(Alignment.CenterStart))
            return@Box
        }
        LazyColumn(state = list, userScrollEnabled = synced == null, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 120.dp)) {
            items(lines.size) { i ->
                Text(
                    lines[i].ifBlank { "♪" },
                    style = Type.heading.copy(fontSize = if (i == current) 24.sp else 21.sp, lineHeight = 29.sp, letterSpacing = (-0.4).sp),
                    color = when { synced == null -> c.soft; i == current -> c.ink; i < current -> c.faint; else -> c.muted },
                    modifier = Modifier.padding(vertical = 5.dp),
                )
            }
        }
    }
}

private enum class SwipeAxis { Horizontal, Vertical }

// The artwork is the natural gesture surface. It and the player follow the locked drag
// axis immediately; release either completes the action or springs everything home.
@Composable
private fun SwipeArtwork(
    cover: String?,
    trackId: String,
    offsetX: Float,
    glow: () -> Float,
    onDragStart: () -> Unit,
    onDrag: (SwipeAxis, Offset) -> Unit,
    onDragEnd: (SwipeAxis?, Offset) -> Unit,
    onDragCancel: () -> Unit,
) {
    val accent = Ls.colors.accent
    Cover(
        cover,
        Modifier.fillMaxWidth()
            .padding(horizontal = 28.dp)
            .shadow(32.dp, RoundedCornerShape(12.dp))
            // The artwork itself never moves with the music (it made the owner queasy);
            // only drags move it.
            .graphicsLayer { translationX = offsetX }
            .drawBehind {
                // Halo: a soft light of the accent colour behind the artwork that swells
                // with the music. Drawn outside the artwork's own edges.
                val g = glow()
                if (g > 0.01f) {
                    val radius = size.maxDimension * (0.8f + 0.22f * g)
                    drawCircle(
                        Brush.radialGradient(
                            0f to accent.copy(alpha = 0.95f * g),
                            0.5f to accent.copy(alpha = 0.7f * g),
                            0.72f to accent.copy(alpha = 0.28f * g),
                            1f to accent.copy(alpha = 0f),
                            center = center, radius = radius,
                        ),
                        radius = radius,
                    )
                }
            }
            .pointerInput(trackId) {
                var drag = Offset.Zero
                var axis: SwipeAxis? = null
                detectDragGestures(
                    onDragStart = {
                        drag = Offset.Zero
                        axis = null
                        onDragStart()
                    },
                    onDragCancel = {
                        drag = Offset.Zero
                        axis = null
                        onDragCancel()
                    },
                    onDragEnd = {
                        val finished = drag
                        val finishedAxis = axis
                        drag = Offset.Zero
                        axis = null
                        onDragEnd(finishedAxis, finished)
                    },
                    onDrag = { change, amount ->
                        change.consume()
                        drag += amount
                        if (axis == null) {
                            axis = if (abs(drag.x) >= abs(drag.y)) SwipeAxis.Horizontal else SwipeAxis.Vertical
                        }
                        onDrag(axis!!, amount)
                    },
                )
            },
        size = 1000,
        corner = 12.dp,
    )
}

// A thin line you can tap or drag along.
@Composable
internal fun SeekBar(fraction: Float, onScrub: (Float) -> Unit, onDone: (Float) -> Unit) {
    val c = Ls.colors
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 28.dp).height(28.dp)) {
        val trackWidth = maxWidth
        val widthPx = with(density) { trackWidth.toPx() }
        var last by remember { mutableStateOf(fraction) }
        val at = { x: Float -> (x / widthPx).coerceIn(0f, 1f) }
        Box(
            Modifier.fillMaxSize()
                .pointerInput(widthPx) { detectTapGestures { onDone(at(it.x)) } }
                .pointerInput(widthPx) {
                    detectHorizontalDragGestures(
                        onDragStart = { last = at(it.x); onScrub(last) },
                        onDragEnd = { onDone(last) },
                        onDragCancel = { onDone(last) },
                        onHorizontalDrag = { change, _ -> last = at(change.position.x); onScrub(last) },
                    )
                },
            contentAlignment = Alignment.CenterStart,
        ) {
            Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(c.lineStrong))
            Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(4.dp).clip(RoundedCornerShape(2.dp)).background(c.accent))
            Box(
                Modifier.offset(x = trackWidth * fraction.coerceIn(0f, 1f) - 7.dp).size(14.dp).clip(CircleShape).background(c.ink),
            )
        }
    }
}
