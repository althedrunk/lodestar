// Your stars: songs, albums and artists, and what's downloaded on this phone. With no
// signal the list is what's downloaded.
package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Lede
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.rowLine
import com.aldarbs.lodestar.ui.TrackRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rowLine
import androidx.compose.runtime.LaunchedEffect
import com.aldarbs.lodestar.ui.SaveMark
import com.aldarbs.lodestar.ui.sizeText

private data class AlbumGroup(val id: String, val title: String, val artist: String, val cover: String?, val songs: Int, val whole: Boolean)
private data class ArtistGroup(val id: String?, val name: String, val cover: String?, val songs: Int)

@Composable
fun LibraryScreen(graph: Graph, go: Go) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableStateOf("songs") }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val downloads by graph.downloads.state.collectAsStateWithLifecycle()
    val online by graph.online.collectAsStateWithLifecycle()
    // Another page (or the screenshot script) can ask for a tab, say Downloaded.
    val wantTab by graph.libraryTab.collectAsStateWithLifecycle()
    LaunchedEffect(wantTab) { wantTab?.let { tab = it; graph.libraryTab.value = null } }
    val savedSongs = downloads.saved.values.sortedByDescending { it.savedAt }.map { it.track.copy(starred = true) }
        .filter { lib.offline || it.id in lib.starred }

    val songs = lib.tracks.filter { it.id in lib.starred }.map { it.copy(starred = true) }.sortedByDescending { it.starredAt ?: 0 }
    val albums = songs.groupBy { it.albumId }.map { (id, list) ->
        val first = list.first()
        AlbumGroup(id, first.album ?: first.title, first.artist, first.cover, list.size, first.albumTrackCount != null && list.size >= first.albumTrackCount)
    }
    val artists = songs.groupBy { it.artistId ?: it.artist }.map { (_, list) ->
        ArtistGroup(list.first().artistId, list.first().artist, list.first().cover, list.size)
    }.sortedBy { it.name.lowercase() }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 20.dp, bottom = 28.dp)) {
        item {
            val ready = if (tab == "saved") savedSongs else songs.filter { it.ready }
            val almost = songs.size - songs.count { it.ready }
            Text("Your stars", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(6.dp))
            Text(
                if (lib.offline) "No connection. Showing what's on this phone."
                else listOfNotNull(plural(songs.size, "song"), if (almost > 0) "$almost almost ready" else null).joinToString(" · "),
                style = Type.body, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            Spacer(Modifier.height(18.dp))
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LsButton("Play", { graph.player.playTracks(ready) }, icon = Icons.Play, enabled = ready.isNotEmpty())
                LsButton("Shuffle", { graph.player.playTracks(ready, shuffle = true) }, icon = Icons.Shuffle, primary = false, enabled = ready.isNotEmpty())
            }
            Spacer(Modifier.height(22.dp))
            Box(Modifier.fillMaxWidth()) {
                Box(Modifier.align(Alignment.BottomStart).padding(horizontal = 20.dp).fillMaxWidth().height(1.dp).background(c.line))
                Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                    for ((id, label) in listOf("songs" to "Songs", "albums" to "Albums", "artists" to "Artists", "saved" to "Downloaded")) {
                        Column(Modifier.clickable { tab = id }) {
                            Text(label, style = Type.row, color = if (tab == id) c.ink else c.faint)
                            Spacer(Modifier.height(10.dp))
                            Box(Modifier.width(if (tab == id) 24.dp else 0.dp).height(2.dp).background(c.accent))
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        if (!lib.loaded) {
            item { Loading() }
            return@LazyColumn
        }
        if (tab == "saved") {
            item {
                val waiting = downloads.queue.size
                val summary = downloads.summary(downloads.queue.map { it.id })
                Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                    Text(
                        if (savedSongs.isEmpty()) "Nothing on this phone yet" else "${plural(savedSongs.size, "song")} · ${sizeText(downloads.bytes)} on this phone",
                        style = Type.bodyStrong, color = c.ink,
                    )
                    if (waiting > 0) {
                        Spacer(Modifier.height(4.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            SaveMark(summary, size = 14.dp)
                            Spacer(Modifier.width(8.dp))
                            Text(
                                when {
                                    !online -> "${plural(waiting, "song")} to download when you're back online"
                                    downloads.current != null -> "Downloading ${plural(waiting, "more song")}"
                                    !graph.store.downloadOnMobile -> "${plural(waiting, "song")} waiting for Wi-Fi"
                                    else -> "${plural(waiting, "song")} waiting to download"
                                },
                                style = Type.small, color = c.muted,
                            )
                        }
                    }
                    if (savedSongs.isEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Press the download button on an album, or hold a song, to keep it here for when you've no signal.",
                            style = Type.body, color = c.muted,
                        )
                    }
                }
            }
            items(savedSongs, key = { "saved-" + it.id }) { t -> SongLine(graph, t, savedSongs, player.current?.id == t.id, player.playing) }
            return@LazyColumn
        }
        if (songs.isEmpty()) {
            item { Spacer(Modifier.height(12.dp)); Lede("Nothing here yet. Star songs and albums from Search or Discover and they'll gather here.") }
            return@LazyColumn
        }
        when (tab) {
            "songs" -> {
                items(songs, key = { it.id }) { t -> SongLine(graph, t, songs, player.current?.id == t.id, player.playing) }
            }
            "albums" -> {
                items(albums.chunked(2), key = { row -> row.first().id }) { row ->
                    Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        for (a in row) {
                            Tile(a.cover, a.title, "${if (a.whole) "Whole album" else plural(a.songs, "song")} · ${a.artist}", { go.album(a.id) }, Modifier.weight(1f))
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
            else -> {
                items(artists, key = { it.id ?: it.name }) { a ->
                    Row(
                        Modifier.fillMaxWidth().height(72.dp).clickable(enabled = a.id != null) { go.artist(a.id) }.rowLine(c.line).padding(horizontal = 20.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Cover(a.cover, Modifier.size(52.dp), size = 120, round = true)
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text(a.name, style = Type.row, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(plural(a.songs, "song"), style = Type.small, color = c.muted)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SongLine(graph: Graph, t: Track, all: List<Track>, current: Boolean, playing: Boolean) {
    TrackRow(
        t, current = current, playing = playing,
        onPlay = { if (current) graph.player.toggle() else graph.player.playTracks(all, t.id) },
        onStar = { graph.library.setTrackStar(t.id, !t.starred) },
        showCover = true,
        sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
    )
}
