// Discover: new music picked from what you star and play, as on the phone and the website. New
// releases from your artists, songs picked for you (OK hears 30 seconds, hold OK stars), artists
// like yours, and the albums chart. With listening history imported: songs you loved elsewhere
// (with Star all), what you play at this time of the week, and forgotten favourites. Those play
// in full when they're in your stars, and as a 30-second preview when not.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.clip
import com.aldarbs.lodestar.ui.Icons
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.ChartAlbum
import com.aldarbs.lodestar.data.DiscoverArtist
import com.aldarbs.lodestar.data.DiscoverRelease
import com.aldarbs.lodestar.data.DiscoverSong
import com.aldarbs.lodestar.data.HistorySong
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.json
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Ls
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

private inline fun <reified T> JsonArray.decode(): List<T> = mapNotNull { runCatching { json.decodeFromJsonElement<T>(it) }.getOrNull() }

private fun released(day: String): String {
    val date = runCatching { LocalDate.parse(day.take(10)) }.getOrNull() ?: return ""
    val days = ChronoUnit.DAYS.between(date, LocalDate.now())
    return when {
        days <= 0 -> "Out today"
        days == 1L -> "Yesterday"
        days < 7 -> "$days days ago"
        days < 28 -> (days / 7.0).let { Math.round(it) }.let { "$it week${if (it == 1L) "" else "s"} ago" }
        else -> date.format(DateTimeFormatter.ofPattern("d MMM", Locale.UK))
    }
}

@Composable
fun DiscoverScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    val starred by graph.starred.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val ready = library.orEmpty().filter { it.ready }.associateBy { it.id }
    // A history song: in full from your stars when it's ready, otherwise 30 seconds of it.
    fun play(list: List<HistorySong>, song: HistorySong) {
        val mine = list.mapNotNull { ready[it.id] }
        if (song.id in ready) { graph.player.playTracks(mine, startId = song.id); go.player() }
        else graph.player.playPreview(song.loose())
    }
    val discover = rememberLoad(Unit) { graph.api.discover() }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = ScreenPadding) {
        item {
            Row(Modifier.fillMaxWidth().padding(bottom = 24.dp), verticalAlignment = Alignment.Bottom) {
                Text("Discover", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink, modifier = Modifier.weight(1f))
                Quiet("Picked from what you star and play, fresh each day")
            }
        }
        when (val s = discover.state) {
            Load.Busy -> item { Quiet("Picking music for you…") }
            is Load.Failed -> item {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Quiet("Couldn't put Discover together just now.")
                    PillButton("Try again") { discover.reload() }
                }
            }
            is Load.Done -> {
                val data = s.value
                if (data.sections.isEmpty()) item { Quiet("Every Discover section is switched off. Turn some back on in Settings on the website.") }
                for (section in data.sections) {
                    when (section.id) {
                        "new" -> tileRow("New from your artists", section.items.decode<DiscoverRelease>(), key = { it.id }, cover = { it.cover }) { r ->
                            Tile(r.cover, r.title, listOf(r.artist, released(r.released)).filter { it.isNotEmpty() }.joinToString(" · ")) { go.album(r.id) }
                        }
                        "picks" -> tileRow("Songs picked for you", section.items.decode<DiscoverSong>(), key = { it.id }, cover = { it.album?.cover }) { t ->
                            Tile(
                                t.album?.cover, t.title, t.artist, starred = t.id in starred,
                                onLongClick = { graph.toggleSong(t.id, t.title) },
                            ) { graph.player.playPreview(LooseSong(t.id, t.title, t.artist, t.durationS, t.album?.cover, t.album?.id, t.album?.title)) }
                        }
                        "favourites", "moment", "forgotten" -> {
                            val list = section.items.decode<HistorySong>()
                            val title = when (section.id) {
                                "favourites" -> "Loved elsewhere"
                                "forgotten" -> "Forgotten favourites"
                                else -> section.title ?: "Right now"
                            }
                            // Loved elsewhere starts with Star all, for the ones not starred yet.
                            val left = if (section.id == "favourites") list.filter { it.id !in starred } else emptyList()
                            val row: List<Any> = (if (left.size > 1) listOf<Any>(StarAll(left.map { it.id })) else emptyList()) + list
                            tileRow(title, row, key = { if (it is HistorySong) section.id + it.id else section.id + "all" }, cover = { (it as? HistorySong)?.album?.cover }) { x ->
                                when (x) {
                                    is StarAll -> StarAllTile(x.ids.size) { graph.starAll(x.ids) }
                                    is HistorySong -> Tile(
                                        x.album?.cover, x.title, "${x.artist} · ${x.because}", starred = x.id in starred,
                                        onLongClick = { graph.toggleSong(x.id, x.title) },
                                    ) { play(list, x) }
                                }
                            }
                        }
                        "similar" -> tileRow("Artists like yours", section.items.decode<DiscoverArtist>(), key = { it.id }, cover = { it.picture }) { a ->
                            Tile(a.picture, a.name, a.because.takeIf { it.isNotEmpty() }?.let { "Like $it" }, size = 140.dp, round = true) { go.artist(a.id) }
                        }
                        "charts" -> tileRow("What's big right now", section.items.decode<ChartAlbum>(), key = { "chart" + it.id }, cover = { it.cover }) { a ->
                            Tile(a.cover, "${a.position}. ${a.title}", a.artist) { go.album(a.id) }
                        }
                    }
                }
            }
        }
    }
}

private class StarAll(val ids: List<String>)

// The first tile of Loved elsewhere: a star, and how many songs it adds.
@Composable
private fun StarAllTile(count: Int, onClick: () -> Unit) {
    val c = Ls.colors
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.width(160.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            Modifier.tvPick(shape, grow = 1.08f, onClick = onClick).size(160.dp).clip(shape).background(c.accent.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.StarFilled, null, tint = c.accent, modifier = Modifier.size(44.dp)) }
        Text("Star all $count", style = BodyStrong.copy(fontSize = 15.sp), color = c.ink, maxLines = 1)
        Text("Lodestar fetches them", style = Body.copy(fontSize = 13.sp), color = c.muted, maxLines = 1)
    }
}
