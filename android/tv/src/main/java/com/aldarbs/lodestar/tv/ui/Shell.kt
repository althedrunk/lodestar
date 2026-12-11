// The signed-in app: a rail down the left (Home, Search, Discover, Your stars, Stats, and
// Settings at the foot) and the page beside it. Album and artist pages open on top of the
// page you came from; Back closes them, then returns to Home. The player and full screen
// take the whole screen.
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
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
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

@Composable
private fun Signed(graph: TvGraph, activity: ComponentActivity) {
    var tab by remember { mutableStateOf(Tab.Home) }
    val stack = remember { mutableStateListOf<Route>() }
    val go = remember {
        Go(
            album = { stack.add(Route.Album(it)) },
            artist = { stack.add(Route.Artist(it)) },
            player = { if (stack.lastOrNull() != Route.Player) stack.add(Route.Player) },
            fullScreen = { stack.add(Route.FullScreen) },
        )
    }
    BackHandler(enabled = stack.isNotEmpty() || tab != Tab.Home) {
        if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex) else tab = Tab.Home
    }
    when (val top = stack.lastOrNull()) {
        Route.Player -> PlayerScreen(graph, go)
        Route.FullScreen -> FullScreen(graph) { stack.removeAt(stack.lastIndex) }
        else -> Row(Modifier.fillMaxSize()) {
            Rail(graph, tab, onTab = { stack.clear(); tab = it }, openPlayer = go.player)
            Box(Modifier.weight(1f).fillMaxHeight()) {
                when (top) {
                    is Route.Album -> AlbumScreen(graph, go, top.id)
                    is Route.Artist -> ArtistScreen(graph, go, top.id)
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
