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
    val focused by interactions.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (focused) grow else 1f, spring(stiffness = 600f), label = "pick")
    val accent = Ls.colors.accent
    val click by rememberUpdatedState(onClick)
    val long by rememberUpdatedState(onLongClick)
    // Held OK: the long action fires once while it's held, and the release doesn't also pick.
    var held by remember { mutableStateOf(false) }
    this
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

// Whether something is focused, for pieces that change more than their ring (a label).
@Composable
fun rememberFocus(): Pair<MutableInteractionSource, Boolean> {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    return source to focused
}
