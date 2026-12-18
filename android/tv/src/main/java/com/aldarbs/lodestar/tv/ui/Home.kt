// Home: the album to pick up where you left off, then your recent stars and what you've had
// on repeat. Hold OK on anything to star or unstar it.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.Home
import com.aldarbs.lodestar.data.JumpBackIn
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import java.time.LocalTime

@Composable
fun HomeScreen(graph: TvGraph, go: Go) {
    val changes by graph.starChanges.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    val home = rememberLoad(Unit) { graph.api.home() }
    LaunchedEffect(changes) { if (changes > 0) home.reload() }
    val hour = remember { LocalTime.now().hour }
    val hello = when (hour) { in 5..11 -> "Good morning"; in 12..17 -> "Good afternoon"; else -> "Good evening" }

    val today = remember { java.time.LocalDate.now().format(java.time.format.DateTimeFormatter.ofPattern("EEEE d MMMM", java.util.Locale.UK)) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = ScreenPadding) {
        item(key = "hello") {
            Row(Modifier.fillMaxWidth().padding(bottom = 22.dp), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    Text(hello, style = Headline.copy(fontSize = 32.sp, letterSpacing = (-1.1).sp), color = Ls.colors.ink)
                    Text(today, style = Body.copy(fontSize = 16.sp), color = Ls.colors.muted, modifier = Modifier.padding(top = 2.dp))
                }
                Text("Hold OK on anything to star it", style = Body.copy(fontSize = 15.sp), color = Ls.colors.faint)
            }
        }
        when (val s = home.state) {
            Load.Busy -> item { Quiet("Loading…") }
            is Load.Failed -> item { Quiet(s.message) }
            is Load.Done -> homeRows(graph, go, s.value, starred)
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.homeRows(graph: TvGraph, go: Go, home: Home, starred: Set<String>) {
    home.jumpBackIn?.let { j -> item(key = "hero") { Hero(graph, go, j) } }
    tileRow("Your recent stars", home.recentlyStarred, key = { it.kind + it.id }, cover = { it.cover }) { s ->
        val album = s.albumId ?: s.id.takeIf { s.kind == "album" }
        Tile(
            s.cover, s.title, s.artist,
            onLongClick = {
                if (s.kind == "song") graph.toggleSong(s.id, s.title)
                else graph.toggleAlbum(album ?: s.id, s.title, starredNow = true)
            },
        ) { if (album != null) go.album(album) }
    }
    tileRow("On repeat", home.onRepeat, key = { it.id }, cover = { it.cover }) { t ->
        Tile(t.cover, t.title, t.artist, starred = t.id in starred, onLongClick = { graph.toggleSong(t.id, t.title) }) {
            graph.player.playTracks(home.onRepeat.filter { it.ready }, startId = t.id)
            go.player()
        }
    }
    if (home.jumpBackIn == null && home.recentlyStarred.isEmpty() && home.onRepeat.isEmpty()) {
        item { Quiet("Nothing here yet. Find something in Search or Discover and hold OK to star it.") }
    }
}

@Composable
private fun Hero(graph: TvGraph, go: Go, j: JumpBackIn) {
    val c = Ls.colors
    val play = remember { FocusRequester() }
    FocusFirst(play, j.id)
    val songs = j.starred.filter { it.ready }
    Row(
        Modifier.fillMaxWidth().height(264.dp).padding(bottom = 32.dp).clip(RoundedCornerShape(24.dp))
            .background(Brush.horizontalGradient(listOf(c.surface, c.surface, c.accent.copy(alpha = 0.10f))))
            .padding(24.dp),
        horizontalArrangement = Arrangement.spacedBy(30.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(j.cover, 168.dp, RoundedCornerShape(16.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("PICK UP WHERE YOU LEFT OFF", style = BodyStrong.copy(fontSize = 12.sp, letterSpacing = 1.4.sp), color = c.accent)
            Text(j.title, style = Headline.copy(fontSize = 30.sp, lineHeight = 34.sp, letterSpacing = (-1).sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(j.artist, j.year?.toString()).joinToString(" · "), style = Body.copy(fontSize = 17.sp), color = c.soft, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                PillButton("Play", Modifier.focusRequester(play), filled = true, icon = Icons.Play) {
                    graph.player.playTracks(songs)
                    go.player()
                }
                PillButton("Shuffle", icon = Icons.Shuffle) {
                    graph.player.playTracks(songs, shuffle = true)
                    go.player()
                }
                PillButton("Open album") { go.album(j.id) }
            }
        }
        // The first few songs, so the card says what you'd be playing.
        if (songs.isNotEmpty()) {
            Column(Modifier.width(250.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                Text(if (songs.size == 1) "1 starred song" else "${songs.size} starred songs", style = BodyStrong.copy(fontSize = 13.sp, letterSpacing = 0.4.sp), color = c.muted)
                for ((i, t) in songs.take(4).withIndex()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${i + 1}", style = Body.copy(fontSize = 14.sp), color = c.faint, modifier = Modifier.width(22.dp))
                        Text(t.title, style = Body.copy(fontSize = 15.sp), color = c.soft, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (songs.size > 4) Text("and ${songs.size - 4} more", style = Body.copy(fontSize = 14.sp), color = c.faint, modifier = Modifier.padding(start = 22.dp))
            }
        }
    }
}
