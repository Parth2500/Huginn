package io.github.parth2500.huginn.ui

import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.pictureUrl

@Composable
fun YouScreen(session: Session, onLogOut: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            Modifier.padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Avatar(session.name, session.userId, 68.dp, pictureUrl(session.server, session.userId, session.avatarUrl))
            Column {
                Text(
                    session.name, Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                )
                if (session.username.isNotEmpty()) Text("@${session.username}", color = colors.onSurfaceVariant)
            }
        }
        NotificationsOff()
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
                .clickable(role = Role.Button, onClick = onLogOut).padding(18.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Icon(painterResource(R.drawable.ic_back), null, tint = colors.error)
            Text("Log out", color = colors.error, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** Shown only while Android blocks Huginn's notifications. */
@Composable
private fun NotificationsOff() {
    val context = LocalContext.current
    val manager = context.getSystemService(NotificationManager::class.java)
    var on by remember { mutableStateOf(manager.areNotificationsEnabled()) }
    // Checked again on coming back from the system's settings.
    LifecycleResumeEffect(Unit) {
        on = manager.areNotificationsEnabled()
        onPauseOrDispose {}
    }
    if (on) return
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
            .clickable(role = Role.Button) {
                context.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
                )
            }
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("Notifications are off", fontWeight = FontWeight.SemiBold)
        Text("Open system settings to turn them on.", color = colors.onSurfaceVariant)
    }
}
