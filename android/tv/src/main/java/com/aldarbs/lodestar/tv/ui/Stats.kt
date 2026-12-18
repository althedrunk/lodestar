// Stats: how much you've listened, and to what, over the last 30 days, any year your history
// covers, or all time. A year has its own review (Recap.kt), and milestones along the way.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.data.Stats
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Ls
import java.time.ZoneId
import java.util.Locale


@Composable
fun StatsScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    var period by rememberSaveable { mutableStateOf("30d") }
    val zone = remember { ZoneId.systemDefault().id }
    val stats = rememberLoad(period) { graph.api.stats(period, zone) }
    // The years with listening, from the last answer, newest first (five at most, to fit).
    var years by rememberSaveable { mutableStateOf(listOf(java.time.Year.now().value)) }
    LaunchedEffect(stats.state) { (stats.state as? Load.Done)?.value?.years?.takeIf { it.isNotEmpty() }?.let { years = it } }
    val thisYear = java.time.Year.now().value
    val periods = listOf("30d" to "Last 30 days") + years.take(5).map { (if (it == thisYear) "year" else "$it") to "$it" } + ("all" to "All time")
    val first = remember { FocusRequester() }
    FocusFirst(first, Unit)

    LazyColumn(Modifier.fillMaxSize(), contentPadding = ScreenPadding) {
        item {
            Row(Modifier.fillMaxWidth().padding(bottom = 22.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Stats", style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1.2).sp), color = c.ink, modifier = Modifier.weight(1f))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for ((id, label) in periods) {
                        PillButton(label, if (id == "30d") Modifier.focusRequester(first) else Modifier, filled = id == period) { period = id }
                    }
                }
            }
        }
        when (val s = stats.state) {
            Load.Busy -> item { Quiet("Adding it up…") }
            is Load.Failed -> item { Quiet(s.message) }
            is Load.Done -> statsBody(s.value, go)
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.statsBody(s: Stats, go: Go) {
    if (s.totals.listens == 0) {
        item { Quiet("No listening in this stretch yet. Play something and it'll show up here.") }
        return
    }
    item(key = "totals") {
        Row(Modifier.fillMaxWidth().padding(bottom = 32.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            val hours = s.totals.minutes / 60.0
            Figure(if (hours >= 10) "%,d".format(Locale.UK, hours.toInt()) else "%.1f".format(Locale.UK, hours), "hours listened", Modifier.weight(1f))
            Figure("%,d".format(Locale.UK, s.totals.listens), "songs played", Modifier.weight(1f))
            Figure("%,d".format(Locale.UK, s.totals.artists), "artists", Modifier.weight(1f))
            Figure("${s.facts.daysListened}", "days with music", Modifier.weight(1f))
            Figure("${s.facts.streak.days}", if (s.facts.streak.days == 1) "day best streak" else "days best streak", Modifier.weight(1f))
        }
    }
    if (Regex("""\d{4}""").matches(s.period) && s.totals.listens >= 50) item(key = "recap") {
        PillButton("Your ${s.period} in review", Modifier.padding(bottom = 32.dp), filled = true, icon = com.aldarbs.lodestar.ui.Icons.Play) { go.recap(s) }
    }
    tileRow("Top artists", s.artists, key = { "a" + it.name }, cover = { it.picture }) { a ->
        Tile(a.picture, a.name, plays(a.listens), size = 132.dp, round = true) { a.id?.let(go.artist) }
    }
    tileRow("Top albums", s.albums, key = { "al" + it.title + it.artist }, cover = { it.cover }) { a ->
        Tile(a.cover, a.title, "${a.artist} · ${plays(a.listens)}") { a.id?.let(go.album) }
    }
    if (s.songs.isNotEmpty()) item(key = "songs") { RowTitle("Top songs") }
    items(s.songs, key = { "s" + it.title + it.artist }) { t ->
        val i = s.songs.indexOf(t)
        SongRow(
            number = "${i + 1}", title = t.title, sub = t.artist, length = plays(t.listens), starred = false,
            onLongClick = {},
        ) { t.albumId?.let(go.album) }
    }
    if (s.facts.milestones.isNotEmpty()) {
        item(key = "marks") { RowTitle("Milestones", Modifier.padding(top = 28.dp)) }
        items(s.facts.milestones, key = { "m" + it.kind + it.n + it.artist }) { m ->
            val (head, body) = milestoneText(m)
            // Focusable, so the remote can scroll down to them.
            Row(Modifier.fillMaxWidth().tvPick(grow = 1.01f, onClick = {}).padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                Text(head, style = BodyStrong.copy(fontSize = 18.sp), color = Ls.colors.ink, modifier = Modifier.width(320.dp))
                Text(body, style = Body.copy(fontSize = 17.sp), color = Ls.colors.soft)
            }
        }
    }
}

private fun plays(n: Int) = if (n == 1) "1 play" else "%,d plays".format(Locale.UK, n)

@Composable
private fun Figure(value: String, label: String, modifier: Modifier) {
    val c = Ls.colors
    Column(modifier.clip(RoundedCornerShape(18.dp)).background(c.surface).padding(horizontal = 20.dp, vertical = 18.dp)) {
        Text(value, style = Headline.copy(fontSize = 34.sp, letterSpacing = (-1).sp), color = c.accent)
        Text(label, style = Body.copy(fontSize = 15.sp), color = c.soft)
    }
}
