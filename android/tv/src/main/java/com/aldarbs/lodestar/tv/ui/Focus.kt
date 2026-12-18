// How things look and act when the remote lands on them: a little bigger, with a ring in your
// accent, so you can tell from across the room. OK picks; holding OK does the long action
// (starring, everywhere in the TV app). Everything you can pick uses this.
package com.aldarbs.lodestar.tv.ui

import android.view.KeyEvent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.currentCompositeKeyHash
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.ui.Ls

private val OK_KEYS = setOf(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_BUTTON_A)

fun Modifier.tvPick(
    shape: Shape = RoundedCornerShape(14.dp),
    grow: Float = 1.06f,
    ring: Dp = 3.dp,
    onLongClick: (() -> Unit)? = null,
    source: MutableInteractionSource? = null,
    onClick: () -> Unit,
): Modifier = composed {
    val own = remember { MutableInteractionSource() }
    val interactions = source ?: own
    // Where this sits in the page, the same each time the page is shown, so the page can
    // remember what was focused and put focus back when you return to it.
    val memory = LocalFocusMemory.current
    val spot = currentCompositeKeyHash
    val requester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        if (memory != null && memory.restore == spot) {
            memory.restore = null
            runCatching { requester.requestFocus() }
        }
    }
    val focused by interactions.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (focused) grow else 1f, spring(stiffness = 600f), label = "pick")
    val accent = Ls.colors.accent
    val click by rememberUpdatedState(onClick)
    val long by rememberUpdatedState(onLongClick)
    // Held OK: the long action fires once while it's held, and the release doesn't also pick.
    var held by remember { mutableStateOf(false) }
    this
        .focusRequester(requester)
        .onFocusChanged { if (it.isFocused) memory?.last = spot }
        .onPreviewKeyEvent { event ->
            val key = event.nativeKeyEvent
            if (key.keyCode !in OK_KEYS) return@onPreviewKeyEvent false
            when (key.action) {
                KeyEvent.ACTION_DOWN -> {
                    if (key.repeatCount == 0) held = false
                    val action = long
                    if (action != null && !held && (key.isLongPress || key.repeatCount >= 10)) {
                        held = true
                        action()
                    }
                }
                KeyEvent.ACTION_UP -> {
                    if (!held && !key.isCanceled) click()
                    held = false
                }
            }
            true
        }
        .graphicsLayer { scaleX = scale; scaleY = scale }
        .border(ring, if (focused) accent else Color.Transparent, shape)
        .clickable(interactionSource = interactions, indication = null) { click() }
}

// What a page last had focused, and what to focus when it's shown again.
class FocusMemory {
    var last: Int? = null
    var restore: Int? = null
}

val LocalFocusMemory = staticCompositionLocalOf<FocusMemory?> { null }

// Focus `requester` when a page first opens, but not when you come back to it: then focus
// returns to what you had (see tvPick).
@Composable
fun FocusFirst(requester: FocusRequester, vararg keys: Any?, enabled: Boolean = true) {
    val memory = LocalFocusMemory.current
    LaunchedEffect(*keys, enabled) {
        if (enabled && memory?.last == null) runCatching { requester.requestFocus() }
    }
}

// Whether something is focused, for pieces that change more than their ring (a label).
@Composable
fun rememberFocus(): Pair<MutableInteractionSource, Boolean> {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    return source to focused
}

// The remote's fast forward and rewind: a tap skips to the next or previous song; holding scrubs
// through this one, faster the longer you hold. Used at the root of every window, so it works
// wherever you are in the app. (In the background, the TV's own handling applies.)
fun Modifier.mediaKeys(player: com.aldarbs.lodestar.playback.PlayerHub): Modifier = composed {
    var scrubbed by remember { mutableStateOf(false) }
    onPreviewKeyEvent { event ->
        val key = event.nativeKeyEvent
        val forward = when (key.keyCode) {
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> true
            KeyEvent.KEYCODE_MEDIA_REWIND -> false
            else -> return@onPreviewKeyEvent false
        }
        when (key.action) {
            KeyEvent.ACTION_DOWN -> {
                if (key.repeatCount == 0) scrubbed = false
                else {
                    scrubbed = true
                    val ui = player.ui.value
                    val length = ui.durationMs.takeIf { it > 0 } ?: ((ui.current?.durationS ?: 0) * 1000L)
                    val step = if (key.repeatCount > 30) 4000L else 1500L
                    val to = ui.positionMs + if (forward) step else -step
                    if (length > 0) player.seekTo(to.coerceIn(0, length - 1000))
                }
            }
            KeyEvent.ACTION_UP -> {
                if (!scrubbed && !key.isCanceled) { if (forward) player.next() else player.previous() }
                scrubbed = false
            }
        }
        true
    }
}
