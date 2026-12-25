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
import androidx.compose.runtime.rememberCoroutineScope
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
import io.github.parth2500.huginn.core.CallWay
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.callDuration
import io.github.parth2500.huginn.core.callHistory
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.clockTime
import io.github.parth2500.huginn.core.dayLabel
import io.github.parth2500.huginn.core.pictureUrl
import kotlinx.coroutines.launch

/** docs/mockups/pages/Calls.html: the calls you made and got, from the lines they leave in your chats. */
@Composable
fun CallsScreen(store: ChatStore, engine: SyncEngine, session: Session, onSearch: () -> Unit, onNew: () -> Unit) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val withMic = rememberWithMic()
    val chats by remember(store) { store.chats() }.collectAsState(emptyList())
    val lines by remember(store) { store.callLines() }.collectAsState(emptyList())
    var missedOnly by rememberSaveable { mutableStateOf(false) }
    val calls = remember(chats, lines) {
        val byId = chats.associateBy { it.id }
        callHistory(lines, session.userId).mapNotNull { line -> byId[line.chatId]?.let { it to line } }
    }
    val shown = if (missedOnly) calls.filter { (_, line) -> line.way == CallWay.Missed } else calls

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
            items(shown, key = { (_, line) -> line.callId }) { (chat, line) ->
                val missed = line.way == CallWay.Missed
                val name = chatTitle(chat, session.userId)
                val who = chat.members.find { it.id != session.userId }
                ListItem(
                    headlineContent = { Text(name, fontWeight = FontWeight.Bold, color = if (missed) colors.error else colors.onSurface) },
                    supportingContent = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(
                                painterResource(if (line.way == CallWay.Out) R.drawable.ic_call_out else R.drawable.ic_call_in),
                                when (line.way) { CallWay.Out -> "Outgoing"; CallWay.In -> "Incoming"; CallWay.Missed -> "Missed" },
                                Modifier.size(14.dp), tint = if (missed) colors.error else OnlineGreen,
                            )
                            Text("${dayLabel(line.at)}, ${clockTime(line.at)}" + if (line.seconds > 0) " · ${callDuration(line.seconds)}" else "")
                        }
                    },
                    leadingContent = {
                        Avatar(name, who?.id ?: chat.id, picture = who?.let { pictureUrl(session.server, it.id, it.avatarUrl) })
                    },
                    trailingContent = { Icon(painterResource(R.drawable.ic_call), "Call back") },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.clickable(enabled = who != null) {
                        if (who != null) withMic {
                            scope.launch { engine.startCall(who)?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() } }
                        }
                    },
                )
            }
            if (shown.isEmpty()) item("note") {
                Text(
                    if (missedOnly) "No missed calls." else "No calls yet. Open a chat to call someone.",
                    Modifier.padding(16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        FloatingActionButton(
            onClick = onNew,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp).padding(bottom = LocalTabBarInset.current),
            containerColor = IndigoBadge, contentColor = Color.White,
        ) { Icon(painterResource(R.drawable.ic_call), "New call") }
    }
}
