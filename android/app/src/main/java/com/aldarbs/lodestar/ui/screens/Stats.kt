// Stats on the phone, as on the website and the TV: how much you've listened and to what, for
// the last 30 days, any year your history covers, or all time; milestones along the way; and,
// for a year, Your year in review (tap the right of the screen to go on, the left to go back).
package com.aldarbs.lodestar.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.Milestone
import com.aldarbs.lodestar.data.Stats
import com.aldarbs.lodestar.ui.Cover
import com.aldarbs.lodestar.ui.Go
import com.aldarbs.lodestar.ui.IconButton
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Loading
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Problem
import com.aldarbs.lodestar.ui.SectionTitle
import com.aldarbs.lodestar.ui.Tile
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.rememberLoad
import com.aldarbs.lodestar.ui.rowLine
import java.time.Instant
import java.time.LocalDate
import java.time.Year
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun n(v: Int) = "%,d".format(Locale.UK, v)
private fun nth(v: Int) = n(v) + if (v % 100 in 11..13) "th" else when (v % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
private fun dayOf(ms: Long) = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.UK))
private fun longDay(iso: String) = runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.UK)) }.getOrDefault(iso)
private val DAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

private fun milestoneText(m: Milestone): Pair<String, String> = when (m.kind) {
    "first" -> "Met ${m.artist}" to "Your first listen was “${m.title}”, on ${dayOf(m.at)}."
    "artist" -> "${n(m.n)} ${m.artist} listens" to "Reached with “${m.title}” on ${dayOf(m.at)}."
    else -> "Your ${nth(m.n)} listen" to "“${m.title}” by ${m.artist}, on ${dayOf(m.at)}."
}

@Composable
fun StatsScreen(graph: Graph, go: Go) {
    val c = Ls.colors
    var period by rememberSaveable { mutableStateOf("year") }
    var years by rememberSaveable { mutableStateOf(listOf(Year.now().value)) }
    var recap by remember { mutableStateOf<Stats?>(null) }
    val zone = remember { ZoneId.systemDefault().id }
    val load = rememberLoad(period) { graph.api.stats(period, zone) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    LaunchedEffect(load.data) {
        val d = load.data ?: return@LaunchedEffect
        if (d.years.isNotEmpty()) years = d.years
        // Nothing this year yet, but older history: show all of it rather than an empty page.
        if (period == "year" && d.totals.listens == 0 && d.years.isNotEmpty()) period = "all"
    }
    val thisYear = Year.now().value
    val periods = listOf("30d" to "Last 30 days") + years.map { (if (it == thisYear) "year" else "$it") to "$it" } + ("all" to "All time")

    Box(Modifier.fillMaxSize()) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = top + 8.dp, bottom = 32.dp)) {
        item { IconButton(Icons.Back, "Back", { go.back() }, tint = c.ink, modifier = Modifier.padding(start = 8.dp)) }
        item {
            Text("Stats", style = Type.title, color = c.ink, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                items(periods, key = { it.first }) { (id, label) ->
                    val on = id == period
                    Text(
                        label, style = Type.bodyStrong, color = if (on) c.onAccent else c.ink,
                        modifier = Modifier.clip(RoundedCornerShape(50)).background(if (on) c.accent else c.raised).clickable { period = id }.padding(horizontal = 14.dp, vertical = 8.dp),
                    )
                }
            }
        }
        val s = load.data
        if (s == null) {
            item { if (load.error != null) Problem("Couldn't load your stats.", load.reload) else Loading("Adding it all up") }
            return@LazyColumn
        }
        if (s.totals.listens == 0) {
            item { Text("Nothing here yet. Play something, or import your history on the website.", style = Type.body, color = c.muted, modifier = Modifier.padding(20.dp)) }
            return@LazyColumn
        }
        item {
            val hours = s.totals.minutes / 60
            Column(Modifier.padding(horizontal = 20.dp, vertical = 14.dp)) {
                Text("You listened to", style = Type.small, color = c.muted)
                Text(if (hours >= 2) "${n(hours)} hours" else "${n(s.totals.minutes)} minutes", style = Type.display.copy(fontSize = 44.sp, lineHeight = 48.sp), color = c.accent)
                Text("of music ${if (s.period == "30d") "in the last 30 days" else if (s.period == "all") "all time" else "in ${s.period}"}.", style = Type.small, color = c.muted)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for ((value, label) in listOf(n(s.totals.listens) to "listens", n(s.totals.artists) to "artists", n(s.facts.daysListened) to "days")) {
                        Column(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(c.surface).border(1.dp, c.line, RoundedCornerShape(14.dp)).padding(12.dp)) {
                            Text(value, style = Type.heading, color = c.ink)
                            Text(label, style = Type.small, color = c.muted)
                        }
                    }
                }
                if (Regex("""\d{4}""").matches(s.period) && s.totals.listens >= 50) {
                    Spacer(Modifier.height(16.dp))
                    LsButton("Your ${s.period} in review", { recap = s }, Modifier.fillMaxWidth(), icon = Icons.Play)
                }
            }
        }
        if (s.artists.isNotEmpty()) item {
            Spacer(Modifier.height(18.dp)); SectionTitle("Top artists"); Spacer(Modifier.height(12.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                items(s.artists, key = { it.name }) { a -> Tile(a.picture, a.name, "${n(a.listens)} plays", { a.id?.let(go::artist) }, Modifier.width(112.dp), round = true) }
            }
        }
        if (s.songs.isNotEmpty()) {
            item { Spacer(Modifier.height(24.dp)); SectionTitle("Top songs"); Spacer(Modifier.height(6.dp)) }
            itemsIndexed(s.songs, key = { _, t -> "s" + t.artist + t.title }) { i, t ->
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = t.albumId != null) { t.albumId?.let(go::album) }.rowLine(c.line).padding(horizontal = 20.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("${i + 1}", style = Type.bodyStrong, color = c.faint, modifier = Modifier.width(28.dp))
                    Cover(t.cover, Modifier.size(44.dp), size = 120)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(t.title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(t.artist, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text(n(t.listens), style = Type.small, color = c.soft)
                }
            }
        }
        if (s.albums.isNotEmpty()) item {
            Spacer(Modifier.height(24.dp)); SectionTitle("Top albums"); Spacer(Modifier.height(12.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                items(s.albums, key = { it.artist + it.title }) { a -> Tile(a.cover, a.title, "${a.artist} · ${n(a.listens)}", { a.id?.let(go::album) }, Modifier.width(132.dp)) }
            }
        }
        val notes = buildList {
            if (s.facts.streak.days > 1) add("${n(s.facts.streak.days)} days" to "Your longest run of listening every day.")
            s.facts.busiestDay?.let { add("${n(it.listens)} songs" to "On ${longDay(it.day)}, your busiest day.") }
            s.facts.newArtists?.takeIf { it > 0 }?.let { add("${n(it)} new artists" to "Artists you heard for the first time.") }
            s.facts.milestones.forEach { add(milestoneText(it)) }
        }
        if (notes.isNotEmpty()) {
            item { Spacer(Modifier.height(24.dp)); SectionTitle("Notes and milestones"); Spacer(Modifier.height(6.dp)) }
            items(notes, key = { "n" + it.first + it.second }) { (head, body) ->
                Column(Modifier.fillMaxWidth().rowLine(c.line).padding(horizontal = 20.dp, vertical = 10.dp)) {
                    Text(head, style = Type.bodyStrong, color = c.ink)
                    Text(body, style = Type.small, color = c.muted)
                }
            }
        }
    }
    recap?.let { r -> Recap(r) { recap = null } }
    }
}

private class Card(val key: String, val body: @Composable () -> Unit)

// Your year in review, full screen over Stats.
@Composable
private fun Recap(s: Stats, close: () -> Unit) {
    val c = Ls.colors
    val cards = remember(s) { cardsFor(s) }
    var at by remember { mutableIntStateOf(0) }
    var progress by remember { mutableFloatStateOf(0f) }
    val last = cards.lastIndex
    BackHandler(onBack = close)
    LaunchedEffect(at) {
        progress = 0f
        if (at == last) return@LaunchedEffect
        val start = withFrameMillis { it }
        while (true) {
            val now = withFrameMillis { it }
            progress = ((now - start) / 6500f).coerceIn(0f, 1f)
            if (progress >= 1f) { at = (at + 1).coerceAtMost(last); break }
        }
    }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    BoxWithConstraints(
        Modifier.fillMaxSize().background(c.bg)
            .background(Brush.radialGradient(listOf(c.accent.copy(alpha = 0.32f), c.bg.copy(alpha = 0f)), center = Offset(120f, 260f), radius = 1300f)),
    ) {
        val width = constraints.maxWidth.toFloat()
        Box(Modifier.fillMaxSize().pointerInput(last) {
            detectTapGestures { p -> if (p.x < width * 0.3f) at = (at - 1).coerceAtLeast(0) else if (at == last) close() else at += 1 }
        })
        Row(Modifier.fillMaxWidth().padding(top = top + 12.dp, start = 16.dp, end = 16.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            cards.forEachIndexed { i, _ ->
                val fill = when { i < at -> 1f; i == at -> if (at == last) 1f else progress; else -> 0f }
                Box(Modifier.weight(1f).height(3.dp).clip(RoundedCornerShape(2.dp)).background(c.ink.copy(alpha = 0.2f))) {
                    Box(Modifier.fillMaxWidth(fill).fillMaxHeight().background(c.ink))
                }
            }
        }
        IconButton(Icons.Close, "Close", close, tint = c.ink, modifier = Modifier.align(Alignment.TopEnd).padding(top = top + 24.dp, end = 8.dp))
        AnimatedContent(
            targetState = at,
            transitionSpec = { (fadeIn(tween(450)) + slideInVertically(tween(450)) { it / 16 }) togetherWith fadeOut(tween(200)) },
            modifier = Modifier.align(Alignment.Center).padding(bottom = bottom),
            label = "recap",
        ) { i ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                cards[i].body()
            }
        }
    }
}

@Composable private fun Kicker(text: String) = Text(text.uppercase(Locale.UK), style = Type.small.copy(letterSpacing = 1.6.sp), color = Ls.colors.accent)
@Composable private fun Huge(text: String) = Text(text, style = Type.display.copy(fontSize = 92.sp, lineHeight = 94.sp, letterSpacing = (-4).sp), color = Ls.colors.ink)
@Composable private fun Big(text: String) = Text(text, style = Type.display.copy(fontSize = 36.sp, lineHeight = 40.sp), color = Ls.colors.ink, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
@Composable private fun Line(text: String) = Text(text, style = Type.body.copy(fontSize = 17.sp, lineHeight = 24.sp), color = Ls.colors.soft, textAlign = TextAlign.Center)

@Composable
private fun RankRow(i: Int, picture: String?, round: Boolean, title: String, sub: String?, count: Int) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.ink.copy(alpha = 0.05f)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("${i + 1}", style = Type.heading, color = c.accent, modifier = Modifier.width(22.dp), textAlign = TextAlign.Center)
        Cover(picture, Modifier.size(44.dp), size = 120, round = round)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(n(count), style = Type.small, color = c.soft)
    }
}

private fun cardsFor(s: Stats): List<Card> {
    val t = s.totals
    val f = s.facts
    val year = s.period
    val out = mutableListOf<Card>()
    out += Card("intro") { Kicker("Your year in music"); Huge(year); Line("${n(t.listens)} listens, ${n(t.artists)} artists, ${n(t.songs)} songs. Here's how it went.") }
    out += Card("time") {
        Kicker("You listened for"); Huge(n(t.minutes / 60))
        Line("hours${if (t.minutes >= 2880) ", or ${n(t.minutes / 1440)} whole days" else ""}. About ${n(t.minutes / maxOf(1, f.daysListened))} minutes on every day you pressed play.")
    }
    s.artists.firstOrNull()?.let { a ->
        out += Card("artist") { Kicker("Your artist of the year"); Cover(a.picture, Modifier.size(180.dp), size = 500, round = true); Big(a.name); Line("${n(a.listens)} listens, ${n(a.minutes / 60)} hours together.") }
    }
    s.songs.firstOrNull()?.let { x ->
        out += Card("song") { Kicker("Your song of the year"); Cover(x.cover, Modifier.size(200.dp), size = 500, corner = 12.dp); Big(x.title); Line("by ${x.artist}, played ${n(x.listens)} times.") }
    }
    if (s.artists.size >= 3) out += Card("artists") { Kicker("Top artists"); s.artists.take(5).forEachIndexed { i, a -> RankRow(i, a.picture, true, a.name, null, a.listens) } }
    if (s.songs.size >= 3) out += Card("songs") { Kicker("Top songs"); s.songs.take(5).forEachIndexed { i, x -> RankRow(i, x.cover, false, x.title, x.artist, x.listens) } }
    f.topHour?.let { hour ->
        val (who, why) = when (hour) {
            in 5..8 -> "an early bird" to "Your music starts before most people's coffee."
            in 9..16 -> "a daytime listener" to "Music is what gets you through the day."
            in 17..21 -> "an evening listener" to "You save the best for after work."
            else -> "a night owl" to "The later it gets, the more you play."
        }
        val peak = s.week.withIndex().maxByOrNull { it.value.sum() }?.index
        out += Card("when") { Kicker("When you listen"); Big("You're $who"); Line(why + (peak?.let { " ${DAYS[it]}s were your biggest day of the week." } ?: "")) }
    }
    if (f.busiestDay != null || f.streak.days > 1) out += Card("days") {
        Kicker("Big days")
        f.busiestDay?.let { Big("${n(it.listens)} songs"); Line("on ${longDay(it.day)}, your busiest day.") }
        if (f.streak.days > 1) Line("And a streak of ${n(f.streak.days)} days in a row with music.")
    }
    if ((f.newArtists ?: 0) > 0 || f.milestones.isNotEmpty()) out += Card("along") {
        Kicker("Along the way")
        if ((f.newArtists ?: 0) > 0) Big("${n(f.newArtists!!)} new artists")
        f.milestones.take(4).forEach { m ->
            val (head, body) = milestoneText(m)
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ls.colors.ink.copy(alpha = 0.05f)).padding(horizontal = 14.dp, vertical = 10.dp)) {
                Text(head, style = Type.bodyStrong, color = Ls.colors.ink)
                Text(body, style = Type.small, color = Ls.colors.soft)
            }
        }
    }
    out += Card("outro") { Kicker("That was"); Huge(year); Line("Thanks for listening. Tap to close.") }
    return out
}
