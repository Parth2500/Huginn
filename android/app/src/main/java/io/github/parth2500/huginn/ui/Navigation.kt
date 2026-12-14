package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine

/** Chats and You behind the bottom bar; a chat opens over them. */
@Composable
fun Navigation(app: HuginnApp, session: Session, engine: SyncEngine) {
    var tab by rememberSaveable { mutableStateOf(0) }
    var openChat by rememberSaveable { mutableStateOf<Long?>(null) }

    if (openChat != null) {
        BackHandler { openChat = null }
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            IconButton(onClick = { openChat = null }) { Icon(painterResource(R.drawable.ic_back), "Back") }
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Messages are the next step.") }
        }
        return
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Box(Modifier.weight(1f)) {
            if (tab == 0) {
                ChatsScreen(app.store, engine, session.userId) { openChat = it }
            } else {
                YouScreen(session, onLogOut = app::signOut)
            }
        }
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 24.dp, vertical = 12.dp)
                .clip(RoundedCornerShape(32.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(32.dp))
                .padding(6.dp)
                .semantics { }.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            listOf("Chats" to R.drawable.ic_chat, "You" to R.drawable.ic_you).forEachIndexed { index, (label, icon) ->
                val selected = tab == index
                val colors = MaterialTheme.colorScheme
                Column(
                    Modifier.weight(1f).clip(RoundedCornerShape(26.dp))
                        .background(if (selected) colors.primaryContainer else colors.surfaceVariant)
                        .selectable(selected, role = Role.Tab) { tab = index }
                        .padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    val tint = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant
                    Icon(painterResource(icon), null, tint = tint)
                    Text(label, color = tint, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}
