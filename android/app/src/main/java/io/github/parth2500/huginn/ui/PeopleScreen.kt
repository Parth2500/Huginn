package io.github.parth2500.huginn.ui

import androidx.compose.foundation.background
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
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.contactChats
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.requestChats
import io.github.parth2500.huginn.core.visibleChats

/** docs/mockups/pages/People.html, without who is online: New group, Message requests, then everyone you chat with. */
@Composable
fun PeopleScreen(store: ChatStore, session: Session, onOpen: (Long) -> Unit, onNewGroup: () -> Unit, onRequests: () -> Unit, onSearch: () -> Unit) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val all by remember(store) { store.chats() }.collectAsState(emptyList())
    val people = remember(all) {
        contactChats(visibleChats(all) + visibleChats(all, archived = true), session.userId)
            .sortedBy { chatTitle(it, session.userId).lowercase() }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = LocalTabBarInset.current)) {
        item("title") {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Contacts", Modifier.weight(1f).padding(vertical = 18.dp).semantics { heading() },
                    style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
                )
                IconButton(onClick = onSearch) { Icon(painterResource(R.drawable.ic_search), "Search") }
            }
        }
        item("group") { Shortcut("New group", "Pick people, then name it", R.drawable.ic_add, onClick = onNewGroup) }
        item("requests") {
            val waiting = remember(all) { requestChats(all).size }
            Shortcut("Message requests", "People you don't share a chat with", R.drawable.ic_inbox, trailing = waiting.takeIf { it > 0 }?.toString(), onClick = onRequests)
        }
        items(people, key = { it.id }) { chat ->
            val who = chat.members.find { it.id != session.userId }
            val name = chatTitle(chat, session.userId)
            ListItem(
                headlineContent = { Text(name, fontWeight = FontWeight.Bold) },
                supportingContent = who?.username?.takeIf { it != name }?.let { { Text("@$it") } },
                leadingContent = { Avatar(name, who?.id ?: chat.id, picture = who?.let { pictureUrl(session.server, it.id, it.avatarUrl) }) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.clickable { onOpen(chat.id) },
            )
        }
        if (people.isEmpty()) {
            item("none") {
                Text("People you chat with show up here.", Modifier.padding(16.dp), color = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Shortcut(title: String, hint: String, icon: Int, trailing: String? = null, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    ListItem(
        headlineContent = { Text(title, fontWeight = FontWeight.Bold) },
        supportingContent = { Text(hint) },
        leadingContent = {
            Box(Modifier.size(50.dp).background(colors.primaryContainer, CircleShape), contentAlignment = Alignment.Center) {
                Icon(painterResource(icon), null, tint = colors.onPrimaryContainer)
            }
        },
        trailingContent = trailing?.let { { Text(it, color = colors.onSurfaceVariant) } },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clickable(onClick = onClick),
    )
}
