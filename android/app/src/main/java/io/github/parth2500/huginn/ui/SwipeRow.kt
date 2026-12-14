package io.github.parth2500.huginn.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import kotlin.math.roundToInt

/** A button a swipe uncovers. */
class Swipe(val label: String, val icon: Int, val run: () -> Unit)

private val BUTTON = 80.dp

/**
 * Swipe left past the threshold to do [archive]; swipe right to leave [buttons] showing.
 * [onOpen] says whether this row is being swiped or left open; [open] turning false closes it.
 */
@Composable
fun SwipeRow(
    enabled: Boolean, open: Boolean, onOpen: (Boolean) -> Unit,
    archive: Swipe, buttons: List<Swipe>, content: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val reveal = with(LocalDensity.current) { (BUTTON * buttons.size).toPx() }
    val threshold = with(LocalDensity.current) { 96.dp.toPx() }
    var offset by remember { mutableFloatStateOf(0f) }
    var dragging by remember { mutableStateOf(false) }
    val shift by animateFloatAsState(offset, if (dragging) snap() else spring(), label = "swipe")
    LaunchedEffect(open, enabled) { if (!open || !enabled) offset = 0f }

    Box(Modifier.clipToBounds()) {
        if (shift > 0f) {
            Row(Modifier.matchParentSize()) {
                buttons.forEachIndexed { index, button ->
                    SwipeButton(button, if (index == 0) colors.primaryContainer else colors.surfaceContainerHigh) {
                        offset = 0f
                        onOpen(false)
                        button.run()
                    }
                }
            }
        } else if (shift < 0f) {
            Row(Modifier.matchParentSize().background(colors.primaryContainer), horizontalArrangement = Arrangement.End) {
                SwipeButton(archive, colors.primaryContainer) {}
            }
        }
        Box(
            Modifier.offset { IntOffset(shift.roundToInt(), 0) }
                .background(colors.background)
                .draggable(
                    rememberDraggableState { offset = (offset + it).coerceIn(-threshold * 1.5f, reveal * 1.2f) },
                    Orientation.Horizontal,
                    enabled = enabled,
                    onDragStarted = {
                        dragging = true
                        onOpen(true)
                    },
                    onDragStopped = {
                        dragging = false
                        val far = offset <= -threshold
                        offset = if (offset >= reveal / 2) reveal else 0f
                        if (offset == 0f) onOpen(false)
                        if (far) archive.run()
                    },
                ),
        ) { content() }
    }
}

@Composable
private fun SwipeButton(swipe: Swipe, color: Color, onClick: () -> Unit) {
    Column(
        Modifier.width(BUTTON).fillMaxHeight().background(color).clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(painterResource(swipe.icon), null)
        Text(swipe.label, style = MaterialTheme.typography.labelMedium)
    }
}
