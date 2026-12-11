// How things look when the remote lands on them: a little bigger, with a ring in your accent,
// so you can tell from across the room. Everything you can pick uses it.
package com.aldarbs.lodestar.tv.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aldarbs.lodestar.ui.Ls

// onClick runs on OK; onLongClick on holding OK (starring, everywhere in the TV app).
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
fun Modifier.tvPick(
    shape: Shape = RoundedCornerShape(14.dp),
    grow: Float = 1.06f,
    ring: Dp = 3.dp,
    onLongClick: (() -> Unit)? = null,
    source: MutableInteractionSource? = null,
    onClick: () -> Unit,
): Modifier = composed {
    val own = remember { MutableInteractionSource() }
    val source = source ?: own
    val focused by source.collectIsFocusedAsState()
    val scale by animateFloatAsState(if (focused) grow else 1f, spring(stiffness = 600f), label = "pick")
    val accent = Ls.colors.accent
    this
        .graphicsLayer { scaleX = scale; scaleY = scale }
        .border(ring, if (focused) accent else Color.Transparent, shape)
        .combinedClickable(
            interactionSource = source,
            indication = null,
            onLongClick = onLongClick,
            onClick = onClick,
        )
}

// Whether something is focused, for pieces that change more than their ring (a filled button).
@Composable
fun rememberFocus(): Pair<MutableInteractionSource, Boolean> {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    return source to focused
}
