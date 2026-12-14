package io.github.parth2500.huginn.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.Tick
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.listTime
import io.github.parth2500.huginn.core.previewText
import io.github.parth2500.huginn.core.tick
import io.github.parth2500.huginn.core.visibleChats
import kotlinx.coroutines.flow.map

@Composable
fun ChatsScreen(store: ChatStore, engine: SyncEngine, meId: Long, onOpen: (Long) -> Unit) {
    val chats by remember(store) { store.chats().map(::visibleChats) }.collectAsState(null)
    val status by engine.status.collectAsState()

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Image(painterResource(R.drawable.ic_logo), null)
            Text(
                "Huginn", Modifier.semantics { heading() },
                style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
            )
        }
        val strip = when (status) {
            Status.CONNECTING -> "Connecting…"
            Status.OFFLINE -> "No connection"
            Status.UPDATE_NEEDED -> "Update Huginn to keep chatting."
            Status.ONLINE, Status.SIGNED_OUT -> null
        }
        strip?.let {
            Text(
                it,
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant).padding(6.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelMedium,
                textAlign = TextAlign.Center,
            )
        }
        val list = chats
        when {
            list == null || (list.isEmpty() && status == Status.CONNECTING) ->
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.semantics { contentDescription = "Loading chats" })
                }
            list.isEmpty() -> Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
                Text(
                    if (status == Status.ONLINE) "No chats yet. Start one on the web for now." else "No chats on this phone yet.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                )
            }
            else -> LazyColumn(Modifier.fillMaxSize()) {
                items(list, key = { it.id }) { ChatRow(it, meId) { onOpen(it.id) } }
            }
        }
    }
}

@Composable
private fun ChatRow(chat: Chat, meId: Long, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val title = chatTitle(chat, meId)
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (chat.kind == "self") {
            NotesAvatar()
        } else {
            val partner = chat.members.find { it.id != meId }
            Avatar(title, if (chat.kind == "direct") partner?.id ?: chat.id else chat.id)
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(listTime(chat.lastActivityAt), style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val last = chat.lastMessage
                if (chat.kind == "direct" && last?.sender?.id == meId && !last.deleted) {
                    val state = tick(last.id, chat.receipts)
                    Icon(
                        painterResource(if (state == Tick.SENT) R.drawable.ic_tick else R.drawable.ic_ticks),
                        state.name.lowercase().replaceFirstChar { it.uppercase() },
                        Modifier.size(16.dp),
                        tint = if (state == Tick.READ) colors.primary else colors.onSurfaceVariant,
                    )
                }
                Text(
                    previewText(chat, meId), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (chat.me.pinnedAt != null) {
                    Icon(painterResource(R.drawable.ic_pin), "Pinned", Modifier.size(15.dp), tint = colors.onSurfaceVariant)
                }
                if (isMuted(chat)) {
                    Icon(painterResource(R.drawable.ic_muted), "Muted", Modifier.size(15.dp), tint = colors.onSurfaceVariant)
                }
                if (chat.unreadCount > 0 || chat.me.markedUnread) {
                    val count = if (chat.unreadCount > 0) "${chat.unreadCount}" else ""
                    Text(
                        count,
                        Modifier.background(IndigoBadge, CircleShape).defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                            .semantics { contentDescription = if (count.isEmpty()) "Marked unread" else "$count unread" },
                        color = androidx.compose.ui.graphics.Color.White,
                        style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}
