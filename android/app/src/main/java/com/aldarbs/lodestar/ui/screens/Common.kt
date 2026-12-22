// Pieces shared by several screens.
package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.LibraryState
import com.aldarbs.lodestar.data.LooseSong
import com.aldarbs.lodestar.playback.PlayerUi
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.SongRow
import com.aldarbs.lodestar.ui.Type
import com.aldarbs.lodestar.ui.statusNote
import java.util.Calendar

fun greeting(): String {
    val h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    return when {
        h < 5 -> "Good evening"
        h < 12 -> "Good morning"
        h < 18 -> "Good afternoon"
        else -> "Good evening"
    }
}

fun firstName(name: String?) = name?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.takeIf { it.isNotEmpty() }

// Songs that may not be yours yet: ready ones play, the rest play a 30-second preview.
fun LazyListScope.looseSongs(
    graph: Graph,
    songs: List<LooseSong>,
    lib: LibraryState,
    player: PlayerUi,
    rank: Boolean = false,
    sub: (LooseSong) -> String = { s -> listOfNotNull(s.artist, s.albumTitle).joinToString(" · ") },
    // Tells apart the same song in two lists on one page.
    keyPrefix: String = "song",
) {
    val playable = songs.mapNotNull { s -> lib.known(s.id)?.takeIf { it.ready && s.id in lib.starred } }
    songs.forEachIndexed { i, s ->
        item(key = "$keyPrefix-${s.id}-$i") {
            val known = lib.known(s.id)
            val starred = s.id in lib.starred
            val ready = known != null && starred && known.ready
            val current = player.current?.id == s.id
            val previewing = current && player.preview
            val note = when {
                !starred -> ""
                known != null -> statusNote(known.copy(starred = true))
                else -> "Getting ready"
            }
            SongRow(
                title = s.title, sub = sub(s), cover = s.cover, durationS = s.durationS, starred = starred, ready = ready,
                current = current, playing = player.playing, previewing = previewing,
                previewDone = if (previewing && player.durationMs > 0) player.positionMs.toFloat() / player.durationMs else 0f,
                note = note, busy = known?.state == "finding" || (starred && known == null),
                onPress = {
                    when {
                        current -> graph.player.toggle()
                        ready -> graph.player.playTracks(playable, s.id)
                        else -> graph.player.playPreview(s)
                    }
                },
                onStar = { graph.library.setTrackStar(s.id, !starred, if (starred) null else s.title) },
                rank = if (rank) i + 1 else null,
            )
        }
    }
}

@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    password: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Next,
    onDone: () -> Unit = {},
) {
    val c = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = Type.body.copy(color = c.ink),
        cursorBrush = SolidColor(c.accent),
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = imeAction, autoCorrectEnabled = false),
        keyboardActions = KeyboardActions(onDone = { onDone() }, onGo = { onDone() }, onSearch = { onDone() }),
        modifier = modifier.fillMaxWidth().height(50.dp).clip(shape).background(c.surface).border(1.dp, c.lineStrong, shape),
        decorationBox = { inner ->
            Box(Modifier.padding(horizontal = 16.dp), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) Text(placeholder, style = Type.body, color = c.faint)
                inner()
            }
        },
    )
}
