// Your year in review on the big screen: a run of cards made from a year's Stats, as on the
// website. Cards move on by themselves; right or OK goes on, left goes back, play/pause holds
// a card, Back closes.
package com.aldarbs.lodestar.tv.ui

import android.view.KeyEvent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.data.Milestone
import com.aldarbs.lodestar.data.Stats
import com.aldarbs.lodestar.ui.Ls
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val CARD_MS = 7000L
private val DAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
private fun n(v: Int) = "%,d".format(Locale.UK, v)
private fun nth(v: Int): String {
    val end = if (v % 100 in 11..13) "th" else when (v % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
    return n(v) + end
}
private fun dayOf(ms: Long) = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMMM", Locale.UK))
private fun longDay(iso: String) = runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.UK)) }.getOrDefault(iso)

// A milestone in words, as on the website.
fun milestoneText(m: Milestone): Pair<String, String> = when (m.kind) {
    "first" -> "Met ${m.artist}" to "Your first listen was “${m.title}”, on ${dayOf(m.at)}."
    "artist" -> "${n(m.n)} ${m.artist} listens" to "Reached with “${m.title}” on ${dayOf(m.at)}."
    else -> "Your ${nth(m.n)} listen" to "“${m.title}” by ${m.artist}, on ${dayOf(m.at)}."
}

private fun listener(hour: Int) = when (hour) {
    in 5..8 -> "an early bird" to "Your music starts before most people's coffee."
    in 9..16 -> "a daytime listener" to "Music is what gets you through the day."
    in 17..21 -> "an evening listener" to "You save the best for after work."
    else -> "a night owl" to "The later it gets, the more you play."
}

private class Card(val key: String, val body: @Composable () -> Unit)

@Composable
fun Recap(s: Stats, close: () -> Unit) {
    val c = Ls.colors
    val year = s.period
    val f = s.facts
    val cards = remember(s) { cardsFor(s, year) }
    var at by remember { mutableIntStateOf(0) }
    var paused by remember { mutableStateOf(false) }
    var progress by remember { mutableFloatStateOf(0f) }
    val last = cards.lastIndex
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    // Each card's bar fills over CARD_MS, then the next card comes up.
    LaunchedEffect(at, paused) {
        if (paused || at == last) return@LaunchedEffect
        val start = withFrameMillis { it } - (progress * CARD_MS).toLong()
        while (true) {
            val now = withFrameMillis { it }
            progress = ((now - start).toFloat() / CARD_MS).coerceIn(0f, 1f)
            if (progress >= 1f) { progress = 0f; at = (at + 1).coerceAtMost(last); break }
        }
    }
    fun go(to: Int) { at = to.coerceIn(0, last); progress = 0f }

    Box(
        Modifier.fillMaxSize()
            .background(c.bg)
            .background(Brush.radialGradient(listOf(c.accent.copy(alpha = 0.30f), c.bg.copy(alpha = 0f)), center = androidx.compose.ui.geometry.Offset(260f, 120f), radius = 1100f))
            .focusRequester(focus)
            .onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                if (k.action != KeyEvent.ACTION_UP) return@onPreviewKeyEvent k.keyCode in listOf(KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
                when (k.keyCode) {
                    KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> { if (at == last) close() else go(at + 1); true }
                    KeyEvent.KEYCODE_DPAD_LEFT -> { go(at - 1); true }
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> { paused = !paused; true }
                    else -> false
                }
            }
            .focusable(),
    ) {
        // Progress, one bar a card.
        Row(Modifier.fillMaxWidth().padding(horizontal = 64.dp, vertical = 36.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            cards.forEachIndexed { i, _ ->
                val fill = when { i < at -> 1f; i == at -> if (at == last) 1f else progress; else -> 0f }
                Box(Modifier.weight(1f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(c.ink.copy(alpha = 0.18f))) {
                    Box(Modifier.fillMaxWidth(fill).fillMaxHeight().background(c.ink))
                }
            }
        }
        AnimatedContent(
            targetState = at,
            transitionSpec = { (fadeIn(tween(500)) + slideInVertically(tween(500)) { it / 14 }) togetherWith fadeOut(tween(250, easing = LinearEasing)) },
            modifier = Modifier.align(Alignment.Center),
            label = "recap",
        ) { i ->
            Column(Modifier.widthIn(max = 820.dp).padding(horizontal = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                cards[i].body()
            }
        }
        Text(
            if (paused) "Paused · play/pause carries on" else if (at == last) "OK or Back to close" else "Right for the next · Left to go back",
            style = Body.copy(fontSize = 14.sp), color = c.faint,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 36.dp),
        )
    }
}

@Composable private fun Kicker(text: String) = Text(text.uppercase(Locale.UK), style = BodyStrong.copy(fontSize = 16.sp, letterSpacing = 2.sp), color = Ls.colors.accent)
@Composable private fun Huge(text: String) = Text(text, style = Headline.copy(fontSize = 140.sp, letterSpacing = (-6).sp, lineHeight = 140.sp), color = Ls.colors.ink)
@Composable private fun Big(text: String) = Text(text, style = Headline.copy(fontSize = 52.sp, letterSpacing = (-2).sp, lineHeight = 58.sp), color = Ls.colors.ink, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
@Composable private fun Line(text: String) = Text(text, style = Body.copy(fontSize = 21.sp, lineHeight = 30.sp), color = Ls.colors.soft, textAlign = TextAlign.Center)

@Composable
private fun RankRow(i: Int, picture: String?, round: Boolean, title: String, sub: String?, count: Int) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(c.ink.copy(alpha = 0.05f)).padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("${i + 1}", style = Headline.copy(fontSize = 26.sp), color = c.accent, modifier = Modifier.width(28.dp), textAlign = TextAlign.Center)
        Cover(picture, 52.dp, if (round) CircleShape else RoundedCornerShape(8.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = BodyStrong.copy(fontSize = 20.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = Body.copy(fontSize = 14.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(n(count), style = Body.copy(fontSize = 17.sp), color = c.soft)
    }
}

private fun cardsFor(s: Stats, year: String): List<Card> {
    val t = s.totals
    val f = s.facts
    val out = mutableListOf<Card>()
    out += Card("intro") {
        Kicker("Your year in music"); Huge(year)
        Line("${n(t.listens)} listens, ${n(t.artists)} artists, ${n(t.songs)} songs. Here's how it went.")
    }
    out += Card("time") {
        Kicker("You listened for"); Huge(n(t.minutes / 60))
        val days = if (t.minutes >= 2880) ", or ${n(t.minutes / 1440)} whole days" else ""
        Line("hours$days. About ${n(t.minutes / maxOf(1, f.daysListened))} minutes on every day you pressed play.")
    }
    s.artists.firstOrNull()?.let { a ->
        out += Card("artist") {
            Kicker("Your artist of the year"); Cover(a.picture, 200.dp, CircleShape); Big(a.name)
            Line("${n(a.listens)} listens, ${n(a.minutes / 60)} hours together.")
        }
    }
    s.songs.firstOrNull()?.let { song ->
        out += Card("song") {
            Kicker("Your song of the year"); Cover(song.cover, 210.dp); Big(song.title)
            Line("by ${song.artist}, played ${n(song.listens)} times.")
        }
    }
    if (s.artists.size >= 3) out += Card("artists") {
        Kicker("Top artists")
        s.artists.take(5).forEachIndexed { i, a -> RankRow(i, a.picture, true, a.name, null, a.listens) }
    }
    if (s.songs.size >= 3) out += Card("songs") {
        Kicker("Top songs")
        s.songs.take(5).forEachIndexed { i, x -> RankRow(i, x.cover, false, x.title, x.artist, x.listens) }
    }
    f.topHour?.let { hour ->
        val (who, why) = listener(hour)
        val peak = s.week.withIndex().maxByOrNull { it.value.sum() }?.index
        out += Card("when") {
            Kicker("When you listen"); Big("You're $who")
            Line(why + (peak?.let { " ${DAYS[it]}s were your biggest day of the week." } ?: ""))
        }
    }
    if (f.busiestDay != null || f.streak.days > 1) out += Card("days") {
        Kicker("Big days")
        f.busiestDay?.let { Big("${n(it.listens)} songs"); Line("on ${longDay(it.day)}, your busiest day.") }
        if (f.streak.days > 1) { Spacer(Modifier.size(8.dp)); Line("And a streak of ${n(f.streak.days)} days in a row with music.") }
    }
    if ((f.newArtists ?: 0) > 0 || f.milestones.isNotEmpty()) out += Card("along") {
        Kicker("Along the way")
        if ((f.newArtists ?: 0) > 0) Big("${n(f.newArtists!!)} new artists")
        f.milestones.take(4).forEach { m ->
            val (head, body) = milestoneText(m)
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Ls.colors.ink.copy(alpha = 0.05f)).padding(horizontal = 20.dp, vertical = 12.dp)) {
                Text(head, style = BodyStrong.copy(fontSize = 19.sp), color = Ls.colors.ink)
                Text(body, style = Body.copy(fontSize = 15.sp), color = Ls.colors.soft)
            }
        }
    }
    out += Card("outro") { Kicker("That was"); Huge(year); Line("Thanks for listening.") }
    return out
}
