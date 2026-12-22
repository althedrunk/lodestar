// Search: a letter grid on the left, made for the remote (no fiddly system keyboard), with a mic
// for saying it instead. Results fill in on the right as you type: artists, albums, then songs.
package com.aldarbs.lodestar.tv.ui

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.data.SearchResults
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import kotlinx.coroutines.delay

private val KEYS = "abcdefghijklmnopqrstuvwxyz1234567890".chunked(6)

// Remembered while you look at a result and come back.
private var lastQuery = ""

@Composable
fun SearchScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    var query by rememberSaveable { mutableStateOf(lastQuery) }
    var results by remember { mutableStateOf<SearchResults?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val starred by graph.starred.collectAsStateWithLifecycle()
    val library by graph.library.collectAsStateWithLifecycle()
    val firstKey = remember { FocusRequester() }
    FocusFirst(firstKey, Unit)

    LaunchedEffect(query) {
        lastQuery = query
        val q = query.trim()
        if (q.length < 2) { results = null; problem = null; return@LaunchedEffect }
        delay(350)
        busy = true
        try {
            results = graph.api.search(q)
            problem = null
        } catch (e: ApiError) {
            problem = e.message ?: "Couldn't search just now"
        }
        busy = false
    }

    Row(Modifier.fillMaxSize().padding(ScreenPadding), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
        // The query and the letter grid.
        Column(Modifier.width(376.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Search", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink, modifier = Modifier.padding(bottom = 6.dp))
            Letters(graph, query, { query = it }, "Songs, albums, artists", firstKey, icon = Icons.Search, say = "Say a song, album or artist")
        }

        // Results.
        Box(Modifier.weight(1f)) {
            val r = results
            when {
                problem != null -> Quiet(problem!!, Modifier.padding(top = 60.dp))
                r == null -> Column(Modifier.padding(top = 60.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Find anything", style = Headline.copy(fontSize = 26.sp), color = c.ink)
                    Quiet("Type with the letters, or pick Say it and talk to your remote.")
                    Quiet("Press OK on a song you haven't starred to hear 30 seconds. Hold OK to star it.")
                }
                r.artists.isEmpty() && r.albums.isEmpty() && r.tracks.isEmpty() ->
                    Quiet(if (busy) "Searching…" else "Nothing found for \"${query.trim()}\"", Modifier.padding(top = 60.dp))
                else -> LazyColumn(contentPadding = PaddingValues(top = 52.dp, bottom = 24.dp)) {
                    tileRow("Artists", r.artists.take(12), key = { it.id }, cover = { it.picture }) { a ->
                        Tile(a.picture, a.name, null, size = 132.dp, round = true) { go.artist(a.id) }
                    }
                    tileRow("Albums", r.albums.take(12), key = { it.id }, cover = { it.cover }) { a ->
                        Tile(a.cover, a.title, a.artist, size = 150.dp) { go.album(a.id) }
                    }
                    if (r.tracks.isNotEmpty()) item(key = "songs") { RowTitle("Songs") }
                    items(r.tracks.take(20), key = { "song" + it.id }) { t ->
                        val mine = library.orEmpty().firstOrNull { it.id == t.id && it.ready }
                        SongRow(
                            number = "", title = t.title, sub = listOfNotNull(t.artist, t.album?.title).joinToString(" · "),
                            length = minutes(t.durationS), starred = t.id in starred || t.starred,
                            note = if (mine == null) "Preview" else null,
                            onLongClick = { graph.toggleSong(t.id, t.title) },
                        ) {
                            if (mine != null) {
                                graph.player.playTracks(listOf(mine)); go.player()
                            } else {
                                graph.player.playPreview(LooseSong(t.id, t.title, t.artist, t.durationS, t.album?.cover, t.album?.id, t.album?.title))
                            }
                        }
                    }
                }
            }
        }
    }
}

// What you've typed, the letter grid that types it, and a key to say it instead. Playlists use it
// too, to name one and to look through your stars.
@Composable
fun Letters(graph: TvGraph, text: String, onText: (String) -> Unit, hint: String, first: FocusRequester, icon: ImageVector? = null, say: String) {
    val c = Ls.colors
    val change by rememberUpdatedState(onText)
    val voice = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        if (r.resultCode == Activity.RESULT_OK) {
            r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.let { change(it) }
        }
    }
    fun listen() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, say)
        runCatching { voice.launch(intent) }.onFailure { graph.say("Voice search isn't available on this TV") }
    }
    Row(
        Modifier.fillMaxWidth().height(60.dp).clip(RoundedCornerShape(16.dp)).background(c.surface).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, null, tint = c.muted, modifier = Modifier.padding(end = 12.dp).size(20.dp))
        Text(
            if (text.isEmpty()) hint else text.takeLast(24) + "▏",
            style = Body.copy(fontSize = 20.sp), color = if (text.isEmpty()) c.faint else c.inkHi,
            maxLines = 1, overflow = TextOverflow.Clip, modifier = Modifier.weight(1f),
        )
    }
    Spacer(6.dp)
    for ((r, row) in KEYS.withIndex()) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((i, ch) in row.withIndex()) {
                Key(ch.toString(), Modifier.width(56.dp).let { if (r == 0 && i == 0) it.focusRequester(first) else it }) { onText(text + ch) }
            }
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Key("Space", Modifier.width(120.dp)) { if (text.isNotEmpty() && !text.endsWith(" ")) onText("$text ") }
        Key(null, Modifier.width(56.dp), icon = Icons.Erase, label = "Delete") { onText(text.dropLast(1)) }
        Key("Clear", Modifier.width(184.dp)) { onText("") }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Key("Say it", Modifier.width(376.dp), icon = Icons.Mic) { listen() }
    }
}

@Composable
private fun Spacer(height: Dp) = Box(Modifier.height(height))

// One key on the letter grid.
@Composable
private fun Key(text: String?, modifier: Modifier, icon: ImageVector? = null, label: String? = null, onClick: () -> Unit) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Row(
        modifier.height(48.dp).tvPick(RoundedCornerShape(12.dp), grow = 1.1f, source = source, onClick = onClick)
            .clip(RoundedCornerShape(12.dp)).background(if (focused) c.accent else c.raised),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) Icon(icon, label ?: text, tint = if (focused) c.onAccent else c.ink, modifier = Modifier.size(20.dp))
        if (icon != null && text != null) Box(Modifier.width(10.dp))
        if (text != null) Text(text, style = BodyStrong.copy(fontSize = if (text.length == 1) 20.sp else 16.sp), color = if (focused) c.onAccent else c.ink)
    }
}
