// Downloads on screen: the download mark (empty, waiting, a ring filling up, saved) and the
// sheet that opens when you hold a song, or press the mark on something already saved.
package com.aldarbs.lodestar.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.data.AlbumDetail
import com.aldarbs.lodestar.data.DownloadState
import com.aldarbs.lodestar.data.SaveState
import com.aldarbs.lodestar.data.SaveSummary
import com.aldarbs.lodestar.data.Track
import java.util.Locale

// Something you can download: one song, or an album's songs.
data class SaveTarget(
    val title: String,
    val sub: String,
    val cover: String?,
    val tracks: List<Track>,
    val album: AlbumDetail? = null,
    val albumId: String? = null,
) {
    companion object {
        fun song(t: Track) = SaveTarget(t.title, listOfNotNull(t.artist, t.album).joinToString(" · "), t.cover, listOf(t), albumId = t.albumId.ifEmpty { null })
        fun album(a: AlbumDetail, ready: List<Track>) = SaveTarget(a.title, a.artist, a.cover, ready, album = a)
    }
}

// What every screen needs to show and change downloads, provided by the Shell.
class SaveUi(
    val state: DownloadState,
    val online: Boolean,
    val open: (SaveTarget) -> Unit,
    val save: (SaveTarget) -> Unit,
    // With no connection, pages that can't load offer these instead.
    val noSignal: Boolean = false,
    val openDownloads: () -> Unit = {},
    val playDownloads: () -> Unit = {},
)

val LocalSaves = compositionLocalOf<SaveUi?> { null }

fun sizeText(bytes: Long): String = when {
    bytes >= 1_000_000_000 -> String.format(Locale.UK, "%.1f GB", bytes / 1e9)
    bytes >= 1_000_000 -> "${bytes / 1_000_000} MB"
    else -> "${(bytes / 1000).coerceAtLeast(1)} KB"
}

// The mark: an outline arrow (not saved), a ring that fills as it arrives, or a solid disc (saved).
@Composable
fun SaveMark(summary: SaveSummary, modifier: Modifier = Modifier, size: Dp = 22.dp, idle: androidx.compose.ui.graphics.Color = Ls.colors.soft) {
    val c = Ls.colors
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        when (summary.state) {
            SaveState.Saved -> {
                Box(Modifier.fillMaxSize().clip(CircleShape).background(c.accent))
                Icon(Icons.Download, null, tint = c.onAccent, modifier = Modifier.fillMaxSize(0.62f))
            }
            SaveState.Saving, SaveState.Waiting -> {
                val track = c.lineStrong
                val accent = c.accent
                Canvas(Modifier.fillMaxSize()) {
                    val stroke = (this.size.minDimension / 11f).coerceAtLeast(1.5.dp.toPx())
                    val box = Size(this.size.width - stroke, this.size.height - stroke)
                    val at = Offset(stroke / 2, stroke / 2)
                    drawArc(track, 0f, 360f, false, at, box, style = Stroke(stroke))
                    if (summary.progress > 0f) drawArc(accent, -90f, 360f * summary.progress, false, at, box, style = Stroke(stroke, cap = StrokeCap.Round))
                }
                Icon(Icons.Download, null, tint = c.accent, modifier = Modifier.fillMaxSize(0.5f))
            }
            SaveState.Some -> Icon(Icons.Download, null, tint = c.accent, modifier = Modifier.fillMaxSize())
            SaveState.None -> Icon(Icons.Download, null, tint = idle, modifier = Modifier.fillMaxSize())
        }
    }
}

// Says where a group of songs is up to, in words.
fun saveLine(summary: SaveSummary, online: Boolean, wifiOnly: Boolean): String = when (summary.state) {
    SaveState.Saved -> "On this phone · ${sizeText(summary.bytes)}"
    SaveState.Saving -> if (summary.total == 1) "Downloading" else "Downloading · ${summary.saved} of ${summary.total} saved"
    SaveState.Waiting -> when {
        !online -> "Waiting for a connection"
        wifiOnly -> "Waiting to download (Wi-Fi only)"
        else -> "Waiting to download"
    }
    SaveState.Some -> "${summary.saved} of ${summary.total} songs on this phone"
    SaveState.None -> "Not on this phone"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SaveSheet(
    target: SaveTarget,
    state: DownloadState,
    online: Boolean,
    wifiOnly: Boolean,
    onSave: () -> Unit,
    onRemove: () -> Unit,
    onAlbum: (() -> Unit)?,
    onPlaylist: (() -> Unit)?,
    onClose: () -> Unit,
) {
    val c = Ls.colors
    val summary = state.summary(target.tracks.map { it.id })
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = c.surface,
        contentColor = c.ink,
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
        dragHandle = { Box(Modifier.padding(top = 10.dp, bottom = 6.dp).size(36.dp, 4.dp).clip(RoundedCornerShape(2.dp)).background(c.lineStrong)) },
    ) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            Row(Modifier.padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Cover(target.cover, Modifier.size(52.dp), size = 120)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(target.title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(target.sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                SaveMark(summary, size = 16.dp, idle = c.faint)
                Spacer(Modifier.width(8.dp))
                Text(saveLine(summary, online, wifiOnly), style = Type.small, color = c.muted)
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
            if (summary.saved + summary.waiting < summary.total) {
                SheetAction(Icons.Download, if (summary.saved + summary.waiting > 0) "Download the rest" else "Download to this phone", onSave)
            }
            if (summary.saved + summary.waiting > 0) {
                SheetAction(Icons.Close, if (summary.saved == 0) "Stop downloading" else "Remove from this phone", onRemove)
            }
            if (onPlaylist != null) SheetAction(Icons.AddTo, "Add to a playlist", onPlaylist)
            if (onAlbum != null) SheetAction(Icons.Library, "Go to album", onAlbum)
        }
    }
}

@Composable
private fun SheetAction(icon: ImageVector, label: String, onClick: () -> Unit) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().height(56.dp).clickable(onClick = onClick).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = c.soft, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(16.dp))
        Text(label, style = Type.row, color = c.ink)
    }
}
