package io.github.parth2500.huginn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.initials
import io.github.parth2500.huginn.core.tone

// The web's --tone-0 to --tone-7.
private val Tones = listOf(0xFFB91C1C, 0xFF0F766E, 0xFFA16207, 0xFF7E22CE, 0xFF15803D, 0xFFBE185D, 0xFF0369A1, 0xFFC2410C)
    .map(::Color)

/**
 * [picture] over initials on a member colour, which show until it loads or when it can't.
 * Decoration: the name beside it is what gets read out.
 */
@Composable
fun Avatar(name: String, id: Long, size: Dp = 50.dp, picture: String? = null, fallback: String? = null) {
    // A photo that no longer loads gives way to the picture drawn for the id, never to bare initials.
    var failed by remember(picture) { mutableStateOf(false) }
    Box(
        Modifier.size(size).background(Tones[tone(id)], CircleShape).clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        Text(initials(name), color = Color.White, fontWeight = FontWeight.Bold, fontSize = (size.value / 3).sp)
        val shown = if (failed) fallback else picture
        if (shown != null) {
            AsyncImage(
                shown, null, Modifier.fillMaxSize().clip(CircleShape), contentScale = ContentScale.Crop,
                onError = { if (fallback != null && shown != fallback) failed = true },
            )
        }
    }
}

@Composable
fun NotesAvatar(size: Dp = 50.dp) {
    Box(
        Modifier.size(size).background(MaterialTheme.colorScheme.surfaceVariant, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(R.drawable.ic_bookmark), null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
    }
}
