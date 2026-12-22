package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.ui.PageGlow
import com.aldarbs.lodestar.ui.longDuration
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.PlaylistAsk
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.TrackRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.duration
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rememberLoad
import kotlinx.coroutines.launch
import androidx.compose.ui.draw.alpha
import com.aldarbs.lodestar.ui.LocalSaves
import com.aldarbs.lodestar.ui.SaveTarget
import com.aldarbs.lodestar.ui.SaveMark
import com.aldarbs.lodestar.ui.saveLine
import com.aldarbs.lodestar.data.SaveState
import com.aldarbs.lodestar.data.SaveSummary

@Composable
fun AlbumScreen(graph: Graph, go: Go, id: String) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var looking by remember { mutableStateOf(false) }
    val load = rememberLoad(id, lib.starred.size) { graph.album(id) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val list = rememberLazyListState()
    val saves = LocalSaves.current

    Box(Modifier.fillMaxSize()) {
    PageGlow(load.data?.cover, list)
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(top = top + 8.dp, bottom = 32.dp)) {
        item { IconButton(Icons.Back, "Back", { go.back() }, tint = c.ink, modifier = Modifier.padding(start = 8.dp)) }
        val album = load.data
        if (album == null) {
            item { if (load.error != null) Problem("Couldn't load this album.", load.reload) else Loading() }
            return@LazyColumn
        }
        val tracks = album.tracks.map { lib.latest(it) }
        val ready = tracks.filter { it.starred && it.ready }
        val starredCount = tracks.count { it.starred }
        val allStarred = tracks.isNotEmpty() && starredCount == tracks.size
        val thisPlaying = player.current?.albumId == album.id && !player.preview
        val discs = tracks.map { it.disc }.distinct().size
        val saved = saves?.state?.summary(ready.map { it.id }) ?: SaveSummary(0, 0, 0, 0f, 0)

        item {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
                Spacer(Modifier.height(4.dp))
                Cover(album.cover, Modifier.fillMaxWidth(0.8f).shadow(28.dp, RoundedCornerShape(10.dp)), size = 1000, corner = 10.dp)
                Spacer(Modifier.height(26.dp))
                Text(album.title, style = Type.display, color = c.ink)
                Spacer(Modifier.height(8.dp))
                Text(
                    album.artist, style = Type.row.copy(fontSize = 17.sp), color = c.ink,
                    modifier = Modifier.clickable(enabled = album.artistId != null) { go.artist(album.artistId) },
                )
                Spacer(Modifier.height(6.dp))
                val kind = when (album.type) { "single" -> "Single"; "ep" -> "EP"; "compile" -> "Compilation"; else -> "Album" }
                Text(
                    listOfNotNull(kind, album.year?.toString(), plural(tracks.size, "song"), longDuration(album.durationS).takeIf { it.isNotEmpty() })
                        .joinToString(" · "),
                    style = Type.body, color = c.muted,
                )
                Spacer(Modifier.height(22.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    LsButton(
                        if (thisPlaying && player.playing) "Pause" else "Play",
                        { if (thisPlaying) graph.player.toggle() else graph.player.playTracks(ready) },
                        icon = if (thisPlaying && player.playing) Icons.Pause else Icons.Play, enabled = ready.isNotEmpty() || thisPlaying,
                    )
                    LsButton(
                        if (allStarred) "In your stars" else if (starredCount > 0) "Star the rest" else "Star album",
                        { graph.library.setAlbumStar(album.id, tracks.map { it.id }, !allStarred, if (allStarred) null else album.title) { load.reload() } },
                        icon = if (allStarred) Icons.StarFilled else Icons.StarOutline, primary = false, lit = allStarred,
                    )
                    IconButton(Icons.Shuffle, "Shuffle", { graph.player.playTracks(ready, shuffle = true) }, tint = c.soft, size = 46.dp, enabled = ready.isNotEmpty())
                    // Download: saves the album's songs in your stars; once saving, opens the sheet.
                    saves?.let { s ->
                        val target = SaveTarget.album(album, ready)
                        Box(
                            Modifier.size(46.dp).clip(RoundedCornerShape(10.dp))
                                .clickable(enabled = ready.isNotEmpty(), onClickLabel = "Download") {
                                    if (saved.state == SaveState.None || saved.state == SaveState.Some) s.save(target) else s.open(target)
                                }
                                .alpha(if (ready.isEmpty()) 0.4f else 1f),
                            contentAlignment = Alignment.Center,
                        ) { SaveMark(saved) }
                    }
                }
                Spacer(Modifier.height(22.dp))
                Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
                Spacer(Modifier.height(14.dp))
                if (starredCount > 0) {
                    val q = ready.firstOrNull()?.quality
                    val fmt = listOfNotNull(q?.format?.uppercase(), q?.bitDepth?.let { b -> q.sampleRate?.let { r -> "$b-bit · ${r / 1000.0}".removeSuffix(".0") + " kHz" } })
                    Text(
                        (if (allStarred) "All ${plural(tracks.size, "song")} in your stars" else "$starredCount of ${plural(tracks.size, "song")} in your stars") +
                            (if (fmt.isNotEmpty()) ". " + fmt.joinToString(" · ") + "." else "."),
                        style = Type.body, color = c.muted,
                    )
                    Text(
                        if (starredCount == 1) "Add it to a playlist" else "Add them to a playlist", style = Type.bodyStrong, color = c.accent,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .clickable { graph.addTo.value = PlaylistAsk(tracks.filter { it.starred }, album.title) }.padding(vertical = 8.dp),
                    )
                    if (saved.state != SaveState.None && saves != null) {
                        Spacer(Modifier.height(4.dp))
                        Text(saveLine(saved, saves.online, !graph.store.downloadOnMobile), style = Type.small, color = c.accent)
                    }
                    Spacer(Modifier.height(6.dp))
                }
            }
        }

        album.waiting?.takeIf { starredCount > 0 && ready.size < starredCount }?.let { waiting ->
            item {
                Column(
                    Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp))
                        .border(1.dp, c.line, RoundedCornerShape(12.dp)).background(c.surface).padding(16.dp),
                ) {
                    Text("Not available yet", style = Type.bodyStrong, color = c.ink)
                    Spacer(Modifier.height(4.dp))
                    Text(waiting.note ?: "Lodestar couldn't find a copy yet and will look again later.", style = Type.small, color = c.muted)
                    Spacer(Modifier.height(12.dp))
                    LsButton(if (looking) "Looking" else "Look again now", {
                        looking = true
                        scope.launch {
                            runCatching { graph.api.lookAgain(album.id) }
                                .onSuccess { graph.say("Looking again for ${album.title}") }
                                .onFailure { graph.say("Couldn't look again just now") }
                            looking = false
                            graph.library.refreshSoon()
                            load.reload()
                        }
                    }, primary = false, enabled = !looking)
                }
            }
        }

        var lastDisc = 0
        for (t in tracks) {
            if (discs > 1 && t.disc != lastDisc) {
                lastDisc = t.disc
                item(key = "disc${t.disc}") {
                    Text("Disc ${t.disc}", style = Type.small, color = c.faint, modifier = Modifier.padding(start = 20.dp, top = 16.dp, bottom = 4.dp))
                }
            }
            item(key = t.id) {
                TrackRow(
                    t, current = player.current?.id == t.id, playing = player.playing,
                    onPlay = { if (player.current?.id == t.id) graph.player.toggle() else graph.player.playTracks(ready, t.id) },
                    onStar = { graph.library.setTrackStar(t.id, !t.starred) },
                    number = t.number,
                    showArtist = t.artist != album.artist,
                )
            }
        }
    }
    }
}
