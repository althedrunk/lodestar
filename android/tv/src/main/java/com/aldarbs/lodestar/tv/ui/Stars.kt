// Your stars: everything you've starred, by album, newest first. Play all or shuffle it, open an
// album, or hold OK on one to take it out of your stars.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls

private class StarredAlbum(val id: String, val title: String, val artist: String, val cover: String?, val tracks: List<Track>, val latest: Long)

@Composable
fun StarsScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    val library by graph.library.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { graph.refreshLibrary() }
    val first = remember { FocusRequester() }
    val tracks = library
    val albums = remember(tracks) {
        tracks.orEmpty().filter { it.starred }.groupBy { it.albumId }.map { (id, list) ->
            val head = list.first()
            StarredAlbum(id, head.album ?: head.title, head.artist, head.cover, list.sortedWith(compareBy({ it.disc }, { it.number })), list.maxOf { it.starredAt ?: 0L })
        }.sortedByDescending { it.latest }
    }
    val ready = remember(albums) { albums.flatMap { a -> a.tracks.filter { it.ready } } }
    val waiting = remember(albums) { albums.sumOf { a -> a.tracks.count { !it.ready } } }
    LaunchedEffect(ready.isNotEmpty()) { if (ready.isNotEmpty()) runCatching { first.requestFocus() } }

    LazyVerticalGrid(
        GridCells.Adaptive(160.dp), Modifier.fillMaxSize(), contentPadding = ScreenPadding,
        horizontalArrangement = Arrangement.spacedBy(26.dp), verticalArrangement = Arrangement.spacedBy(26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Your stars", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink)
                val songs = albums.sumOf { it.tracks.size }
                Quiet(
                    when {
                        tracks == null -> "Loading…"
                        songs == 0 -> "Nothing starred yet. Hold OK on a song or album anywhere to star it."
                        waiting > 0 -> "$songs songs from ${albums.size} albums · $waiting still getting ready"
                        else -> "$songs songs from ${albums.size} albums"
                    },
                )
                if (ready.isNotEmpty()) {
                    Row(Modifier.padding(top = 12.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        PillButton("Play all", Modifier.focusRequester(first), filled = true, icon = Icons.Play) { graph.player.playTracks(ready); go.player() }
                        PillButton("Shuffle all", icon = Icons.Shuffle) { graph.player.playTracks(ready, shuffle = true); go.player() }
                    }
                }
            }
        }
        items(albums, key = { it.id }) { a ->
            val gettingReady = a.tracks.count { !it.ready }
            val sub = buildString {
                append(a.artist)
                append(" · ")
                append(if (a.tracks.size == 1) "1 song" else "${a.tracks.size} songs")
                if (gettingReady > 0) append(", getting ready")
            }
            Tile(
                a.cover, a.title, sub,
                onLongClick = { graph.toggleAlbum(a.id, a.title, starredNow = true, trackIds = a.tracks.map { it.id }) },
            ) { go.album(a.id) }
        }
    }
}
