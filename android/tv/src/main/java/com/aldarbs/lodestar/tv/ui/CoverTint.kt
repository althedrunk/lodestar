// Colours from the cover: the player and Full screen take their accent from the album art, so
// each album has its own glow. Picks the most vivid colour in a tiny copy of the cover, lifted
// enough to read on the night background. Falls back to your accent for dull or missing covers.
package com.aldarbs.lodestar.tv.ui

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.aldarbs.lodestar.tv.TvGraph
import com.aldarbs.lodestar.ui.LocalPalette
import com.aldarbs.lodestar.ui.Ls
import com.aldarbs.lodestar.ui.coverUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// Kept per cover, so going back to an album doesn't work it out again.
private val tints = HashMap<String, Color?>()

@Composable
fun CoverTint(graph: TvGraph, cover: String?, content: @Composable () -> Unit) {
    val on by graph.coverColours.collectAsStateWithLifecycle()
    val base = Ls.colors
    val context = LocalContext.current
    var tint by remember { mutableStateOf<Color?>(cover?.let { tints[it] }) }
    LaunchedEffect(cover, on) {
        if (!on || cover == null) { tint = null; return@LaunchedEffect }
        if (tints.containsKey(cover)) { tint = tints[cover]; return@LaunchedEffect }
        val request = ImageRequest.Builder(context).data(coverUrl(cover, 100)).size(48).allowHardware(false).build()
        val result = context.imageLoader.execute(request)
        val picked = (result as? SuccessResult)?.image?.toBitmap()?.let { withContext(Dispatchers.Default) { vivid(it) } }
        tints[cover] = picked
        tint = picked
    }
    val accent by animateColorAsState(tint ?: base.accent, tween(900), label = "tint")
    val onAccent = if (accent.luminance() > 0.45f) Color(0xFF0B0D14) else Color.White
    CompositionLocalProvider(LocalPalette provides base.copy(accent = accent, onAccent = onAccent)) { content() }
}

// The most vivid, reasonably bright colour in the picture, or null if it's all greys.
private fun vivid(bitmap: Bitmap): Color? {
    val w = bitmap.width
    val h = bitmap.height
    val pixels = IntArray(w * h)
    bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
    // Group by hue into 24 buckets, weighted by how colourful each pixel is.
    val weight = FloatArray(24)
    val sums = Array(24) { FloatArray(3) }
    val hsv = FloatArray(3)
    for (p in pixels) {
        android.graphics.Color.colorToHSV(p, hsv)
        val s = hsv[1]
        val v = hsv[2]
        if (s < 0.25f || v < 0.2f) continue
        val b = ((hsv[0] / 15f).toInt()).coerceIn(0, 23)
        val wgt = s * s * v
        weight[b] += wgt
        sums[b][0] += hsv[0] * wgt
        sums[b][1] += s * wgt
        sums[b][2] += v * wgt
    }
    val best = weight.indices.maxByOrNull { weight[it] } ?: return null
    if (weight[best] < pixels.size * 0.02f) return null
    val hue = sums[best][0] / weight[best]
    // Lifted so it glows on the dark background and reads as an accent.
    val sat = (sums[best][1] / weight[best]).coerceIn(0.45f, 0.8f)
    val value = (sums[best][2] / weight[best]).coerceAtLeast(0.85f)
    return Color(android.graphics.Color.HSVToColor(floatArrayOf(hue, sat, value)))
}
