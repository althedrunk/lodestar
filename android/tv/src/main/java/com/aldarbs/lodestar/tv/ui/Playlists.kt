// Playlists on the TV: a page for each, choosing songs for one from your stars, giving one a
// name with the letter grid, and the player's panel for adding what's on to one.
package com.aldarbs.lodestar.tv.ui

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.PLAYLIST_NAME_MAX
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.matches
import com.aldarbs.lodestar.data.searchWords
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import kotlinx.coroutines.delay

private fun count(songs: Int) = if (songs == 1) "1 song" else "$songs songs"

fun playlistLine(songs: List<Track>): String =
    listOfNotNull(count(songs.size), (songs.sumOf { it.durationS ?: 0 } / 60).takeIf { it > 0 }?.let { "$it min" }).joinToString(" · ")

// Four of its albums together, or one when it hasn't four yet.
@Composable
fun PlaylistCover(songs: List<Track>, size: Dp, shape: Shape = RoundedCornerShape(14.dp)) {
    val covers = remember(songs) { songs.mapNotNull { it.cover }.distinct() }
    when {
        covers.isEmpty() -> IconCover(Icons.Playlist, size, shape)
        covers.size < 4 -> Cover(covers.first(), size, shape)
        else -> Column(Modifier.size(size).clip(shape)) {
            for (pair in covers.take(4).chunked(2)) Row { for (cover in pair) Cover(cover, size / 2, RoundedCornerShape(0.dp)) }
        }
    }
}

@Composable
fun IconCover(icon: ImageVector, size: Dp, shape: Shape = RoundedCornerShape(14.dp)) {
    val c = Ls.colors
    Box(Modifier.size(size).clip(shape).background(c.raised), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = c.muted, modifier = Modifier.size(size * 0.3f))
    }
}

@Composable
fun PlaylistScreen(graph: TvGraph, go: Go, id: Int) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    val playlist = playlists.find(id)
    // What you take out stays on the page, dimmed, until you leave, so a held OK by mistake can be
    // put right by holding OK on it again. Each with the place it had.
    val gone = remember { mutableStateListOf<Pair<Track, Int>>() }
    if (playlist == null || library == null) {
        Quiet(
            when {
                playlists.failed -> "Couldn't load your playlists just now."
                playlists.loaded && library != null -> "This playlist isn't here any more. Press Back to see the others."
                else -> "Loading…"
            },
            Modifier.padding(ScreenPadding),
        )
        return
    }
    val songs = playlist.songs(library.orEmpty(), starred)
    val ready = songs.filter { it.ready }
    val out = gone.filter { (t, _) -> t.id !in playlist.trackIds }
    val rows = songs.toMutableList().apply { for ((t, at) in out.asReversed()) add(at.coerceIn(0, size), t.copy(starred = false)) }
    val first = remember { FocusRequester() }
    FocusFirst(first, id)
    // Delete asks for a second press, as there's no Undo to pick on the TV.
    var sure by remember { mutableStateOf(false) }
    LaunchedEffect(sure) { if (sure) { delay(4000); sure = false } }

    Row(Modifier.fillMaxSize().padding(ScreenPadding), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
        Column(Modifier.width(320.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PlaylistCover(songs, 320.dp, RoundedCornerShape(20.dp))
            Text(
                playlist.name, style = Headline.copy(fontSize = 30.sp, lineHeight = 34.sp, letterSpacing = (-1).sp), color = c.ink,
                maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 14.dp),
            )
            Text("Playlist", style = Body.copy(fontSize = 18.sp), color = c.soft)
            val waiting = songs.size - ready.size
            Text(playlistLine(songs) + if (waiting > 0) " · $waiting still getting ready" else "", style = Body.copy(fontSize = 15.sp), color = c.muted)
            if (songs.isNotEmpty()) Text("Hold OK on a song to take it out.", style = Body.copy(fontSize = 15.sp), color = c.muted)
        }
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(bottom = 18.dp)) {
                if (ready.isNotEmpty()) {
                    PillButton("Play", Modifier.focusRequester(first), filled = true, icon = Icons.Play) { graph.player.playTracks(ready); go.player() }
                    PillButton("Shuffle", icon = Icons.Shuffle) { graph.player.playTracks(ready, shuffle = true); go.player() }
                }
                PillButton("Add songs", if (ready.isEmpty()) Modifier.focusRequester(first) else Modifier, filled = ready.isEmpty(), icon = Icons.Plus) { go.pickSongs(id) }
                PillButton("Rename") { go.namePlaylist(id, emptyList()) }
                PillButton(if (sure) "Sure?" else "Delete") {
                    if (sure) {
                        go.back()
                        graph.playlists.delete(playlist)
                    } else {
                        sure = true
                        graph.say("Press OK again to delete ${playlist.name}. Your songs stay in your stars")
                    }
                }
            }
            if (rows.isEmpty()) Quiet("Nothing in it yet. Pick Add songs to choose some from your stars.")
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(4.dp)) {
                itemsIndexed(rows, key = { _, t -> t.id }) { i, t ->
                    val taken = !t.starred
                    SongRow(
                        number = "", title = t.title, sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
                        length = minutes(t.durationS), starred = false,
                        note = when { taken -> "Taken out · hold OK to put back"; t.ready -> null; else -> "Getting ready" },
                        cover = t.cover, showCover = true,
                        modifier = if (taken) Modifier.alpha(0.55f) else Modifier,
                        onLongClick = {
                            if (taken) {
                                graph.playlists.add(id, listOf(t.id), rows.take(i).count { it.starred })
                                gone.removeAll { it.first.id == t.id }
                                graph.say("Put ${t.title} back")
                            } else {
                                gone.removeAll { it.first.id == t.id }
                                gone.add(t to songs.indexOfFirst { it.id == t.id })
                                graph.playlists.remove(id, t)
                                graph.say("Took ${t.title} out. Hold OK on it again to put it back")
                            }
                        },
                    ) {
                        when {
                            taken -> graph.say("Hold OK to put ${t.title} back")
                            t.ready -> { graph.player.playTracks(ready, startId = t.id); go.player() }
                            else -> graph.say("Lodestar is still getting ${t.title} ready")
                        }
                    }
                }
            }
        }
    }
}

// Your stars with a tick beside each: OK puts a song in the playlist or takes it out.
@Composable
fun PickSongsScreen(graph: TvGraph, go: Go, id: Int) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    val playlist = playlists.find(id)
    val songs = remember(library, starred, query) {
        val words = searchWords(query)
        library.orEmpty().filter { it.id in starred && it.matches(words) }.sortedByDescending { it.starredAt ?: 0L }
    }
    val letters = remember { FocusRequester() }
    val first = remember { FocusRequester() }
    FocusFirst(first, songs.isNotEmpty(), enabled = songs.isNotEmpty())
    if (playlist == null) return
    val inIt = playlist.trackIds.toSet()
    Row(Modifier.fillMaxSize().padding(ScreenPadding), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
        Column(Modifier.width(376.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Add songs", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink, modifier = Modifier.padding(bottom = 6.dp))
            Letters(graph, query, { query = it }, "Search your stars", letters, icon = Icons.Search, say = "Say a song, album or artist")
        }
        Column(Modifier.weight(1f)) {
            Text(
                playlist.name, style = Headline.copy(fontSize = 22.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 8.dp),
            )
            Quiet("${count(playlist.songs(library.orEmpty(), starred).size)} in it. OK adds a song or takes it out. Press Back when you're done.", Modifier.padding(top = 4.dp, bottom = 12.dp))
            if (songs.isEmpty() && library != null) {
                Quiet(if (query.isBlank()) "Star some songs first, then add them here." else "Nothing in your stars matches \"${query.trim()}\"")
            }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(4.dp)) {
                itemsIndexed(songs, key = { _, t -> t.id }) { i, t ->
                    val on = t.id in inIt
                    val toggle = { if (on) { graph.playlists.remove(id, t); Unit } else graph.playlists.add(id, listOf(t.id)) }
                    SongRow(
                        number = "", title = t.title, sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
                        length = minutes(t.durationS), starred = false, tick = on, cover = t.cover, showCover = true,
                        modifier = if (i == 0) Modifier.focusRequester(first) else Modifier,
                        onLongClick = toggle, onClick = toggle,
                    )
                }
            }
        }
    }
}

// Names to pick with one press, as typing with a remote is slow.
private val NAMES = listOf("Morning", "Working", "Chilled", "Dinner", "Party", "Late night", "Sunday", "Road trip", "Singalong", "Favourites")

// A new playlist's name (id null; made with these songs in it), or a new name for an old one.
@OptIn(ExperimentalLayoutApi::class, ExperimentalComposeUiApi::class)
@Composable
fun NamePlaylistScreen(graph: TvGraph, go: Go, id: Int?, songs: List<Track>) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    var name by rememberSaveable { mutableStateOf(id?.let { playlists.find(it)?.name } ?: "") }
    var busy by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    FocusFirst(first, Unit)
    val done = remember { FocusRequester() }
    // Making it takes a moment; if you've gone Back by then, stay where you went.
    val here = remember { booleanArrayOf(true) }
    DisposableEffect(Unit) { onDispose { here[0] = false } }
    fun use(chosen: String) {
        val to = chosen.trim().take(PLAYLIST_NAME_MAX)
        if (busy) return
        if (to.isEmpty()) { graph.say("Give it a name first"); return }
        if (id != null) {
            graph.playlists.rename(id, to)
            go.back()
            return
        }
        busy = true
        graph.playlists.create(to, songs.map { it.id }) { made ->
            busy = false
            if (made == null) return@create
            if (songs.isNotEmpty()) graph.say("Added to ${made.name}")
            if (!here[0]) return@create
            go.back()
            // Made on its own: open it, ready for songs.
            if (songs.isEmpty()) { go.playlist(made.id); go.pickSongs(made.id) }
        }
    }
    Row(Modifier.fillMaxSize().padding(ScreenPadding), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
        Column(Modifier.width(376.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(if (id == null) "New playlist" else "Rename", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink, modifier = Modifier.padding(bottom = 6.dp))
            Letters(graph, name, { name = it.take(PLAYLIST_NAME_MAX).replaceFirstChar { ch -> ch.uppercase() } }, "Name", first, say = "Say a name for the playlist")
        }
        // Moving over from the letters always lands on the button, never on one of the names below.
        Column(
            Modifier.weight(1f).padding(top = 58.dp).focusProperties { enter = { done } }.focusGroup(),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            PillButton(if (id == null) "Create" else "Save", Modifier.focusRequester(done), filled = true, icon = Icons.Tick) { use(name) }
            if (songs.size == 1) Quiet("${songs.first().title} goes in first.")
            if (id == null) {
                val unused = NAMES.filter { n -> playlists.list.none { it.name.equals(n, ignoreCase = true) } }
                RowTitle("Or pick a name", Modifier.padding(top = 16.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (n in unused) PillButton(n) { use(n) }
                }
            }
        }
    }
}

// The player's panel for adding what's on to a playlist. OK puts it in or takes it out; Back
// closes the panel.
@Composable
fun AddToPanel(graph: TvGraph, go: Go, track: Track, modifier: Modifier, close: () -> Unit) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    // Changing one moves it to the front, so keep the order they had when this opened.
    val order = remember { playlists.list.map { it.id } }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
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
        Text("Add to a playlist", style = Headline.copy(fontSize = 28.sp), color = c.ink)
        Text(track.title, style = Body.copy(fontSize = 18.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(vertical = 6.dp, horizontal = 4.dp)) {
            item(key = "new") {
                PanelRow("New playlist", null, null, Modifier.focusRequester(first), { IconCover(Icons.Plus, 48.dp, RoundedCornerShape(8.dp)) }) {
                    close()
                    go.namePlaylist(null, listOf(track))
                }
            }
            items(playlists.list.sortedBy { order.indexOf(it.id) }, key = { it.id }) { p ->
                val songs = p.songs(library.orEmpty(), starred)
                val on = track.id in p.trackIds
                PanelRow(p.name, count(songs.size), on, Modifier, { PlaylistCover(songs, 48.dp, RoundedCornerShape(8.dp)) }) {
                    if (on) graph.playlists.remove(p.id, track) else graph.playlists.add(p.id, listOf(track.id))
                }
            }
        }
    }
}

@Composable
private fun PanelRow(title: String, sub: String?, tick: Boolean?, modifier: Modifier, cover: @Composable () -> Unit, onClick: () -> Unit) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Row(
        modifier.fillMaxWidth().height(68.dp).tvPick(RoundedCornerShape(14.dp), grow = 1.02f, source = source, onClick = onClick)
            .clip(RoundedCornerShape(14.dp)).background(if (focused) c.raised else c.surface)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        cover()
        Column(Modifier.weight(1f)) {
            Text(title, style = BodyStrong.copy(fontSize = 17.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = Body.copy(fontSize = 14.sp), color = c.muted, maxLines = 1)
        }
        if (tick != null) PickTick(tick)
    }
}
