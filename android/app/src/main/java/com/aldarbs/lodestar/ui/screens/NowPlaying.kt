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
import androidx.compose.foundation.lazy.itemsIndexed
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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.rememberUpdatedState
import com.aldarbs.lodestar.BuildConfig
import androidx.compose.runtime.snapshotFlow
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
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.StarButton
import com.aldarbs.lodestar.ui.Type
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
    // Up next starts with the song playing now, highlighted. Tapping a song further down holds
    // the list still: the songs above stay (dimmed) and the one you tapped lights up where it
    // is, instead of the list jumping. The player only lists the next 50 songs, so new ones
    // arriving at the end are fine; the hold lets go when the queue changes some other way
    // (shuffle, a new album).
    var held by remember { mutableStateOf<List<Track>?>(null) }
    val heldRows = held?.let { h ->
        val at = h.indexOfFirst { it.id == track.id }
        val rest = h.drop(at + 1)
        val n = minOf(rest.size, ui.upNext.size)
        if (at >= 0 && rest.take(n).map { it.id } == ui.upNext.take(n).map { it.id }) h.take(at + 1) + ui.upNext else null
    }
    if (held != null && heldRows == null) SideEffect { held = null }
    val rows = heldRows ?: if (ui.upNext.isEmpty()) emptyList() else listOf(track) + ui.upNext
    val playingAt = rows.indexOfFirst { it.id == track.id }
    // Where the tapped song sat on screen. If anything above it changes height (a longer title
    // at the top), the list is put back so the song stays under your finger.
    var anchor by remember { mutableStateOf<Pair<Any, Int>?>(null) }
    LaunchedEffect(track.id) {
        val (key, offset) = anchor ?: return@LaunchedEffect
        anchor = null
        withFrameNanos { }
        val now = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key } ?: return@LaunchedEffect
        if (now.offset != offset) list.scrollBy((now.offset - offset).toFloat())
    }
    // Debug builds only: where each Up next row sits, for the emulator check (tools/shots/upnext.sh).
    val playingId by rememberUpdatedState(track.id)
    if (BuildConfig.DEBUG) LaunchedEffect(Unit) {
        snapshotFlow {
            "now=$playingId pad=${list.layoutInfo.beforeContentPadding} " + list.layoutInfo.visibleItemsInfo.filter { (it.key as? String)?.startsWith("next") == true }
                .joinToString(" ") { "${it.key}|${it.offset}|${it.size}" }
        }.collect { android.util.Log.d("LodestarUpNext", it) }
    }
    val style by graph.store.visualiser.collectAsStateWithLifecycle()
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
            axis == SwipeAxis.Vertical && distance.y < -threshold -> springBack {
                if (ui.upNext.isNotEmpty()) scope.launch { list.animateScrollToItem(1) }
            }
            else -> springBack()
        }
    }

    Glow(track.cover, Modifier.fillMaxSize(), strength = if (c.night) 0.42f else 0.3f, fade = false)
    Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Brush.verticalGradient(0f to Color.Transparent, 0.55f to c.bg.copy(alpha = 0.35f), 1f to c.bg.copy(alpha = 0.9f))))
    when (style) {
        "aurora" -> Aurora(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.44f))
        "spectrum" -> SpectrumBars(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.36f))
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
                Spacer(Modifier.width(40.dp))
            }
            Spacer(Modifier.height(20.dp))
            SwipeArtwork(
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
            if (rows.isNotEmpty()) {
                Spacer(Modifier.height(32.dp))
                Text("Up next", style = Type.heading, color = c.ink, modifier = Modifier.padding(horizontal = 28.dp))
                Spacer(Modifier.height(8.dp))
            }
        }
        itemsIndexed(rows, key = { _, t -> "next" + t.id }) { i, t ->
            val playing = i == playingAt
            val past = playingAt >= 0 && i < playingAt
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(12.dp))
                    .background(if (playing) c.accent.copy(alpha = 0.12f) else Color.Transparent)
                    .clickable(enabled = !playing) {
                        anchor = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == "next" + t.id }?.let { it.key to it.offset }
                        if (held == null) held = rows
                        graph.player.jumpTo(t.id)
                    }
                    .padding(horizontal = 16.dp, vertical = 8.dp)
                    .graphicsLayer { alpha = if (past) 0.45f else 1f },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cover(t.cover, Modifier.size(44.dp), size = 120)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(t.title, style = Type.bodyStrong, color = if (playing) c.accent else c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (playing) "Playing now" else t.artist, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (playing) Icon(Icons.Play, null, tint = c.accent, modifier = Modifier.size(16.dp))
                else Text(duration(t.durationS), style = Type.small, color = c.faint)
            }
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

// The music right now, eased for drawing: one level per band from low to high, taken from
// the player's own audio (AudioLevels, no microphone). Levels rise quickly and fall slowly
// so the picture breathes rather than flickers. `bass` feeds the Halo's glow.
private class Spectrum {
    val level = FloatArray(AudioLevels.BANDS)
    var frame by mutableLongStateOf(0L)
    var bass by mutableFloatStateOf(0f)
    // How loud the music is overall, eased, for the Halo.
    var energy by mutableFloatStateOf(0f)
    // The bass's recent level, for spotting kicks.
    var bassUsual = 0f
}

@Composable
private fun rememberSpectrum(levels: AudioLevels, active: Boolean): Spectrum {
    val spectrum = remember { Spectrum() }
    LaunchedEffect(levels, active) {
        // Off: nothing to draw, so don't run every frame.
        if (!active) {
            spectrum.level.fill(0f)
            spectrum.bass = 0f
            spectrum.energy = 0f
            return@LaunchedEffect
        }
        while (true) {
            withFrameNanos { now ->
                // Android plays audio about a quarter of a second after it's analysed.
                val target = levels.at(now - 230_000_000L)
                var moving = false
                var bassNow = 0f
                for (i in spectrum.level.indices) {
                    val want = (target?.get(i) ?: 0f).coerceIn(0f, 1f).pow(1.6f)
                    if (i in 1..4) bassNow += want / 4f
                    val was = spectrum.level[i]
                    val eased = was + (want - was) * (if (want > was) 0.45f else 0.08f)
                    spectrum.level[i] = if (eased < 0.001f) 0f else eased
                    if (spectrum.level[i] != was) moving = true
                }
                // Paused and settled: stop redrawing until the music moves again.
                if (moving) {
                    spectrum.bass = (spectrum.level[1] + spectrum.level[2] + spectrum.level[3] + spectrum.level[4]) / 4f
                    val mean = spectrum.level.average().toFloat()
                    // The Halo rests at a level set by how loud the music is and flares on each
                    // kick: the bass jumping above its own recent level (same as the website).
                    spectrum.bassUsual += (bassNow - spectrum.bassUsual) * 0.03f
                    // Gentle on purpose: it swells and settles rather than flashing.
                    val kick = ((bassNow - spectrum.bassUsual * 1.05f) * 5f).coerceIn(0f, 1f)
                    val want = ((mean * 1.3f).coerceAtMost(0.45f) + kick * 0.6f).coerceIn(0f, 1f)
                    spectrum.energy += (want - spectrum.energy) * (if (want > spectrum.energy) 0.2f else 0.06f)
                    spectrum.frame = now
                }
            }
        }
    }
    return spectrum
}

// Aurora, as on the website's full-screen player: two soft waves of the accent colour
// rising from the bottom of the screen, shaped by the music from bass (left) to treble
// (right). The taller wave is fainter so the two read as depth.
@Composable
private fun Aurora(spectrum: Spectrum, modifier: Modifier) {
    val c = Ls.colors
    val strength = if (c.night) 1f else 0.8f
    Canvas(modifier) {
        spectrum.frame // redraw whenever the levels move
        val w = size.width
        val h = size.height
        val count = AudioLevels.BANDS
        val step = w / (count - 1)
        fun wave(scale: Float, alpha: Float) {
            val path = Path()
            path.moveTo(0f, h)
            var px = 0f
            var py = h - spectrum.level[0] * h * scale
            path.lineTo(px, py)
            for (b in 1 until count) {
                val x = b * step
                val y = h - spectrum.level[b] * h * scale
                path.quadraticBezierTo(px, py, (px + x) / 2f, (py + y) / 2f)
                px = x
                py = y
            }
            path.lineTo(w, py)
            path.lineTo(w, h)
            path.close()
            drawPath(
                path,
                Brush.verticalGradient(0f to c.accent, 1f to c.accent.copy(alpha = 0f), startY = h * (1f - scale), endY = h),
                alpha = alpha * strength,
            )
        }
        wave(0.95f, 0.18f)
        wave(0.7f, 0.32f)
    }
}

// Spectrum: a row of rounded bars rising from the bottom of the screen, bass on the left,
// treble on the right, each fading towards its foot.
@Composable
private fun SpectrumBars(spectrum: Spectrum, modifier: Modifier) {
    val c = Ls.colors
    val strength = if (c.night) 1f else 0.8f
    Canvas(modifier) {
        spectrum.frame // redraw whenever the levels move
        val count = AudioLevels.BANDS
        val gutter = 14.dp.toPx()
        val slot = (size.width - gutter * 2) / count
        val bar = slot * 0.58f
        val floor = 3.dp.toPx()
        for (b in 0 until count) {
            val h = floor + spectrum.level[b] * (size.height - floor) * 0.92f
            val x = gutter + b * slot + (slot - bar) / 2f
            drawRoundRect(
                Brush.verticalGradient(
                    0f to c.accent.copy(alpha = 0.5f * strength),
                    1f to c.accent.copy(alpha = 0.06f * strength),
                    startY = size.height - h, endY = size.height,
                ),
                topLeft = Offset(x, size.height - h),
                size = androidx.compose.ui.geometry.Size(bar, h),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(bar / 2f, bar / 2f),
            )
        }
    }
}

// A thin line you can tap or drag along.
@Composable
private fun SeekBar(fraction: Float, onScrub: (Float) -> Unit, onDone: (Float) -> Unit) {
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
