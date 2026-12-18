// The visualisers: Aurora and Spectrum draw the music as it plays, from the player's own
// audio (AudioLevels). The phone's full player and the TV both use them.
package com.aldarbs.lodestar.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.playback.AudioLevels
import kotlin.math.pow

// The music right now, eased for drawing: one level per band from low to high, taken from
// the player's own audio (AudioLevels, no microphone). Levels rise quickly and fall slowly
// so the picture breathes rather than flickers. `bass` feeds the Halo's glow.
class Spectrum {
    val level = FloatArray(AudioLevels.BANDS)
    var frame by mutableLongStateOf(0L)
    var bass by mutableFloatStateOf(0f)
    // How loud the music is overall, eased, for the Halo.
    var energy by mutableFloatStateOf(0f)
    // The bass's recent level, for spotting kicks.
    var bassUsual = 0f
}

@Composable
fun rememberSpectrum(levels: AudioLevels, active: Boolean): Spectrum {
    val spectrum = remember { Spectrum() }
    LaunchedEffect(levels, active) {
        // Off: nothing to draw, so don't run every frame.
        if (!active) {
            spectrum.level.fill(0f)
            spectrum.bass = 0f
            spectrum.energy = 0f
            return@LaunchedEffect
        }
        while (true) {
            withFrameNanos { now ->
                // Android plays audio about a quarter of a second after it's analysed.
                val target = levels.at(now - 230_000_000L)
                var moving = false
                var bassNow = 0f
                for (i in spectrum.level.indices) {
                    val want = (target?.get(i) ?: 0f).coerceIn(0f, 1f).pow(1.6f)
                    if (i in 1..4) bassNow += want / 4f
                    val was = spectrum.level[i]
                    val eased = was + (want - was) * (if (want > was) 0.45f else 0.08f)
                    spectrum.level[i] = if (eased < 0.001f) 0f else eased
                    if (spectrum.level[i] != was) moving = true
                }
                // Paused and settled: stop redrawing until the music moves again.
                if (moving) {
                    spectrum.bass = (spectrum.level[1] + spectrum.level[2] + spectrum.level[3] + spectrum.level[4]) / 4f
                    val mean = spectrum.level.average().toFloat()
                    // The Halo rests at a level set by how loud the music is and flares on each
                    // kick: the bass jumping above its own recent level (same as the website).
                    spectrum.bassUsual += (bassNow - spectrum.bassUsual) * 0.03f
                    // Gentle on purpose: it swells and settles rather than flashing.
                    val kick = ((bassNow - spectrum.bassUsual * 1.05f) * 5f).coerceIn(0f, 1f)
                    val want = ((mean * 1.3f).coerceAtMost(0.45f) + kick * 0.6f).coerceIn(0f, 1f)
                    spectrum.energy += (want - spectrum.energy) * (if (want > spectrum.energy) 0.2f else 0.06f)
                    spectrum.frame = now
                }
            }
        }
    }
    return spectrum
}

// Aurora, as on the website's full-screen player: two soft waves of the accent colour
// rising from the bottom of the screen, shaped by the music from bass (left) to treble
// (right). The taller wave is fainter so the two read as depth.
@Composable
fun Aurora(spectrum: Spectrum, modifier: Modifier, loud: Boolean = false) {
    val c = Ls.colors
    // Loud: the TV's full screen, where the visualiser is the whole picture.
    val strength = (if (c.night) 1f else 0.8f) * (if (loud) 2.2f else 1f)
    Canvas(modifier) {
        spectrum.frame // redraw whenever the levels move
        val w = size.width
        val h = size.height
        val count = AudioLevels.BANDS
        val step = w / (count - 1)
        fun wave(scale: Float, alpha: Float) {
            val path = Path()
            path.moveTo(0f, h)
            var px = 0f
            var py = h - spectrum.level[0] * h * scale
            path.lineTo(px, py)
            for (b in 1 until count) {
                val x = b * step
                val y = h - spectrum.level[b] * h * scale
                path.quadraticBezierTo(px, py, (px + x) / 2f, (py + y) / 2f)
                px = x
                py = y
            }
            path.lineTo(w, py)
            path.lineTo(w, h)
            path.close()
            drawPath(
                path,
                Brush.verticalGradient(0f to c.accent, 1f to c.accent.copy(alpha = 0f), startY = h * (1f - scale), endY = h),
                alpha = (alpha * strength).coerceAtMost(1f),
            )
        }
        wave(0.95f, 0.18f)
        wave(0.7f, 0.32f)
    }
}

// Spectrum: a row of rounded bars rising from the bottom of the screen, bass on the left,
// treble on the right, each fading towards its foot.
@Composable
fun SpectrumBars(spectrum: Spectrum, modifier: Modifier, loud: Boolean = false) {
    val c = Ls.colors
    // Kept quiet: a soft glow behind the controls, not a meter to watch. Loud is for the TV's
    // full screen, where it's the whole picture.
    val strength = if (loud) 2.2f else if (c.night) 0.55f else 0.45f
    Canvas(modifier) {
        spectrum.frame // redraw whenever the levels move
        val count = AudioLevels.BANDS
        val gutter = 14.dp.toPx()
        val slot = (size.width - gutter * 2) / count
        val bar = slot * 0.44f
        val floor = 3.dp.toPx()
        for (b in 0 until count) {
            val h = floor + spectrum.level[b] * (size.height - floor) * 0.8f
            val x = gutter + b * slot + (slot - bar) / 2f
            drawRoundRect(
                Brush.verticalGradient(
                    0f to c.accent.copy(alpha = (0.4f * strength).coerceAtMost(1f)),
                    1f to c.accent.copy(alpha = (0.03f * strength).coerceAtMost(1f)),
                    startY = size.height - h, endY = size.height,
                ),
                topLeft = Offset(x, size.height - h),
                size = androidx.compose.ui.geometry.Size(bar, h),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(bar / 2f, bar / 2f),
            )
        }
    }
}

