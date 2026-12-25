package io.github.parth2500.huginn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import io.github.parth2500.huginn.Drafts
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.Tick
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.listTime
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.previewText
import io.github.parth2500.huginn.core.tick

/** One chat in the list. [picked] is null outside selection mode. */
@Composable
fun ChatRow(
    chat: Chat, session: Session, online: Set<Long>, picked: Boolean? = null,
    onPick: (() -> Unit)? = null,
    /** What the swipes do, for those who can't swipe. */
    swipes: List<CustomAccessibilityAction> = emptyList(),
    onClick: () -> Unit,
) {
    val meId = session.userId
    val colors = MaterialTheme.colorScheme
    val title = chatTitle(chat, meId)
    Row(
        Modifier.fillMaxWidth()
            .background(if (picked == true) colors.primaryContainer else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClickLabel = onPick?.let { "Select" }, onLongClick = onPick)
            .semantics {
                if (picked != null) selected = picked
                customActions = swipes
            }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val partner = chat.members.find { it.id != meId }?.takeIf { chat.kind == "direct" }
        Box {
            if (chat.kind == "self") {
                NotesAvatar()
            } else {
                Avatar(
                    title, partner?.id ?: chat.id,
                    picture = partner?.let { pictureUrl(session.server, it.id, it.avatarUrl) }
                        ?: groupPictureUrl(session.server, chat.id, chat.avatarUrl),
                    fallback = if (partner == null) groupFallbackUrl(session.server, chat.id) else null,
                )
            }
            // The tick takes the online dot's corner while the chat is selected.
            if (picked == true) {
                Box(
                    Modifier.align(Alignment.BottomEnd).size(20.dp).background(colors.background, CircleShape)
                        .padding(2.dp).background(IndigoBadge, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(R.drawable.ic_check), null, Modifier.size(12.dp), tint = Color.White)
                }
            } else if (partner != null && partner.id in online) {
                Box(
                    Modifier.align(Alignment.BottomEnd).size(14.dp).background(colors.background, CircleShape)
                        .padding(2.dp).background(OnlineGreen, CircleShape)
                        .semantics { contentDescription = "Online" },
                )
            }
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(listTime(chat.lastActivityAt), style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val last = chat.lastMessage
                val draft = Drafts["c${chat.id}"].trim()
                if (draft.isEmpty() && chat.kind == "direct" && last?.sender?.id == meId && !last.deleted) {
                    val state = tick(last.id, chat.receipts)
                    Icon(
                        painterResource(if (state == Tick.SENT) R.drawable.ic_tick else R.drawable.ic_ticks),
                        state.name.lowercase().replaceFirstChar { it.uppercase() },
                        Modifier.size(18.dp),
                        tint = if (state == Tick.READ) readTick() else colors.onSurfaceVariant,
                    )
                }
                Text(
                    buildAnnotatedString {
                        if (draft.isEmpty()) append(previewText(chat, meId))
                        else {
                            withStyle(SpanStyle(color = colors.error, fontWeight = FontWeight.SemiBold)) { append("Draft: ") }
                            append(draft)
                        }
                    },
                    Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (chat.me.pinnedAt != null) {
                    Icon(painterResource(R.drawable.ic_pin), "Pinned", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
                if (isMuted(chat)) {
                    Icon(painterResource(R.drawable.ic_muted), "Muted", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
                if (chat.unreadCount > 0 || chat.me.markedUnread) {
                    val count = if (chat.unreadCount > 0) "${chat.unreadCount}" else ""
                    Text(
                        count,
                        Modifier.background(IndigoBadge, CircleShape).defaultMinSize(minWidth = 24.dp, minHeight = 24.dp)
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                            .semantics { contentDescription = if (count.isEmpty()) "Marked unread" else "$count unread" },
                        color = Color.White,
                        style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}
