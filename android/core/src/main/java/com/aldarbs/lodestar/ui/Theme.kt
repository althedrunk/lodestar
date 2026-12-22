// Lodestar's look, copied from the website (web/src/styles.css): the night and day themes,
// the six accents, Sora for headings and Geist for everything else.
package com.aldarbs.lodestar.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.aldarbs.lodestar.core.R
import com.aldarbs.lodestar.data.Look

@Immutable
data class Palette(
    val night: Boolean,
    val bg: Color,
    val surface: Color,
    val raised: Color,
    val ink: Color,
    val inkHi: Color,
    val soft: Color,
    val muted: Color,
    val faint: Color,
    val dim: Color,
    val danger: Color,
    val warn: Color,
    val line: Color,
    val lineStrong: Color,
    val accent: Color,
    val onAccent: Color,
    val bar: Color,
)

// Each accent has a night shade and a day shade, as on the website.
val ACCENTS = listOf(
    Triple("polar", Color(0xFF8CC8FF), Color(0xFF1F6FC4)),
    Triple("lavender", Color(0xFFB9A4FF), Color(0xFF6A4FD8)),
    Triple("rose", Color(0xFFFF8FB1), Color(0xFFC2386A)),
    Triple("champagne", Color(0xFFE8C27A), Color(0xFF946812)),
    Triple("aurora", Color(0xFF6FE3D2), Color(0xFF0E8577)),
    Triple("starlight", Color(0xFFEDEFF5), Color(0xFF0E1322)),
)

fun accentName(id: String) = when (id) {
    "polar" -> "Polar"
    "lavender" -> "Lavender"
    "rose" -> "Rose"
    "champagne" -> "Champagne"
    "aurora" -> "Aurora"
    else -> "Starlight"
}

fun palette(look: Look): Palette {
    val night = look.theme != "day"
    val accent = ACCENTS.firstOrNull { it.first == look.accent } ?: ACCENTS.first()
    return if (night) Palette(
        night = true,
        bg = Color(0xFF0B0D14), surface = Color(0xFF12151F), raised = Color(0xFF1A1E2B),
        ink = Color(0xFFEDEFF5), inkHi = Color.White, soft = Color(0xFFB8BDCC), muted = Color(0xFF9198AC),
        faint = Color(0xFF767D92), dim = Color(0xFF4A5064), danger = Color(0xFFFF9AA8), warn = Color(0xFFF0B45A),
        line = Color.White.copy(alpha = 0.07f), lineStrong = Color.White.copy(alpha = 0.16f),
        accent = accent.second, onAccent = Color(0xFF0B0D14), bar = Color(0xFF131621),
    ) else Palette(
        night = false,
        bg = Color(0xFFF3F5F9), surface = Color.White, raised = Color(0xFFE7EBF2),
        ink = Color(0xFF0E1322), inkHi = Color.Black, soft = Color(0xFF384055), muted = Color(0xFF5B6377),
        faint = Color(0xFF697186), dim = Color(0xFFA2A9B9), danger = Color(0xFFC2304A), warn = Color(0xFF9A5B00),
        line = Color(0xFF0E1322).copy(alpha = 0.07f), lineStrong = Color(0xFF0E1322).copy(alpha = 0.16f),
        accent = accent.third, onAccent = Color.White, bar = Color.White,
    )
}

// Sora and Geist are variable fonts: each weight has to name its point on the weight axis,
// or Android draws every weight at the font's default (which made the app look thin).
@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, weight: Int) =
    Font(res, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))

val Sora = FontFamily(
    variable(R.font.sora, 400),
    variable(R.font.sora, 500),
    variable(R.font.sora, 600),
    variable(R.font.sora, 700),
)

val Geist = FontFamily(
    variable(R.font.geist, 400),
    variable(R.font.geist, 500),
    variable(R.font.geist, 600),
    variable(R.font.geist, 700),
)

// Sizes follow the website on a phone: headings in Sora at 600 with tight tracking (-0.035em),
// everything else in Geist.
object Type {
    val display = TextStyle(fontFamily = Sora, fontWeight = FontWeight.SemiBold, fontSize = 32.sp, lineHeight = 36.sp, letterSpacing = (-1.1).sp)
    val title = TextStyle(fontFamily = Sora, fontWeight = FontWeight.SemiBold, fontSize = 30.sp, lineHeight = 34.sp, letterSpacing = (-1.05).sp)
    val heading = TextStyle(fontFamily = Sora, fontWeight = FontWeight.SemiBold, fontSize = 22.sp, lineHeight = 27.sp, letterSpacing = (-0.75).sp)
    val body = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 21.sp)
    val bodyStrong = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 21.sp)
    val row = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 21.sp)
    val small = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 18.sp)
    val label = TextStyle(fontFamily = Geist, fontWeight = FontWeight.Medium, fontSize = 11.sp, lineHeight = 14.sp)
    val button = TextStyle(fontFamily = Geist, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, lineHeight = 20.sp)
}

val LocalPalette = staticCompositionLocalOf { palette(Look("night", "polar")) }

object Ls {
    val colors: Palette @Composable get() = LocalPalette.current
}

@Composable
fun LodestarTheme(look: Look, content: @Composable () -> Unit) {
    val p = palette(look)
    val scheme = if (p.night) darkColorScheme(
        primary = p.accent, onPrimary = p.onAccent, background = p.bg, onBackground = p.ink,
        surface = p.surface, onSurface = p.ink, surfaceVariant = p.raised, onSurfaceVariant = p.muted, outline = p.lineStrong,
    ) else lightColorScheme(
        primary = p.accent, onPrimary = p.onAccent, background = p.bg, onBackground = p.ink,
        surface = p.surface, onSurface = p.ink, surfaceVariant = p.raised, onSurfaceVariant = p.muted, outline = p.lineStrong,
    )
    CompositionLocalProvider(LocalPalette provides p) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
