package com.aldarbs.lodestar.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.LsButton
import com.aldarbs.lodestar.ui.Type
import kotlinx.coroutines.launch

@Composable
fun SignInScreen(graph: Graph) {
    val c = Ls.colors
    val scope = rememberCoroutineScope()
    var server by remember { mutableStateOf(graph.store.server) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }

    fun go() {
        if (busy || username.isBlank() || password.isEmpty()) return
        if (server.isBlank()) { problem = "Enter your server's address"; return }
        busy = true
        problem = null
        val address = server.trim().let { if (it.startsWith("http")) it else "https://$it" }.trimEnd('/')
        graph.store.server = address
        graph.cookies.reload()
        scope.launch {
            try {
                graph.signedIn(graph.api.signIn(username.trim(), password))
            } catch (e: ApiError) {
                problem = e.message
            } catch (e: Exception) {
                problem = "Couldn't sign in. Check the address and try again."
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier.fillMaxSize().statusBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp),
    ) {
        Spacer(Modifier.height(72.dp))
        Icon(Icons.Mark, null, tint = c.ink, modifier = Modifier.size(34.dp))
        Spacer(Modifier.height(22.dp))
        Text("Lodestar", style = Type.title, color = c.ink)
        Spacer(Modifier.height(6.dp))
        Text("Sign in with the account you use on the website.", style = Type.body, color = c.muted)
        Spacer(Modifier.height(32.dp))
        Text("Server", style = Type.small, color = c.soft)
        Spacer(Modifier.height(6.dp))
        Field(server, { server = it }, "music.example.com", keyboard = KeyboardType.Uri)
        Spacer(Modifier.height(16.dp))
        Text("Username", style = Type.small, color = c.soft)
        Spacer(Modifier.height(6.dp))
        Field(username, { username = it }, "Username")
        Spacer(Modifier.height(16.dp))
        Text("Password", style = Type.small, color = c.soft)
        Spacer(Modifier.height(6.dp))
        Field(password, { password = it }, "Password", password = true, imeAction = ImeAction.Go, onDone = ::go)
        if (problem != null) {
            Spacer(Modifier.height(14.dp))
            Text(problem!!, style = Type.small, color = c.danger)
        }
        Spacer(Modifier.height(24.dp))
        LsButton(if (busy) "Signing in" else "Sign in", ::go, Modifier.fillMaxWidth(), enabled = !busy)
        Spacer(Modifier.height(40.dp))
    }
}
