@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

// The signed-in app: a rail down the left (Home, Search, Discover, Your stars, Stats, and
// Settings at the foot) and the page beside it. Album, artist and playlist pages open on top of the
// page you came from; Back closes them, then returns to Home. The player, Full screen and the
// guests' code open over everything.
package com.aldarbs.lodestar.tv.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.graphicsLayer
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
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
import com.aldarbs.lodestar.data.Track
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
        LaunchCurtain(auth != TvAuth.Checking)
        Note(graph, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp))
    }
}

// Opening the app: the wordmark the TV showed before the app could draw (res/drawable/launch.xml)
// stays a moment, then lifts and fades away to show the first screen underneath.
@Composable
private fun LaunchCurtain(ready: Boolean) {
    var gone by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
    if (gone) return
    val shown = androidx.compose.runtime.remember { androidx.compose.animation.core.Animatable(1f) }
    LaunchedEffect(ready) {
        if (!ready) return@LaunchedEffect
        delay(300)
        shown.animateTo(0f, tween(550, easing = androidx.compose.animation.core.FastOutSlowInEasing))
        gone = true
    }
    Box(
        Modifier.fillMaxSize().graphicsLayer { alpha = shown.value }.background(Ls.colors.bg),
        contentAlignment = Alignment.Center,
    ) {
        androidx.compose.foundation.Image(
            androidx.compose.ui.res.painterResource(com.aldarbs.lodestar.tv.R.drawable.wordmark), contentDescription = null,
            modifier = Modifier.width(384.dp).graphicsLayer {
                val lift = 1f - shown.value
                scaleX = 1f + lift * 0.06f
                scaleY = scaleX
                translationY = -lift * 18.dp.toPx()
            },
        )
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
    data object Guests : Route
    data class Playlist(val id: Int) : Route
    // Choosing songs for a playlist, and naming a new one (made with these songs in it) or an old one.
    data class PickSongs(val id: Int) : Route
    data class NamePlaylist(val id: Int?, val songs: List<Track>) : Route
    data class Recap(val stats: com.aldarbs.lodestar.data.Stats) : Route
}

// How pages open other pages.
class Go(
    val album: (String) -> Unit, val artist: (String) -> Unit, val player: () -> Unit, val fullScreen: () -> Unit,
    val recap: (com.aldarbs.lodestar.data.Stats) -> Unit, val guests: () -> Unit,
    val playlist: (Int) -> Unit, val pickSongs: (Int) -> Unit, val namePlaylist: (Int?, List<Track>) -> Unit, val back: () -> Unit,
)

// One page or layer in the back stack; `n` tells apart two visits to the same album.
private class Entry(val n: Int, val route: Route)

@Composable
private fun Signed(graph: TvGraph, activity: ComponentActivity) {
    var tab by remember { mutableStateOf(Tab.Home) }
    val stack = remember { mutableStateListOf<Entry>() }
    var count by remember { mutableIntStateOf(0) }
    fun push(route: Route) { stack.add(Entry(++count, route)) }
    // Each page keeps its scroll and what was focused while another opens over it, so Back lands
    // you where you were.
    val saved = rememberSaveableStateHolder()
    val memories = remember { mutableMapOf<String, FocusMemory>() }
    fun pop() {
        val gone = stack.removeAt(stack.lastIndex)
        saved.removeState("e${gone.n}")
        memories.remove("e${gone.n}")
    }
    val go = remember {
        Go(
            album = { push(Route.Album(it)) },
            artist = { push(Route.Artist(it)) },
            player = { if (stack.lastOrNull()?.route != Route.Player) push(Route.Player) },
            fullScreen = { push(Route.FullScreen) },
            recap = { push(Route.Recap(it)) },
            guests = { push(Route.Guests) },
            playlist = { push(Route.Playlist(it)) },
            pickSongs = { push(Route.PickSongs(it)) },
            namePlaylist = { id, songs -> push(Route.NamePlaylist(id, songs)) },
            back = { if (stack.isNotEmpty()) pop() },
        )
    }
    // Something started from your phone (Play on): show the player.
    LaunchedEffect(Unit) { graph.remote.played.collect { if (graph.player.ui.value.visible) go.player() } }
    // An album picked from the TV's home screen: show it playing.
    LaunchedEffect(Unit) { graph.showPlayer.collect { if (it) { go.player(); graph.showPlayer.value = false } } }
    BackHandler(enabled = stack.isNotEmpty() || tab != Tab.Home) {
        if (stack.isNotEmpty()) pop() else tab = Tab.Home
    }
    // The player and Full screen open in layers of their own over the page you came from, so
    // that page keeps its place and its focus: Back lands you on the song or album you picked.
    val layers = stack.takeLastWhile { it.route == Route.Player || it.route == Route.FullScreen || it.route == Route.Guests || it.route is Route.Recap }
    val top = stack.getOrNull(stack.size - layers.size - 1)
    val pageKey = top?.let { "e${it.n}" } ?: "tab:${tab.name}"
    val memory = memories.getOrPut(pageKey) { FocusMemory() }
    // Coming back to a page: put focus back where it was.
    val shown = remember { arrayOf(pageKey) }
    if (shown[0] != pageKey) {
        shown[0] = pageKey
        memory.restore = memory.last
    }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().padding(start = RAIL)) {
            saved.SaveableStateProvider(pageKey) {
                CompositionLocalProvider(LocalFocusMemory provides memory, LocalBringIntoViewSpec provides KeepClear) {
                    when (val route = top?.route) {
                        is Route.Album -> AlbumScreen(graph, go, route.id)
                        is Route.Artist -> ArtistScreen(graph, go, route.id)
                        is Route.Playlist -> PlaylistScreen(graph, go, route.id)
                        is Route.PickSongs -> PickSongsScreen(graph, go, route.id)
                        is Route.NamePlaylist -> NamePlaylistScreen(graph, go, route.id, route.songs)
                        else -> when (tab) {
                            Tab.Home -> HomeScreen(graph, go)
                            Tab.Search -> SearchScreen(graph, go)
                            Tab.Discover -> DiscoverScreen(graph, go)
                            Tab.Stars -> StarsScreen(graph, go)
                            Tab.Stats -> StatsScreen(graph, go)
                            Tab.Settings -> SettingsScreen(graph, go, activity)
                        }
                    }
                }
            }
        }
        Rail(graph, tab, onTab = { while (stack.isNotEmpty()) pop(); tab = it }, openPlayer = go.player, modifier = Modifier.align(Alignment.CenterStart))
    }
    val close = { if (stack.isNotEmpty()) pop() }
    for (layer in layers) {
        Layer(graph, onBack = close) {
            val route = layer.route
            if (route is Route.Recap) {
                Recap(route.stats) { close() }
                return@Layer
            }
            val ui by graph.player.ui.collectAsStateWithLifecycle()
            CoverTint(graph, ui.current?.cover) {
                when (route) {
                    Route.FullScreen -> FullScreen(graph) { close() }
                    Route.Guests -> GuestScreen(graph, go)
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
    // A dialog's window brings its own density; keep the app's 1280 x 720 canvas in it too.
    val density = LocalDensity.current
    Dialog(onDismissRequest = onBack, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        CompositionLocalProvider(LocalDensity provides density) {
        Box(Modifier.fillMaxSize().background(Ls.colors.bg).mediaKeys(graph.player)) {
            content()
            Note(graph, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp))
        }
        }
    }
}

// Scrolling with the remote: the focused row or tile is kept a comfortable distance from the
// edges, so the next one peeks in and nothing sits half off the screen or tight to its top.
private val KeepClear = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val margin = containerSize * 0.16f
        val end = offset + size
        return when {
            offset >= margin && end <= containerSize - margin -> 0f
            size > containerSize - 2 * margin || offset < margin -> offset - margin
            else -> end - (containerSize - margin)
        }
    }
}

// The rail down the left: icons while you browse, opening out with names when you move onto it.
// "Now playing" sits under the pages, with the song's cover, whenever something is playing.
private val RAIL = 88.dp
private val RAIL_OPEN = 248.dp

@Composable
private fun Rail(graph: TvGraph, tab: Tab, onTab: (Tab) -> Unit, openPlayer: () -> Unit, modifier: Modifier) {
    val c = Ls.colors
    val ui by graph.player.ui.collectAsStateWithLifecycle()
    var open by remember { mutableStateOf(false) }
    val width by animateDpAsState(if (open) RAIL_OPEN else RAIL, tween(220), label = "rail")
    Row(modifier.fillMaxHeight()) {
        Column(
            Modifier.width(width).fillMaxHeight()
                .background(Brush.horizontalGradient(listOf(Color(0xFF0E1119), Color(0xFF0C0F17))))
                .clipToBounds()
                .onFocusChanged { open = it.hasFocus }
                .focusGroup()
                .padding(horizontal = 12.dp, vertical = 40.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(Modifier.height(48.dp).padding(start = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Mark, contentDescription = "Lodestar", tint = c.accent, modifier = Modifier.size(28.dp))
                if (open) Text("Lodestar", style = Headline.copy(fontSize = 20.sp), color = c.ink, maxLines = 1, softWrap = false, modifier = Modifier.padding(start = 16.dp))
            }
            Spacer(Modifier.height(20.dp))
            RailItem(Icons.Home, Tab.Home, tab, open, onTab)
            RailItem(Icons.Search, Tab.Search, tab, open, onTab)
            RailItem(Icons.Compass, Tab.Discover, tab, open, onTab)
            RailItem(Icons.StarOutline, Tab.Stars, tab, open, onTab)
            RailItem(Icons.Stats, Tab.Stats, tab, open, onTab)
            val now = ui.current
            if (now != null) {
                Box(Modifier.padding(horizontal = 14.dp, vertical = 10.dp).fillMaxWidth().height(1.dp).background(c.line))
                RailEntry(
                    label = "Now playing", sub = now.title, open = open, selected = false, onClick = openPlayer,
                    leading = {
                        Box(contentAlignment = Alignment.Center) {
                            Cover(now.cover, 30.dp, RoundedCornerShape(7.dp))
                            if (ui.playing) Bars(Modifier.size(30.dp).clip(RoundedCornerShape(7.dp)).background(Color.Black.copy(alpha = 0.45f)))
                        }
                    },
                )
            }
            Spacer(Modifier.weight(1f))
            RailItem(Icons.Gear, Tab.Settings, tab, open, onTab)
        }
        // A soft shadow over the page while the rail is open.
        if (open) Box(Modifier.width(120.dp).fillMaxHeight().background(Brush.horizontalGradient(listOf(Color.Black.copy(alpha = 0.5f), Color.Transparent))))
    }
}

@Composable
private fun RailItem(icon: ImageVector, item: Tab, tab: Tab, open: Boolean, onTab: (Tab) -> Unit) {
    val c = Ls.colors
    val on = item == tab
    RailEntry(item.label, null, open, on, { onTab(item) }) {
        Icon(icon, contentDescription = item.label, tint = if (on) c.accent else c.muted, modifier = Modifier.size(24.dp))
    }
}

@Composable
private fun RailEntry(label: String, sub: String?, open: Boolean, selected: Boolean, onClick: () -> Unit, leading: @Composable () -> Unit) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Row(
        Modifier.fillMaxWidth().height(52.dp)
            .tvPick(RoundedCornerShape(14.dp), grow = 1f, source = source, onClick = onClick)
            .clip(RoundedCornerShape(14.dp))
            .background(when { focused -> c.raised; selected -> c.raised.copy(alpha = 0.6f); else -> Color.Transparent })
            .padding(start = 17.dp, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { leading() }
        if (open) Column(Modifier.padding(start = 16.dp)) {
            Text(label, style = BodyStrong.copy(fontSize = 17.sp), color = if (selected || focused) c.ink else c.soft, maxLines = 1, softWrap = false)
            if (sub != null) Text(sub, style = Body.copy(fontSize = 13.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

// Three little bars bouncing, over the cover in the rail while music plays.
@Composable
private fun Bars(modifier: Modifier) {
    val c = Ls.colors
    val t = rememberInfiniteTransition(label = "bars")
    val a by t.animateFloat(0.3f, 1f, infiniteRepeatable(tween(420), RepeatMode.Reverse), label = "a")
    val b by t.animateFloat(1f, 0.35f, infiniteRepeatable(tween(530), RepeatMode.Reverse), label = "b")
    val d by t.animateFloat(0.5f, 0.9f, infiniteRepeatable(tween(370), RepeatMode.Reverse), label = "d")
    Canvas(modifier) {
        val w = size.width / 7f
        val floor = size.height * 0.78f
        val tall = size.height * 0.5f
        listOf(a, b, d).forEachIndexed { i, v ->
            val x = w * (1.5f + i * 1.6f)
            drawRoundRect(c.accent, topLeft = Offset(x, floor - tall * v), size = Size(w, tall * v), cornerRadius = CornerRadius(w / 2f))
        }
    }
}
