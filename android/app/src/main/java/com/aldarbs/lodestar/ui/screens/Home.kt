package com.aldarbs.lodestar.ui.screens

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Auth
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.ui.AppUpdateCard
import com.aldarbs.lodestar.ui.WhatsNewCard
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Glow
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SectionTitle
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.TrackRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rememberLoad

@Composable
fun HomeScreen(graph: Graph, go: Go) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    val auth by graph.auth.collectAsStateWithLifecycle()
    val activity = LocalContext.current as? Activity
    val name = firstName((auth as? Auth.In)?.user?.name ?: graph.store.userName)
    val home = rememberLoad(lib.starred.size) { graph.api.home() }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 24.dp, bottom = 32.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(greeting() + (name?.let { ", $it" } ?: ""), style = Type.display, color = c.ink, modifier = Modifier.weight(1f))
                IconButton(Icons.Stats, "Stats", { go.stats() }, tint = c.soft, size = 44.dp, iconSize = 24.dp)
            }
            Spacer(Modifier.height(22.dp))
        }
        item { WhatsNewCard(graph, Modifier.padding(horizontal = 20.dp, vertical = 10.dp)) }
        item { AppUpdateCard(graph, activity, Modifier.padding(horizontal = 20.dp, vertical = 10.dp)) }
        val data = home.data
        if (data == null) {
            item { if (home.error != null) Problem("Couldn't load your home page.", home.reload) else Loading() }
            return@LazyColumn
        }
        val j = data.jumpBackIn
        item {
            val shape = RoundedCornerShape(20.dp)
            if (j != null) {
                val songs = j.starred.map { lib.latest(it) }
                val thisPlaying = player.current?.albumId == j.id && !player.preview
                Box(Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.line, shape)) {
                    Glow(j.cover, Modifier.matchParentSize(), strength = if (c.night) 0.5f else 0.36f, fade = false)
                    Column(Modifier.fillMaxWidth().padding(20.dp)) {
                        Cover(
                            j.cover,
                            Modifier.size(150.dp).shadow(18.dp, RoundedCornerShape(10.dp)).clickable { go.album(j.id) },
                            size = 500, corner = 10.dp,
                        )
                        Spacer(Modifier.height(18.dp))
                        Text("Jump back in", style = Type.body, color = c.soft)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            j.title, style = Type.display, color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clickable { go.album(j.id) },
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            j.artist + (j.year?.let { " · $it" } ?: "") + " · ${songs.size} of ${plural(j.trackCount ?: songs.size, "song")} in your stars",
                            style = Type.body, color = c.soft, maxLines = 2,
                        )
                        Spacer(Modifier.height(18.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            LsButton(if (thisPlaying && player.playing) "Pause" else "Play", {
                                if (thisPlaying) graph.player.toggle() else graph.player.playTracks(songs)
                            }, icon = if (thisPlaying && player.playing) Icons.Pause else Icons.Play)
                            LsButton("Shuffle", { graph.player.playTracks(songs, shuffle = true) }, icon = Icons.Shuffle, primary = false)
                        }
                    }
                }
            } else {
                Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.line, shape).padding(22.dp)) {
                    Text("Start your collection", style = Type.heading, color = c.ink)
                    Spacer(Modifier.height(8.dp))
                    Text("Search for a song or an album you love and star it. It'll be ready to play in moments.", style = Type.body, color = c.soft)
                    Spacer(Modifier.height(18.dp))
                    LsButton("Find music", { go.tab("search") })
                }
            }
        }
        if (data.recentlyStarred.isNotEmpty()) {
            item {
                Spacer(Modifier.height(36.dp))
                SectionTitle("Recently starred", action = "See all", onAction = { go.tab("library") })
                Spacer(Modifier.height(16.dp))
            }
            items(data.recentlyStarred.take(6).chunked(2), key = { "s" + it.first().kind + it.first().id }) { row ->
                Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 22.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (item in row) {
                        val sub = when (item.kind) {
                            "album" -> "Whole album · ${item.artist}"
                            "songs" -> "${plural(item.songs ?: 0, "song")} · ${item.artist}"
                            else -> item.artist
                        }
                        Tile(item.cover, item.title, sub, { go.album(if (item.kind == "track") item.albumId ?: "" else item.id) }, Modifier.weight(1f))
                    }
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
        if (data.onRepeat.isNotEmpty()) {
            item {
                Spacer(Modifier.height(14.dp))
                SectionTitle("On repeat", action = "Last 30 days")
                Spacer(Modifier.height(6.dp))
            }
            val tracks = data.onRepeat.map { lib.latest(it) }
            itemsIndexed(tracks, key = { _, t -> "r" + t.id }) { i, t ->
                TrackRow(
                    t, current = player.current?.id == t.id, playing = player.playing,
                    onPlay = { if (player.current?.id == t.id) graph.player.toggle() else graph.player.playTracks(tracks, t.id) },
                    onStar = { graph.library.setTrackStar(t.id, !t.starred) },
                    showCover = true, rank = i + 1,
                )
            }
        }
    }
}
