// One playlist: play it, download it, and add songs from your stars. Edit turns on renaming,
// dragging songs into order, taking them out and deleting it.
package com.aldarbs.lodestar.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.PLAYLIST_NAME_MAX
import com.aldarbs.lodestar.data.Playlist
import com.aldarbs.lodestar.data.SaveState
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.matches
import com.aldarbs.lodestar.data.searchWords
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.IconCover
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Lede
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.LocalSaves
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.PageGlow
import com.aldarbs.lodestar.ui.PickTick
import com.aldarbs.lodestar.ui.PlaylistCover
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SaveMark
import com.aldarbs.lodestar.ui.SaveTarget
import com.aldarbs.lodestar.ui.TrackRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.playlistMeta
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rowLine
import com.aldarbs.lodestar.ui.saveLine

@Composable
fun PlaylistScreen(graph: Graph, go: Go, id: Int) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    val saves = LocalSaves.current
    val list = rememberLazyListState()
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val playlist = playlists.find(id)
    val saved = playlist?.songs(lib.tracks, lib.starred).orEmpty()
    var editing by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    val drag = remember(list) { RowDrag(list) }
    val songs = drag.order?.let { order -> order.mapNotNull { t -> saved.firstOrNull { it.id == t } } } ?: saved
    val ready = songs.filter { it.ready }

    fun finish() {
        graph.playlists.rename(id, name)
        editing = false
    }
    BackHandler(enabled = editing) { finish() }
    drag.Scroll()

    Box(Modifier.fillMaxSize().imePadding()) {
        PageGlow(saved.firstOrNull()?.cover, list)
        LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(top = top + 8.dp, bottom = 32.dp)) {
            item(key = "top") {
                Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(Icons.Back, "Back", { if (editing) finish(); go.back() }, tint = c.ink)
                    Spacer(Modifier.weight(1f))
                    if (playlist != null) Text(
                        if (editing) "Done" else "Edit", style = Type.bodyStrong, color = c.accent,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .clickable { if (editing) finish() else { name = playlist.name; editing = true } }
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                    )
                }
            }
            if (playlist == null || !lib.loaded) {
                item {
                    when {
                        playlists.failed -> Problem("Couldn't load your playlists.", { graph.playlists.refreshSoon() })
                        playlists.loaded && lib.loaded -> Lede("This playlist isn't here any more. It may have been deleted.")
                        else -> Loading()
                    }
                }
                return@LazyColumn
            }
            item(key = "head") {
                Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
                    if (editing) {
                        Spacer(Modifier.height(8.dp))
                        Text("Name", style = Type.small, color = c.muted)
                        Spacer(Modifier.height(8.dp))
                        Field(name, { name = it.take(PLAYLIST_NAME_MAX) }, playlist.name, imeAction = ImeAction.Done)
                        Spacer(Modifier.height(16.dp))
                        LsButton("Delete playlist", { editing = false; go.back(); graph.playlists.delete(playlist) }, primary = false)
                        Spacer(Modifier.height(16.dp))
                        if (songs.size > 1) Text("Drag the handles to change the order.", style = Type.small, color = c.muted)
                        Spacer(Modifier.height(8.dp))
                        return@Column
                    }
                    Spacer(Modifier.height(4.dp))
                    PlaylistCover(saved, Modifier.fillMaxWidth(0.66f).shadow(28.dp, RoundedCornerShape(10.dp)), size = 1000, corner = 10.dp)
                    Spacer(Modifier.height(24.dp))
                    Text(playlist.name, style = Type.display, color = c.ink)
                    Spacer(Modifier.height(6.dp))
                    val almost = songs.size - ready.size
                    Text(playlistMeta(songs) + if (almost > 0) " · $almost not ready yet" else "", style = Type.body, color = c.muted)
                    if (songs.isNotEmpty()) {
                        Spacer(Modifier.height(20.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            LsButton("Play", { graph.player.playTracks(ready) }, icon = Icons.Play, enabled = ready.isNotEmpty())
                            LsButton("Shuffle", { graph.player.playTracks(ready, shuffle = true) }, icon = Icons.Shuffle, primary = false, enabled = ready.isNotEmpty())
                            if (saves != null && ready.isNotEmpty()) {
                                val kept = saves.state.summary(ready.map { it.id })
                                val target = SaveTarget(playlist.name, "Playlist · ${plural(ready.size, "song")}", ready.first().cover, ready)
                                Box(
                                    Modifier.size(46.dp).clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = "Download") {
                                        if (kept.state == SaveState.None || kept.state == SaveState.Some) saves.save(target) else saves.open(target)
                                    },
                                    contentAlignment = Alignment.Center,
                                ) { SaveMark(kept) }
                            }
                        }
                        val kept = saves?.state?.summary(ready.map { it.id })
                        if (kept != null && kept.state != SaveState.None) {
                            Spacer(Modifier.height(12.dp))
                            Text(saveLine(kept, saves.online, !graph.store.downloadOnMobile), style = Type.small, color = c.accent)
                        }
                    }
                    Spacer(Modifier.height(20.dp))
                    Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
                }
            }
            if (!editing) item(key = "add") {
                Row(
                    Modifier.fillMaxWidth().height(68.dp).clickable { go.addSongs(id) }.rowLine(c.line).padding(horizontal = 20.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconCover(Icons.Plus, Modifier.size(44.dp), 6.dp)
                    Spacer(Modifier.width(14.dp))
                    Text("Add songs", style = Type.row, color = c.ink)
                }
            }
            if (songs.isEmpty() && !editing) item {
                Spacer(Modifier.height(14.dp))
                Lede(if (lib.offline) "None of its songs are on this phone." else "Nothing in it yet. Add songs from your stars and they'll play in the order you put them.")
            }
            items(songs, key = { it.id }) { t ->
                if (editing) {
                    EditRow(
                        t, songs, drag, Modifier.then(if (drag.id == t.id) Modifier else Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null)),
                        onOrder = { graph.playlists.reorder(id, it) },
                        onRemove = { graph.playlists.remove(id, t, undo = true) },
                    )
                } else {
                    val current = player.current?.id == t.id
                    TrackRow(
                        t, current = current, playing = player.playing,
                        onPlay = { if (current) graph.player.toggle() else graph.player.playTracks(ready, t.id) },
                        onStar = { graph.library.setTrackStar(t.id, !t.starred) },
                        showCover = true,
                        sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
                    )
                }
            }
        }
    }
}

// Dragging a song up and down the list. The row follows your finger and swaps with a neighbour
// once its middle passes the neighbour's; near the top or bottom, the list scrolls along.
private class RowDrag(val list: LazyListState) {
    var id by mutableStateOf<String?>(null)
        private set
    var order by mutableStateOf<List<String>?>(null)
        private set
    var offset by mutableFloatStateOf(0f)
        private set

    private fun row(key: String) = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }

    fun start(song: String, from: List<String>) {
        id = song
        order = from
        offset = 0f
    }

    fun move(by: Float) {
        offset += by
        settle()
    }

    private fun settle() {
        val song = id ?: return
        val now = order ?: return
        val me = row(song) ?: return
        val i = now.indexOf(song)
        val middle = me.offset + offset + me.size / 2f
        val above = now.getOrNull(i - 1)?.let(::row)
        val below = now.getOrNull(i + 1)?.let(::row)
        // (Until the last swap has been laid out, a neighbour can still be on the wrong side.)
        val to = when {
            above != null && above.offset < me.offset && middle < above.offset + above.size / 2f -> i - 1
            below != null && below.offset > me.offset && middle > below.offset + below.size / 2f -> i + 1
            else -> return
        }
        val passed = (if (to < i) above else below) ?: return
        // The list keeps its first row in place as rows move, which would carry it off with this one.
        if (me.index == list.firstVisibleItemIndex || passed.index == list.firstVisibleItemIndex) {
            list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
        }
        order = now.toMutableList().apply { add(to, removeAt(i)) }
        // The row has moved a place, so it needs that much less of an offset to stay under the finger.
        offset += if (to < i) passed.size else -passed.size
    }

    fun stop(): List<String>? = order.also { id = null; order = null; offset = 0f }

    @Composable
    fun Scroll() {
        LaunchedEffect(id) {
            val song = id ?: return@LaunchedEffect
            while (true) {
                withFrameNanos { }
                val me = row(song) ?: continue
                val info = list.layoutInfo
                val edge = me.size * 0.8f
                val y = me.offset + offset
                val by = when {
                    y < info.viewportStartOffset + edge -> -me.size / 7f
                    y + me.size > info.viewportEndOffset - edge -> me.size / 7f
                    else -> continue
                }
                offset += list.scrollBy(by)
                settle()
            }
        }
    }
}

@Composable
private fun EditRow(t: Track, songs: List<Track>, drag: RowDrag, modifier: Modifier, onOrder: (List<String>) -> Unit, onRemove: () -> Unit) {
    val c = Ls.colors
    val held = drag.id == t.id
    val ids by rememberUpdatedState(songs.map { it.id })
    val save by rememberUpdatedState(onOrder)
    fun step(by: Int): Boolean {
        val i = ids.indexOf(t.id)
        if (i < 0 || i + by !in ids.indices) return false
        save(ids.toMutableList().apply { add(i + by, removeAt(i)) })
        return true
    }
    Row(
        modifier.fillMaxWidth().height(68.dp).zIndex(if (held) 1f else 0f)
            .graphicsLayer { translationY = if (held) drag.offset else 0f }
            .then(if (held) Modifier.background(c.raised) else Modifier.rowLine(c.line))
            .padding(start = 8.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(Icons.Close, "Take ${t.title} out", onRemove, tint = c.muted, iconSize = 18.dp)
        Spacer(Modifier.width(6.dp))
        Cover(t.cover, Modifier.size(44.dp), size = 120)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(t.title, style = Type.row, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(t.artist, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(
            Modifier.size(52.dp)
                .pointerInput(t.id) {
                    detectVerticalDragGestures(
                        onDragStart = { drag.start(t.id, ids) },
                        onDragEnd = { drag.stop()?.let { save(it) } },
                        onDragCancel = { drag.stop() },
                    ) { change, by -> change.consume(); drag.move(by) }
                }
                .semantics {
                    contentDescription = "Move ${t.title}"
                    customActions = listOf(CustomAccessibilityAction("Move up") { step(-1) }, CustomAccessibilityAction("Move down") { step(1) })
                },
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Grip, null, tint = if (held) c.accent else c.muted, modifier = Modifier.size(22.dp)) }
    }
}

// Your stars with a tick beside each: press songs in and out of the playlist.
@Composable
fun AddSongsScreen(graph: Graph, go: Go, id: Int) {
    val c = Ls.colors
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val lib by graph.library.state.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val playlist: Playlist = playlists.find(id) ?: return
    val words = searchWords(query)
    val songs = remember(lib, query) {
        lib.tracks.filter { it.id in lib.starred && it.matches(words) }.sortedByDescending { it.starredAt ?: 0 }
    }
    val inIt = playlist.trackIds.toSet()
    Column(Modifier.fillMaxSize().imePadding().padding(top = top + 8.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(Icons.Back, "Back", { go.back() }, tint = c.ink)
            Column(Modifier.weight(1f).padding(start = 4.dp)) {
                Text("Add songs", style = Type.bodyStrong, color = c.ink)
                Text(
                    "${playlist.name} · ${plural(playlist.songs(lib.tracks, lib.starred).size, "song")}",
                    style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                "Done", style = Type.bodyStrong, color = c.accent,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { go.back() }.padding(horizontal = 14.dp, vertical = 10.dp),
            )
        }
        Row(Modifier.padding(start = 20.dp, end = 12.dp, top = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Field(query, { query = it }, "Search your stars", Modifier.weight(1f), imeAction = ImeAction.Search)
            if (query.isNotEmpty()) IconButton(Icons.Close, "Clear the search", { query = "" })
        }
        if (songs.isEmpty()) {
            Spacer(Modifier.height(12.dp))
            Lede(if (words.isEmpty()) "Star some songs first, then add them here." else "Nothing in your stars matches \u201c${query.trim()}\u201d.")
        }
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 24.dp)) {
            items(songs, key = { it.id }) { t ->
                val on = t.id in inIt
                Row(
                    Modifier.fillMaxWidth().height(68.dp)
                        .clickable { if (on) graph.playlists.remove(id, t) else graph.playlists.add(id, listOf(t.id)) }
                        .rowLine(c.line).padding(horizontal = 20.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Cover(t.cover, Modifier.size(44.dp), size = 120)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(t.title, style = Type.row, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(listOfNotNull(t.artist, t.album).joinToString(" · "), style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Spacer(Modifier.width(12.dp))
                    PickTick(on)
                }
            }
        }
    }
}
