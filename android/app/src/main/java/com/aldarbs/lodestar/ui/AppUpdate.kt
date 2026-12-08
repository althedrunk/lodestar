// The app update card used on Home and in Settings. Updates come from the owner's own
// Lodestar server, so this stays clear and useful without looking like a store banner.
package com.aldarbs.lodestar.ui

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.BuildConfig
import com.aldarbs.lodestar.Graph

@Composable
fun AppUpdateCard(
    graph: Graph,
    activity: Activity?,
    modifier: Modifier = Modifier,
    expanded: Boolean = false,
    checking: Boolean = false,
    onCheck: (() -> Unit)? = null,
) {
    val c = Ls.colors
    val release by graph.updater.available.collectAsStateWithLifecycle()
    val progress by graph.updater.progress.collectAsStateWithLifecycle()
    if (!expanded && release == null) return

    val shape = RoundedCornerShape(if (expanded) 16.dp else 12.dp)
    val percent = ((progress ?: 0f) * 100).toInt().coerceIn(0, 100)
    Column(
        modifier.fillMaxWidth().clip(shape).background(c.surface)
            .border(1.dp, if (release != null) c.accent.copy(alpha = 0.32f) else c.line, shape),
    ) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(if (release != null) c.accent else c.line))
        if (!expanded) {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Mark, null, tint = c.accent, modifier = Modifier.size(21.dp))
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("Update ready", style = Type.small, color = c.accent)
                    Text("Lodestar ${release?.versionName.orEmpty()}", style = Type.bodyStrong, color = c.ink)
                    Text(
                        progress?.let { "Downloading · $percent%" } ?: "A new version is ready to install.",
                        style = Type.small, color = c.muted,
                    )
                }
                Spacer(Modifier.width(12.dp))
                LsButton(
                    if (progress != null) "$percent%" else "Install",
                    { activity?.let(graph.updater::install) },
                    enabled = progress == null && activity != null,
                )
            }
        } else {
            Column(Modifier.padding(20.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Mark, null, tint = if (release != null) c.accent else c.dim, modifier = Modifier.size(24.dp))
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text("Lodestar", style = Type.heading, color = c.ink)
                        Text("Current version ${BuildConfig.VERSION_NAME}", style = Type.small, color = c.muted)
                    }
                }
                Spacer(Modifier.height(18.dp))
                Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
                Spacer(Modifier.height(18.dp))
                Text(
                    when {
                        progress != null -> "Downloading your update"
                        release != null -> "Version ${release?.versionName} is ready"
                        checking -> "Looking for an update"
                        else -> "Updates from your Lodestar server"
                    },
                    style = Type.bodyStrong, color = c.ink,
                )
                Spacer(Modifier.height(5.dp))
                Text(
                    when {
                        progress != null -> "$percent% complete. Android will ask you to install it when the download finishes."
                        release != null -> "Download it here, then Android will ask you to confirm the installation."
                        checking -> "This should only take a moment."
                        else -> "Check whenever you want. Lodestar also looks automatically when the app opens."
                    },
                    style = Type.small, color = c.muted,
                )
                if (progress != null) {
                    Spacer(Modifier.height(14.dp))
                    Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(c.lineStrong)) {
                        Box(Modifier.fillMaxWidth((progress ?: 0f).coerceIn(0f, 1f)).height(4.dp).background(c.accent))
                    }
                }
                Spacer(Modifier.height(18.dp))
                if (release != null) {
                    LsButton(
                        if (progress != null) "Downloading $percent%" else "Install update",
                        { activity?.let(graph.updater::install) },
                        modifier = Modifier.fillMaxWidth(),
                        enabled = progress == null && activity != null,
                    )
                } else {
                    LsButton(
                        if (checking) "Checking" else "Check for updates",
                        { onCheck?.invoke() },
                        modifier = Modifier.fillMaxWidth(), primary = false,
                        enabled = !checking && onCheck != null,
                    )
                }
            }
        }
    }
}
