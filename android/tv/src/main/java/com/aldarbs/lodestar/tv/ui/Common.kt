// The TV app's building blocks: type, buttons, cover tiles, rows and loading. Sizes are for a
// 1280 x 720 canvas (TvActivity scales it to the screen), read from the sofa.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.ui.Geist
import com.aldarbs.lodestar.ui.Icons
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.Sora
import com.aldarbs.lodestar.ui.coverUrl

val Headline = TextStyle(fontFamily = Sora, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp)
val Body = TextStyle(fontFamily = Geist)
val BodyStrong = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Medium)

// Screens sit inside the TV's safe area (TVs can crop about 5% off each edge): 56 dp in
// from the rail, 64 from the right, 48 from the top.
val ScreenPadding = PaddingValues(start = 56.dp, end = 64.dp, top = 48.dp, bottom = 40.dp)

@Composable
fun PillButton(
    text: String, modifier: Modifier = Modifier, filled: Boolean = false, icon: ImageVector? = null,
    onLongClick: (() -> Unit)? = null, onClick: () -> Unit,
) {
    val c = Ls.colors
    Row(
        modifier
            .tvPick(RoundedCornerShape(28.dp), onLongClick = onLongClick, onClick = onClick)
            .clip(RoundedCornerShape(28.dp))
            .background(if (filled) c.accent else c.raised)
            .padding(horizontal = 26.dp, vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (icon != null) Icon(icon, null, tint = if (filled) c.onAccent else c.ink, modifier = Modifier.size(18.dp))
        Text(text, style = BodyStrong.copy(fontSize = 17.sp), color = if (filled) c.onAccent else c.ink)
    }
}

// A round button with an icon; its name shows underneath while it's focused.
@Composable
fun RoundButton(
    icon: ImageVector, label: String, size: Int = 56, filled: Boolean = false, lit: Boolean = false,
    modifier: Modifier = Modifier, onClick: () -> Unit,
) {
    val c = Ls.colors
    val (source, focused) = rememberFocus()
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            modifier.size(size.dp).tvPick(CircleShape, source = source, onClick = onClick).clip(CircleShape)
                .background(if (filled) c.accent else c.raised),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = label, tint = when { filled -> c.onAccent; lit -> c.accent; else -> c.ink }, modifier = Modifier.size((size * 0.4f).dp))
        }
        // The name hangs under the button without taking room, so focusing a button never
        // nudges its neighbours along.
        Text(
            if (focused) label else " ", style = Body.copy(fontSize = 13.sp), color = c.soft, maxLines = 1, softWrap = false,
            modifier = Modifier.padding(top = 6.dp).width(size.dp).wrapContentWidth(unbounded = true),
        )
    }
}

@Composable
fun Field(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier,
    type: KeyboardType = KeyboardType.Text, secret: Boolean = false,
) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) }, singleLine = true,
        textStyle = Body.copy(fontSize = 20.sp, color = Ls.colors.inkHi),
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else type),
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        modifier = modifier.width(560.dp),
    )
}

// Fetches pictures ahead into the disk cache (not memory, which the screen's own tiles fill as
// they're drawn), so scrolling to them shows them at once rather than loading in.
fun prefetchCovers(context: android.content.Context, urls: List<String?>) {
    val loader = coil3.SingletonImageLoader.get(context)
    urls.filterNotNull().distinct().take(40).forEach { url ->
        val at = coverUrl(url, 500) ?: return@forEach
        loader.enqueue(
            coil3.request.ImageRequest.Builder(context).data(at)
                .memoryCachePolicy(coil3.request.CachePolicy.DISABLED)
                .size(64)
                .build(),
        )
    }
}

@Composable
fun Cover(url: String?, size: Dp, shape: Shape = RoundedCornerShape(14.dp), modifier: Modifier = Modifier) {
    AsyncImage(
        model = coverUrl(url, if (size > 240.dp) 1000 else 500), contentDescription = null, contentScale = ContentScale.Crop,
        modifier = modifier.size(size).clip(shape).background(Ls.colors.raised),
    )
}

// A cover with its title and a second line, for rows and grids. art: something else to draw in
// the cover's place.
@Composable
fun Tile(
    cover: String?, title: String, sub: String?, modifier: Modifier = Modifier, size: Dp = 160.dp, round: Boolean = false,
    starred: Boolean = false, onLongClick: (() -> Unit)? = null, art: (@Composable () -> Unit)? = null, onClick: () -> Unit,
) {
    val c = Ls.colors
    val shape = if (round) CircleShape else RoundedCornerShape(14.dp)
    Column(Modifier.width(size), verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = if (round) Alignment.CenterHorizontally else Alignment.Start) {
        Box(modifier.tvPick(shape, grow = 1.08f, onLongClick = onLongClick, onClick = onClick)) {
            if (art != null) art() else Cover(cover, size, shape)
            if (starred) {
                Box(
                    Modifier.align(Alignment.TopEnd).padding(8.dp).size(30.dp).clip(CircleShape).background(c.bg.copy(alpha = 0.75f)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.StarFilled, "Starred", tint = c.accent, modifier = Modifier.size(16.dp)) }
            }
        }
        Text(title, style = BodyStrong.copy(fontSize = 15.sp), color = c.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (sub != null) Text(sub, style = Body.copy(fontSize = 13.sp), color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// The round tick at the end of a row you can choose: filled when it's chosen.
@Composable
fun PickTick(on: Boolean) {
    val c = Ls.colors
    Box(
        Modifier.size(28.dp).clip(CircleShape).then(if (on) Modifier.background(c.accent) else Modifier.border(2.dp, c.lineStrong, CircleShape)),
        contentAlignment = Alignment.Center,
    ) { if (on) Icon(Icons.Tick, "Chosen", tint = c.onAccent, modifier = Modifier.size(16.dp)) }
}

@Composable
fun RowTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, style = Headline.copy(fontSize = 22.sp), color = Ls.colors.ink, modifier = modifier.padding(bottom = 14.dp))
}

// A titled row of tiles inside a screen's LazyColumn. cover: each tile's picture, fetched for
// the whole row as soon as it appears, so the ones off to the right are there when you get to them.
fun <T> LazyListScope.tileRow(title: String, items: List<T>, key: (T) -> Any, cover: ((T) -> String?)? = null, tile: @Composable (T) -> Unit) {
    if (items.isEmpty()) return
    item(key = "row:$title") {
        if (cover != null) {
            val context = androidx.compose.ui.platform.LocalContext.current
            LaunchedEffect(items) { prefetchCovers(context, items.map(cover)) }
        }
        Column(Modifier.fillMaxWidth().padding(bottom = 28.dp)) {
            RowTitle(title)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(22.dp), contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)) {
                items(items.size, key = { key(items[it]) }) { tile(items[it]) }
            }
        }
    }
}

@Composable
fun Quiet(text: String, modifier: Modifier = Modifier) {
    Text(text, style = Body.copy(fontSize = 18.sp), color = Ls.colors.muted, modifier = modifier)
}

sealed interface Load<out T> {
    data object Busy : Load<Nothing>
    data class Done<T>(val value: T) : Load<T>
    data class Failed(val message: String) : Load<Nothing>
}

class Loaded<T>(val state: Load<T>, val reload: () -> Unit)

// Fetches once per key, and again on reload() (after starring something, say) without
// blanking what's shown.
@Composable
fun <T> rememberLoad(vararg keys: Any?, fetch: suspend () -> T): Loaded<T> {
    var state by remember(*keys) { mutableStateOf<Load<T>>(Load.Busy) }
    var round by remember(*keys) { mutableIntStateOf(0) }
    LaunchedEffect(*keys, round) {
        state = try {
            Load.Done(fetch())
        } catch (e: ApiError) {
            if (state is Load.Done) return@LaunchedEffect else Load.Failed(e.message ?: "Something went wrong")
        }
    }
    return Loaded(state) { round++ }
}

fun clock(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}

fun minutes(seconds: Int?): String = if (seconds == null) "" else clock(seconds * 1000L)
