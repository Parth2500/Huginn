package io.github.parth2500.huginn.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.requestChats

/** docs/mockups/pages/Requests.html: first messages from people you share no chat with. Open one to accept, delete or block. */
@Composable
fun RequestsScreen(store: ChatStore, session: Session, onOpen: (Long) -> Unit, onBack: () -> Unit) {
    val all by remember(store) { store.chats() }.collectAsState(emptyList())
    val requests = remember(all) { requestChats(all) }
    Page("Message requests", onBack) {
        if (requests.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
                Text("No message requests", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            LazyColumn(Modifier.fillMaxSize()) {
                items(requests, key = { it.id }) { chat ->
                    val who = chat.members.find { it.id != session.userId }
                    ListItem(
                        headlineContent = { Text(chatTitle(chat, session.userId), fontWeight = FontWeight.Bold) },
                        supportingContent = { Text("Not in your contacts · tap to read") },
                        leadingContent = {
                            Avatar(chatTitle(chat, session.userId), who?.id ?: chat.id, picture = who?.let { pictureUrl(session.server, it.id, it.avatarUrl) })
                        },
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                        modifier = Modifier.clickable { onOpen(chat.id) },
                    )
                }
            }
        }
    }
}
