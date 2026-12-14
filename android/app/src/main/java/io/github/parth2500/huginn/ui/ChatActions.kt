package io.github.parth2500.huginn.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatChange
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.deleteBlocked
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.isUnread
import io.github.parth2500.huginn.core.pinBlocked

/** What can be done to the selected chats; the same rules as the web's selection bar. */
@Composable
fun SelectionBar(
    chosen: List<Chat>, all: List<Chat>, shown: List<Chat>, inArchive: Boolean, canMove: Boolean,
    onClose: () -> Unit, onSelectAll: () -> Unit,
    onChange: (List<Chat>, ChatChange, String?) -> Unit, onConfirm: (List<Chat>, ChatChange) -> Unit,
    onMove: (List<Long>) -> Unit, onRefused: (String) -> Unit,
) {
    var muteMenu by remember { mutableStateOf(false) }
    var moreMenu by remember { mutableStateOf(false) }
    val any = chosen.isNotEmpty()
    val count = chosen.size
    Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onClose) { Icon(painterResource(R.drawable.ic_close), "Stop selecting") }
        Text(
            "$count", Modifier.weight(1f).padding(start = 8.dp).semantics {
                liveRegion = LiveRegionMode.Polite
            },
            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
        )
        val allPinned = any && chosen.all { it.me.pinnedAt != null }
        IconButton(enabled = any, onClick = {
            if (!allPinned && pinBlocked(all, chosen)) {
                onRefused("You can pin up to 5 chats.")
            } else {
                onChange(chosen, ChatChange.Pin(!allPinned), null)
            }
        }) {
            Icon(painterResource(if (allPinned) R.drawable.ic_pin_off else R.drawable.ic_pin), if (allPinned) "Unpin" else "Pin")
        }
        val allMuted = any && chosen.all { isMuted(it) }
        Box {
            IconButton(enabled = any, onClick = { if (allMuted) onChange(chosen, ChatChange.Mute(null), null) else muteMenu = true }) {
                Icon(painterResource(if (allMuted) R.drawable.ic_bell else R.drawable.ic_muted), if (allMuted) "Unmute" else "Mute")
            }
            DropdownMenu(muteMenu, onDismissRequest = { muteMenu = false }) {
                listOf("8h" to "For 8 hours", "1w" to "For 1 week", "always" to "Always").forEach { (value, label) ->
                    DropdownMenuItem(text = { Text(label) }, onClick = {
                        muteMenu = false
                        onChange(chosen, ChatChange.Mute(value), null)
                    })
                }
            }
        }
        IconButton(enabled = any, onClick = {
            val done = when {
                inArchive && count == 1 -> "Chat moved back to your chats."
                inArchive -> "$count chats moved back to your chats."
                count == 1 -> "Chat archived."
                else -> "$count chats archived."
            }
            onChange(chosen, ChatChange.Archive(!inArchive), done)
        }) {
            Icon(
                painterResource(if (inArchive) R.drawable.ic_unarchive else R.drawable.ic_archive),
                if (inArchive) "Unarchive" else "Archive",
            )
        }
        IconButton(enabled = any, onClick = {
            if (deleteBlocked(chosen)) onRefused("Leave a group before deleting it.") else onConfirm(chosen, ChatChange.Delete)
        }) {
            Icon(painterResource(R.drawable.ic_delete), "Delete")
        }
        Box {
            IconButton(onClick = { moreMenu = true }) { Icon(painterResource(R.drawable.ic_more), "More options") }
            DropdownMenu(moreMenu, onDismissRequest = { moreMenu = false }) {
                @Composable
                fun item(label: String, run: () -> Unit) =
                    DropdownMenuItem(text = { Text(label) }, onClick = { moreMenu = false; run() })
                item("Select all", onSelectAll)
                if (any) {
                    val unread = chosen.any(::isUnread)
                    item(if (unread) "Mark as read" else "Mark as unread") { onChange(chosen, ChatChange.Unread(!unread), null) }
                }
                val one = chosen.singleOrNull()
                if (one != null) {
                    val pins = shown.filter { it.me.pinnedAt != null }.map { it.id }
                    val at = pins.indexOf(one.id)
                    fun moved(to: Int) = pins.toMutableList().apply { add(to, removeAt(at)) }
                    if (canMove && at > 0) item("Move up") { onMove(moved(at - 1)) }
                    if (canMove && at >= 0 && at < pins.lastIndex) item("Move down") { onMove(moved(at + 1)) }
                    item("Clear chat…") { onConfirm(chosen, ChatChange.Clear) }
                }
            }
        }
    }
}

/** Says what will happen before a clear or delete (product-spec.md §1.4–1.5). */
@Composable
fun ConfirmChange(chats: List<Chat>, change: ChatChange, meId: Long, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val first = chats.first()
    val count = chats.size
    val (title, body, action) = if (change == ChatChange.Clear) {
        val name = chatTitle(first, meId)
        val others = if (first.kind == "group") "Other members keep theirs." else "$name keeps theirs."
        Triple(
            if (first.kind == "group") "Clear $name?" else "Clear chat with $name?",
            "Every message so far will be removed for you. $others",
            "Clear chat",
        )
    } else {
        Triple(
            if (count == 1) "Delete 1 chat?" else "Delete $count chats?",
            "Your copy of their messages will be removed. The other people keep theirs.",
            if (count == 1) "Delete chat" else "Delete chats",
        )
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(body) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(action, color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
