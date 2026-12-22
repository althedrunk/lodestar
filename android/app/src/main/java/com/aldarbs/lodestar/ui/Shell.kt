// The frame around every screen: the pages, the player bar resting on the bottom menu, the
// full-screen player, and short messages.
package com.aldarbs.lodestar.ui

import android.app.Activity
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.aldarbs.lodestar.Auth
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.Message
import com.aldarbs.lodestar.data.UNDO_MS
import com.aldarbs.lodestar.ui.screens.AddSongsScreen
import com.aldarbs.lodestar.ui.screens.AlbumScreen
import com.aldarbs.lodestar.ui.screens.ArtistScreen
import com.aldarbs.lodestar.ui.screens.DiscoverScreen
import com.aldarbs.lodestar.ui.screens.HomeScreen
import com.aldarbs.lodestar.ui.screens.LibraryScreen
import com.aldarbs.lodestar.ui.screens.NowPlaying
import com.aldarbs.lodestar.ui.screens.PlaylistScreen
import com.aldarbs.lodestar.ui.screens.RemotePlayer
import com.aldarbs.lodestar.ui.screens.StatsScreen
import com.aldarbs.lodestar.ui.screens.SearchScreen
import com.aldarbs.lodestar.ui.screens.SettingsScreen
import com.aldarbs.lodestar.ui.screens.SignInScreen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val TAB_ROUTES = listOf("home", "search", "discover", "library", "settings")

// Where to go from a screen. Ids like "dz:123" are encoded for the route.
class Go(private val nav: NavHostController, private val openTab: (String) -> Unit) {
    fun album(id: String) { if (id.isNotEmpty()) nav.navigate("album/${Uri.encode(id)}") }
    fun artist(id: String?) { if (!id.isNullOrEmpty()) nav.navigate("artist/${Uri.encode(id)}") }
    fun tab(route: String) = openTab(route)
    fun back() = nav.popBackStack()
    fun stats() = nav.navigate("stats")
    fun playlist(id: Int) = nav.navigate("playlist/$id")
    fun addSongs(id: Int) = nav.navigate("playlist/$id/add")
}

@Composable
fun Root(graph: Graph, activity: Activity) {
    val auth by graph.auth.collectAsStateWithLifecycle()
    val c = Ls.colors
    Box(Modifier.fillMaxSize().background(c.bg)) {
        when (auth) {
            Auth.Checking -> Loading("Opening Lodestar")
            Auth.Out -> SignInScreen(graph)
            is Auth.In -> Shell(graph, activity)
        }
        if (auth is Auth.In) TvApproval(graph)
        Messages(graph)
    }
}

@Composable
private fun Shell(graph: Graph, activity: Activity) {
    val nav = rememberNavController()
    val tabs = rememberPagerState(pageCount = { TAB_ROUTES.size })
    val scope = rememberCoroutineScope()
    val go = remember(nav, tabs, scope) {
        Go(nav) { tab ->
            val page = TAB_ROUTES.indexOf(tab)
            if (page >= 0) {
                nav.navigate("tabs") {
                    popUpTo("tabs") { inclusive = false }
                    launchSingleTop = true
                }
                scope.launch { tabs.animateScrollToPage(page) }
            }
        }
    }
    val c = Ls.colors
    var nowPlaying by rememberSaveable { mutableStateOf(false) }
    val player by graph.player.ui.collectAsStateWithLifecycle()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route ?: "tabs"
    val tabRoute = TAB_ROUTES[tabs.currentPage.coerceIn(TAB_ROUTES.indices)]
    val downloads by graph.downloads.state.collectAsStateWithLifecycle()
    val online by graph.online.collectAsStateWithLifecycle()
    var sheet by remember { mutableStateOf<SaveTarget?>(null) }
    val lib by graph.library.state.collectAsStateWithLifecycle()
    val saves = SaveUi(
        downloads, online,
        noSignal = !online || lib.offline,
        openDownloads = {
            nowPlaying = false
            graph.libraryTab.value = "saved"
            go.tab("library")
        },
        playDownloads = { graph.player.playTracks(graph.downloads.savedTracks()) },
        open = { sheet = it },
        save = { target ->
            val added = graph.downloads.save(target.tracks, target.album)
            if (added > 0) graph.say(
                if (!online) "${target.title} will download when you're back online"
                else "Downloading ${target.title} to this phone",
            )
        },
    )

    BackHandler(enabled = nowPlaying) { nowPlaying = false }

    // Debug builds: the screenshot script moves around with these (see Graph.shot).
    LaunchedEffect(Unit) {
        graph.shots.collect { command ->
            val arg = command.substringAfter(":", "")
            when (command.substringBefore(":")) {
                "tab" -> { nowPlaying = false; go.tab(arg) }
                "go" -> { nowPlaying = false; nav.navigate(arg) }
                "album" -> { nowPlaying = false; go.album(arg) }
                "artist" -> { nowPlaying = false; go.artist(arg) }
                "player" -> nowPlaying = arg == "open"
                "play" -> runCatching { graph.player.playTracks(graph.album(arg).tracks.filter { it.ready }) }
                "save" -> runCatching { graph.album(arg).let { a -> graph.downloads.save(a.tracks.filter { it.ready }, a) } }
                "hold" -> runCatching { graph.album(arg).tracks.firstOrNull { it.ready }?.let { sheet = SaveTarget.song(it.copy(starred = true)) } }
                "sheet" -> if (arg == "close") sheet = null
            }
        }
    }
    LaunchedEffect(player.visible) { if (!player.visible) nowPlaying = false }
    WatchPlayOn(graph)

    CompositionLocalProvider(LocalSaves provides saves) {
    Column(Modifier.fillMaxSize().background(c.bg)) {
        Box(Modifier.weight(1f)) {
        NavHost(
            nav, startDestination = "tabs", modifier = Modifier.fillMaxSize(),
            enterTransition = { fadeIn(tween(160, easing = LinearOutSlowInEasing)) + slideInVertically(tween(200, easing = LinearOutSlowInEasing)) { it / 60 } },
            exitTransition = { fadeOut(tween(90)) },
            popEnterTransition = { fadeIn(tween(160, easing = LinearOutSlowInEasing)) },
            popExitTransition = { fadeOut(tween(90)) },
        ) {
            composable("tabs") {
                // A real pager keeps the neighbouring page attached to the finger. A
                // leftward drag moves forwards; a rightward drag returns to the page on
                // the left, matching the physical direction of the content.
                HorizontalPager(
                    state = tabs,
                    modifier = Modifier.fillMaxSize(),
                    beyondViewportPageCount = 1,
                    key = { TAB_ROUTES[it] },
                ) { page ->
                    when (TAB_ROUTES[page]) {
                        "home" -> HomeScreen(graph, go)
                        "search" -> SearchScreen(graph, go)
                        "discover" -> DiscoverScreen(graph, go)
                        "library" -> LibraryScreen(graph, go)
                        "settings" -> SettingsScreen(graph, activity)
                    }
                }
            }
            composable("album/{id}") { AlbumScreen(graph, go, Uri.decode(it.arguments?.getString("id") ?: "")) }
            composable("artist/{id}") { ArtistScreen(graph, go, Uri.decode(it.arguments?.getString("id") ?: "")) }
            composable("stats") { StatsScreen(graph, go) }
            composable("playlist/{id}") { PlaylistScreen(graph, go, it.arguments?.getString("id")?.toIntOrNull() ?: 0) }
            composable("playlist/{id}/add") { AddSongsScreen(graph, go, it.arguments?.getString("id")?.toIntOrNull() ?: 0) }
        }
        // A solid strip behind the clock and battery, so pages don't scroll under them.
        Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).background(c.bg))
        }
        val playOnTarget by graph.playOn.target.collectAsStateWithLifecycle()
        when {
            playOnTarget != null -> RemoteBar(graph)
            player.visible -> MiniPlayer(graph, onOpen = { nowPlaying = true })
            else -> PlayOnNudge(graph)
        }
        BottomMenu(if (route == "tabs") tabRoute else route, go)
    }

    val remoteOpen by graph.playOn.remoteOpen.collectAsStateWithLifecycle()
    AnimatedVisibility(
        visible = remoteOpen,
        enter = slideInVertically(tween(320)) { it } + fadeIn(tween(200)),
        exit = slideOutVertically(tween(260)) { it } + fadeOut(tween(200)),
    ) {
        RemotePlayer(graph, go, close = { graph.playOn.remoteOpen.value = false })
    }

    AnimatedVisibility(
        visible = nowPlaying && player.visible,
        enter = slideInVertically(tween(320)) { it } + fadeIn(tween(200)),
        exit = slideOutVertically(tween(260)) { it } + fadeOut(tween(200)),
    ) {
        NowPlaying(graph, go, close = { nowPlaying = false })
    }

    sheet?.let { target ->
        SaveSheet(
            target, downloads, online, wifiOnly = !graph.store.downloadOnMobile,
            onSave = { saves.save(target); sheet = null },
            onRemove = {
                val ids = target.tracks.map { it.id }
                val hadSaved = ids.any { downloads.isSaved(it) }
                graph.downloads.remove(ids)
                graph.say(if (hadSaved) "Removed ${target.title} from this phone" else "Stopped downloading ${target.title}")
                sheet = null
            },
            onAlbum = target.albumId?.takeIf { target.album == null }?.let { id -> { sheet = null; nowPlaying = false; go.album(id) } },
            onPlaylist = if (target.album == null && target.tracks.size == 1) { { sheet = null; graph.addTo.value = PlaylistAsk(target.tracks, target.title) } } else null,
            onClose = { sheet = null },
        )
    }
    val addTo by graph.addTo.collectAsStateWithLifecycle()
    addTo?.let { ask ->
        PlaylistSheet(
            graph, ask,
            onMade = { made ->
                graph.addTo.value = null
                // Made on its own: open it, ready for songs.
                if (ask.tracks.isEmpty()) { go.playlist(made.id); go.addSongs(made.id) }
            },
            onClose = { graph.addTo.value = null },
        )
    }
    PlayOnSheet(graph)
    }
}

@Composable
private fun BottomMenu(route: String, go: Go) {
    val c = Ls.colors
    val tabs = listOf(
        Triple("home", "Home", Icons.Home),
        Triple("search", "Search", Icons.Search),
        Triple("discover", "Discover", Icons.Compass),
        Triple("library", "Library", Icons.Library),
        Triple("settings", "Settings", Icons.Gear),
    )
    Column(Modifier.fillMaxWidth().background(c.bg)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp).padding(horizontal = 8.dp)) {
            for ((id, label, icon) in tabs) {
                val on = route == id
                MenuItem(label, icon, on, Modifier.weight(1f)) { if (!on) go.tab(id) }
            }
        }
    }
}

@Composable
private fun MenuItem(label: String, icon: ImageVector, on: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val c = Ls.colors
    Column(
        modifier.fillMaxSize().clip(RoundedCornerShape(10.dp)).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
    ) {
        Icon(icon, null, tint = if (on) c.ink else c.faint, modifier = Modifier.size(22.dp))
        Spacer(Modifier.height(3.dp))
        Text(label, style = Type.label, color = if (on) c.ink else c.faint)
    }
}

// The player bar: solid, full width, resting on the bottom menu.
@Composable
private fun MiniPlayer(graph: Graph, onOpen: () -> Unit) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    val track = ui.current ?: return
    val done = if (ui.durationMs > 0) (ui.positionMs.toFloat() / ui.durationMs).coerceIn(0f, 1f) else 0f
    Column(Modifier.fillMaxWidth().background(c.bar)) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(c.line)) {
            Box(Modifier.fillMaxWidth(done).height(2.dp).background(c.accent))
        }
        Row(
            Modifier.fillMaxWidth().height(64.dp).clickable(onClick = onOpen).padding(start = 12.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Cover(track.cover, Modifier.size(44.dp), size = 120)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(track.title, style = Type.bodyStrong, color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    (if (ui.preview) "Preview · " else "") + track.artist + (track.album?.let { " · $it" } ?: ""),
                    style = Type.small, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Box(
                Modifier.size(42.dp).clip(CircleShape).background(c.accent).clickable { graph.player.toggle() },
                contentAlignment = Alignment.Center,
            ) {
                Icon(if (ui.playing || ui.loading) Icons.Pause else Icons.Play, if (ui.playing) "Pause" else "Play", tint = c.onAccent, modifier = Modifier.size(18.dp))
            }
            IconButton(Icons.Next, "Next", { graph.player.next() }, tint = c.ink)
            val tvs by graph.playOn.players.collectAsStateWithLifecycle()
            if (tvs.isNotEmpty()) IconButton(Icons.Tv, "Play on a TV", { graph.playOn.picking.value = true }, tint = c.muted)
        }
    }
}

// Short messages, shown above the player for a moment. One with a button (Undo) stays longer.
@Composable
private fun Messages(graph: Graph) {
    val c = Ls.colors
    var message by remember { mutableStateOf<Message?>(null) }
    var serial by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) { graph.messages.collect { message = it; serial++ } }
    LaunchedEffect(serial) {
        val shown = message ?: return@LaunchedEffect
        delay(if (shown.action != null) UNDO_MS else 2800)
        if (message === shown) message = null
    }
    // Keeps showing the last message while it fades out.
    var last by remember { mutableStateOf<Message?>(null) }
    if (message != null) last = message
    Box(Modifier.fillMaxSize().navigationBarsPadding().padding(bottom = 150.dp), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(visible = message != null, enter = fadeIn(), exit = fadeOut()) {
            val m = last
            Row(
                Modifier.padding(horizontal = 24.dp).clip(RoundedCornerShape(10.dp)).background(c.raised)
                    .padding(start = 16.dp, end = if (m?.action != null) 6.dp else 16.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    m?.text ?: "", style = Type.small.copy(color = c.ink), textAlign = TextAlign.Center,
                    modifier = Modifier.padding(vertical = 5.dp).weight(1f, fill = false),
                )
                val action = m?.action
                val run = m?.run
                if (action != null && run != null) {
                    Spacer(Modifier.width(12.dp))
                    Text(
                        action, style = Type.bodyStrong, color = c.accent,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .clickable { message = null; run() }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }
        }
    }
}
