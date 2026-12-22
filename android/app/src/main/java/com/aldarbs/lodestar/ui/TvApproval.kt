// "Sign in Living Room Shield?": shown when your phone's camera opens a TV's sign-in code.
// Approving asks your server for a sign-in just for the TV and sends it there (TvLink).
package com.aldarbs.lodestar.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.Graph
import kotlinx.coroutines.launch

@Composable
fun TvApproval(graph: Graph) {
    val request by graph.tvRequest.collectAsStateWithLifecycle()
    val code = request ?: return
    val c = Ls.colors
    val scope = rememberCoroutineScope()
    var busy by remember(code) { mutableStateOf(false) }
    var problem by remember(code) { mutableStateOf<String?>(null) }
    BackHandler { graph.tvRequest.value = null }
    Box(
        Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f))
            .clickable(remember { MutableInteractionSource() }, null) { graph.tvRequest.value = null },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(
            Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                .background(c.surface)
                .clickable(remember { MutableInteractionSource() }, null) {}
                .navigationBarsPadding()
                .padding(horizontal = 24.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("Sign in ${code.name}?", style = Type.heading, color = c.ink)
            Text(
                "This TV will get its own sign-in to your Lodestar server, so it can play and star music as you. " +
                    "You can sign it out any time in Settings.",
                style = Type.body, color = c.soft,
            )
            problem?.let { Text(it, style = Type.body, color = c.danger) }
            LsButton(
                if (busy) "Signing in the TV…" else "Approve",
                onClick = {
                    if (busy) return@LsButton
                    busy = true
                    problem = null
                    scope.launch {
                        problem = graph.approveTv(code)
                        busy = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = !busy,
            )
            LsButton("Not now", onClick = { graph.tvRequest.value = null }, modifier = Modifier.fillMaxWidth(), primary = false)
        }
    }
}
