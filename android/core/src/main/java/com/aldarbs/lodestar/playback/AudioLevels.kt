// How loud each part of the music is right now, for the visualiser behind the full-screen
// player. It listens to the decoded audio inside the player itself (a Media3 tee in the
// audio sink), so it needs no microphone permission and hears only Lodestar's own sound.
package com.aldarbs.lodestar.playback

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

@OptIn(UnstableApi::class)
class AudioLevels : TeeAudioProcessor.AudioBufferSink {
    companion object {
        const val BANDS = 32
        private const val SIZE = 1024 // samples per look, about 23 ms at 44.1 kHz
        private const val LOW_HZ = 40.0
        private const val HIGH_HZ = 16_000.0
        private const val FLOOR_DB = -62.0
    }

    // Recent levels (0 to 1, one per band) with when each was made. Audio is analysed as
    // it goes into Android's output buffer, roughly a quarter of a second before you hear
    // it, so the visualiser asks for levels from that long ago (see at()).
    private class Snapshot(val at: Long, val levels: FloatArray)
    private val history = arrayOfNulls<Snapshot>(48)
    @Volatile private var newest = -1

    private var sampleRate = 44_100
    private var channels = 2
    private var encoding = C.ENCODING_PCM_16BIT

    private val window = FloatArray(SIZE) { (0.5 - 0.5 * cos(2 * PI * it / (SIZE - 1))).toFloat() }
    private val samples = FloatArray(SIZE)
    private var filled = 0
    private val re = FloatArray(SIZE)
    private val im = FloatArray(SIZE)
    private var edges = bandEdges(sampleRate)

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        sampleRate = sampleRateHz
        channels = channelCount.coerceAtLeast(1)
        this.encoding = encoding
        filled = 0
        edges = bandEdges(sampleRateHz)
    }

    // Runs on the playback thread for every chunk of audio: mix to mono and analyse each
    // full window. Cheap enough (one 1024-point FFT about 43 times a second).
    override fun handleBuffer(buffer: ByteBuffer) {
        val b = buffer.duplicate().order(ByteOrder.nativeOrder())
        when (encoding) {
            C.ENCODING_PCM_16BIT -> {
                val frames = b.remaining() / (2 * channels)
                repeat(frames) {
                    var sum = 0f
                    repeat(channels) { sum += b.short / 32768f }
                    add(sum / channels)
                }
            }
            C.ENCODING_PCM_FLOAT -> {
                val frames = b.remaining() / (4 * channels)
                repeat(frames) {
                    var sum = 0f
                    repeat(channels) { sum += b.float }
                    add(sum / channels)
                }
            }
            else -> Unit // other layouts are rare here; the visualiser just stays still
        }
    }

    private fun add(sample: Float) {
        samples[filled++] = sample
        if (filled == SIZE) {
            analyse()
            filled = 0
        }
    }

    private fun analyse() {
        for (i in 0 until SIZE) {
            re[i] = samples[i] * window[i]
            im[i] = 0f
        }
        fft(re, im)
        val out = FloatArray(BANDS)
        // A full-scale sine through a Hann window peaks at SIZE / 4.
        val scale = 4f / SIZE
        for (band in 0 until BANDS) {
            val from = edges[band]
            val to = maxOf(edges[band + 1], from + 1)
            var peak = 0f
            for (bin in from until to) {
                val m = sqrt(re[bin] * re[bin] + im[bin] * im[bin]) * scale
                if (m > peak) peak = m
            }
            val db = 20 * log10(peak.coerceAtLeast(1e-6f).toDouble())
            out[band] = ((db - FLOOR_DB) / -FLOOR_DB).toFloat().coerceIn(0f, 1f)
        }
        val slot = (newest + 1) % history.size
        history[slot] = Snapshot(System.nanoTime(), out)
        newest = slot
    }

    // The levels being heard at `nanos` (System.nanoTime), or null when nothing has been
    // analysed lately (paused, stopped, or between songs).
    fun at(nanos: Long, staleAfterNanos: Long = 350_000_000L): FloatArray? {
        val top = newest
        if (top < 0) return null
        var best: Snapshot? = null
        for (k in history.indices) {
            val s = history[(top - k + history.size) % history.size] ?: break
            if (s.at <= nanos) { best = s; break }
        }
        return best?.takeIf { nanos - it.at < staleAfterNanos }?.levels
    }

    // FFT bins where each band starts, spaced evenly on a log scale like the ear hears.
    private fun bandEdges(rate: Int): IntArray {
        val binHz = rate.toDouble() / SIZE
        val top = minOf(HIGH_HZ, rate / 2.0 - binHz)
        return IntArray(BANDS + 1) { i ->
            val hz = LOW_HZ * (top / LOW_HZ).pow(i.toDouble() / BANDS)
            (hz / binHz).toInt().coerceIn(1, SIZE / 2)
        }
    }

    // In-place radix-2 FFT.
    private fun fft(x: FloatArray, y: FloatArray) {
        val n = x.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
            j = j xor bit
            if (i < j) {
                var t = x[i]; x[i] = x[j]; x[j] = t
                t = y[i]; y[i] = y[j]; y[j] = t
            }
        }
        var len = 2
        while (len <= n) {
            val angle = -2 * PI / len
            val wr = cos(angle).toFloat()
            val wi = sin(angle).toFloat()
            var i = 0
            while (i < n) {
                var cr = 1f
                var ci = 0f
                for (k in 0 until len / 2) {
                    val a = i + k
                    val bIdx = a + len / 2
                    val tr = x[bIdx] * cr - y[bIdx] * ci
                    val ti = x[bIdx] * ci + y[bIdx] * cr
                    x[bIdx] = x[a] - tr; y[bIdx] = y[a] - ti
                    x[a] += tr; y[a] += ti
                    val nr = cr * wr - ci * wi
                    ci = cr * wi + ci * wr
                    cr = nr
                }
                i += len
            }
            len = len shl 1
        }
    }
}
