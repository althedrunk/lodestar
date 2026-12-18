// Signing the TV in: from your phone (scan the QR code), or with a password.
package com.aldarbs.lodestar.tv.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.tv.PairReceiver
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Ls
import kotlinx.coroutines.launch


@Composable
fun SignIn(graph: TvGraph) {
    var withPassword by remember { mutableStateOf(false) }
    if (withPassword) {
        BackHandler { withPassword = false }
        PasswordSignIn(graph)
    } else {
        PhoneSignIn(graph) { withPassword = true }
    }
}

@Composable
private fun PhoneSignIn(graph: TvGraph, usePassword: () -> Unit) {
    val context = LocalContext.current
    val c = Ls.colors
    // A fresh code (and key) each time this screen opens; it stops listening when it closes.
    val receiver = remember { PairReceiver(context) }
    DisposableEffect(receiver) { onDispose { receiver.close() } }
    LaunchedEffect(receiver) {
        if (receiver.code == null) return@LaunchedEffect
        runCatching { receiver.await() }.onSuccess(graph::accept)
    }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }

    Row(
        Modifier.fillMaxSize().padding(horizontal = 112.dp, vertical = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(96.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            androidx.compose.foundation.Image(
                androidx.compose.ui.res.painterResource(com.aldarbs.lodestar.tv.R.drawable.wordmark), contentDescription = "Lodestar",
                modifier = Modifier.height(36.dp),
            )
            Text("Sign in with your phone", style = Headline.copy(fontSize = 52.sp, lineHeight = 56.sp, letterSpacing = (-1.9).sp), color = c.ink)
            Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                Step(1, "Point your phone's camera at the code")
                Step(2, "Lodestar opens on your phone. Tap Approve")
                Step(3, "This TV signs in to your server by itself")
            }
            Text(
                if (receiver.code != null) "Your phone and this TV need to be on the same Wi-Fi."
                else "This TV isn't on a home network, so your phone can't reach it. Sign in with a password instead.",
                style = Body.copy(fontSize = 16.sp), color = c.muted,
            )
            PillButton("Sign in with a password instead", Modifier.focusRequester(first), onClick = usePassword)
        }
        val code = receiver.code
        if (code != null) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(22.dp)) {
                Box(Modifier.size(360.dp).clip(RoundedCornerShape(28.dp)).background(Color(0xFFF3F5F9)).padding(24.dp)) {
                    QrCode(code.toUri(), Modifier.fillMaxSize())
                }
                Text("Waiting for your phone", style = Body.copy(fontSize = 16.sp), color = c.muted)
            }
        }
    }
}

@Composable
private fun Step(n: Int, text: String) {
    val c = Ls.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(18.dp)) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(c.raised), contentAlignment = Alignment.Center) {
            Text("$n", style = Body.copy(fontSize = 18.sp), color = c.accent)
        }
        Text(text, style = Body.copy(fontSize = 21.sp), color = c.soft)
    }
}

@Composable
private fun PasswordSignIn(graph: TvGraph) {
    val c = Ls.colors
    val scope = rememberCoroutineScope()
    var server by remember { mutableStateOf(graph.store.server) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }

    Column(
        Modifier.fillMaxSize().padding(horizontal = 112.dp, vertical = 72.dp).width(640.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Sign in with a password", style = Headline.copy(fontSize = 44.sp), color = c.ink)
        Field("Server address", server, { server = it }, Modifier.focusRequester(first), KeyboardType.Uri)
        Field("Username", username, { username = it })
        Field("Password", password, { password = it }, secret = true)
        problem?.let { Text(it, style = Body.copy(fontSize = 18.sp), color = c.danger) }
        PillButton(if (busy) "Signing in…" else "Sign in", filled = true) {
            if (busy) return@PillButton
            busy = true
            problem = null
            scope.launch {
                try {
                    graph.signIn(server, username, password)
                } catch (e: ApiError) {
                    problem = e.message
                } finally {
                    busy = false
                }
            }
        }
    }
}

