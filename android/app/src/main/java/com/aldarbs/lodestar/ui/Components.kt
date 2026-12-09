// The pieces every screen is built from, matching the website: covers, song rows, tiles,
// stars, buttons with square-ish corners (never pills), and quiet loading and error states.
package com.aldarbs.lodestar.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.foundation.layout.offset

import com.aldarbs.lodestar.data.Track

// Deezer covers come in any size: ask for the one we need.
fun coverUrl(url: String?, size: Int): String? {
    if (url.isNullOrBlank()) return null
    return url.replace(Regex("/\\d+x\\d+-"), "/${size}x$size-")
}

fun duration(seconds: Int?): String {
    if (seconds == null) return ""
    val s = seconds.coerceAtLeast(0)
    val h = s / 3600
    val m = (s % 3600) / 60
    val rest = (s % 60).toString().padStart(2, '0')
    return if (h > 0) "$h:${m.toString().padStart(2, '0')}:$rest" else "$m:$rest"
}

fun longDuration(seconds: Int?): String {
    if (seconds == null || seconds <= 0) return ""
    val h = seconds / 3600
    val m = (seconds % 3600 + 30) / 60
    return if (h > 0) "$h hr $m min" else "$m min"
}

fun plural(n: Int, word: String) = "$n ${if (n == 1) word else "${word}s"}"

// What a starred song that isn't playable yet is waiting on, in a few words (as on the website).
fun statusNote(track: Track): String {
    if (!track.starred) return ""
    if (track.state == "not-found") return "Not available yet"
    if (track.state != "finding") return ""
    val s = track.stage ?: return "Getting ready"
    val kind = when (s.format) {
        "flac" -> if (s.hires) "Hi-Res" else "Lossless"
        "mp3", "m4a" -> "High quality"
        else -> ""
    }
    return when (s.stage) {
        "setup" -> "Waiting for setup"
        "waiting" -> "Waiting its turn"
        "paused" -> "Trying again shortly"
        "searching" -> "Searching"
        "found" -> if (kind.isNotEmpty()) "Found · $kind" else "Found"
        "importing" -> s.progress?.takeIf { it > 0 && it < 100 }?.let { "Importing · ${it.toInt()}%" } ?: "Importing"
        "checking" -> "Checking songs"
        "retrying" -> "Trying another copy"
        else -> "Getting ready"
    }
}

@Composable
fun Cover(url: String?, modifier: Modifier = Modifier, size: Int = 250, round: Boolean = false, corner: Dp = 6.dp) {
    val c = Ls.colors
    val shape = if (round) CircleShape else RoundedCornerShape(corner)
    Box(modifier.aspectRatio(1f).clip(shape).background(c.raised), contentAlignment = Alignment.Center) {
        // A downloaded cover first, so covers still show with no signal.
        val src: Any? = com.aldarbs.lodestar.data.OfflineCovers.find(url) ?: coverUrl(url, size)
        if (src == null) {
            Icon(Icons.Mark, null, tint = c.dim, modifier = Modifier.fillMaxSize(0.32f))
        } else {
            AsyncImage(model = src, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

// The soft wash of a cover's colours, as on the website: a tiny copy of the cover stretched,
// blurred and faded into the background. On Android 12 and later it's blurred properly; on
// older phones the stretched 56-pixel image is soft enough by itself.
@Composable
fun Glow(url: String?, modifier: Modifier = Modifier, strength: Float? = null, fade: Boolean = true) {
    val c = Ls.colors
    val src: Any = com.aldarbs.lodestar.data.OfflineCovers.find(url) ?: coverUrl(url, 56) ?: return
    val alpha = strength ?: if (c.night) 0.34f else 0.26f
    Box(modifier) {
        AsyncImage(
            src, null, contentScale = ContentScale.Crop, filterQuality = FilterQuality.High,
            colorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(1.35f) }),
            modifier = Modifier.matchParentSize().graphicsLayer { this.alpha = alpha }.blur(56.dp, BlurredEdgeTreatment.Rectangle),
        )
        if (fade) Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to Color.Transparent, 0.3f to Color.Transparent, 1f to c.bg)))
    }
}

// A page's glow, sitting behind the top of a scrolling list and moving up with it.
@Composable
fun PageGlow(url: String?, state: LazyListState, height: Dp = 560.dp) {
    Glow(
        url,
        Modifier.fillMaxWidth().height(height).offset {
            IntOffset(0, if (state.firstVisibleItemIndex == 0) -state.firstVisibleItemScrollOffset else -100_000)
        },
    )
}

// The faint line under each song, inset to line up with the text, as on the website.
fun Modifier.rowLine(color: Color, start: Dp = 20.dp, end: Dp = 20.dp): Modifier = drawBehind {
    val y = size.height - 0.5f
    drawLine(color, Offset(start.toPx(), y), Offset(size.width - end.toPx(), y), strokeWidth = 1f)
}

@Composable
fun IconButton(icon: ImageVector, label: String, onClick: () -> Unit, tint: Color = Ls.colors.muted, size: Dp = 40.dp, iconSize: Dp = 22.dp, enabled: Boolean = true, modifier: Modifier = Modifier) {
    Box(
        modifier.size(size).clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClickLabel = label, onClick = onClick)
            .alpha(if (enabled) 1f else 0.4f),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, tint = tint, modifier = Modifier.size(iconSize))
    }
}

@Composable
fun StarButton(starred: Boolean, label: String, onToggle: () -> Unit) {
    val c = Ls.colors
    IconButton(
        if (starred) Icons.StarFilled else Icons.StarOutline,
        if (starred) "Remove $label from your stars" else "Add $label to your stars",
        onToggle, tint = if (starred) c.accent else c.dim, size = 40.dp, iconSize = 18.dp,
    )
}

// A filled button for the main action, or a quiet outlined one. Corners are 12, as on the site.
@Composable
fun LsButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, primary: Boolean = true, enabled: Boolean = true, lit: Boolean = false) {
    val c = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    val ink = when { primary -> c.onAccent; lit -> c.accent; else -> c.ink }
    Row(
        modifier.height(46.dp).clip(shape)
            .then(
                when {
                    primary -> Modifier.background(c.accent)
                    lit -> Modifier.background(c.accent.copy(alpha = 0.08f)).border(1.dp, c.accent.copy(alpha = 0.45f), shape)
                    else -> Modifier.background(c.ink.copy(alpha = 0.045f)).border(1.dp, c.lineStrong, shape)
                },
            )
            .clickable(enabled = enabled, onClick = onClick)
            .alpha(if (enabled) 1f else 0.5f)
            .padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(icon, null, tint = ink, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(10.dp))
        }
        Text(text, style = Type.button, color = ink)
    }
}

@Composable
fun SectionTitle(title: String, modifier: Modifier = Modifier, action: String? = null, onAction: (() -> Unit)? = null) {
    val c = Ls.colors
    Row(modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.Bottom) {
        Text(title, style = Type.heading, color = c.ink, modifier = Modifier.weight(1f))
        if (action != null) {
            Text(
                action, style = Type.small, color = if (onAction != null) c.accent else c.faint,
                modifier = if (onAction != null) Modifier.clickable(onClick = onAction).padding(4.dp) else Modifier.padding(4.dp),
            )
        }
    }
}

@Composable
fun Tile(cover: String?, title: String, sub: String?, onClick: () -> Unit, modifier: Modifier = Modifier, round: Boolean = false) {
    val c = Ls.colors
    Column(modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick)) {
        Cover(cover, Modifier.fillMaxWidth(), size = 500, round = round, corner = 8.dp)
        Spacer(Modifier.height(10.dp))
        Text(title, style = Type.row.copy(fontSize = 15.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
            textAlign = if (round) TextAlign.Center else TextAlign.Start, modifier = Modifier.fillMaxWidth())
        if (!sub.isNullOrEmpty()) {
            Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                textAlign = if (round) TextAlign.Center else TextAlign.Start, modifier = Modifier.fillMaxWidth())
        }
    }
}

// The four bars that show which song is playing.
@Composable
fun PlayingBars(color: Color, modifier: Modifier = Modifier, live: Boolean = true) {
    val t = rememberInfiniteTransition(label = "bars")
    val heights = listOf(0.45f, 0.9f, 0.6f, 0.75f).mapIndexed { i, base ->
        if (!live) base else {
            val v by t.animateFloat(0.25f, 1f, infiniteRepeatable(tween(420 + i * 130), RepeatMode.Reverse), label = "bar$i")
            v
        }
    }
    Row(modifier.size(16.dp), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.Bottom) {
        for (h in heights) Box(Modifier.weight(1f).fillMaxHeight(h).clip(RoundedCornerShape(1.dp)).background(color))
    }
}

@Composable
fun StatusText(text: String, busy: Boolean) {
    val c = Ls.colors
    if (text.isEmpty()) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (busy) {
            val t = rememberInfiniteTransition(label = "pulse")
            val a by t.animateFloat(0.35f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse")
            Box(Modifier.size(6.dp).alpha(a).clip(CircleShape).background(c.accent))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, style = Type.small, color = if (busy) c.soft else c.muted, maxLines = 1)
    }
}

// One song in a list. Ready songs play when pressed; others show where they are.
@Composable
@OptIn(ExperimentalFoundationApi::class)
fun TrackRow(
    track: Track,
    current: Boolean,
    playing: Boolean,
    onPlay: () -> Unit,
    onStar: () -> Unit,
    number: Int? = null,
    showCover: Boolean = false,
    showArtist: Boolean = true,
    sub: String? = null,
    rank: Int? = null,
    line: Boolean = true,
) {
    val c = Ls.colors
    val ready = track.starred && track.ready
    val note = statusNote(track)
    // Hold a song for its sheet: download it, remove it, or go to its album.
    val saves = LocalSaves.current
    val saved = saves?.state?.summary(listOf(track.id))
    Row(
        Modifier.fillMaxWidth().height(if (showCover) 68.dp else 60.dp)
            .combinedClickable(
                enabled = ready || current,
                onClick = onPlay,
                onLongClick = if (saves != null && ready) { { saves.open(SaveTarget.song(track)) } } else null,
            )
            .then(if (line) Modifier.rowLine(c.line) else Modifier)
            .padding(start = 20.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (rank != null) {
            Text("$rank", style = Type.small.copy(fontSize = 14.sp), color = c.faint, modifier = Modifier.width(26.dp))
        }
        when {
            showCover -> {
                Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                    Cover(track.cover, Modifier.size(44.dp), size = 120)
                    if (current) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                        PlayingBars(c.accent, live = playing)
                    }
                }
                Spacer(Modifier.width(14.dp))
            }
            number != null -> {
                Box(Modifier.width(28.dp), contentAlignment = Alignment.CenterStart) {
                    if (current) PlayingBars(c.accent, live = playing)
                    else Text("$number", style = Type.small.copy(fontSize = 14.sp), color = c.faint)
                }
                Spacer(Modifier.width(8.dp))
            }
        }
        Column(Modifier.weight(1f)) {
            Text(
                track.title, style = Type.row, maxLines = 1, overflow = TextOverflow.Ellipsis,
                color = when { current -> c.accent; ready -> c.ink; else -> c.muted },
            )
            val line = sub ?: if (showArtist) track.artist else null
            if (note.isNotEmpty()) StatusText(note, track.state == "finding")
            else if (!line.isNullOrEmpty() || (saved != null && saved.state != com.aldarbs.lodestar.data.SaveState.None)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (saved != null && saved.state != com.aldarbs.lodestar.data.SaveState.None) {
                        SaveMark(saved, size = 13.dp)
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(line ?: "", style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        StarButton(track.starred, track.title, onStar)
        Text(duration(track.durationS), style = Type.small, color = c.faint, modifier = Modifier.widthIn(min = 40.dp), textAlign = TextAlign.End)
        Spacer(Modifier.width(8.dp))
    }
}

// A song that may not be yours yet. Pressing a song that isn't ready plays a 30-second preview.
@Composable
fun SongRow(
    title: String,
    sub: String,
    cover: String?,
    durationS: Int?,
    starred: Boolean,
    ready: Boolean,
    current: Boolean,
    playing: Boolean,
    previewing: Boolean,
    previewDone: Float,
    note: String,
    busy: Boolean,
    onPress: () -> Unit,
    onStar: () -> Unit,
    rank: Int? = null,
) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().height(68.dp).clickable(onClick = onPress).rowLine(c.line).padding(start = 20.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (rank != null) {
            Box(Modifier.width(26.dp)) { Text("$rank", style = Type.small.copy(fontSize = 14.sp), color = c.faint) }
            Spacer(Modifier.width(4.dp))
        }
        Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
            Cover(cover, Modifier.size(44.dp), size = 120)
            if (current && !previewing) {
                Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                    PlayingBars(c.accent, live = playing)
                }
            } else if (!ready) {
                // The preview button on the cover, with how far through the preview is.
                Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = if (previewing) 0.5f else 0.28f), RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                    Icon(if (previewing && playing) Icons.Pause else Icons.Play, null, tint = Color.White, modifier = Modifier.size(16.dp))
                    if (previewing) {
                        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(previewDone.coerceIn(0f, 1f)).height(3.dp).background(c.accent))
                    }
                }
            }
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.row, maxLines = 1, overflow = TextOverflow.Ellipsis,
                color = if (current) c.accent else c.ink)
            if (note.isNotEmpty()) StatusText(note, busy)
            else Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        StarButton(starred, title, onStar)
        Text(duration(durationS), style = Type.small, color = c.faint, modifier = Modifier.widthIn(min = 40.dp), textAlign = TextAlign.End)
        Spacer(Modifier.width(8.dp))
    }
}

@Composable
fun Loading(label: String = "Loading") {
    val c = Ls.colors
    Box(Modifier.fillMaxWidth().padding(vertical = 80.dp), contentAlignment = Alignment.Center) {
        val t = rememberInfiniteTransition(label = "loading")
        val a by t.animateFloat(0.3f, 1f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "loading")
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Mark, null, tint = c.accent, modifier = Modifier.size(26.dp).alpha(a))
            Spacer(Modifier.height(14.dp))
            Text(label, style = Type.small, color = c.muted)
        }
    }
}

@Composable
fun Problem(text: String, retry: () -> Unit) {
    val c = Ls.colors
    val saves = LocalSaves.current
    // No signal but songs on the phone: say so, and offer them rather than a dead end.
    if (saves != null && saves.noSignal && saves.state.saved.isNotEmpty()) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 64.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("No connection", style = Type.heading, color = c.ink, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Text(
                "Your ${plural(saves.state.saved.size, "downloaded song")} still play.",
                style = Type.body, color = c.muted, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(20.dp))
            LsButton("Play downloads", saves.playDownloads, icon = Icons.Play)
            Spacer(Modifier.height(10.dp))
            LsButton("See downloads", saves.openDownloads, primary = false)
            Spacer(Modifier.height(10.dp))
            LsButton("Try again", retry, primary = false)
        }
        return
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 72.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(text, style = Type.body, color = c.soft, textAlign = TextAlign.Center)
        Spacer(Modifier.height(18.dp))
        LsButton("Try again", retry, primary = false)
    }
}

@Composable
fun Lede(text: String, modifier: Modifier = Modifier) {
    Text(text, style = Type.body.copy(fontSize = 16.sp, lineHeight = 23.sp), color = Ls.colors.muted, modifier = modifier.padding(horizontal = 20.dp))
}

@Composable
fun Divider() = Box(Modifier.fillMaxWidth().padding(start = 20.dp).height(1.dp).background(Ls.colors.line))
