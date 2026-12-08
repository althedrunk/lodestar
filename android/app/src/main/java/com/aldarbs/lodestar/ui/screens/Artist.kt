package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.draw.shadow
import com.aldarbs.lodestar.ui.PageGlow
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.ArtistAlbum
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SectionTitle
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.plural
import com.aldarbs.lodestar.ui.rememberLoad

@Composable
fun ArtistScreen(graph: Graph, go: Go, id: String) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    var allPopular by rememberSaveable { mutableStateOf(false) }
    var allSingles by rememberSaveable { mutableStateOf(false) }
    val load = rememberLoad(id) { graph.api.artist(id) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val list = rememberLazyListState()

    Box(Modifier.fillMaxSize()) {
    PageGlow(load.data?.picture, list)
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(top = top + 8.dp, bottom = 32.dp)) {
        item { IconButton(Icons.Back, "Back", { go.back() }, tint = c.ink, modifier = Modifier.padding(start = 8.dp)) }
        val artist = load.data
        if (artist == null) {
            item { if (load.error != null) Problem("Couldn't load this artist.", load.reload) else Loading() }
            return@LazyColumn
        }
        val mine = lib.tracks.filter { it.artistId == artist.id && it.id in lib.starred }
        val albums = artist.albums.filter { it.type == "album" || it.type == null || it.type == "compile" }
        val singles = artist.albums.filter { it.type == "single" || it.type == "ep" }

        item {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
                Spacer(Modifier.height(8.dp))
                Cover(artist.picture, Modifier.size(150.dp).shadow(24.dp, RoundedCornerShape(30.dp)), size = 500, corner = 30.dp)
                Spacer(Modifier.height(24.dp))
                Text(artist.name, style = Type.display.copy(fontSize = 40.sp, lineHeight = 44.sp, letterSpacing = (-1.4).sp), color = c.ink)
                Spacer(Modifier.height(8.dp))
                Text(
                    listOfNotNull(plural(albums.size, "album"), if (mine.isNotEmpty()) "${plural(mine.size, "song")} in your stars" else null).joinToString(" · "),
                    style = Type.body, color = c.muted,
                )
            }
        }

        if (artist.top.isNotEmpty()) {
            item { Spacer(Modifier.height(28.dp)); SectionTitle("Popular"); Spacer(Modifier.height(4.dp)) }
            val shown = if (allPopular) artist.top else artist.top.take(5)
            looseSongs(
                graph,
                shown.map { LooseSong(it.id, it.title, artist.name, it.durationS, it.album?.cover ?: lib.known(it.id)?.cover, it.album?.id, it.album?.title) },
                lib, player, rank = true, sub = { it.albumTitle ?: "" },
            )
            if (artist.top.size > 5) {
                item {
                    Text(
                        if (allPopular) "Show fewer" else "Show ${artist.top.size - 5} more", style = Type.small, color = c.accent,
                        modifier = Modifier.clickable { allPopular = !allPopular }.padding(horizontal = 20.dp, vertical = 10.dp),
                    )
                }
            }
        }

        if (albums.isNotEmpty()) {
            item { Spacer(Modifier.height(28.dp)); SectionTitle("Albums"); Spacer(Modifier.height(14.dp)) }
            items(albums.chunked(2), key = { "a" + it.first().id }) { row ->
                Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (a in row) Tile(a.cover, a.title, a.year?.toString(), { go.album(a.id) }, Modifier.weight(1f))
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }

        if (singles.isNotEmpty()) {
            item { Spacer(Modifier.height(16.dp)); SectionTitle("Singles and EPs"); Spacer(Modifier.height(8.dp)) }
            items(if (allSingles) singles else singles.take(12), key = { "s" + it.id }) { s -> ReleaseRow(s) { go.album(s.id) } }
            if (singles.size > 12) {
                item {
                    Text(
                        if (allSingles) "Show fewer" else "Show all ${singles.size}", style = Type.small, color = c.accent,
                        modifier = Modifier.clickable { allSingles = !allSingles }.padding(horizontal = 20.dp, vertical = 10.dp),
                    )
                }
            }
        }
    }
    }
}

@Composable
private fun ReleaseRow(a: ArtistAlbum, onClick: () -> Unit) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(a.cover, Modifier.size(48.dp), size = 120)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(a.title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(if (a.type == "ep") "EP" else "Single", a.year?.toString()).joinToString(" · "), style = Type.small, color = c.muted)
        }
    }
}
