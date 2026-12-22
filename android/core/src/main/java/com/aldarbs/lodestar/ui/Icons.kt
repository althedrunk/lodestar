// The website's own line icons (web/src/icons.tsx), drawn from the same paths so the app and the
// site look like one product.
package com.aldarbs.lodestar.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

private fun circle(cx: Float, cy: Float, r: Float) =
    "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"

private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float) =
    "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a$r $r 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a$r $r 0 0 1 $r ${-r}z"

private fun line(name: String, vararg paths: String, width: Float = 1.8f): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        for (d in paths) {
            addPath(
                addPathNodes(d), fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = width,
                strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
            )
        }
    }.build()

private fun solid(name: String, vararg paths: String): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        for (d in paths) addPath(addPathNodes(d), fill = SolidColor(Color.Black))
    }.build()

const val STAR_PATH = "M12 1l2.2 8.8L23 12l-8.8 2.2L12 23l-2.2-8.8L1 12l8.8-2.2z"

object Icons {
    val Home = line("home", "M4 10l8-6 8 6v10h-5v-6H9v6H4z")
    val Search = line("search", circle(11f, 11f, 6.5f), "M16 16l4.5 4.5")
    val Library = line("library", "M5 4v16M10 4v16M14.5 4.5l5 15")
    val Compass = line("compass", circle(12f, 12f, 8.5f), "M14.8 9.2l-1.6 4-4 1.6 1.6-4z")
    val Gear = line(
        "gear", circle(12f, 12f, 3f),
        "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1 .1a2 2 0 1 1 -2.8 2.8l-.1 -.1a1.7 1.7 0 0 0 -1.8 -.3 1.7 1.7 0 0 0 -1 1.5V21a2 2 0 0 1 -4 0v-.1a1.7 1.7 0 0 0 -1.1 -1.5 1.7 1.7 0 0 0 -1.8 .3l-.1 .1a2 2 0 1 1 -2.8 -2.8l.1 -.1a1.7 1.7 0 0 0 .3 -1.8 1.7 1.7 0 0 0 -1.5 -1H3a2 2 0 0 1 0 -4h.1a1.7 1.7 0 0 0 1.5 -1.1 1.7 1.7 0 0 0 -.3 -1.8l-.1 -.1a2 2 0 1 1 2.8 -2.8l.1 .1a1.7 1.7 0 0 0 1.8 .3H9a1.7 1.7 0 0 0 1 -1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8 -.3l.1 -.1a2 2 0 1 1 2.8 2.8l-.1 .1a1.7 1.7 0 0 0 -.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0 -1.5 1z",
    )
    val Back = line("back", "M15 5l-7 7 7 7", width = 2f)
    val Down = line("down", "M5 9l7 7 7-7", width = 2f)
    val Shuffle = line("shuffle", "M16 4h4v4M4 20L20 4M20 16v4h-4M15 15l5 5M4 4l5 5")
    val Repeat = line("repeat", "M17 3l3 3 -3 3M4 11V9a3 3 0 0 1 3 -3h13M7 21l-3 -3 3 -3M20 13v2a3 3 0 0 1 -3 3H4")
    val RepeatOne = ImageVector.Builder("repeat-one", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(addPathNodes("M17 3l3 3 -3 3M4 11V9a3 3 0 0 1 3 -3h13M7 21l-3 -3 3 -3M20 13v2a3 3 0 0 1 -3 3H4"), stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        addPath(addPathNodes("M11.5 10.5l1-0.5v4.5"), stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.6f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
    }.build()
    val Play = solid("play", "M7 4.5v15l12.5-7.5z")
    val Pause = solid("pause", rect(6f, 4.5f, 4f, 15f, 1.2f), rect(14f, 4.5f, 4f, 15f, 1.2f))
    val Prev = solid("prev", "M19 5v14L9 12z", rect(5f, 5f, 2f, 14f, 1f))
    val Next = solid("next", "M5 5v14l10-7z", rect(17f, 5f, 2f, 14f, 1f))
    val StarOutline = line("star", STAR_PATH, width = 1.6f)
    val StarFilled = ImageVector.Builder("star-on", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(addPathNodes(STAR_PATH), fill = SolidColor(Color.Black), stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.6f, strokeLineJoin = StrokeJoin.Round)
    }.build()
    val Mark = solid("mark", STAR_PATH)
    val Close = line("close", "M6.5 6.5l11 11M17.5 6.5l-11 11", width = 2f)
    val Download = line("download", "M12 4v11", "M7.5 10.5L12 15l4.5-4.5", "M5 19.5h14", width = 2f)
    val Stats = line("stats", "M5 20V11M12 20V4M19 20v-6", width = 2f)
    val Expand = line("expand", "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", width = 2f)
    val Note = line("note", "M9 18V5l11-2v13", circle(6.5f, 18f, 2.5f), circle(17.5f, 16f, 2.5f))
    val Lyrics = line("lyrics", "M4 6h16M4 11h12M4 16h8", circle(17.5f, 18f, 2.5f), "M20 18V10")
    val Queue = line("queue", "M4 6h12M4 11h12M4 16h7", "M15.5 13.5v7l5.5-3.5z")
    val Moon = line("moon", "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z")
    val Volume = line("volume", "M4 9v6h4l5 4V5L8 9z", "M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12")
    val VolumeLow = line("volume-low", "M4 9v6h4l5 4V5L8 9z", "M16.5 8.5a5 5 0 010 7")
    val Tv = line("tv", rect(3f, 4.5f, 18f, 12.5f, 2f), "M8.5 20.5h7M12 17v3.5")
    val Mic = line("mic", rect(9f, 3f, 6f, 11f, 3f), "M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21")
    val Erase = line("erase", "M9 5h11v14H9l-6-7z", "M12.5 9.5l5 5M17.5 9.5l-5 5")
    val Plus = line("plus", "M12 5v14M5 12h14", width = 2f)
    val AddTo = line("add-to", "M4 6h13M4 11h13M4 16h7M17.5 14v7M14 17.5h7")
    val Playlist = line("playlist", "M4 6h16M4 11h10M4 16h7", circle(15.5f, 17.5f, 2.5f), "M18 17.5V10l3 1")
    val Grip = solid("grip", circle(9f, 6f, 1.5f), circle(15f, 6f, 1.5f), circle(9f, 12f, 1.5f), circle(15f, 12f, 1.5f), circle(9f, 18f, 1.5f), circle(15f, 18f, 1.5f))
    val Edit = line("edit", "M4 20h4L19 9l-4-4L4 16zM13 7l4 4")
    val Tick = line("tick", "M5 12.5l4.5 4.5L19 7.5", width = 2.6f)
}
