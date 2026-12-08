package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Lede
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SectionTitle
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.rememberLoad
import kotlinx.coroutines.delay

@Composable
fun SearchScreen(graph: Graph, go: Go) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    var text by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    // Debug builds: the screenshot script types a search this way (see Graph.shot).
    LaunchedEffect(Unit) { graph.shots.collect { if (it.startsWith("search:")) text = it.substringAfter(":") } }
    // Search once typing pauses.
    LaunchedEffect(text) {
        delay(350)
        query = text.trim()
    }
    val results = rememberLoad(query) { if (query.isEmpty()) null else graph.api.search(query) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 20.dp, bottom = 28.dp)) {
        item {
            Text("Search", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(16.dp))
            Field(text, { text = it }, "Songs, albums and artists", Modifier.padding(horizontal = 20.dp), imeAction = ImeAction.Search, onDone = { query = text.trim() })
            Spacer(Modifier.height(20.dp))
        }
        if (query.isEmpty()) {
            item { Lede("Star a song or an album and Lodestar gets it ready for you.") }
            return@LazyColumn
        }
        val data = results.data
        if (data == null) {
            item { if (results.error != null) Problem("Couldn't search just now.", results.reload) else Loading("Searching") }
            return@LazyColumn
        }
        if (data.tracks.isEmpty() && data.albums.isEmpty() && data.artists.isEmpty()) {
            item { Lede("Nothing found for “$query”.") }
            return@LazyColumn
        }
        if (data.tracks.isNotEmpty()) {
            item { SectionTitle("Songs"); Spacer(Modifier.height(4.dp)) }
            looseSongs(graph, data.tracks.take(8).map {
                LooseSong(it.id, it.title, it.artist, it.durationS, it.album?.cover, it.album?.id, it.album?.title)
            }, lib, player)
        }
        if (data.albums.isNotEmpty()) {
            item {
                Spacer(Modifier.height(28.dp))
                SectionTitle("Albums")
                Spacer(Modifier.height(14.dp))
                LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(data.albums, key = { it.id }) { a ->
                        val kind = when (a.type) { "single" -> "Single"; "ep" -> "EP"; "compile" -> "Compilation"; else -> null }
                        Tile(a.cover, a.title, listOfNotNull(a.artist, kind).joinToString(" · "), { go.album(a.id) }, Modifier.width(140.dp))
                    }
                }
            }
        }
        if (data.artists.isNotEmpty()) {
            item {
                Spacer(Modifier.height(28.dp))
                SectionTitle("Artists")
                Spacer(Modifier.height(14.dp))
                LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(data.artists, key = { it.id }) { a ->
                        Tile(a.picture, a.name, null, { go.artist(a.id) }, Modifier.width(120.dp), round = true)
                    }
                }
            }
        }
    }
}
