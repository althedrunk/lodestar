// Discover: new music picked from what you star and play. Which sections show, and in what
// order, is chosen in the website's Settings. Songs you haven't starred play a 30-second preview.
// With listening history imported, three sections come from it: songs you loved elsewhere (with
// Star all), what you play at this time of the week, and forgotten favourites.
package com.aldarbs.lodestar.ui.screens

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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.ChartAlbum
import com.aldarbs.lodestar.data.DiscoverArtist
import com.aldarbs.lodestar.data.DiscoverRelease
import com.aldarbs.lodestar.data.DiscoverSong
import com.aldarbs.lodestar.data.HistorySong
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.json
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.Lede
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SectionTitle
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.rememberLoad
import com.aldarbs.lodestar.ui.rowLine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// "Out today", "3 days ago", "2 weeks ago", then the date itself.
private fun released(iso: String): String {
    val date = runCatching { LocalDate.parse(iso) }.getOrNull() ?: return ""
    val days = ChronoUnit.DAYS.between(date, LocalDate.now())
    return when {
        days <= 0 -> "Out today"
        days == 1L -> "Yesterday"
        days < 7 -> "$days days ago"
        days < 28 -> (days / 7.0).let { Math.round(it) }.let { "$it week${if (it == 1L) "" else "s"} ago" }
        else -> date.format(DateTimeFormatter.ofPattern("d MMM", Locale.UK))
    }
}

// "Oasis", "Oasis and Interpol", "Oasis, Interpol and Coldplay".
private fun names(list: List<String>): String {
    val unique = list.filter { it.isNotBlank() }.distinct().take(3)
    return if (unique.size < 2) unique.joinToString("") else unique.dropLast(1).joinToString(", ") + " and " + unique.last()
}

private inline fun <reified T> JsonArray.decode(): List<T> = mapNotNull { runCatching { json.decodeFromJsonElement<T>(it) }.getOrNull() }

@Composable
fun DiscoverScreen(graph: Graph, go: Go) {
    val c = Ls.colors
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val player by graph.player.ui.collectAsStateWithLifecycle()
    val load = rememberLoad(Unit) { graph.api.discover() }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val scope = rememberCoroutineScope()
    var starring by remember { mutableStateOf(false) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 20.dp, bottom = 28.dp)) {
        item {
            Text("Discover", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(8.dp))
            Lede(
                if (lib.starred.isNotEmpty()) "Picked from what you star and play, and fresh each day."
                else "Star a few songs you love and Discover fills up with music picked for you.",
            )
        }
        val data = load.data
        if (data == null) {
            item { if (load.error != null) Problem("Couldn't put Discover together just now.", load.reload) else Loading("Picking music for you") }
            return@LazyColumn
        }
        if (data.sections.isEmpty()) {
            item { Spacer(Modifier.height(16.dp)); Lede("Every Discover section is switched off. Turn some back on in Settings on the website.") }
        }
        for (section in data.sections) {
            when (section.id) {
                "new" -> {
                    val list = section.items.decode<DiscoverRelease>()
                    if (list.isEmpty()) continue
                    item(key = "new") {
                        Spacer(Modifier.height(34.dp))
                        SectionTitle("New from your artists")
                        Spacer(Modifier.height(16.dp))
                    }
                    items(list.chunked(2), key = { "new" + it.first().id }) { row ->
                        Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 22.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            for (r in row) {
                                Tile(r.cover, r.title, "${r.artist} · ${if (r.type == "album") "Album, " else ""}${released(r.released)}", { go.album(r.id) }, Modifier.weight(1f))
                            }
                            if (row.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
                "picks" -> {
                    val list = section.items.decode<DiscoverSong>()
                    if (list.isEmpty()) continue
                    item(key = "picks") {
                        Spacer(Modifier.height(12.dp))
                        SectionTitle("Songs picked for you", action = "New each day")
                        Spacer(Modifier.height(8.dp))
                        Text(
                            "From the circles of ${names(list.map { it.because })}. Press a cover to hear 30 seconds.",
                            style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
                        )
                        Spacer(Modifier.height(6.dp))
                    }
                    looseSongs(graph, list.map { LooseSong(it.id, it.title, it.artist, it.durationS, it.album?.cover, it.album?.id, it.album?.title) }, lib, player)
                }
                "favourites", "moment", "forgotten" -> {
                    val list = section.items.decode<HistorySong>()
                    if (list.isEmpty()) continue
                    val why = list.associate { it.id to it.because }
                    val left = list.filter { it.id !in lib.starred }
                    item(key = section.id) {
                        Spacer(Modifier.height(32.dp))
                        when (section.id) {
                            "favourites" -> SectionTitle(
                                "Loved elsewhere", action = if (left.size > 1) (if (starring) "Adding…" else "Star all ${left.size}") else null,
                                onAction = if (left.size > 1 && !starring) ({
                                    starring = true
                                    scope.launch {
                                        runCatching { graph.api.starTracks(left.map { it.id }) }
                                            .onSuccess { graph.say("Added ${it.starred.size} songs to your stars. Lodestar is fetching them.") }
                                            .onFailure { graph.say("Couldn't add those songs. Try again in a moment.") }
                                        graph.library.refreshSoon()
                                        starring = false
                                    }
                                }) else null,
                            )
                            "forgotten" -> SectionTitle("Forgotten favourites", action = "New each day")
                            else -> SectionTitle(section.title ?: "Right now", action = "From your history")
                        }
                        Spacer(Modifier.height(8.dp))
                        Text(
                            when (section.id) {
                                "favourites" -> "Your most played songs from your imported history that aren't in your stars yet. Star one and Lodestar fetches it."
                                "forgotten" -> "Songs you played loads, but not for over a year."
                                else -> "What you play most at this time of the week."
                            },
                            style = Type.small, color = c.muted, modifier = Modifier.padding(horizontal = 20.dp),
                        )
                        Spacer(Modifier.height(6.dp))
                    }
                    looseSongs(graph, list.map { it.loose() }, lib, player, sub = { s -> "${s.artist} · ${why[s.id].orEmpty()}" }, keyPrefix = section.id)
                }
                "similar" -> {
                    val list = section.items.decode<DiscoverArtist>()
                    if (list.isEmpty()) continue
                    item(key = "similar") {
                        Spacer(Modifier.height(32.dp))
                        SectionTitle("Artists like yours")
                        Spacer(Modifier.height(14.dp))
                        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            items(list, key = { it.id }) { a -> Tile(a.picture, a.name, "Like ${a.because}", { go.artist(a.id) }, Modifier.width(132.dp), round = true) }
                        }
                    }
                }
                "charts" -> {
                    val list = section.items.decode<ChartAlbum>()
                    if (list.isEmpty()) continue
                    item(key = "charts") {
                        Spacer(Modifier.height(32.dp))
                        SectionTitle("What's big right now", action = "Albums chart")
                        Spacer(Modifier.height(8.dp))
                    }
                    items(list, key = { "chart" + it.id }) { a -> ChartRow(a) { go.album(a.id) } }
                }
            }
        }
    }
}

@Composable
private fun ChartRow(a: ChartAlbum, onClick: () -> Unit) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().height(76.dp).clickable(onClick = onClick).rowLine(c.line).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("${a.position}", style = Type.heading, color = c.faint, modifier = Modifier.width(36.dp))
        Cover(a.cover, Modifier.size(54.dp), size = 120)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(a.title, style = Type.row, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(a.artist, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
