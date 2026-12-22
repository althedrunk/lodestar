// Your stars: everything you've starred, newest first, as songs (the default) or by album, and
// the playlists made from them. Play all or shuffle it, play a song or open an album, or hold OK
// to take it out of your stars.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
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
    val view by graph.starsView.collectAsStateWithLifecycle()
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { graph.refreshLibrary(); graph.playlists.refreshSoon() }
    val first = remember { FocusRequester() }
    val removed by graph.removed.collectAsStateWithLifecycle()
    // What you take out stays on the page, dimmed, until you leave, so a held OK by mistake can be
    // put right by holding OK on it again.
    val seen = remember { mutableMapOf<String, Track>() }
    DisposableEffect(Unit) { onDispose { graph.forgetRemoved() } }
    val loaded = library
    val tracks = remember(loaded, removed) {
        loaded?.let { list ->
            list.filter { it.starred }.forEach { seen[it.id] = it }
            val gone = seen.values.filter { t -> t.id in removed || "album:${t.albumId}" in removed }
                .filter { t -> list.none { it.id == t.id && it.starred } }
            list.filter { it.starred } + gone.map { it.copy(starred = false) }
        }
    }
    val albums = remember(tracks) {
        tracks.orEmpty().groupBy { it.albumId }.map { (id, list) ->
            val head = list.first()
            StarredAlbum(id, head.album ?: head.title, head.artist, head.cover, list.sortedWith(compareBy({ it.disc }, { it.number })), list.maxOf { it.starredAt ?: 0L })
        }.sortedByDescending { it.latest }
    }
    val ready = remember(tracks, view) {
        val live = tracks.orEmpty().filter { it.starred && it.ready }
        if (view != "albums") live.sortedByDescending { it.starredAt ?: 0L }
        else albums.flatMap { a -> a.tracks.filter { it.starred && it.ready } }
    }
    val waiting = remember(tracks) { tracks.orEmpty().count { it.starred && !it.ready } }
    val songs = remember(tracks) { tracks.orEmpty().sortedByDescending { it.starredAt ?: 0L } }
    val liveSongs = songs.count { it.starred }
    val liveAlbums = albums.count { a -> a.tracks.any { it.starred } }
    FocusFirst(first, ready.isNotEmpty(), enabled = ready.isNotEmpty())

    LazyVerticalGrid(
        GridCells.Adaptive(160.dp), Modifier.fillMaxSize(), contentPadding = ScreenPadding,
        horizontalArrangement = Arrangement.spacedBy(26.dp), verticalArrangement = Arrangement.spacedBy(if (view == "songs") 6.dp else 26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Your stars", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink)
                Quiet(
                    when {
                        tracks == null -> "Loading…"
                        liveSongs == 0 && songs.isEmpty() -> "Nothing starred yet. Hold OK on a song or album anywhere to star it."
                        waiting > 0 -> "$liveSongs songs from $liveAlbums albums · $waiting still getting ready"
                        else -> "$liveSongs songs from $liveAlbums albums"
                    },
                )
                if (ready.isNotEmpty()) {
                    Row(Modifier.padding(top = 12.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        PillButton("Play all", Modifier.focusRequester(first), filled = true, icon = Icons.Play) { graph.player.playTracks(ready); go.player() }
                        PillButton("Shuffle all", icon = Icons.Shuffle) { graph.player.playTracks(ready, shuffle = true); go.player() }
                        Box(Modifier.width(24.dp))
                        PillButton("Songs", filled = view == "songs", icon = if (view == "songs") Icons.Tick else null) { graph.setStarsView("songs") }
                        PillButton("Albums", filled = view == "albums", icon = if (view == "albums") Icons.Tick else null) { graph.setStarsView("albums") }
                        PillButton("Playlists", filled = view == "playlists", icon = if (view == "playlists") Icons.Tick else null) { graph.setStarsView("playlists") }
                    }
                }
            }
        }
        if (view == "playlists") {
            item(key = "new") {
                Tile(null, "New playlist", "From your stars", art = { IconCover(Icons.Plus, 160.dp) }) { go.namePlaylist(null, emptyList()) }
            }
            items(playlists.list, key = { "playlist${it.id}" }) { p ->
                val inIt = p.songs(library.orEmpty(), starred)
                Tile(null, p.name, playlistLine(inIt), art = { PlaylistCover(inIt, 160.dp) }) { go.playlist(p.id) }
            }
        } else if (view == "songs") {
            items(songs, key = { "song" + it.id }, span = { GridItemSpan(maxLineSpan) }) { t ->
                val gone = !t.starred
                SongRow(
                    number = "", title = t.title, sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
                    length = minutes(t.durationS), starred = !gone,
                    note = when { gone -> "Removed · hold OK to put back"; t.ready -> null; else -> "Getting ready" },
                    cover = t.cover, showCover = true,
                    modifier = if (gone) Modifier.alpha(0.55f) else Modifier,
                    onLongClick = {
                        val key = if (t.id in removed) t.id else "album:${t.albumId}"
                        if (gone) graph.putBack(key, t.title) else graph.toggleSong(t.id, t.title)
                    },
                ) {
                    when {
                        gone -> graph.say("Hold OK to put ${t.title} back in your stars")
                        t.ready -> { graph.player.playTracks(ready, startId = t.id); go.player() }
                        else -> graph.say("Lodestar is still getting ${t.title} ready")
                    }
                }
            }
        } else items(albums, key = { it.id }) { a ->
            val gettingReady = a.tracks.count { it.starred && !it.ready }
            val sub = buildString {
                append(a.artist)
                append(" · ")
                append(if (a.tracks.size == 1) "1 song" else "${a.tracks.size} songs")
                if (gettingReady > 0) append(", getting ready")
            }
            val gone = a.tracks.none { it.starred }
            Tile(
                a.cover, a.title, if (gone) "Removed · hold OK to put back" else sub,
                modifier = if (gone) Modifier.alpha(0.55f) else Modifier,
                onLongClick = {
                    if (!gone) graph.toggleAlbum(a.id, a.title, starredNow = true, trackIds = a.tracks.filter { it.starred }.map { it.id })
                    else if ("album:${a.id}" in removed) graph.putBack("album:${a.id}", a.title)
                    else a.tracks.filter { it.id in removed }.forEach { graph.putBack(it.id, it.title) }
                },
            ) { go.album(a.id) }
        }
    }
}
