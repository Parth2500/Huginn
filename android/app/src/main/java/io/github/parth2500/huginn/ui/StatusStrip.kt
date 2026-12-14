package io.github.parth2500.huginn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.core.Status

/** Says so when what's on screen may be behind the server. */
@Composable
fun StatusStrip(status: Status) {
    val words = when (status) {
        Status.CONNECTING -> "Connecting…"
        Status.OFFLINE -> "No connection"
        Status.UPDATE_NEEDED -> "Update Huginn to keep chatting."
        Status.ONLINE, Status.SIGNED_OUT -> return
    }
    Text(
        words,
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant).padding(6.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
        textAlign = TextAlign.Center,
    )
}
