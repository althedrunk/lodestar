// The TV app's screens. For now: signing in (from the phone, or with a password), your stars,
// the player, and the full-screen visualiser. Each screen is laid out for a 1080p TV seen from
// the sofa, and every control is reached with the D-pad.
package com.aldarbs.lodestar.tv.ui

import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.playback.PlayerUi
import com.aldarbs.lodestar.tv.PairReceiver
import com.aldarbs.lodestar.tv.TvAuth
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Aurora
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Sora
import com.aldarbs.lodestar.ui.Geist
import com.aldarbs.lodestar.ui.coverUrl
import com.aldarbs.lodestar.ui.rememberSpectrum
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Headline = androidx.compose.ui.text.TextStyle(fontFamily = Sora, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, letterSpacing = (-0.5).sp)
private val Body = androidx.compose.ui.text.TextStyle(fontFamily = Geist)

@Composable
fun TvRoot(graph: TvGraph, activity: ComponentActivity) {
    val auth by graph.auth.collectAsStateWithLifecycle()
    val c = Ls.colors
    Box(Modifier.fillMaxSize().background(c.bg)) {
        when (auth) {
            TvAuth.Checking -> Unit
            TvAuth.Out -> SignIn(graph)
            is TvAuth.In -> Signed(graph, activity)
        }
        Note(graph, Modifier.align(Alignment.BottomCenter).padding(bottom = 40.dp))
    }
}

@Composable
private fun Note(graph: TvGraph, modifier: Modifier) {
    val note by graph.note.collectAsStateWithLifecycle()
    LaunchedEffect(note) {
        if (note != null) {
            delay(4000)
            graph.clearNote()
        }
    }
    val text = note ?: return
    Text(
        text, style = Body.copy(fontSize = 18.sp), color = Ls.colors.ink,
        modifier = modifier.clip(RoundedCornerShape(24.dp)).background(Ls.colors.raised).padding(horizontal = 24.dp, vertical = 12.dp),
    )
}

// ---- Signing in

@Composable
private fun SignIn(graph: TvGraph) {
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

@Composable
private fun Field(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier,
    type: KeyboardType = KeyboardType.Text, secret: Boolean = false,
) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) }, singleLine = true,
        textStyle = Body.copy(fontSize = 22.sp, color = Ls.colors.inkHi),
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else type),
        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        modifier = modifier.width(640.dp),
    )
}

@Composable
private fun PillButton(text: String, modifier: Modifier = Modifier, filled: Boolean = false, onClick: () -> Unit) {
    val c = Ls.colors
    Box(
        modifier
            .tvPick(RoundedCornerShape(28.dp), onClick = onClick)
            .clip(RoundedCornerShape(28.dp))
            .background(if (filled) c.accent else c.raised)
            .padding(horizontal = 28.dp, vertical = 16.dp),
    ) {
        Text(text, style = Body.copy(fontSize = 18.sp), color = if (filled) c.onAccent else c.ink)
    }
}

// ---- Signed in

private enum class Screen { Home, Player, FullScreen, Settings }

@Composable
private fun Signed(graph: TvGraph, activity: ComponentActivity) {
    var screen by remember { mutableStateOf(Screen.Home) }
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    when (screen) {
        Screen.Home -> Home(graph, ui, activity, openSettings = { screen = Screen.Settings }) { screen = Screen.Player }
        Screen.Settings -> {
            BackHandler { screen = Screen.Home }
            SettingsScreen(graph, activity)
        }
        Screen.Player -> {
            BackHandler { screen = Screen.Home }
            Player(graph, ui) { screen = Screen.FullScreen }
        }
        Screen.FullScreen -> {
            BackHandler { screen = Screen.Player }
            FullScreen(graph, ui) { screen = Screen.Player }
        }
    }
}

@Composable
private fun Home(graph: TvGraph, ui: PlayerUi, activity: ComponentActivity, openSettings: () -> Unit, openPlayer: () -> Unit) {
    val c = Ls.colors
    val update by graph.updater.available.collectAsStateWithLifecycle()
    val progress by graph.updater.progress.collectAsStateWithLifecycle()
    var tracks by remember { mutableStateOf<List<Track>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            tracks = graph.api.library().filter { it.ready }.sortedByDescending { it.starredAt ?: 0 }
        } catch (e: ApiError) {
            problem = e.message
        }
    }
    Column(Modifier.fillMaxSize().padding(start = 64.dp, end = 64.dp, top = 40.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Your stars", style = Headline.copy(fontSize = 34.sp), color = c.ink, modifier = Modifier.weight(1f))
            update?.let { u ->
                val label = progress?.let { "Downloading ${(it * 100).toInt()}%" } ?: "Update to ${u.versionName.substringBefore("-")}"
                PillButton(label, filled = true) { graph.updater.install(activity) }
                Spacer(Modifier.width(16.dp))
            }
            if (ui.current != null) {
                PillButton("Now playing: ${ui.current?.title}", onClick = openPlayer)
                Spacer(Modifier.width(16.dp))
            }
            PillButton("Settings", onClick = openSettings)
        }
        Spacer(Modifier.height(24.dp))
        when {
            problem != null -> Text(problem!!, style = Body.copy(fontSize = 20.sp), color = c.muted)
            tracks == null -> Text("Loading…", style = Body.copy(fontSize = 20.sp), color = c.muted)
            tracks!!.isEmpty() -> Text("Star some songs on your phone or the website and they'll be here.", style = Body.copy(fontSize = 20.sp), color = c.muted)
            else -> {
                val list = tracks!!
                val first = remember { FocusRequester() }
                LaunchedEffect(list) { runCatching { first.requestFocus() } }
                LazyVerticalGrid(
                    GridCells.Fixed(6),
                    horizontalArrangement = Arrangement.spacedBy(24.dp),
                    verticalArrangement = Arrangement.spacedBy(28.dp),
                    contentPadding = PaddingValues(top = 8.dp, bottom = 48.dp, start = 8.dp, end = 8.dp),
                ) {
                    items(list, key = { it.id }) { t ->
                        val pick = if (t.id == list.first().id) Modifier.focusRequester(first) else Modifier
                        SongTile(t, pick) {
                            graph.player.playTracks(list, startId = t.id)
                            openPlayer()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SongTile(track: Track, modifier: Modifier, onClick: () -> Unit) {
    val c = Ls.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        AsyncImage(
            model = coverUrl(track.cover, 500), contentDescription = null, contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxWidth().aspectRatio(1f).tvPick(onClick = onClick).clip(RoundedCornerShape(14.dp)).background(c.raised),
        )
        Text(track.title, style = Body.copy(fontSize = 16.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(track.artist, style = Body.copy(fontSize = 14.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun Player(graph: TvGraph, ui: PlayerUi, fullScreen: () -> Unit) {
    val c = Ls.colors
    val track = ui.current
    val spectrum = rememberSpectrum(graph.player.levels, active = ui.playing)
    val play = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { play.requestFocus() } }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        Aurora(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.4f))
        Row(
            Modifier.fillMaxSize().padding(horizontal = 88.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(64.dp),
        ) {
            AsyncImage(
                model = coverUrl(track?.cover, 1000), contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.size(420.dp).clip(RoundedCornerShape(24.dp)).background(c.raised),
            )
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(track?.album ?: "", style = Body.copy(fontSize = 15.sp), color = c.muted)
                Text(track?.title ?: "Nothing playing", style = Headline.copy(fontSize = 54.sp, lineHeight = 58.sp), color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(track?.artist ?: "", style = Body.copy(fontSize = 24.sp), color = c.soft)
                Spacer(Modifier.height(12.dp))
                Progress(ui)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    RoundButton(Icons.Prev, "Previous", 60) { graph.player.previous() }
                    RoundButton(if (ui.playing) Icons.Pause else Icons.Play, if (ui.playing) "Pause" else "Play", 80, filled = true, modifier = Modifier.focusRequester(play)) { graph.player.toggle() }
                    RoundButton(Icons.Next, "Next", 60) { graph.player.next() }
                    Spacer(Modifier.width(20.dp))
                    FullScreenButton(fullScreen)
                }
            }
        }
    }
}

@Composable
private fun Progress(ui: PlayerUi) {
    val c = Ls.colors
    val fraction = if (ui.durationMs > 0) (ui.positionMs.toFloat() / ui.durationMs).coerceIn(0f, 1f) else 0f
    Column(Modifier.width(560.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(c.raised)) {
            Box(Modifier.fillMaxWidth(fraction).height(6.dp).clip(RoundedCornerShape(3.dp)).background(c.accent))
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(clock(ui.positionMs), style = Body.copy(fontSize = 15.sp), color = c.muted)
            Text(clock(ui.durationMs), style = Body.copy(fontSize = 15.sp), color = c.muted)
        }
    }
}

private fun clock(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}

@Composable
private fun RoundButton(
    icon: ImageVector, label: String, size: Int, filled: Boolean = false, modifier: Modifier = Modifier, onClick: () -> Unit,
) {
    val c = Ls.colors
    Box(
        modifier.size(size.dp).tvPick(CircleShape, onClick = onClick).clip(CircleShape).background(if (filled) c.accent else c.raised),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = label, tint = if (filled) c.onAccent else c.ink, modifier = Modifier.size((size * 0.4f).dp))
    }
}

// The expand icon (four corners), with its name shown while it's focused.
@Composable
private fun FullScreenButton(onClick: () -> Unit) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.size(60.dp).tvPick(CircleShape, source = source, onClick = onClick).clip(CircleShape).background(c.raised),
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(24.dp)) {
                val s = size.width
                val k = s * 0.32f
                val w = 2.dp.toPx()
                fun corner(x: Float, y: Float, dx: Float, dy: Float) {
                    drawLine(c.ink, Offset(x, y), Offset(x + dx * k, y), w, StrokeCap.Round)
                    drawLine(c.ink, Offset(x, y), Offset(x, y + dy * k), w, StrokeCap.Round)
                }
                corner(0f, 0f, 1f, 1f); corner(s, 0f, -1f, 1f); corner(0f, s, 1f, -1f); corner(s, s, -1f, -1f)
            }
        }
        Text(if (focused) "Full screen" else " ", style = Body.copy(fontSize = 14.sp), color = c.ink, modifier = Modifier.padding(top = 8.dp))
    }
}

// The visualiser filling the screen, with the song in the corner. The screen stays on; Back
// returns to the player.
@Composable
private fun FullScreen(graph: TvGraph, ui: PlayerUi, close: () -> Unit) {
    val c = Ls.colors
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
    val spectrum = rememberSpectrum(graph.player.levels, active = true)
    val hold = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { hold.requestFocus() } }
    BoxWithConstraints(Modifier.fillMaxSize().background(Color(0xFF05060A)).focusRequester(hold).tvPick(ring = 0.dp, grow = 1f, onClick = { graph.player.toggle() })) {
        Aurora(spectrum, Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(maxHeight * 0.85f))
        Row(
            Modifier.align(Alignment.BottomStart).padding(64.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            AsyncImage(
                model = coverUrl(ui.current?.cover, 500), contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.size(132.dp).clip(RoundedCornerShape(16.dp)).background(c.raised),
            )
            Column {
                Text(ui.current?.title ?: "", style = Headline.copy(fontSize = 64.sp, lineHeight = 66.sp), color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(ui.current?.artist ?: "", style = Body.copy(fontSize = 26.sp), color = c.ink)
            }
        }
    }
}

// ---- Settings: updates, and who this TV is signed in as.

@Composable
private fun SettingsScreen(graph: TvGraph, activity: ComponentActivity) {
    val c = Ls.colors
    val updater = graph.updater
    val state by updater.state.collectAsStateWithLifecycle()
    val progress by updater.progress.collectAsStateWithLifecycle()
    val tests by updater.testBuilds.collectAsStateWithLifecycle()
    val auth by graph.auth.collectAsStateWithLifecycle()
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        runCatching { first.requestFocus() }
        if (state == com.aldarbs.lodestar.tv.UpdateState.Idle) updater.check()
    }
    val version = com.aldarbs.lodestar.tv.BuildConfig.VERSION_NAME
    Column(Modifier.fillMaxSize().padding(horizontal = 112.dp, vertical = 64.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Text("Settings", style = Headline.copy(fontSize = 44.sp), color = c.ink)
        Spacer(Modifier.height(8.dp))

        Text("Updates", style = Headline.copy(fontSize = 26.sp), color = c.ink)
        Text("Lodestar for TV $version", style = Body.copy(fontSize = 18.sp), color = c.soft)
        val line = when (val s = state) {
            com.aldarbs.lodestar.tv.UpdateState.Idle, com.aldarbs.lodestar.tv.UpdateState.Checking -> "Looking for updates…"
            com.aldarbs.lodestar.tv.UpdateState.UpToDate -> "You're up to date."
            com.aldarbs.lodestar.tv.UpdateState.Failed -> "Couldn't reach GitHub to look for updates. Check the TV's connection."
            is com.aldarbs.lodestar.tv.UpdateState.Available ->
                "Version ${s.release.versionName} is ready to install" + if (s.test) " (a test build)." else "."
        }
        Text(line, style = Body.copy(fontSize = 18.sp), color = c.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            val available = state as? com.aldarbs.lodestar.tv.UpdateState.Available
            if (available != null) {
                val label = progress?.let { "Downloading ${(it * 100).toInt()}%" } ?: "Update to ${available.release.versionName}"
                PillButton(label, Modifier.focusRequester(first), filled = true) { updater.install(activity) }
                PillButton("Check again") { updater.check() }
            } else {
                PillButton("Check for updates", Modifier.focusRequester(first)) { updater.check() }
            }
            PillButton(if (tests) "Test builds: on" else "Test builds: off") { updater.setTestBuilds(!tests) }
        }
        Text(
            "Test builds are early versions for trying new things. They can have rough edges.",
            style = Body.copy(fontSize = 15.sp), color = c.muted,
        )

        Spacer(Modifier.height(16.dp))
        Text("Account", style = Headline.copy(fontSize = 26.sp), color = c.ink)
        val name = (auth as? TvAuth.In)?.user?.name?.takeIf { it.isNotBlank() }
        Text(
            (if (name != null) "Signed in as $name" else "Signed in") + " to ${graph.store.server.removePrefix("https://").removePrefix("http://")}",
            style = Body.copy(fontSize = 18.sp), color = c.soft,
        )
        PillButton("Sign out of this TV") { graph.signOut() }
    }
}
