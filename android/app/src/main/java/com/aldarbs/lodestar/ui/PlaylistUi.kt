// Playlists on screen: their covers, and the sheet that adds songs to one or makes a new one.
package com.aldarbs.lodestar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.border
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.PLAYLIST_NAME_MAX
import com.aldarbs.lodestar.data.Playlist
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.screens.Field

// Songs waiting for you to choose a playlist. With no songs, it's just making a new one.
class PlaylistAsk(val tracks: List<Track>, val title: String)

fun playlistMeta(songs: List<Track>): String =
    listOf(plural(songs.size, "song"), longDuration(songs.sumOf { it.durationS ?: 0 })).filter { it.isNotEmpty() }.joinToString(" · ")

// Four of its albums together, or one when it hasn't four yet.
@Composable
fun PlaylistCover(songs: List<Track>, modifier: Modifier = Modifier, size: Int = 500, corner: Dp = 8.dp) {
    val covers = remember(songs) { songs.mapNotNull { it.cover }.distinct() }
    when {
        covers.isEmpty() -> IconCover(Icons.Playlist, modifier, corner)
        covers.size < 4 -> Cover(covers.first(), modifier, size = size, corner = corner)
        else -> Column(modifier.aspectRatio(1f).clip(RoundedCornerShape(corner))) {
            for (pair in covers.take(4).chunked(2)) {
                Row(Modifier.weight(1f)) { for (cover in pair) Cover(cover, Modifier.weight(1f), size = size / 2, corner = 0.dp) }
            }
        }
    }
}

@Composable
fun IconCover(icon: ImageVector, modifier: Modifier = Modifier, corner: Dp = 8.dp) {
    val c = Ls.colors
    val shape = RoundedCornerShape(corner)
    Box(modifier.aspectRatio(1f).clip(shape).background(c.surface).border(1.dp, c.lineStrong, shape), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = c.muted, modifier = Modifier.fillMaxSize(0.3f))
    }
}

// The round tick on the right of a row: filled when it's in the playlist.
@Composable
fun PickTick(on: Boolean) {
    val c = Ls.colors
    Box(
        Modifier.size(24.dp).clip(CircleShape).then(if (on) Modifier.background(c.accent) else Modifier.border(1.5.dp, c.lineStrong, CircleShape)),
        contentAlignment = Alignment.Center,
    ) { if (on) Icon(Icons.Tick, "In the playlist", tint = c.onAccent, modifier = Modifier.size(14.dp)) }
}

// Add to a playlist: tick the ones you want, or make a new one with the songs already in it.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaylistSheet(graph: Graph, ask: PlaylistAsk, onMade: (Playlist) -> Unit, onClose: () -> Unit) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val lib by graph.library.state.collectAsStateWithLifecycle()
    var naming by remember { mutableStateOf(ask.tracks.isEmpty() || playlists.list.isEmpty()) }
    // Changing one moves it to the front, so keep the order they had when this opened.
    val order = remember { playlists.list.map { it.id } }
    val shown = playlists.list.sortedBy { order.indexOf(it.id) }
    val ids = ask.tracks.map { it.id }
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = c.surface,
        contentColor = c.ink,
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
        dragHandle = { Box(Modifier.padding(top = 10.dp, bottom = 6.dp).size(36.dp, 4.dp).clip(RoundedCornerShape(2.dp)).background(c.lineStrong)) },
    ) {
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(bottom = 12.dp)) {
            Row(Modifier.padding(start = 20.dp, end = 12.dp, top = 10.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(if (ask.tracks.isEmpty()) "New playlist" else "Add to a playlist", style = Type.heading, color = c.ink)
                    if (ask.tracks.isNotEmpty()) Text(
                        if (ask.tracks.size > 1) "${ask.tracks.size} songs from ${ask.title}" else ask.title,
                        style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                if (ask.tracks.isNotEmpty()) Text(
                    "Done", style = Type.bodyStrong, color = c.accent,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClose).padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
            if (naming) {
                NameForm("Create", Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp)) { name, done ->
                    graph.playlists.create(name, ids) { made ->
                        done()
                        if (made != null) {
                            if (ids.isNotEmpty()) graph.say("Added to ${made.name}")
                            onMade(made)
                        }
                    }
                }
            } else {
                PickRow(onClick = { naming = true }, cover = { IconCover(Icons.Plus, Modifier.size(48.dp), 6.dp) }, title = "New playlist", sub = null)
            }
            if (ask.tracks.isNotEmpty()) LazyColumn(Modifier.weight(1f, fill = false).heightIn(max = 420.dp)) {
                items(shown, key = { it.id }) { p ->
                    val songs = p.songs(lib.tracks, lib.starred)
                    val have = ids.count { it in p.trackIds }
                    val all = have == ids.size
                    PickRow(
                        onClick = { if (all) ask.tracks.forEach { graph.playlists.remove(p.id, it) } else graph.playlists.add(p.id, ids) },
                        cover = { PlaylistCover(songs, Modifier.size(48.dp), size = 120, corner = 6.dp) },
                        title = p.name,
                        sub = plural(songs.size, "song") + if (have > 0 && !all) " · has $have of these" else "",
                    ) { PickTick(all) }
                }
            }
        }
    }
}

@Composable
private fun PickRow(onClick: () -> Unit, cover: @Composable () -> Unit, title: String, sub: String?, end: @Composable () -> Unit = {}) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().height(68.dp).clickable(onClick = onClick).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        cover()
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.row, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        end()
    }
}

// A name and a button. `onName` is given what to call when it's finished, either way.
@Composable
private fun NameForm(action: String, modifier: Modifier, onName: (String, () -> Unit) -> Unit) {
    var name by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    val go = {
        if (name.isNotBlank() && !busy) {
            busy = true
            onName(name.trim()) { busy = false }
        }
    }
    Column(modifier) {
        Field(name, { name = it.take(PLAYLIST_NAME_MAX) }, "Name", Modifier.focusRequester(focus), imeAction = ImeAction.Done, onDone = go)
        Spacer(Modifier.height(12.dp))
        LsButton(action, go, enabled = name.isNotBlank() && !busy)
    }
}
