package io.github.parth2500.huginn.ui

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.visibleChats
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

private enum class Way { OUT, IN, MISSED }

private class Call(val chat: Chat, val at: LocalDateTime, val way: Way, val times: Int)

/** (minutes ago, how it went, how many times, which of your chats) for the sample feed. */
private val Sample = listOf(
    listOf(55, Way.IN, 2, 0), listOf(168, Way.MISSED, 1, 1), listOf(1600, Way.OUT, 1, 2), listOf(3100, Way.IN, 1, 3),
    listOf(4500, Way.OUT, 1, 4), listOf(7000, Way.MISSED, 1, 5), listOf(11000, Way.OUT, 1, 0), listOf(15000, Way.IN, 1, 1),
)

/**
 * docs/mockups/pages/Calls.html. Calls aren't part of Huginn yet, so the feed is made up from your own chats
 * (the same ones in the same order every time) to show how the page will look.
 */
@Composable
fun CallsScreen(store: ChatStore, session: Session, onSearch: () -> Unit) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val chats by remember(store) { store.chats() }.collectAsState(emptyList())
    var missedOnly by rememberSaveable { mutableStateOf(false) }
    val calls = remember(chats) {
        val pool = (visibleChats(chats) + visibleChats(chats, archived = true)).filter { it.kind != "self" }.sortedBy { it.id }
        val now = LocalDateTime.now()
        if (pool.isEmpty()) emptyList() else Sample.map { (ago, way, times, who) ->
            Call(pool[(who as Int) % pool.size], now.minusMinutes((ago as Int).toLong()), way as Way, times as Int)
        }
    }
    val shown = if (missedOnly) calls.filter { it.way == Way.MISSED } else calls
    fun notBuilt() = Toast.makeText(context, "Calls aren't part of Huginn yet.", Toast.LENGTH_SHORT).show()

    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp + LocalTabBarInset.current)) {
            item("title") {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "Calls", Modifier.weight(1f).padding(vertical = 18.dp).semantics { heading() },
                        style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
                    )
                    IconButton(onClick = onSearch) { Icon(painterResource(R.drawable.ic_search), "Search") }
                }
            }
            item("filters") {
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(!missedOnly, { missedOnly = false }, { Text("All") }, shape = CircleShape)
                    FilterChip(missedOnly, { missedOnly = true }, { Text("Missed") }, shape = CircleShape)
                }
            }
            if (shown.isNotEmpty()) {
                item("recent") {
                    Text(
                        "Recent", Modifier.padding(horizontal = 18.dp).padding(top = 20.dp, bottom = 4.dp).semantics { heading() },
                        style = MaterialTheme.typography.titleSmall, color = colors.onSurfaceVariant,
                    )
                }
            }
            items(shown, key = { "${it.chat.id} ${it.at}" }) { call ->
                val missed = call.way == Way.MISSED
                val name = chatTitle(call.chat, session.userId) + if (call.times > 1) " (${call.times})" else ""
                val who = call.chat.members.find { it.id != session.userId }.takeIf { call.chat.kind == "direct" }
                ListItem(
                    headlineContent = { Text(name, fontWeight = FontWeight.Bold, color = if (missed) colors.error else colors.onSurface) },
                    supportingContent = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(
                                painterResource(if (call.way == Way.OUT) R.drawable.ic_call_out else R.drawable.ic_call_in),
                                when (call.way) { Way.OUT -> "Outgoing"; Way.IN -> "Incoming"; Way.MISSED -> "Missed" },
                                Modifier.size(14.dp), tint = if (missed) colors.error else OnlineGreen,
                            )
                            Text(whenText(call.at))
                        }
                    },
                    leadingContent = {
                        Avatar(
                            chatTitle(call.chat, session.userId), who?.id ?: call.chat.id,
                            picture = who?.let { pictureUrl(session.server, it.id, it.avatarUrl) }
                                ?: groupPictureUrl(session.server, call.chat.id, call.chat.avatarUrl),
                            fallback = if (who == null) groupFallbackUrl(session.server, call.chat.id) else null,
                        )
                    },
                    trailingContent = { Icon(painterResource(R.drawable.ic_call), "Call back") },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.clickable { notBuilt() },
                )
            }
            item("note") {
                Text(
                    if (calls.isEmpty()) "Chat with someone and they show up here." else "These calls are examples. Real calls aren't built yet.",
                    Modifier.padding(16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        FloatingActionButton(
            onClick = { notBuilt() },
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp).padding(bottom = LocalTabBarInset.current),
            containerColor = IndigoBadge, contentColor = Color.White,
        ) { Icon(painterResource(R.drawable.ic_call), "New call") }
    }
}

private val Clock = DateTimeFormatter.ofPattern("HH:mm")
private val Day = DateTimeFormatter.ofPattern("d MMMM")

private fun whenText(at: LocalDateTime): String {
    val today = LocalDateTime.now().toLocalDate()
    val day = when (at.toLocalDate()) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> at.format(Day)
    }
    return "$day, ${at.format(Clock)}"
}
