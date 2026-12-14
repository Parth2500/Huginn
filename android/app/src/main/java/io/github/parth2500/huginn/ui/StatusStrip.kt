package io.github.parth2500.huginn.ui

import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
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
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.core.Status

/** Says so when what's on screen may be behind the server. */
@Composable
fun StatusStrip(status: Status) {
    val words = when (status) {
        Status.CONNECTING -> "Connecting…"
        Status.OFFLINE -> "No connection"
        Status.UPDATE_NEEDED -> "Update Huginn to keep chatting."
        Status.ONLINE, Status.SIGNED_OUT -> null
    }
    // Kept while it animates away.
    var shown by remember { mutableStateOf(words to status) }
    if (words != null) shown = words to status
    AnimatedVisibility(words != null) {
        Row(
            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant).padding(8.dp)
                .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val ink = MaterialTheme.colorScheme.onSurfaceVariant
            if (shown.second == Status.CONNECTING) Orb(OrbState.Searching, size = 20.dp, color = ink)
            Text(shown.first.orEmpty(), color = ink, style = MaterialTheme.typography.labelLarge)
        }
    }
}
