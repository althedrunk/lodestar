// The signed-in app: a rail down the left (Home, Search, Discover, Your stars, Stats, and
// Settings at the foot) and the page beside it. Album and artist pages open on top of the
// page you came from; Back closes them, then returns to Home. The player and Full screen
// open over everything.
package com.aldarbs.lodestar.tv.ui

import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.tv.TvAuth
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import kotlinx.coroutines.delay

@Composable
fun TvRoot(graph: TvGraph, activity: ComponentActivity) {
    val auth by graph.auth.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Ls.colors.bg).mediaKeys(graph.player)) {
        when (auth) {
            TvAuth.Checking -> Unit
            TvAuth.Out -> SignIn(graph)
            is TvAuth.In -> Signed(graph, activity)
        }
        Note(graph, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp))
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
        text, style = Body.copy(fontSize = 17.sp), color = Ls.colors.ink,
        modifier = modifier.clip(RoundedCornerShape(24.dp)).background(Ls.colors.raised).padding(horizontal = 24.dp, vertical = 12.dp),
    )
}

enum class Tab(val label: String) { Home("Home"), Search("Search"), Discover("Discover"), Stars("Your stars"), Stats("Stats"), Settings("Settings") }

sealed interface Route {
    data class Album(val id: String) : Route
    data class Artist(val id: String) : Route
    data object Player : Route
    data object FullScreen : Route
}

// How pages open other pages.
class Go(val album: (String) -> Unit, val artist: (String) -> Unit, val player: () -> Unit, val fullScreen: () -> Unit)

// One page or layer in the back stack; `n` tells apart two visits to the same album.
private class Entry(val n: Int, val route: Route)

@Composable
private fun Signed(graph: TvGraph, activity: ComponentActivity) {
    var tab by remember { mutableStateOf(Tab.Home) }
    val stack = remember { mutableStateListOf<Entry>() }
    var count by remember { mutableIntStateOf(0) }
    fun push(route: Route) { stack.add(Entry(++count, route)) }
    val go = remember {
        Go(
            album = { push(Route.Album(it)) },
            artist = { push(Route.Artist(it)) },
            player = { if (stack.lastOrNull()?.route != Route.Player) push(Route.Player) },
            fullScreen = { push(Route.FullScreen) },
        )
    }
    // Something started from your phone (Play on): show the player.
    LaunchedEffect(Unit) { graph.remote.played.collect { go.player() } }
    // Each page keeps its scroll and what was focused while another opens over it, so Back lands
    // you where you were.
    val saved = rememberSaveableStateHolder()
    val memories = remember { mutableMapOf<String, FocusMemory>() }
    fun pop() {
        val gone = stack.removeAt(stack.lastIndex)
        saved.removeState("e${gone.n}")
        memories.remove("e${gone.n}")
    }
    BackHandler(enabled = stack.isNotEmpty() || tab != Tab.Home) {
        if (stack.isNotEmpty()) pop() else tab = Tab.Home
    }
    // The player and Full screen open in layers of their own over the page you came from, so
    // that page keeps its place and its focus: Back lands you on the song or album you picked.
    val layers = stack.takeLastWhile { it.route == Route.Player || it.route == Route.FullScreen }
    val top = stack.getOrNull(stack.size - layers.size - 1)
    val pageKey = top?.let { "e${it.n}" } ?: "tab:${tab.name}"
    val memory = memories.getOrPut(pageKey) { FocusMemory() }
    // Coming back to a page: put focus back where it was.
    val shown = remember { arrayOf(pageKey) }
    if (shown[0] != pageKey) {
        shown[0] = pageKey
        memory.restore = memory.last
    }
    Row(Modifier.fillMaxSize()) {
        Rail(graph, tab, onTab = { while (stack.isNotEmpty()) pop(); tab = it }, openPlayer = go.player)
        Box(Modifier.weight(1f).fillMaxHeight()) {
            saved.SaveableStateProvider(pageKey) {
                CompositionLocalProvider(LocalFocusMemory provides memory) {
                    when (val route = top?.route) {
                        is Route.Album -> AlbumScreen(graph, go, route.id)
                        is Route.Artist -> ArtistScreen(graph, go, route.id)
                        else -> when (tab) {
                            Tab.Home -> HomeScreen(graph, go)
                            Tab.Search -> SearchScreen(graph, go)
                            Tab.Discover -> DiscoverScreen(graph, go)
                            Tab.Stars -> StarsScreen(graph, go)
                            Tab.Stats -> StatsScreen(graph, go)
                            Tab.Settings -> SettingsScreen(graph, activity)
                        }
                    }
                }
            }
        }
    }
    val close = { if (stack.isNotEmpty()) pop() }
    for (layer in layers) {
        Layer(graph, onBack = close) {
            val ui by graph.player.ui.collectAsStateWithLifecycle()
            CoverTint(graph, ui.current?.cover) {
                when (layer.route) {
                    Route.FullScreen -> FullScreen(graph) { close() }
                    else -> PlayerScreen(graph, go)
                }
            }
        }
    }
}

// A full-screen layer in a window of its own. Focus stays inside it, and the page underneath
// keeps whatever was focused for when the layer closes.
@Composable
private fun Layer(graph: TvGraph, onBack: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = onBack, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        Box(Modifier.fillMaxSize().background(Ls.colors.bg).mediaKeys(graph.player)) {
            content()
            Note(graph, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp))
        }
    }
}

@Composable
private fun Rail(graph: TvGraph, tab: Tab, onTab: (Tab) -> Unit, openPlayer: () -> Unit) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    Column(
        Modifier.width(96.dp).fillMaxHeight().background(Color(0xFF0E1119)).padding(vertical = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(Icons.Mark, contentDescription = "Lodestar", tint = c.accent, modifier = Modifier.size(30.dp))
        Spacer(Modifier.height(18.dp))
        RailItem(Icons.Home, Tab.Home, tab, onTab)
        RailItem(Icons.Search, Tab.Search, tab, onTab)
        RailItem(Icons.Compass, Tab.Discover, tab, onTab)
        RailItem(Icons.StarOutline, Tab.Stars, tab, onTab)
        RailItem(Icons.Stats, Tab.Stats, tab, onTab)
        Spacer(Modifier.weight(1f))
        if (ui.current != null) RailButton(Icons.Note, "Now playing", lit = ui.playing, selected = false, onClick = openPlayer)
        RailItem(Icons.Gear, Tab.Settings, tab, onTab)
    }
}

@Composable
private fun RailItem(icon: ImageVector, item: Tab, tab: Tab, onTab: (Tab) -> Unit) =
    RailButton(icon, item.label, lit = item == tab, selected = item == tab) { onTab(item) }

@Composable
private fun RailButton(icon: ImageVector, label: String, lit: Boolean, selected: Boolean, onClick: () -> Unit) {
    val c = Ls.colors
    Box(
        Modifier.size(52.dp).tvPick(RoundedCornerShape(14.dp), onClick = onClick).clip(RoundedCornerShape(14.dp))
            .background(if (selected) c.raised else Color.Transparent),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = label, tint = if (lit) c.accent else c.muted, modifier = Modifier.size(24.dp))
    }
}
