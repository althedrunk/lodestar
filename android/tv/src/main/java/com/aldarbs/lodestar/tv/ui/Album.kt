// Album and artist pages. OK plays (or previews a song you haven't starred); hold OK stars.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.AlbumDetail
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls

@Composable
fun AlbumScreen(graph: TvGraph, go: Go, id: String) {
    val changes by graph.starChanges.collectAsStateWithLifecycle()
    val starred by graph.starred.collectAsStateWithLifecycle()
    val album = rememberLoad(id) { graph.api.album(id) }
    LaunchedEffect(changes) { if (changes > 0) album.reload() }
    when (val s = album.state) {
        Load.Busy -> Quiet("Loading…", Modifier.padding(ScreenPadding))
        is Load.Failed -> Quiet(s.message, Modifier.padding(ScreenPadding))
        is Load.Done -> AlbumPage(graph, go, s.value, starred)
    }
}

@Composable
private fun AlbumPage(graph: TvGraph, go: Go, a: AlbumDetail, starred: Set<String>) {
    val c = Ls.colors
    val ready = a.tracks.filter { it.ready }
    val allStarred = a.tracks.isNotEmpty() && a.tracks.all { it.id in starred || it.starred }
    val first = remember { FocusRequester() }
    FocusFirst(first, a.id)
    Row(Modifier.fillMaxSize().padding(ScreenPadding), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
        Column(Modifier.width(320.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Cover(a.cover, 320.dp, RoundedCornerShape(20.dp))
            Text(a.title, style = Headline.copy(fontSize = 30.sp, lineHeight = 34.sp, letterSpacing = (-1).sp), color = c.ink, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 14.dp))
            Text(a.artist, style = Body.copy(fontSize = 18.sp), color = c.soft)
            val meta = listOfNotNull(a.year?.toString(), a.tracks.size.takeIf { it > 0 }?.let { "$it songs" }, a.durationS?.let { "${it / 60} min" })
            Text(meta.joinToString(" · "), style = Body.copy(fontSize = 15.sp), color = c.muted)
            a.waiting?.note?.let { Text(it, style = Body.copy(fontSize = 15.sp), color = c.warn) }
        }
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(bottom = 18.dp)) {
                if (ready.isNotEmpty()) {
                    PillButton("Play", Modifier.focusRequester(first), filled = true, icon = Icons.Play) { graph.player.playTracks(ready); go.player() }
                    PillButton("Shuffle", icon = Icons.Shuffle) { graph.player.playTracks(ready, shuffle = true); go.player() }
                    PillButton(if (allStarred) "Starred" else "Star album", icon = if (allStarred) Icons.StarFilled else Icons.StarOutline) { graph.toggleAlbum(a) }
                } else {
                    PillButton(if (allStarred) "Starred" else "Star album", Modifier.focusRequester(first), filled = !allStarred, icon = if (allStarred) Icons.StarFilled else Icons.StarOutline) { graph.toggleAlbum(a) }
                }
                a.artistId?.let { artist -> PillButton("Go to artist") { go.artist(artist) } }
            }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(4.dp)) {
                items(a.tracks, key = { it.id }) { t ->
                    SongRow(
                        number = t.number.takeIf { it > 0 }?.toString() ?: "",
                        title = t.title, sub = null, length = minutes(t.durationS),
                        starred = t.id in starred || t.starred,
                        note = when {
                            t.ready -> null
                            t.starred || t.id in starred -> "Finding it"
                            else -> null
                        },
                        onLongClick = { graph.toggleSong(t.id, t.title) },
                    ) { playOrPreview(graph, go, t, ready, a) }
                }
            }
        }
    }
}

private fun playOrPreview(graph: TvGraph, go: Go, t: Track, ready: List<Track>, a: AlbumDetail) {
    when {
        t.ready -> { graph.player.playTracks(ready, startId = t.id); go.player() }
        t.starred -> graph.say("Lodestar is still finding ${t.title}")
        else -> graph.player.playPreview(LooseSong(t.id, t.title, t.artist, t.durationS, a.cover, a.id, a.title))
    }
}

// One song in a list: its number, title, a star if it's yours, its length, and a tick where
// you're choosing songs.
@Composable
fun SongRow(
    number: String, title: String, sub: String?, length: String, starred: Boolean, note: String? = null,
    modifier: Modifier = Modifier, cover: String? = null, showCover: Boolean = false, tick: Boolean? = null,
    onLongClick: () -> Unit, onClick: () -> Unit,
) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Row(
        modifier.fillMaxWidth().height(if (showCover) 68.dp else if (sub != null) 62.dp else 52.dp)
            .tvPick(RoundedCornerShape(14.dp), grow = 1.02f, onLongClick = onLongClick, source = source, onClick = onClick)
            .clip(RoundedCornerShape(14.dp)).background(if (focused) c.raised else c.bg)
            .padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        if (number.isNotEmpty()) Text(number, style = Body.copy(fontSize = 15.sp), color = c.muted, modifier = Modifier.width(26.dp))
        if (showCover) Cover(cover, 48.dp, RoundedCornerShape(8.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = BodyStrong.copy(fontSize = 17.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = Body.copy(fontSize = 14.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (note != null) Text(note, style = Body.copy(fontSize = 14.sp), color = c.muted)
        if (starred) Icon(Icons.StarFilled, "Starred", tint = c.accent, modifier = Modifier.size(18.dp))
        Text(length, style = Body.copy(fontSize = 15.sp), color = c.muted, textAlign = androidx.compose.ui.text.style.TextAlign.End, modifier = Modifier.widthIn(min = 48.dp))
        if (tick != null) PickTick(tick)
    }
}

@Composable
fun ArtistScreen(graph: TvGraph, go: Go, id: String) {
    val c = Ls.colors
    val starred by graph.starred.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val artist = rememberLoad(id) { graph.api.artist(id) }
    val s = artist.state
    if (s !is Load.Done) {
        Quiet(if (s is Load.Failed) s.message else "Loading…", Modifier.padding(ScreenPadding))
        return
    }
    val a = s.value
    val first = remember { FocusRequester() }
    FocusFirst(first, a.id)
    val mine = library.orEmpty().filter { it.ready }.associateBy { it.id }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = ScreenPadding) {
        item {
            Row(Modifier.padding(bottom = 28.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                Cover(a.picture, 140.dp, CircleShape)
                Text(a.name, style = Headline.copy(fontSize = 44.sp, letterSpacing = (-1.6).sp), color = c.ink)
            }
        }
        if (a.top.isNotEmpty()) item { RowTitle("Popular") }
        items(a.top.take(8), key = { "top" + it.id }) { t ->
            val index = a.top.indexOf(t)
            SongRow(
                number = "${index + 1}", title = t.title, sub = t.album?.title, length = minutes(t.durationS),
                starred = t.id in starred, modifier = if (index == 0) Modifier.focusRequester(first) else Modifier,
                onLongClick = { graph.toggleSong(t.id, t.title) },
            ) {
                val track = mine[t.id]
                if (track != null) {
                    graph.player.playTracks(listOf(track)); go.player()
                } else {
                    graph.player.playPreview(LooseSong(t.id, t.title, a.name, t.durationS, t.album?.cover, t.album?.id, t.album?.title))
                }
            }
        }
        item { Box(Modifier.height(28.dp)) }
        a.history?.let { h -> item(key = "you") { YouAnd(a.name, h) } }
        tileRow("Albums", a.albums, key = { it.id }, cover = { it.cover }) { al ->
            Tile(al.cover, al.title, listOfNotNull(al.year?.toString(), al.type?.replaceFirstChar { it.uppercase() }).joinToString(" · ")) { go.album(al.id) }
        }
    }
}

// You and this artist, from your listening history: how much, since when, and milestones.
// Focusable, so the remote stops on it on the way down the page.
@Composable
private fun YouAnd(name: String, h: com.aldarbs.lodestar.data.ArtistHistory) {
    val c = Ls.colors
    val day = java.time.format.DateTimeFormatter.ofPattern("d MMMM yyyy", java.util.Locale.UK)
    fun on(ms: Long) = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).format(day)
    val n = { v: Int -> "%,d".format(java.util.Locale.UK, v) }
    val lines = buildList {
        add("First listen" to "“${h.first.title}”, on ${on(h.first.at)}")
        if (h.top.listens > 1) add("Most played" to "“${h.top.title}”, ${n(h.top.listens)} times")
        h.milestones.takeLast(3).forEach { m -> add("${ordinal(m.n)} listen" to "“${m.title}”, on ${on(m.at)}") }
    }
    Column(Modifier.padding(bottom = 32.dp)) {
        RowTitle("You and $name")
        Row(
            Modifier.fillMaxWidth().tvPick(grow = 1.01f, onClick = {}).clip(RoundedCornerShape(18.dp)).background(c.surface).padding(24.dp),
            horizontalArrangement = Arrangement.spacedBy(40.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(n(h.listens), style = Headline.copy(fontSize = 44.sp, letterSpacing = (-1.5).sp), color = c.accent)
                Text(if (h.listens == 1) "listen" else "listens", style = Body.copy(fontSize = 15.sp), color = c.soft)
                Text(if (h.minutes >= 120) "${n(h.minutes / 60)} hours" else "${h.minutes} minutes", style = BodyStrong.copy(fontSize = 18.sp), color = c.ink)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((head, body) in lines) {
                    Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                        Text(head, style = BodyStrong.copy(fontSize = 17.sp), color = c.ink, modifier = Modifier.width(170.dp))
                        Text(body, style = Body.copy(fontSize = 17.sp), color = c.soft, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

private fun ordinal(v: Int): String {
    val end = if (v % 100 in 11..13) "th" else when (v % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
    return "%,d".format(java.util.Locale.UK, v) + end
}
