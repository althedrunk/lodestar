// The sleep timer on the phone: the moon button in the player, and the list it opens. It works
// the same for music playing here and on a TV (RemotePlayer.kt), where the TV keeps the time.
package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.aldarbs.lodestar.playback.Sleep
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Type
import kotlinx.coroutines.delay

// What the timer is set to, the same way for here and the TV: "song", "album", a number of
// minutes, or null for off. endsAt: when a minutes timer runs out, on this phone's clock.
data class SleepSetting(val choice: String?, val endsAt: Long? = null)

fun Sleep?.asSetting(): SleepSetting = when (this) {
    is Sleep.After -> SleepSetting(minutes.toString(), endsAt)
    Sleep.EndOfSong -> SleepSetting("song")
    Sleep.EndOfAlbum -> SleepSetting("album")
    null -> SleepSetting(null)
}

fun sleepFrom(choice: String?): Sleep? = when (choice) {
    "song" -> Sleep.EndOfSong
    "album" -> Sleep.EndOfAlbum
    null, "off" -> null
    else -> choice.toIntOrNull()?.let { Sleep.After(it, android.os.SystemClock.elapsedRealtime() + it * 60_000L) }
}

private val CHOICES = listOf("15" to "15 minutes", "30" to "30 minutes", "45" to "45 minutes", "60" to "1 hour", "song" to "End of this song", "album" to "End of this album")

// "Stops in 23 min", or null with the timer off. Counts down while shown.
@Composable
fun sleepLabel(s: SleepSetting): String? {
    var clock by remember { mutableLongStateOf(android.os.SystemClock.elapsedRealtime()) }
    LaunchedEffect(s.endsAt) {
        while (s.endsAt != null) { clock = android.os.SystemClock.elapsedRealtime(); delay(5_000) }
    }
    return when (s.choice) {
        null -> null
        "song" -> "Stops after this song"
        "album" -> "Stops at the end of the album"
        else -> {
            val left = (((s.endsAt ?: clock) - clock) / 60_000.0).let { Math.ceil(it).toInt() }.coerceAtLeast(1)
            if (left >= 60) "Stops in 1 hr" else "Stops in $left min"
        }
    }
}

@Composable
fun SleepSheet(current: SleepSetting, where: String?, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    val c = Ls.colors
    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(c.surface).padding(horizontal = 16.dp, vertical = 22.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("Sleep timer", style = Type.heading, color = c.ink, modifier = Modifier.padding(horizontal = 8.dp))
            Text(
                sleepLabel(current)?.let { if (where != null) "$it on $where" else it } ?: "Music fades out and stops${if (where != null) " on $where" else ""}.",
                style = Type.small, color = c.muted, modifier = Modifier.padding(start = 8.dp, end = 8.dp, bottom = 10.dp),
            )
            for ((value, label) in CHOICES) Option(label, current.choice == value) { onPick(value); onDismiss() }
            if (current.choice != null) Option("Turn off", false) { onPick(null); onDismiss() }
        }
    }
}

@Composable
private fun Option(label: String, on: Boolean, onClick: () -> Unit) {
    val c = Ls.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (on) c.raised else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = Type.bodyStrong, color = if (on) c.accent else c.ink, modifier = Modifier.weight(1f))
        if (on) {
            Spacer(Modifier.width(8.dp))
            Icon(Icons.Tick, "Chosen", tint = c.accent, modifier = Modifier.size(18.dp))
        }
    }
}
