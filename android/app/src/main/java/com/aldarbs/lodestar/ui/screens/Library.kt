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
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.Playlist
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.data.matches
import com.aldarbs.lodestar.data.searchWords
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Lede
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.IconCover
import com.aldarbs.lodestar.ui.PlaylistAsk
import com.aldarbs.lodestar.ui.PlaylistCover
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.playlistMeta
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.TrackRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rowLine
import androidx.compose.runtime.LaunchedEffect
import com.aldarbs.lodestar.ui.SaveMark
import com.aldarbs.lodestar.ui.sizeText
import com.aldarbs.lodestar.ui.IconButton
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.input.ImeAction

// What the songs that pass really are (as on the website). Hi-Res takes CD quality where no
// 24-bit copy exists, so it says how many of each there are.
private fun whatPasses(starred: List<Track>): String {
    val ready = starred.filter { it.ready }
    if (ready.isEmpty()) return "None of these songs have a copy yet."
    // Nothing is below your quality yet some aren't FLAC: you chose Compact.
    if (ready.any { it.quality?.format != "flac" }) return "You chose Compact in Settings, so any copy will do."
    val hires = ready.count { (it.quality?.bitDepth ?: 16) > 16 || (it.quality?.sampleRate ?: 44100) > 48000 }
    val cd = ready.size - hires
    val waiting = starred.size - ready.size
    val passes = if (ready.size == 1) "The one song with a copy is lossless, in ${if (hires == 1) "Hi-Res" else "CD quality"}."
    else "All ${ready.size} songs with a copy are lossless: " + when {
        hires == 0 -> "all CD quality."
        cd == 0 -> "all Hi-Res."
        else -> "$hires Hi-Res and $cd CD quality."
    }
    return if (waiting > 0) "$passes ${plural(waiting, "song")} still ${if (waiting == 1) "has" else "have"} no copy." else passes
}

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
    var query by rememberSaveable { mutableStateOf("") }
    val words = searchWords(query)
    val playlists by graph.playlists.state.collectAsStateWithLifecycle()
    val savedSongs = downloads.saved.values.sortedByDescending { it.savedAt }.map { it.track.copy(starred = true) }
        .filter { lib.offline || it.id in lib.starred }
        .filter { words.isEmpty() || it.matches(words) }

    val allSongs = lib.tracks.filter { it.id in lib.starred }.map { it.copy(starred = true) }.sortedByDescending { it.starredAt ?: 0 }
    val songs = if (words.isEmpty()) allSongs else allSongs.filter { it.matches(words) }
    // Below the quality chosen in Settings; the ones you chose to keep go last.
    val lower = songs.filter { it.ready && it.short }.sortedBy { it.upgrade == "kept" }
    val lowerCount = allSongs.count { it.ready && it.short && it.upgrade != "kept" }
    val albums = songs.groupBy { it.albumId }.map { (id, list) ->
        val first = list.first()
        AlbumGroup(id, first.album ?: first.title, first.artist, first.cover, list.size, first.albumTrackCount?.let { list.size >= it } == true)
    }
    val artists = songs.groupBy { it.artistId ?: it.artist }.map { (_, list) ->
        ArtistGroup(list.first().artistId, list.first().artist, list.first().cover, list.size)
    }.sortedBy { it.name.lowercase() }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 20.dp, bottom = 28.dp)) {
        item {
            val ready = if (tab == "saved") savedSongs else songs.filter { it.ready }
            val almost = allSongs.size - allSongs.count { it.ready }
            Text("Your stars", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(6.dp))
            Text(
                if (lib.offline) "No connection. Showing what's on this phone."
                else listOfNotNull(plural(allSongs.size, "song"), if (almost > 0) "$almost almost ready" else null).joinToString(" · "),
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
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                    for ((id, label) in listOf("songs" to "Songs", "albums" to "Albums", "artists" to "Artists", "playlists" to "Playlists", "quality" to "Quality", "saved" to "Downloaded")) {
                        Column(Modifier.clickable { tab = id }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(label, style = Type.row, color = if (tab == id) c.ink else c.faint)
                                if (id == "quality" && lowerCount > 0) {
                                    Spacer(Modifier.width(6.dp))
                                    Box(Modifier.clip(RoundedCornerShape(50)).background(c.accent).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                                        Text("$lowerCount", style = Type.small, color = c.onAccent)
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Box(Modifier.width(if (tab == id) 24.dp else 0.dp).height(2.dp).background(c.accent))
                        }
                    }
                }
            }
            if (tab != "playlists" && (allSongs.isNotEmpty() || savedSongs.isNotEmpty() || query.isNotEmpty())) {
                Spacer(Modifier.height(16.dp))
                Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Field(query, { query = it }, "Search your stars", Modifier.weight(1f), imeAction = ImeAction.Search)
                    if (query.isNotEmpty()) IconButton(Icons.Close, "Clear the search", { query = "" })
                }
            }
            Spacer(Modifier.height(10.dp))
            if (tab != "playlists" && words.isNotEmpty() && (if (tab == "saved") savedSongs.isEmpty() else songs.isEmpty())) {
                Spacer(Modifier.height(8.dp))
                Lede("Nothing ${if (tab == "saved") "downloaded" else "in your stars"} matches \u201c${query.trim()}\u201d.")
            }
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
        if (tab == "playlists") {
            if (!playlists.loaded) {
                item { if (playlists.failed) Problem("Couldn't load your playlists.", { graph.playlists.refreshSoon() }) else Loading() }
                return@LazyColumn
            }
            if (playlists.list.isEmpty()) item {
                Lede("Put songs from your stars together in any order you like. Make one here, or hold any starred song to add it to one.")
                Spacer(Modifier.height(18.dp))
            }
            // The first tile makes a new one.
            items((listOf<Playlist?>(null) + playlists.list).chunked(2), key = { row -> "pl-${row.first()?.id}" }) { row ->
                Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (p in row) {
                        if (p == null) PlaylistTile("New playlist", null, { graph.addTo.value = PlaylistAsk(emptyList(), "") }, Modifier.weight(1f)) { IconCover(Icons.Plus, Modifier.fillMaxWidth()) }
                        else {
                            val inIt = p.songs(lib.tracks, lib.starred)
                            PlaylistTile(p.name, playlistMeta(inIt), { go.playlist(p.id) }, Modifier.weight(1f)) { PlaylistCover(inIt, Modifier.fillMaxWidth()) }
                        }
                    }
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
            return@LazyColumn
        }
        if (allSongs.isEmpty()) {
            item { Spacer(Modifier.height(12.dp)); Lede("Nothing here yet. Star songs and albums from Search or Discover and they'll gather here.") }
            return@LazyColumn
        }
        if (songs.isEmpty()) return@LazyColumn
        when (tab) {
            "songs" -> {
                items(songs, key = { it.id }) { t -> SongLine(graph, t, songs, player.current?.id == t.id, player.playing) }
            }
            "quality" -> {
                item {
                    val open = lower.count { it.upgrade != "kept" }
                    Text(
                        when {
                            lower.isEmpty() && words.isEmpty() -> whatPasses(allSongs)
                            lower.isEmpty() -> "None of these are below your quality."
                            open == 0 -> "You chose to keep these as they are."
                            else -> "${plural(open, "song")} ${if (open == 1) "is" else "are"} below the quality you chose in Settings. " +
                                "${if (open == 1) "It plays as it is" else "They play as they are"}. Looking for a better copy also tries other albums with the same recording."
                        },
                        style = Type.body, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    )
                }
                items(lower, key = { "q-" + it.id }) { t -> QualityLine(graph, t, lower, player.current?.id == t.id, player.playing) }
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
private fun PlaylistTile(title: String, sub: String?, onClick: () -> Unit, modifier: Modifier, cover: @Composable () -> Unit) {
    val c = Ls.colors
    Column(modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick)) {
        cover()
        Spacer(Modifier.height(10.dp))
        Text(title, style = Type.row.copy(fontSize = 15.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (sub != null) Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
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

// One song below your quality: what it is, where Lodestar has got to, and what you can do.
@Composable
private fun QualityLine(graph: Graph, t: Track, all: List<Track>, current: Boolean, playing: Boolean) {
    val c = Ls.colors
    val what = when {
        t.check?.verdict == "lossy" || t.check?.verdict == "lossy-high" -> "A FLAC probably made from an MP3 or AAC"
        else -> t.quality?.let { q ->
            val kbps = q.bitrate?.let { b -> " ${if (b > 2000) b / 1000 else b} kbps" } ?: ""
            "Playing as ${(if (q.format == "m4a") "AAC" else q.format ?: "unknown").uppercase()}$kbps"
        } ?: "Playing from a copy of unknown quality"
    }
    val stands = when (t.upgrade) {
        "looking" -> "Looking for a better copy now."
        "none-found" -> "No better copy found the last time Lodestar looked."
        "kept" -> "You chose to keep this copy."
        else -> null
    }
    Column(Modifier.fillMaxWidth().rowLine(c.line)) {
        TrackRow(
            t, current = current, playing = playing,
            onPlay = { if (current) graph.player.toggle() else graph.player.playTracks(all, t.id) },
            onStar = { graph.library.setTrackStar(t.id, !t.starred) },
            showCover = true,
            sub = listOfNotNull(t.artist, t.album).joinToString(" · "),
            line = false,
        )
        Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 14.dp)) {
            Text(listOfNotNull("$what.", stands).joinToString(" "), style = Type.small, color = c.muted)
            if (t.upgrade != "looking") {
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    LsButton(
                        if (t.upgrade == "none-found" || t.upgrade == "kept") "Look again" else "Look for a better copy",
                        { graph.library.findBetter(t) }, primary = false,
                    )
                    if (t.upgrade != "kept") LsButton("Keep this one", { graph.library.keepCopy(t) }, primary = false)
                }
            }
        }
    }
}
