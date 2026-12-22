// Letting guests add songs: a code on the TV that friends scan to pick what plays next from
// their own phones, with no account. Opening this screen turns it on; it stays on, with the
// code in the corner of Full screen, until you turn it off here or in Settings (or for 12
// hours). What a guest can do is decided by the server (server/src/guests.ts).
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.data.GuestLink
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import java.text.DateFormat
import java.util.Date

private val TILE = Color(0xFFF3F5F9)

// When the link ends, as a time of day.
fun endsAt(link: GuestLink): String = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(link.expiresAt))

private fun address(graph: TvGraph, link: GuestLink) = graph.store.server.trimEnd('/') + link.path

@Composable
fun GuestScreen(graph: TvGraph, go: Go) {
    val c = Ls.colors
    val link by graph.remote.guests.collectAsStateWithLifecycle()
    var problem by remember { mutableStateOf<String?>(null) }
    // Goes up to ask for a code: once on opening, and again when you press the button.
    var asked by remember { mutableIntStateOf(1) }
    var busy by remember { mutableStateOf(true) }
    val first = remember { FocusRequester() }
    LaunchedEffect(asked) {
        busy = true
        problem = graph.openGuests()
        busy = false
    }
    LaunchedEffect(link != null) { runCatching { first.requestFocus() } }

    Row(
        Modifier.fillMaxSize().padding(horizontal = 112.dp, vertical = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(96.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            Text("Add a song from your phone", style = Headline.copy(fontSize = 52.sp, lineHeight = 56.sp, letterSpacing = (-1.9).sp), color = c.ink)
            Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Step(1, "Point your phone's camera at the code")
                Step(2, "Find a song and tap the plus")
                Step(3, "It plays next, after any songs already added")
            }
            val shown = link
            Text(
                when {
                    shown != null -> "Guests can add songs from your stars and see what's playing. They can't skip, pause or see your account. On until ${endsAt(shown)}."
                    busy -> "Getting a code…"
                    else -> problem ?: "Guests can't add songs right now."
                },
                style = Body.copy(fontSize = 16.sp, lineHeight = 23.sp), color = c.muted,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (shown != null) {
                    PillButton("Full screen", Modifier.focusRequester(first), filled = true, icon = Icons.Expand) { go.fullScreen() }
                    PillButton("Turn off") { graph.closeGuests() }
                } else {
                    PillButton(if (busy) "Getting a code…" else "Let guests add songs", Modifier.focusRequester(first), filled = true) { if (!busy) asked++ }
                }
            }
        }
        link?.let { l ->
            Box(Modifier.size(400.dp).clip(RoundedCornerShape(28.dp)).background(TILE).padding(26.dp)) {
                QrCode(address(graph, l), Modifier.fillMaxSize())
            }
        }
    }
}

// The code in the corner of Full screen while guests are on, big enough to scan from the sofa.
@Composable
fun GuestCorner(graph: TvGraph, modifier: Modifier) {
    val link = graph.remote.guests.collectAsStateWithLifecycle().value ?: return
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(210.dp).clip(RoundedCornerShape(18.dp)).background(TILE).padding(16.dp)) {
            QrCode(address(graph, link), Modifier.fillMaxSize())
        }
        Text("Scan to add a song", style = BodyStrong.copy(fontSize = 16.sp), color = Ls.colors.soft)
    }
}
